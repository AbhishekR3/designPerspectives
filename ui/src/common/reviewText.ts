/**
 * Design reviews by hand (REC-05, Wave 31) in addresses, words and counts: the `p=` part of the page's address, how far a review
 * is, what dp says beside a row, which version a review is about, the groups of its rows and what a new review would hold. Pure.
 *
 * | After `review/` | Shows |
 * |---|---|
 * | nothing | the reviews, the newest first |
 * | `new`, `new/<element>` | the form that starts one, with that system or container as its scope |
 * | `<review>` | one review (its ID is `r-` and 10 hex digits, so it is never `new`) |
 */

import { isRuleId, RULE_CATEGORY_LABEL, ruleDef, type RuleCategory } from "../../../src/shared/rules.js";
import {
  isDesignReviewVerdict,
  REVIEW_VERDICTS,
  verdictLabel,
  type AppState,
  type ChecklistItem,
  type CommentTarget,
  type DesignReviewCheck,
  type DesignReviewChoices,
  type DesignReviewRequest,
  type DesignReviewRow,
  type DesignReviewSummary,
  type DesignReviewVerdict,
  type ElementSummary,
  type ObjectTarget,
} from "../../../src/shared/types.js";
import { needsText } from "./permissionText.js";
import { plural } from "./plural.js";

// ------------------------------------------------------------------ the address

const PAGE = "review";

export type ReviewAt = { view: "list" } | { view: "new"; scope: string | null } | { view: "one"; id: string };

/** What an address of the page shows; undefined when it is another page's. */
export function reviewOfPage(page: string | null): ReviewAt | undefined {
  if (page === PAGE) return { view: "list" };
  if (!page?.startsWith(`${PAGE}/`)) return undefined;
  const rest = page.slice(PAGE.length + 1);
  if (!rest) return { view: "list" };
  if (rest === "new" || rest.startsWith("new/")) return { view: "new", scope: rest.slice("new/".length) || null };
  return { view: "one", id: rest };
}

export const reviewPage = (id: string | null = null): string => (id ? `${PAGE}/${id}` : PAGE);
export const newReviewPage = (scope: string | null = null): string => (scope ? `${PAGE}/new/${scope}` : `${PAGE}/new`);

// ------------------------------------------------------------------ how far a review is

export type RowState = "open" | "answered" | "skipped";
export const rowState = (i: Pick<ChecklistItem, "status" | "verdict">): RowState => (i.verdict !== undefined ? "answered" : i.status === "skipped" ? "skipped" : "open");

export type ReviewCounts = Pick<DesignReviewSummary, "total" | "answered" | "skipped" | "verdicts">;

/** The counts of a review from its rows, as the server counts them. */
export function countRows(items: readonly Pick<ChecklistItem, "status" | "verdict">[]): ReviewCounts {
  const verdicts: Record<DesignReviewVerdict, number> = { present: 0, possible: 0, "not-found": 0, "cannot-tell": 0 };
  const out: ReviewCounts = { total: items.length, answered: 0, skipped: 0, verdicts };
  for (const i of items) {
    const st = rowState(i);
    if (st === "answered") out.answered++;
    if (st === "skipped") out.skipped++;
    if (isDesignReviewVerdict(i.verdict)) verdicts[i.verdict]++;
  }
  return out;
}

type Progress = Pick<ReviewCounts, "total" | "answered" | "skipped">;

/** "5 of 12 answered, 1 does not apply". */
export const progressText = (c: Progress): string => `${c.answered} of ${c.total} answered${c.skipped ? `, ${c.skipped} ${c.skipped === 1 ? "does" : "do"} not apply` : ""}`;

export const rowsLeft = (c: Progress): number => Math.max(0, c.total - c.answered - c.skipped);

/** How full the bar is: a row that does not apply needs nothing more, as an answered one. */
export const progressPercent = (c: Progress): number => (c.total ? Math.round(((c.total - rowsLeft(c)) / c.total) * 100) : 0);

/** "2 present, 1 possible"; empty while nothing is answered. */
export const verdictsText = (v: DesignReviewSummary["verdicts"]): string =>
  REVIEW_VERDICTS.filter((k) => v[k])
    .map((k) => `${v[k]} ${verdictLabel(k).toLowerCase()}`)
    .join(", ");

