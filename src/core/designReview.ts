/**
 * Design reviews by hand (REC-05, Wave 31): a person goes through a list of problems to look for, in the whole model or in one part
 * of it, and answers each one with a verdict and a note. The rows are items of the checklist (checklist.ts stores them); here is
 * everything about them that needs no store:
 * - `REVIEW_LIST`, dp's own list, and the rows a new review is made of (`listRows`, `noteRow`, `findingRow`, `ruleRow`);
 * - what is in the scope of a review (`inScope`);
 * - what dp says beside a row (`reviewChecker`), from one run of the checks with the settings `reviewRules` gives. dp's word and the
 *   person's verdict stand side by side, and neither changes the other;
 * - the reviews as the checklist lists them (`reviewSummaries`), and which version of the model each is about (`whereOf`).
 *
 * dp says `clear` only where it looked at everything the rule asks for. What a check could not do, a finding it could not tell about,
 * and a rule somebody switched off are all said, with the reason.
 *
 * Pure: the caller runs the checks and passes in what the stores hold. Imports core and shared code only.
 */

import { ruleOf } from "./ackData.js";
import { TEXT_MAX, type NewReviewRow } from "./checklist.js";
import { inPageOrder, SHARED_ID, targetText, type FindingItem, type FindingsRun } from "./findings.js";
import { buildIndex, type Index } from "./modelEdits.js";
import { elementsOfTarget } from "./targets.js";
import type { Workspace } from "./workspace.js";
import { isRuleId, RULE_IDS, ruleDef, ruleState, type RuleId, type RuleOverride, type RulesSettings } from "../shared/rules.js";
import {
  isDesignReviewVerdict,
  REVIEW_FINDINGS_MAX,
  type ChecklistItem,
  type CommentThread,
  type DesignReviewCheck,
  type DesignReviewOfRow,
  type DesignReviewRow,
  type DesignReviewSummary,
  type DesignReviewWhere,
  type Finding,
  type ObjectTarget,
  type ReferenceEntry,
} from "../shared/types.js";

// ------------------------------------------------------------------ dp's own list

/** A problem of dp's list: with the rule that looks for it, or with where a person looks when dp has no check for it. */
type ListProblem = { key: string; topic: string; text: string } & ({ rule: RuleId; look?: undefined } | { look: string; rule?: undefined });

/**
 * The "Design review" list, in the order of a review. A row of a review keeps the `key`: keys are part of the file format, so never
 * change or reuse one. The texts are copied into the rows when a review is started.
 */
export const REVIEW_LIST: readonly ListProblem[] = [
  { key: "no-clear-job", topic: "Structure", text: "A container has no clear job: it does several unrelated things.", rule: "structure/god-component" },
  {
    key: "no-owner",
    topic: "Structure",
    text: "A container has no owner.",
    look: "Open the container and read **Owner** in its panel. A container without one shows the owner of its software system: ask whether that team really looks after this part.",
  },
  { key: "loop", topic: "Structure", text: "Parts depend on each other in a loop.", rule: "structure/cycle" },
  { key: "chatty-pair", topic: "Coupling", text: "Two containers talk so much that one cannot change without the other.", rule: "runtime/chatty-pair" },
  { key: "shared-store", topic: "Data", text: "Several containers write to one data store, and no reason is written down.", rule: "data/shared-database" },
  {
    key: "unclear-copy",
    topic: "Data",
    text: "It is not clear which copy of a piece of data is the right one.",
    look: "Look for the same data under **Data** in the panels of two or more elements. One of them should be named as the source, in the description of the data or in a decision, with how the others get their copy.",
  },
  {
    key: "no-failure-behaviour",
    topic: "Failure",
    text: "A call to an external system does not say what happens when that system is slow or down.",
    look: "Open each line to an external system and read its description, its notes and the decisions about it. They should say how long to wait for an answer, whether the call is tried again, and what people see in the meantime.",
  },
  { key: "single-point", topic: "Failure", text: "Much stops working when one part is down.", rule: "structure/bottleneck" },
  { key: "outside-reach", topic: "Security", text: "People or systems outside can reach something they should not.", rule: "security/external-facing" },
  { key: "unencrypted", topic: "Security", text: "Sensitive data is sent or kept without encryption.", rule: "security/unencrypted-sensitive" },
  { key: "no-decision", topic: "Decisions", text: "An important choice has no decision record.", rule: "structure/no-decision" },
  {
    key: "no-rejected-options",
    topic: "Decisions",
    text: "A decision does not say which options were rejected, and why.",
    look: "Open each accepted decision about this part. Under **Alternatives considered** it should name at least one option that was not taken, and why.",
  },
];

