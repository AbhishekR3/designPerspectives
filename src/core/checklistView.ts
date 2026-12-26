/**
 * The checklist as one version of the model sees it (REC-05): each item with the result of its rule, the status that follows from
 * it, and what in the model it names; and the design reviews (designReview.ts), whose rows are items too and are counted on their
 * own. The page (`GET /api/checklist`) and `dp checklist` show the same; nothing here writes.
 *
 * A person whose role has a "Cannot see" list gets the items `itemsSeen` leaves, and no other is in a count (Wave 19).
 */

import { ruleOf } from "./ackData.js";
import { askedByBmo, askedByImport, STARTERS, type ChecklistStore } from "./checklist.js";
import { decisionRow, isReviewItem, reviewSummaries, type ReviewItem, type ReviewVersions } from "./designReview.js";
import * as diagrams from "./diagrams.js";
import type { Sidecar } from "./designPerspectivesFile.js";
import { buildIndex, type Index } from "./modelEdits.js";
import { checkRules } from "./rules/checklist.js";
import type { ReviewFiles } from "./rules/index.js";
import type { SeenPlaces } from "./seenPlaces.js";
import type { HiddenSet } from "./visibility.js";
import type { VisibleModel } from "./visibleModel.js";
import type { Workspace } from "./workspace.js";
import { isoDay } from "../shared/decisionAlerts.js";
import { CHECKLIST_KIND_LABEL, verdictLabel, type ChecklistItem, type ChecklistResponse, type ChecklistRule, type ChecklistStatus, type Decision, type DesignReviewSummary } from "../shared/types.js";

/** The version of the model the items are held against. */
export interface ChecklistVersion {
  workspace: Workspace;
  sidecar: Sidecar;
  decisions: Decision[];
  /** Both of a version as a person with a rule sees it (`VisibleModel`): the rules look at the whole one, with what is hidden beside it. */
  real?: ChecklistVersion;
  hidden?: HiddenSet;
}

/**
 * The items a person with a rule may know of (Wave 19): none about something that is not in what they see, no row of a design review that
 * was about such a thing or names one, no follow-up of such a row, and nothing the code import asked, whose words name what the scan found.
 * An item about a visible thing stays as it was written: what somebody typed into it is only text. `nameFor`: the ID and the title of a draft
 * as the person's lists have it (`Drafts.nameFor`).
 */
export function itemsSeen(items: readonly ChecklistItem[], places: SeenPlaces, nameFor: (draftId: string) => { id: string; title: string }): ChecklistItem[] {
  const known = new Map(items.map((i) => [i.id, i] as const));
  const rows = new Map<string, boolean>();
  const rowSeen = (row: ReviewItem): boolean => {
    const was = rows.get(row.id) ?? seesRow(row, places);
    rows.set(row.id, was);
    return was;
  };
  return items.flatMap((i): ChecklistItem[] => {
    if (askedByImport(i)) return [];
    if (!isReviewItem(i)) {
      const from = i.followUpOf === undefined ? undefined : known.get(i.followUpOf);
      return (i.target && !places.find(i.target)) || (from && isReviewItem(from) && !rowSeen(from)) ? [] : [i];
    }
    if (!rowSeen(i)) return [];
    const { draft } = i.review;
    return [draft ? { ...i, review: { ...i.review, draft: nameFor(draft.id) } } : i];
  });
}

/** What the title of a finding about a decision starts with (findingChecks.ts). */
const ABOUT_DECISION = /^Decision (\d+)\b/;

/** What of a row says what it is about: one that is stored, or one that a new review would get. */
type RowAbout = Pick<ReviewItem, "text" | "target"> & { review: Pick<ReviewItem["review"], "scope" | "from" | "elements"> & { draft?: { id: string } } };

/**
 * Whether a row of a design review is about nothing hidden, in the version the review is about: main, or its draft. A draft that was
 * applied or discarded is not there to ask, so what the row names has to be in main.
 */