// ------------------------------------------------------------------ what is reviewed, and in which version

/** The scope in words, with the draft it is about. */
export const reviewName = (r: Pick<DesignReviewSummary, "name" | "draft">): string => `${r.name}${r.draft ? `, in the draft “${r.draft.title}”` : ""}`;

/** Why a review cannot be answered in the version shown, and the version to open for it; null when it can. */
export function whereText(r: Pick<DesignReviewSummary, "where" | "draft">): { text: string; open: { model: string; label: string } | null } | null {
  if (r.where === "here") return null;
  if (r.where === "main") return { text: "This review is about the main model.", open: { model: "main", label: "Open the main model" } };
  const about = r.draft ? `This review is about the draft “${r.draft.title}”.` : "This review is about a draft.";
  if (r.where === "draft") return { text: about, open: r.draft ? { model: `draft:${r.draft.id}`, label: "Open the draft" } : null };
  return { text: `${about} Its draft was applied or discarded. The answers stay as a record.`, open: null };
}

/** Whether reviews can be started and answered here, and why not. */
export function reviewLock(s: { ref: string; readOnlyServer: boolean; can: boolean; me: AppState["me"] }): string | null {
  if (s.ref.startsWith("ref:")) return "This is an earlier version from git, so reviews can only be read.";
  if (s.readOnlyServer) return "This server is read-only, so reviews can only be read.";
  return s.can ? null : `Your role cannot start or answer reviews.${needsText(s, "checklist")}`;
}

// ------------------------------------------------------------------ the rows

/** What a decision is called on its row: one that was replaced since the review was started is no accepted one. */
export const decisionWord = (row: Pick<DesignReviewRow, "decision">): string => (row.decision?.accepted ? "Accepted decision" : "Decision");

/** Where the text of a row comes from, in words. `here`: the review is about the version shown. */
export function sourceText(row: Pick<DesignReviewRow, "source" | "decision"> & { item: Pick<ChecklistItem, "review"> }, here = true): string {
  const { source } = row;
  const type = row.item.review?.from.type;
  if (type === "list") return source ? `Design review list, ${source}` : "Design review list";
  if (type === "note") return source ? `Reference note “${source}”` : "A reference note that is no longer in the library";
  if (type === "finding") return source ? `A finding of the rule “${source}”` : "A finding of dp";
  if (type === "rule") return source ? `Rule “${source}”` : "A rule of dp";
  // A number can be another decision's in another version, so it is no name there.
  if (type === "decision") return source ? `${decisionWord(row)} “${source}”` : here ? "A decision that is not in this version any more" : `Decision ${row.item.review?.from.id}`;
  return source ?? type ?? "";
}

export interface RowGroup {
  key: string;
  title: string;
  /** The list has its topics as small headings; the others have one part with no title. */
  parts: { title: string | null; rows: DesignReviewRow[] }[];
}

/** The groups in their order. A map, since the word is from a file: "constructor" is a source dp does not know, too. */
const GROUP_TITLE: ReadonlyMap<string, string> = new Map([
  ["list", "Design review list"],
  ["note", "Reference notes"],
  ["decision", "Decisions"],
  ["finding", "Findings"],
  ["rule", "Rules"],
]);
const GROUP_ORDER = [...GROUP_TITLE.keys()];

/** The rows by where they come from, in the order they have. A source this dp does not know comes last, under its own word. */
export function groupRows(rows: readonly DesignReviewRow[]): RowGroup[] {
  const groups = new Map<string, RowGroup>();
  for (const row of rows) {
    const key = row.item.review?.from.type ?? "other";
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, title: GROUP_TITLE.get(key) ?? key, parts: [] }));
    const title = key === "list" ? row.source : null;
    const part = g.parts.find((p) => p.title === title);
    if (part) part.rows.push(row);
    else g.parts.push({ title, rows: [row] });
  }
  const at = (key: string) => (GROUP_ORDER.includes(key) ? GROUP_ORDER.indexOf(key) : GROUP_ORDER.length);
  return [...groups.values()].sort((a, b) => at(a.key) - at(b.key));
}