const listProblem = (key: string): ListProblem | undefined => REVIEW_LIST.find((p) => p.key === key);

/** Whether a rule can be a row: not a check of the checklist only, which never gives a finding. */
export const reviewable = (rule: string): rule is RuleId => isRuleId(rule) && !ruleDef(rule).checklistOnly;

// ------------------------------------------------------------------ the rows of a new review

/** What a row needs of a reference note. */
export type ReviewNote = Pick<ReferenceEntry, "slug" | "title" | "kind" | "rules" | "signs" | "scope">;

/** A text of dp's as the text of an item: a name in it can be of any length. A character of two halves is not cut in two. */
const rowText = (s: string): string =>
  s.length > TEXT_MAX
    ? `${s
        .slice(0, TEXT_MAX - 1)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd()}…`
    : s;

export const listRows = (): NewReviewRow[] => REVIEW_LIST.map(({ key, text }) => ({ text, from: { type: "list", id: key } }));

export const ruleRow = (rule: RuleId): NewReviewRow => ({ text: rowText(ruleDef(rule).means), from: { type: "rule", id: rule } });

/** The problem a note's row names, so that "Present" always means something to act on. */
function noteText({ kind, title }: ReviewNote): string {
  switch (kind) {
    case "pattern":
      return `Missing where it would help: ${title}`;
    case "principle":
      return `Not followed: ${title}`;
    case "anti-pattern":
    case "checklist":
    case "note":
      return title;
    default: {
      const never: never = kind;
      return never;
    }
  }
}

export const noteRow = (note: ReviewNote): NewReviewRow => ({ text: rowText(noteText(note)), from: { type: "note", id: note.slug } });

const evidenceElements = (f: Finding): string[] => f.evidence.flatMap((e) => (e.element === undefined ? [] : [e.element]));

/** The elements a finding names or is about beside its target, those its evidence has no room for included. */
export const involvedIn = (i: FindingItem): string[] => [...evidenceElements(i.finding), ...(i.involved ?? [])];

/** The row of a finding: its title as it is now, what it is about, and the elements it names. */
export function findingRow(ws: Workspace, idx: Index, f: Finding): NewReviewRow {
  const row: NewReviewRow = { text: rowText(f.title), from: { type: "finding", id: f.id }, elements: [...new Set([...elementsOfTarget(ws, idx, f.target), ...evidenceElements(f)])] };
  if (f.target.type !== "project") row.target = f.target;
  return row;
}

// ------------------------------------------------------------------ the scope

/**
 * Whether something about `target` that names the elements `involved` belongs to a review of `scope`: everything does for the
 * project; for an element, what is about it or names it, or something inside it.
 */
export function inScope(ws: Workspace, idx: Index, scope: ObjectTarget, target: ObjectTarget, involved: readonly string[]): boolean {
  if (scope.type === "project") return true;
  return [...elementsOfTarget(ws, idx, target), ...involved].some((id) => idx.ancestors(id).includes(scope.id));
}