export function seesRow(row: RowAbout, places: SeenPlaces): boolean {
  const { scope, draft, from, elements = [] } = row.review;
  const own = draft ? places.draft(draft.id) : places.main;
  const at = own ?? places.main;
  const has = (t: NonNullable<ChecklistItem["target"]>): boolean => places.isIn(at, t);
  if (scope.type !== "project" && !has(scope)) return false;
  if (row.target && !has(row.target)) return false;
  if (!elements.every((id) => has({ type: "element", id }) || has({ type: "relationship", id }))) return false;
  switch (from.type) {
    // dp's own words, and the notes that everybody reads.
    case "list":
    case "note":
    case "rule":
      return true;
    case "decision":
      // In main the number of a decision of a draft that is gone can be another one's.
      return own ? seesDecision(own, from.id) : at.decisions.some((d) => decisionRow(d).text === row.text);
    case "finding": {
      // A title says how many steps a flow has.
      if (row.target?.type === "diagram" && at.marks.flows.includes(row.target.id)) return false;
      const rule = ruleOf(from.id);
      // Nothing here says what uses a stored file.
      if (rule.startsWith("attachment/")) return false;
      if (!rule.startsWith("decision/")) return true;
      const number = ABOUT_DECISION.exec(row.text)?.[1];
      return own !== null && number !== undefined && seesDecision(own, number);
    }
    default:
      return false; // a word of a newer dp: nobody knows what it names
  }
}

/** Whether every decision with this number is one they see: with a hidden one beside it, nothing says which was meant. */
const seesDecision = (at: VisibleModel, number: string): boolean => at.decisions.some((d) => d.id === number) && !at.real.decisions.some((d) => d.id === number && at.hidden.decisions.has(d.file));

/** The items as the version shown sees them: each rule's result, the status that follows from it, `missing` targets, and for
 *  each assumption the decisions of that version that cite it (`citedBy`). `files`: called only when an item has a rule. */
export function checkedItems(items: readonly ChecklistItem[], version: ChecklistVersion, files: () => ReviewFiles): ChecklistItem[] {
  const { workspace, sidecar, decisions, real, hidden } = version;
  const rules = items.map((i) => i.rule).filter((r): r is ChecklistRule => !!r);
  const env = () => {
    const seen = { workspace, sidecar, decisions };
    return real && hidden ? { workspace: real.workspace, sidecar: real.sidecar, decisions: real.decisions, ...files(), seen: { ...seen, hidden } } : { ...seen, ...files() };
  };
  const checks = rules.length ? checkRules(rules, env()) : {};
  const cites = new Map<string, string[]>();
  for (const d of decisions) {
    if (d.error !== undefined) continue;
    for (const a of d.assumptions) cites.set(a, [...(cites.get(a) ?? []), d.id]);
  }
  let has: ((t: NonNullable<ChecklistItem["target"]>) => boolean) | null = null;
  const here = (t: NonNullable<ChecklistItem["target"]>): boolean => {
    if (!has) {
      let idx: Index | null;
      try {
        idx = buildIndex(workspace);
      } catch {
        idx = null;
      }
      const keys = new Set(diagrams.diagramList(workspace).map((d) => d.key));
      has = (x) => (x.type === "diagram" ? keys.has(x.id) : !idx || (x.type === "element" ? idx.elements.has(x.id) : idx.relationships.has(x.id)));
    }
    return has(t);
  };
  return items.map((i) => {
    const out: ChecklistItem = { ...i };
    const check = i.rule && checks[i.rule];
    if (check) {
      out.check = check;
      if (i.status !== "skipped") {
        out.status = check.passing ? "done" : "open";
        if (check.passing) out.doneBy = "dp";
      }
    }
    if (i.target && !here(i.target)) out.missing = true;
    if (i.kind === "assumption") out.citedBy = [...new Set(cites.get(i.id) ?? [])].sort();
    return out;
  });
}

/**
 * The whole checklist: the items, the starter lists with how much of each is there, the design reviews, the counts (of the items that
 * are no rows of a review), and the files that cannot be read. `versions`: which version of the model is shown, and which others there are.
 */