/** What dp says about a row, in one sentence. It never says that nothing was found where dp could not look. */
export function dpText(c: Pick<DesignReviewCheck, "state" | "findings" | "more">): string {
  const known = c.findings.filter((f) => f.acknowledged).length;
  switch (c.state) {
    case "found":
      return `dp found something: ${plural(c.findings.length + c.more, "finding")}${known ? `, ${known} of them acknowledged` : ""}.`;
    case "acknowledged":
      return "What dp found here is acknowledged.";
    case "clear":
      return "dp looked and found nothing.";
    case "gone":
      return "The finding this row is about is no longer there.";
    case "not-checked":
      return "dp could not check everything here.";
    case "switched-off":
      return "dp did not look: the rule is switched off in this project.";
    case "none":
      return "dp has no check for this.";
  }
}

/** Which of the findings beside a row say nothing of the part under review itself; null when all do. */
export function outsideText({ findings, outside }: Pick<DesignReviewCheck, "findings" | "outside">): string | null {
  const theirs = findings.filter((f) => outside?.includes(f.id));
  if (!theirs.length) return null;
  const which = [...theirs.slice(0, 3).map((f) => `“${f.title}”`), ...(theirs.length > 3 ? [`and ${theirs.length - 3} more`] : [])].join(", ");
  return `${which} ${theirs.length === 1 ? "is" : "are"} about something outside this part, and only ${theirs.length === 1 ? "names" : "name"} what is in it.`;
}

/** What is special about a rule beside a row; null for one the project has on. `found`: it found something, which cannot be acknowledged while the rule is off. */
export function ruleNote(title: string, state: DesignReviewCheck["rules"][number]["state"], found: boolean): string | null {
  if (state === "review-only") return `“${title}” is off in this project. It ran for this review only${found ? ", so what it found cannot be acknowledged" : ""}.`;
  return state === "switched-off" ? `“${title}” is switched off in this project, so it did not run.` : null;
}

/** The diagram a comment about the whole project goes on. */
const PROJECT_DIAGRAM: CommentTarget = { type: "diagram", id: "landscape" };
const commentable = (t: ObjectTarget): CommentTarget => (t.type === "project" ? PROJECT_DIAGRAM : t);

/**
 * What a comment made of a row can be put on: what the row is about first, else what the review is about (null: not in the version shown),
 * else the landscape, as the server does without a target. Then what dp's findings are about.
 */
export function commentPlaces(row: Pick<DesignReviewRow, "dp"> & { item: Pick<ChecklistItem, "target" | "missing"> }, scope: ObjectTarget | null): CommentTarget[] {
  const own = row.item.missing ? undefined : row.item.target;
  const out: CommentTarget[] = [];
  for (const t of [own ?? scope ?? PROJECT_DIAGRAM, ...row.dp.findings.map((f) => f.target)].map(commentable)) if (!out.some((o) => o.type === t.type && o.id === t.id)) out.push(t);
  return out;
}

/** The text a comment starts with: the row, then the note. */
export const commentStart = (i: Pick<ChecklistItem, "text" | "answer">): string => (i.answer ? `${i.text}\n\n${i.answer}` : i.text);

/** Longest text of an item of the checklist. */
export const FOLLOW_UP_MAX = 500;
/** The text a follow-up starts with: an item of the checklist is one line. A character of two halves is not cut in two. */
export const followUpStart = (i: Pick<ChecklistItem, "text" | "answer">): string => {
  const text = [i.text, i.answer].filter(Boolean).join(" ").replace(/\s+/g, " ");
  return text.length > FOLLOW_UP_MAX ? text.slice(0, FOLLOW_UP_MAX).replace(/[\uD800-\uDBFF]$/, "") : text;
};