/** The elements that have a line to or from the scope or something in it, with what they are in: a finding about one of them could name the scope. */
function besideScope(idx: Index, scope: ObjectTarget): ReadonlySet<string> {
  const beside = new Set<string>();
  if (scope.type === "project") return beside;
  const ways = (id: string): string[] => (idx.elements.has(id) ? idx.ancestors(id) : []);
  for (const r of idx.relationships.values()) {
    const [from, to] = [ways(r.sourceId), ways(r.destinationId)];
    if (from.includes(scope.id)) for (const id of to) beside.add(id);
    if (to.includes(scope.id)) for (const id of from) beside.add(id);
  }
  return beside;
}

/** Rules that follow the lines from a person to the data: a finding names one way for each of the first people, and the scope can be on another. */
const ON_THE_WAY: ReadonlySet<string> = new Set<RuleId>(["data/sensitive-delete", "data/sensitive-readers"]);

/** Why dp cannot say what is in `scope`; null when it can. */
function scopeProblem(idx: Index | null, scope: ObjectTarget): string | null {
  if (!idx) return SHARED_ID;
  if (scope.type === "project") return null;
  if (scope.type !== "element") return "This version of dp checks the whole model, a software system or a container only, so nothing was checked for this review.";
  return idx.elements.has(scope.id) ? null : `"${scope.id}", which this review is about, is not in the model any more, so there is nothing to check.`;
}

// ------------------------------------------------------------------ which rules run

/** How a rule of a row stands: `review-only` is off in the project, and no person switched it off. */
export type ReviewRuleState = DesignReviewCheck["rules"][number]["state"];

export function reviewRuleState(own: RulesSettings, rule: RuleId): ReviewRuleState {
  const { on, why } = ruleState(own, rule);
  return on ? "on" : why === "switched-off" ? "switched-off" : "review-only";
}

/**
 * The settings of the one run behind a review: the rules in `needed` are on, except those a person switched off, and all others are
 * off. Limits and severities stay the project's. A rule that is fixed runs anyway (dp has no way to switch it off).
 */
export function reviewRules(own: RulesSettings, needed: Iterable<RuleId>): RulesSettings {
  const on = new Set<RuleId>();
  for (const rule of needed) {
    if (reviewRuleState(own, rule) === "switched-off") continue;
    on.add(rule);
    // A rule that follows another has no switch of its own: the other one runs too.
    const { follows } = ruleDef(rule);
    if (follows && isRuleId(follows)) on.add(follows);
  }
  const overrides = Object.fromEntries(RULE_IDS.map((rule): [string, RuleOverride] => [rule, { ...own.overrides[rule], off: !on.has(rule) }]));
  return { presets: [], overrides };
}

/** The rules behind a row: that of the problem, of the finding or the rule itself, and those a note names; none when dp has no check. */
export function rulesOfRow(from: DesignReviewOfRow["from"], noteOf: (slug: string) => ReviewNote | undefined): RuleId[] {
  const named = ((): readonly (string | undefined)[] => {
    switch (from.type) {
      case "list":
        return [listProblem(from.id)?.rule];
      case "note":
        return noteOf(from.id)?.rules ?? [];
      case "finding":
        return [ruleOf(from.id)];
      case "rule":
        return [from.id];
      default:
        return []; // a word of a newer dp
    }
  })();
  return [...new Set(named.filter((r): r is RuleId => r !== undefined && reviewable(r)))];
}

// ------------------------------------------------------------------ what dp says beside a row

/** One run of the checks for a review. */
export interface ReviewRun {
  /** The version of the model that was checked, and its index (null when two objects share an ID). */
  workspace: Workspace;
  index: Index | null;
  /** The run with the settings of `reviewRules`. */
  run: FindingsRun;
  /** The settings of the project itself. */
  own: RulesSettings;
}

const NAMED = 3;

/** The first few names, and how many more there are. */
const some = (names: readonly string[]): string => `${names.slice(0, NAMED).join(", ")}${names.length > NAMED ? ` and ${names.length - NAMED} more` : ""}`;