export function checklistResponse(
  store: Pick<ChecklistStore, "list" | "problems">,
  version: ChecklistVersion,
  files: () => ReviewFiles,
  versions: Omit<ReviewVersions, "workspace">,
): ChecklistResponse {
  const items = checkedItems(store.list(), version, files);
  const unreadable = store.problems();
  const others = items.filter((i) => !isReviewItem(i));
  const keys = new Set(others.map((i) => i.starter).filter(Boolean));
  const count = (s: ChecklistStatus): number => others.filter((i) => i.status === s).length;
  return {
    items,
    starters: STARTERS.map((s) => ({ id: s.id, title: s.title, description: s.description, added: s.items.filter((x) => keys.has(x.key)).length, total: s.items.length })),
    reviews: reviewSummaries(items, { ...versions, workspace: version.workspace }),
    summary: {
      open: count("open"),
      done: count("done"),
      skipped: count("skipped"),
      wrong: count("wrong"),
      total: others.length,
      fromBmo: others.filter((i) => askedByBmo(i) && i.status === "open").length,
    },
    // Only when there are some: the item files that could not be read.
    ...(unreadable.length ? { unreadable } : {}),
  };
}

/** Where the text of an item starts, so its answer and dp's result stand under it. */
const INDENT = " ".repeat(11);

/** The same for the rows of a design review: their first column holds a verdict. */
const REVIEW_INDENT = " ".repeat(14);

/** A design review as lines: what it is about, who started it and when, how far it is, and each row with its verdict and note. */
function reviewLines(review: DesignReviewSummary, rows: readonly ReviewItem[]): string[] {
  const { name, draft, where, at, author, answered, total, skipped } = review;
  const about = `${name}${draft ? ` (draft "${draft.title}"${where === "gone" ? ", applied or discarded" : ""})` : ""}`;
  const out = [`Design review: ${about}, ${isoDay(new Date(at))}, ${author}: ${answered} of ${total} answered${skipped ? `, ${skipped} skipped` : ""}`];
  for (const i of rows) {
    out.push(`  ${(i.verdict === undefined ? i.status : verdictLabel(i.verdict)).padEnd(REVIEW_INDENT.length - 2)}${i.text}`);
    if (i.answer) out.push(`${REVIEW_INDENT}Note${i.answeredBy ? ` (${i.answeredBy})` : ""}: ${i.answer}`);
  }
  return [...out, ""];
}

/**
 * `dp checklist` as lines: the items under their sections (in the order each section first comes), with the state, the kind when it
 * is no task, the answer and dp's own result; then the design reviews, the files that cannot be read, and the counts of the items
 * that are no rows of a review. Each entry is one line once the caller printed it for a terminal: the texts are what people and BMO wrote.
 */
export function checklistLines({ items: all, reviews, summary, unreadable = [] }: ChecklistResponse): string[] {
  const items = all.filter((i) => !isReviewItem(i));
  const rows = all.filter(isReviewItem);
  const sections = new Map<string, ChecklistItem[]>();
  for (const i of items) {
    const list = sections.get(i.section);
    if (list) list.push(i);
    else sections.set(i.section, [i]);
  }
  const out: string[] = [];
  for (const [section, list] of sections) {
    out.push(section);
    for (const i of list) {
      const kind = i.kind === "task" ? "" : `${CHECKLIST_KIND_LABEL[i.kind]}: `;
      out.push(`  ${i.status.padEnd(INDENT.length - 2)}${kind}${i.text}`);
      if (i.check) out.push(`${INDENT}dp: ${i.check.detail}`);
      if (i.answer) out.push(`${INDENT}Answer${i.answeredBy ? ` (${i.answeredBy})` : ""}: ${i.answer}`);
    }
    out.push("");
  }
  for (const r of reviews)
    out.push(
      ...reviewLines(
        r,
        rows.filter((i) => i.review.id === r.id),
      ),
    );
  if (unreadable.length) out.push(...unreadable.map((u) => `Cannot be read: ${u.file} (${u.reason})`), "");
  if (!items.length) out.push("The checklist has no item. Add one, or a starter list, on the Checklist card (dp serve).");
  else out.push(`${summary.open} open, ${summary.done} done, ${summary.skipped} skipped, ${summary.wrong} wrong; ${summary.total} in all.`);
  return out;
}