/** What of a review's rows and follow-ups can change outside the page (the checklist card, another person): the same text, nothing to load again. */
export function reviewStamp(items: readonly ChecklistItem[], id: string): string {
  const rows = items.filter((i) => i.review?.id === id);
  const ids = new Set(rows.map((r) => r.id));
  const tasks = items.filter((i) => i.followUpOf !== undefined && ids.has(i.followUpOf));
  const line = (i: ChecklistItem) => [i.id, i.status, i.text, i.verdict, i.verdictAt, i.answer, i.answeredAt, i.comment];
  return JSON.stringify([...rows, ...tasks].map(line).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
}

// ------------------------------------------------------------------ a new review

export interface ScopeGroup {
  label: string;
  options: { id: string; name: string }[];
}

/** What can be reviewed beside the whole model: the systems, then the containers of each system. */
export function scopeGroups(elements: readonly Pick<ElementSummary, "id" | "name" | "kind" | "parentId">[]): ScopeGroup[] {
  const systems = elements.filter((e) => e.kind === "softwareSystem");
  const inside = new Map<string | null, { id: string; name: string }[]>();
  for (const e of elements) {
    if (e.kind !== "container") continue;
    const list = inside.get(e.parentId);
    if (list) list.push({ id: e.id, name: e.name });
    else inside.set(e.parentId, [{ id: e.id, name: e.name }]);
  }
  return [{ label: "Software systems", options: systems.map(({ id, name }) => ({ id, name })) }, ...systems.map((s) => ({ label: `Containers of ${s.name}`, options: inside.get(s.id) ?? [] }))].filter(
    (g) => g.options.length,
  );
}

export const scopeTarget = (id: string | null): ObjectTarget => (id === null ? { type: "project" } : { type: "element", id });

/** What is ticked in the form. A tick for something the choices do not have now is kept, and does not count. */
export interface Picked {
  list: boolean;
  notes: ReadonlySet<string>;
  findings: ReadonlySet<string>;
  rules: ReadonlySet<string>;
  decisions: ReadonlySet<string>;
}
export type PickedPart = "notes" | "decisions" | "findings" | "rules";

/** The ticks a form starts with: the list, and the notes marked "Pre-selected for review". `decisions`: the form was opened to check these. */
export const firstPicks = (c: DesignReviewChoices, decisions?: readonly string[]): Picked => ({
  list: !decisions,
  notes: new Set(decisions ? [] : c.notes.filter((n) => n.check).map((n) => n.slug)),
  findings: new Set(),
  rules: new Set(),
  decisions: new Set(decisions),
});

/** The request that starts the review: only what the choices still have. */
export function reviewRequest(c: DesignReviewChoices, p: Picked): DesignReviewRequest {
  const decisions = c.decisions.map((d) => d.id).filter((x) => p.decisions.has(x));
  return {
    ...(decisions.length ? { decisions } : {}),
    scope: c.scope,
    list: p.list && c.list.length > 0,
    notes: c.notes.map((n) => n.slug).filter((x) => p.notes.has(x)),
    findings: c.findings.map((f) => f.id).filter((x) => p.findings.has(x)),
    rules: c.rules.map((r) => r.id).filter((x) => p.rules.has(x)),
  };
}

export const rowsOf = (c: DesignReviewChoices, r: DesignReviewRequest): number => (r.list ? c.list.length : 0) + r.notes.length + (r.decisions?.length ?? 0) + r.findings.length + r.rules.length;

/** What a rule's state means for a review that is still to be started; null for a rule the project has on. */
export const ruleChoiceNote = (state: DesignReviewChoices["rules"][number]["state"]): string | null =>
  state === "review-only" ? "off in this project: runs for this review only" : state === "switched-off" ? "switched off in this project: it will not run" : null;

/** The rules to choose from, by category, in the order of the table. */
export function ruleGroups(rules: DesignReviewChoices["rules"]): { label: string; rules: DesignReviewChoices["rules"] }[] {
  const of = (id: string): RuleCategory | null => (isRuleId(id) ? ruleDef(id).category : null);
  const known = (Object.keys(RULE_CATEGORY_LABEL) as RuleCategory[]).map((c) => ({ label: RULE_CATEGORY_LABEL[c], rules: rules.filter((r) => of(r.id) === c) }));
  return [...known, { label: "Others", rules: rules.filter((r) => of(r.id) === null) }].filter((g) => g.rules.length);
}