const nothingChecked = (state: DesignReviewCheck["state"], rules: DesignReviewCheck["rules"], reasons: string[] = []): DesignReviewCheck => ({ state, findings: [], more: 0, reasons, rules });

/** What dp says about the rows of a review of `scope`: a function from where a row's text comes from and the rules behind it. */
export function reviewChecker({ workspace: ws, index: idx, run, own }: ReviewRun, scope: ObjectTarget): (from: DesignReviewOfRow["from"], needed: readonly RuleId[]) => DesignReviewCheck {
  const ordered = inPageOrder(run, { workspace: ws, index: idx });
  const problem = scopeProblem(idx, scope);
  const about = (t: ObjectTarget): string => (idx ? targetText(ws, idx, t) : t.type === "project" ? "the project" : `"${t.id}"`);
  /** The findings and what could not be told, in the scope; worked out once for the whole review. */
  const here: FindingItem[] = [];
  /** Findings that could be about the scope as well, for all dp can tell. */
  const unsure: Pick<Finding, "rule" | "target">[] = [];
  if (idx && !problem) {
    for (const i of ordered) {
      const { target, rule } = i.finding;
      const involved = involvedIn(i);
      // What is said of the whole project and names nothing ("There is no person in the model yet.") is so for every part of it.
      if (inScope(ws, idx, scope, target, involved) || (target.type === "project" && !involved.length)) here.push(i);
      else if (ON_THE_WAY.has(rule)) unsure.push(i.finding);
    }
    // Nothing says which elements a skipped finding would name: one about an element can name what has a line to it or from it.
    const beside = besideScope(idx, scope);
    const maybe = ({ rule, target: t }: Pick<Finding, "rule" | "target">): boolean =>
      t.type === "project" || ON_THE_WAY.has(rule) || inScope(ws, idx, scope, t, []) || (t.type === "element" && beside.has(t.id));
    unsure.push(...run.skipped.filter(maybe));
  }

  const reasonsFor = (rules: ReadonlySet<string>): string[] => [...new Set(run.notChecked.flatMap((n) => (n.rules.some((r) => rules.has(r)) ? [n.reason] : [])))];

  /** The row of one finding: it is looked for in the whole model, wherever it moved. */
  const oneFinding = (id: string, active: ReadonlySet<string>, rules: DesignReviewCheck["rules"]): DesignReviewCheck => {
    const finding = ordered.find((i) => i.finding.id === id)?.finding;
    const reasons = reasonsFor(active);
    if (finding) return { state: finding.acknowledged ? "acknowledged" : "found", findings: [finding], more: 0, reasons, rules };
    const skipped = run.skipped.find((s) => s.id === id);
    if (skipped) return nothingChecked("not-checked", rules, [`dp could not tell whether this is still so for ${about(skipped.target)}.`, ...reasons]);
    return nothingChecked(reasons.length ? "not-checked" : "gone", rules, reasons);
  };

  return (from, needed) => {
    if (!needed.length) return nothingChecked("none", []);
    const rules = needed.map((id) => ({ id, state: reviewRuleState(own, id) }));
    const off = rules.filter((r) => r.state === "switched-off").map((r) => r.id);
    if (off.length === rules.length) return nothingChecked("switched-off", rules);
    const active: ReadonlySet<string> = new Set(needed.filter((r) => !off.includes(r)));
    if (from.type === "finding") return oneFinding(from.id, active, rules);
    if (problem) return nothingChecked("not-checked", rules, [problem]);

    const found = here.map((i) => i.finding).filter((f) => active.has(f.rule));
    const open = found.filter((f) => !f.acknowledged);
    const skipped = [...new Set(unsure.filter((s) => active.has(s.rule)).map((s) => about(s.target)))];
    const reasons = [
      ...(skipped.length ? [`dp could not tell for ${some(skipped)}.`] : []),
      ...reasonsFor(active),
      ...(off.length ? [`Switched off in this project, so not checked: ${off.map((r) => `"${ruleDef(r).title}"`).join(", ")}.`] : []),
    ];
    const state = open.length ? "found" : found.length ? "acknowledged" : reasons.length ? "not-checked" : "clear";
    const shown = [...open, ...found.filter((f) => f.acknowledged)];
    return { state, findings: shown.slice(0, REVIEW_FINDINGS_MAX), more: Math.max(0, shown.length - REVIEW_FINDINGS_MAX), reasons, rules };
  };
}

/** What dp says about the rows of a review of another version than the one shown: nothing, and why. */
export function notHere(where: Exclude<DesignReviewWhere, "here">, draft: DesignReviewOfRow["draft"]): DesignReviewCheck {
  const title = `the draft "${draft?.title ?? ""}"`;
  const reason = {
    main: "This review is about the main model: open the main model to see what dp says.",
    draft: `This review is about ${title}: open it to see what dp says.`,
    gone: `This review is about ${title}, which was applied or discarded, so dp has nothing to check.`,
  }[where];
  return nothingChecked("not-checked", [], [reason]);
}

// ------------------------------------------------------------------ the rows of a review, as the page shows them

/** A row of a design review: an item with `review`. */
export type ReviewItem = ChecklistItem & { review: DesignReviewOfRow };
export const isReviewItem = (i: ChecklistItem): i is ReviewItem => i.review !== undefined;

/** What the stores hold about the rows. */
export interface RowFacts {
  noteOf: (slug: string) => ReviewNote | undefined;
  threadOf: (id: string) => Pick<CommentThread, "id" | "status"> | undefined;
  /** The items made with "Follow up", by the row they come from. */
  followUps: ReadonlyMap<string, ChecklistItem[]>;
}

/** Where the text of a row comes from, in words, and what to look for. */
function origin(from: DesignReviewOfRow["from"], { noteOf }: RowFacts): Pick<DesignReviewRow, "source" | "look" | "note"> {
  const link = (note: ReviewNote | undefined) => (note ? { note: { slug: note.slug, scope: note.scope } } : {});
  const ofRule = (rule: string | undefined) => {
    if (rule === undefined || !reviewable(rule)) return null;
    const { title, explain, reference } = ruleDef(rule);
    return { source: title, look: explain, ...link(reference === undefined ? undefined : noteOf(reference)) };
  };
  switch (from.type) {
    case "list": {
      const p = listProblem(from.id);
      return p ? { look: p.look ?? "", ...ofRule(p.rule), source: p.topic } : { source: null, look: "" };
    }
    case "note": {
      const note = noteOf(from.id);
      return { source: note?.title ?? null, look: note?.signs ?? "", ...link(note) };
    }
    case "finding":
      return ofRule(ruleOf(from.id)) ?? { source: null, look: "" };
    case "rule":
      return ofRule(from.id) ?? { source: null, look: "" };
    default:
      return { source: null, look: "" }; // a word of a newer dp
  }
}

/** The rows as the page shows them. `dp`: what dp says about one (`reviewChecker`, or `notHere`). */
export function reviewRows(items: readonly ReviewItem[], facts: RowFacts, dp: (row: ReviewItem) => DesignReviewCheck): DesignReviewRow[] {
  return items.map((item) => {
    const row: DesignReviewRow = { item, ...origin(item.review.from, facts), dp: dp(item), followUps: facts.followUps.get(item.id) ?? [] };
    if (item.comment !== undefined) row.thread = { id: item.comment, status: facts.threadOf(item.comment)?.status ?? "deleted" };
    return row;
  });
}

// ------------------------------------------------------------------ the reviews of a checklist

/** The versions of the model there are, for telling which one a review is about. */
export interface ReviewVersions {
  /** The version shown: "main", "draft:<id>" or "ref:<git ref>". */
  shown: string;
  /** The model of the version shown. */
  workspace: Workspace;
  /** The IDs of the drafts that are open. */
  draftIds: readonly string[];
  /** The model of the main model ("main") or of an open draft ("draft:<id>"); null when it cannot be read. */
  model: (ref: string) => Workspace | null;
  /** The name an open draft has now. */
  titleOf: (draftId: string) => string;
}

/** The draft a review is about under the name it has now; under the one it had, once it is gone. */
export const draftNow = (draft: DesignReviewOfRow["draft"], { draftIds, titleOf }: Pick<ReviewVersions, "draftIds" | "titleOf">): DesignReviewOfRow["draft"] =>
  draft && draftIds.includes(draft.id) ? { id: draft.id, title: titleOf(draft.id) } : draft;

/** Whether the version shown is the one a review is about. */
export function whereOf(draft: DesignReviewOfRow["draft"], { shown, draftIds }: Pick<ReviewVersions, "shown" | "draftIds">): DesignReviewWhere {
  if (shown === (draft ? `draft:${draft.id}` : "main")) return "here";
  if (!draft) return "main";
  return draftIds.includes(draft.id) ? "draft" : "gone";
}

/** A scope in words: "The whole model", or the element's name; its ID, and `missing`, for one the model does not have. */
export function scopeName(idx: Index | null, scope: ObjectTarget): Pick<DesignReviewSummary, "name" | "missing"> {
  if (scope.type === "project") return { name: "The whole model" };
  const element = scope.type === "element" ? idx?.elements.get(scope.id) : undefined;
  if (element) return { name: element.name || scope.id };
  return { name: scope.id, ...(idx && scope.type === "element" ? { missing: true } : {}) };
}

/** The index of a model, or null when two of its objects share an ID. */
export function indexOrNull(ws: Workspace): Index | null {
  try {
    return buildIndex(ws);
  } catch {
    return null;
  }
}

/** The design reviews among `items`, the newest first. The rows of one are those with its ID; what they share is read from the first. */
export function reviewSummaries(items: readonly ChecklistItem[], versions: ReviewVersions): DesignReviewSummary[] {
  const reviews = new Map<string, ReviewItem[]>();
  for (const i of items) {
    if (!isReviewItem(i)) continue;
    const rows = reviews.get(i.review.id);
    if (rows) rows.push(i);
    else reviews.set(i.review.id, [i]);
  }
  const indexes = new Map<string, Index | null>();
  /** The index of the version a review is about when it is at hand, else of the one shown. */
  const indexFor = (where: DesignReviewWhere, draft: DesignReviewOfRow["draft"]): Index | null => {
    const ref = where === "main" ? "main" : where === "draft" && draft ? `draft:${draft.id}` : versions.shown;
    const known = indexes.get(ref);
    if (known !== undefined) return known;
    const idx = indexOrNull((ref === versions.shown ? null : versions.model(ref)) ?? versions.workspace);
    indexes.set(ref, idx);
    return idx;
  };
  const out: DesignReviewSummary[] = [];
  for (const [id, rows] of reviews) {
    const [first] = rows;
    if (!first) continue;
    const { scope } = first.review;
    const draft = draftNow(first.review.draft, versions);
    const where = whereOf(draft, versions);
    const verdicts: DesignReviewSummary["verdicts"] = { present: 0, possible: 0, "not-found": 0, "cannot-tell": 0 };
    for (const { verdict } of rows) if (isDesignReviewVerdict(verdict)) verdicts[verdict]++;
    out.push({
      id,
      scope,
      ...scopeName(indexFor(where, draft), scope),
      ...(draft ? { draft } : {}),
      where,
      author: first.author,
      at: first.at,
      total: rows.length,
      answered: rows.filter((r) => r.verdict !== undefined).length,
      skipped: rows.filter((r) => r.status === "skipped").length,
      verdicts,
    });
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : 1));
}
