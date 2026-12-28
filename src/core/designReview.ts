/**
 * Design reviews by hand (REC-05, Wave 31): a person goes through a list of problems to look for, in the whole model or in one part
 * of it, and answers each one with a verdict and a note. The rows are items of the checklist (checklist.ts stores them); here is
 * everything about them that needs no store:
 * - `REVIEW_LIST`, dp's own list, and the rows a new review is made of (`listRows`, `noteRow`, `findingRow`, `ruleRow`, `decisionRow`);
 * - what is in the scope of a review (`inScope`), and of what BMO is asked about (`PartsScope`, Wave 11);
 * - what dp says beside a row (`reviewChecker`), from one run of the checks with the settings `reviewRules` gives. dp's word and the
 *   person's verdict stand side by side, and neither changes the other;
 * - the reviews as the checklist lists them (`reviewSummaries`), and which version of the model each is about (`whereOf`);
 * - whether an accepted decision that names a rule is possibly violated (`decisionChecker`, Wave 11).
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
import { boxOf } from "./rules/context.js";
import { elementsOfTarget } from "./targets.js";
import type { Workspace } from "./workspace.js";
import { NOT_FOLLOWED } from "../shared/bmoReview.js";
import { complianceRules } from "../shared/compliance.js";
import { HIDDEN_NOT_CHECKED } from "../shared/hidingWords.js";
import { isRuleId, RULE_IDS, ruleDef, ruleState, type RuleId, type RuleOverride, type RulesSettings } from "../shared/rules.js";
import {
  isDesignReviewVerdict,
  REVIEW_FINDINGS_MAX,
  type ChecklistItem,
  type CommentThread,
  type Decision,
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

/** The row of an accepted decision (Wave 11): the problem is that the design does not follow it. */
export const decisionRow = ({ id, title }: Pick<Decision, "id" | "title">): NewReviewRow => ({ text: rowText(`${NOT_FOLLOWED}${title}`), from: { type: "decision", id } });

/** The elements a decision is about, the ends of its lines included, as far as the model has them. */
export const decisionElements = (ws: Workspace, idx: Index, { affects }: Pick<Decision, "affects">): string[] => [
  ...new Set(affects.flatMap((id) => (idx.elements.has(id) ? [id] : idx.relationships.has(id) ? elementsOfTarget(ws, idx, { type: "relationship", id }) : []))),
];

const evidenceElements = (f: Finding): string[] => f.evidence.flatMap((e) => (e.element === undefined ? [] : [e.element]));

/** The elements a finding names or is about beside its target, those its evidence has no room for included, and the lines of one that is about several. */
export const involvedIn = (i: FindingItem): string[] => [...evidenceElements(i.finding), ...(i.involved ?? [])];

/** The row of a finding: its title as it is now, what it is about, and the elements it names. */
export function findingRow(ws: Workspace, idx: Index, f: Finding): NewReviewRow {
  const row: NewReviewRow = { text: rowText(f.title), from: { type: "finding", id: f.id }, elements: [...new Set([...elementsOfTarget(ws, idx, f.target), ...evidenceElements(f)])] };
  if (f.target.type !== "project") row.target = f.target;
  return row;
}

// ------------------------------------------------------------------ the scope

/**
 * Several parts of the model together (Wave 11): what BMO was asked about (a diagram, selected boxes and lines, what a draft changes),
 * or what a decision is about. A stored review never has such a scope.
 */
export interface PartsScope {
  type: "parts";
  /** Elements with everything inside them. */
  within: readonly string[];
  /** Elements alone: a diagram shows its boxes, not what is inside them. */
  elements: readonly string[];
  /** Lines: what is about one of them, and what names both of its ends. */
  relationships: readonly string[];
  /** The diagram or the flow itself. */
  diagram?: string;
}
/** What dp can be asked about beside a row. */
export type CheckScope = ObjectTarget | PartsScope;

/** `inScope` for many targets: the scope is looked up once. */
export function scopeTest(ws: Workspace, idx: Index, scope: CheckScope): (target: ObjectTarget, involved: readonly string[]) => boolean {
  if (scope.type === "project") return () => true;
  if (scope.type !== "parts") return (target, involved) => [...elementsOfTarget(ws, idx, target), ...involved].some((id) => idx.ancestors(id).includes(scope.id));
  const [within, elements, lines] = [new Set(scope.within), new Set(scope.elements), new Set(scope.relationships)];
  const ends = [...lines].flatMap((id) => idx.relationships.get(id) ?? []);
  return (target, involved) => {
    if (target.type === "relationship" && lines.has(target.id)) return true;
    if (involved.some((id) => lines.has(id))) return true;
    if (target.type === "diagram" && target.id === scope.diagram) return true;
    const named = new Set([...elementsOfTarget(ws, idx, target), ...involved]);
    if (within.size && [...named].some((id) => idx.ancestors(id).some((a) => within.has(a)))) return true;
    // A line that the scope does not have is not in it because one of its ends is; nor is another diagram because of the box it is about.
    if (target.type === "element" && elements.has(target.id)) return true;
    if (target.type !== "relationship" && involved.some((id) => elements.has(id))) return true;
    // Nor is another line between the same two boxes the one that the scope has.
    return target.type !== "relationship" && ends.some((r) => named.has(r.sourceId) && named.has(r.destinationId));
  };
}

/**
 * Whether something about `target` that names the elements `involved` belongs to a review of `scope`: everything does for the
 * project; for an element, what is about it or names it, or something inside it; for several parts, see `PartsScope`.
 */
export const inScope = (ws: Workspace, idx: Index, scope: CheckScope, target: ObjectTarget, involved: readonly string[]): boolean => scopeTest(ws, idx, scope)(target, involved);

/** The elements that have a line to or from the scope or something in it, with what they are in: a finding about one of them could name the scope. */
function besideScope(idx: Index, scope: CheckScope): ReadonlySet<string> {
  const beside = new Set<string>();
  if (scope.type === "project") return beside;
  const ways = (id: string): string[] => (idx.elements.has(id) ? idx.ancestors(id) : []);
  const parts = scope.type === "parts" ? scope : { within: [scope.id], elements: [], relationships: [] };
  const [within, elements, lines] = [new Set(parts.within), new Set(parts.elements), new Set(parts.relationships)];
  for (const r of idx.relationships.values()) {
    const [from, to] = [ways(r.sourceId), ways(r.destinationId)];
    const has = (id: string, way: string[]): boolean => elements.has(id) || way.some((a) => within.has(a));
    if (lines.has(r.id) || has(r.sourceId, from)) for (const id of to) beside.add(id);
    if (lines.has(r.id) || has(r.destinationId, to)) for (const id of from) beside.add(id);
  }
  return beside;
}

/**
 * Rules whose finding is about each element it names, though it stands on one: the boxes of a loop, who writes the same data or shares
 * a database, who can read sensitive data and what they go through, who writes what nobody reads.
 */
const OF_ALL_NAMED: ReadonlySet<string> = new Set<RuleId>(["structure/cycle", "runtime/event-loop", "data/shared-database", "data/several-writers", "data/sensitive-readers", "runtime/unread-topic"]);

/**
 * Whether a finding that belongs to a review of `scope` is about an element outside it, and only names one that is in it: "9 boxes
 * depend on X", in a review of one of the nine. It is told, but it is no word on the scope itself. What the scope is in is not
 * outside of it, and neither are the ends of its lines.
 */
export function outsideTest(idx: Index, scope: CheckScope): (f: Pick<Finding, "rule" | "target">) => boolean {
  if (scope.type === "project") return () => false;
  const parts = scope.type === "parts" ? scope : { within: [scope.id], elements: [], relationships: [] };
  const ends = parts.relationships.flatMap((id) => idx.relationships.get(id) ?? []).flatMap((r) => [r.sourceId, r.destinationId]);
  const here = new Set([...parts.within, ...parts.elements, ...ends].filter((id) => idx.elements.has(id)));
  const around = new Set([...here].flatMap((id) => idx.ancestors(id)));
  return ({ rule, target: t }) => t.type === "element" && idx.elements.has(t.id) && !OF_ALL_NAMED.has(rule) && !around.has(t.id) && !idx.ancestors(t.id).some((id) => here.has(id));
}

/** What a decision is about, as far as the model still has it. */
export interface DecisionPart {
  /** Null: it named something, and all of it is gone. A decision that names nothing is about the whole model. */
  scope: CheckScope | null;
  /** What is gone, in words. */
  reasons: readonly string[];
}

/** `inPart`: for a person who sees a part of the project; what is gone is not named, as it can have been a hidden thing (see `ReviewRun`). */
export function decisionPart(idx: Index, { affects }: Pick<Decision, "affects">, inPart = false): DecisionPart {
  if (!affects.length) return { scope: { type: "project" }, reasons: [] };
  const [within, relationships] = [affects.filter((id) => idx.elements.has(id)), affects.filter((id) => idx.relationships.has(id))];
  const gone = affects.filter((id) => !idx.elements.has(id) && !idx.relationships.has(id)).map((id) => `"${id}"`);
  return {
    scope: within.length + relationships.length ? { type: "parts", within, elements: [], relationships } : null,
    reasons: gone.length && !inPart ? [`The decision is also about ${some(gone)}, which ${gone.length === 1 ? "is" : "are"} not in the model any more.`] : [],
  };
}

/**
 * Whether a review of `scope` can ask about a decision: it is about the scope, something in it or something it is in, or it names
 * nothing and so is about the whole model. A review of the whole model can ask about each.
 */
export function decisionInScope(ws: Workspace, idx: Index, scope: ObjectTarget, { affects }: Pick<Decision, "affects">): boolean {
  if (scope.type === "project" || !affects.length) return true;
  const around = new Set(idx.elements.has(scope.id) ? idx.ancestors(scope.id) : []);
  const isIn = scopeTest(ws, idx, scope);
  return affects.some((id) => around.has(id) || (idx.elements.has(id) ? isIn({ type: "element", id }, []) : idx.relationships.has(id) && isIn({ type: "relationship", id }, [])));
}

/** Rules that follow the lines from a person to the data: a finding names one way for each of the first people, and the scope can be on another. */
const ON_THE_WAY: ReadonlySet<string> = new Set<RuleId>(["data/sensitive-delete", "data/sensitive-readers"]);

/** Rules whose finding stands on the first of the lines between two boxes, and is about all of them. */
const OF_A_PAIR: ReadonlySet<string> = new Set<RuleId>(["runtime/chatty-pair"]);

/** Whether `scope` has a line between the two boxes that the line `id` goes between, in either direction. */
function hasLineOfPair(idx: Index, scope: CheckScope, id: string): boolean {
  const pairOf = (line: string): string | null => {
    const r = idx.relationships.get(line);
    const [a, b] = r ? [boxOf(idx, r.sourceId), boxOf(idx, r.destinationId)] : [null, null];
    return a === null || b === null ? null : JSON.stringify([a, b].sort());
  };
  const pair = pairOf(id);
  return pair !== null && scope.type === "parts" && scope.relationships.some((line) => pairOf(line) === pair);
}

/** Why dp cannot say what is in `scope`; null when it can. */
function scopeProblem(idx: Index | null, scope: CheckScope): string | null {
  if (!idx) return SHARED_ID;
  if (scope.type === "project" || scope.type === "parts") return null;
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

/** What a row needs of a decision. */
export type ReviewDecision = Pick<Decision, "id" | "title" | "affects" | "compliance">;

/** The rules behind a row: that of the problem, of the finding or the rule itself, and those a note or a decision names; none when dp has no check. */
export function rulesOfRow(from: DesignReviewOfRow["from"], noteOf: (slug: string) => ReviewNote | undefined, decisionOf: (id: string) => ReviewDecision | undefined = () => undefined): RuleId[] {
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
      case "decision":
        return complianceRules(decisionOf(from.id)?.compliance ?? "");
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
  /**
   * The run is one for a person who sees a part of the project (Wave 19), and the workspace is that part. A finding or an object that is
   * not there can be a hidden one, so dp then says neither that it is gone nor what it was called.
   */
  inPart?: boolean;
}

const NAMED = 3;

/** The first few names, and how many more there are. */
const some = (names: readonly string[]): string => `${names.slice(0, NAMED).join(", ")}${names.length > NAMED ? ` and ${names.length - NAMED} more` : ""}`;

const nothingChecked = (state: DesignReviewCheck["state"], rules: DesignReviewCheck["rules"], reasons: string[] = []): DesignReviewCheck => ({ state, findings: [], more: 0, reasons, rules });

/** What is known in a scope. */
interface Seen {
  here: readonly FindingItem[];
  /** Findings that could be about the scope as well, for all dp can tell. */
  unsure: readonly Pick<Finding, "rule" | "target">[];
}

/** Of what is `seen`, what is in `scope` too. */
function narrowed(ws: Workspace, idx: Index, { here, unsure }: Seen, scope: CheckScope): Seen {
  if (scope.type === "project") return { here, unsure };
  const isIn = scopeTest(ws, idx, scope);
  const inside: FindingItem[] = [];
  const onTheWay: Finding[] = [];
  for (const i of here) {
    const { target, rule } = i.finding;
    const involved = involvedIn(i);
    // What is said of the whole project and names nothing ("There is no person in the model yet.") is so for every part of it.
    if (isIn(target, involved) || (target.type === "project" && !involved.length)) inside.push(i);
    else if (ON_THE_WAY.has(rule)) onTheWay.push(i.finding);
  }
  // Nothing says which elements a skipped finding would name: one about an element can name what has a line to it or from it.
  const beside = besideScope(idx, scope);
  const maybe = ({ rule, target: t }: Pick<Finding, "rule" | "target">): boolean =>
    t.type === "project" || ON_THE_WAY.has(rule) || isIn(t, []) || (t.type === "element" && beside.has(t.id)) || (OF_A_PAIR.has(rule) && hasLineOfPair(idx, scope, t.id));
  return { here: inside, unsure: [...onTheWay, ...unsure.filter(maybe)] };
}

/** What dp says about a row: from where its text comes from and the rules behind it. `part`: of a decision, what it is about (`decisionPart`); only what is in both counts. */
export type RowChecker = (from: DesignReviewOfRow["from"], needed: readonly RuleId[], part?: DecisionPart) => DesignReviewCheck;

/** What dp says about the rows of a review of `scope`. */
export function reviewChecker({ workspace: ws, index: idx, run, own, inPart = false }: ReviewRun, scope: CheckScope): RowChecker {
  const ordered = inPageOrder(run, { workspace: ws, index: idx });
  const problem = scopeProblem(idx, scope);
  const about = (t: ObjectTarget): string => (idx ? targetText(ws, idx, t) : t.type === "project" ? "the project" : `"${t.id}"`);
  /** Worked out once for the whole review. */
  const seen: Seen = idx && !problem ? narrowed(ws, idx, { here: ordered, unsure: run.skipped }, scope) : { here: [], unsure: [] };
  const isOutside = idx && !problem ? outsideTest(idx, scope) : () => false;
  /** What is about the scope itself comes before what only names something in it. */
  const nearFirst = (list: readonly Finding[]): Finding[] => [...list.filter((f) => !isOutside(f)), ...list.filter(isOutside)];

  const reasonsFor = (rules: ReadonlySet<string>): string[] => [...new Set(run.notChecked.flatMap((n) => (n.rules.some((r) => rules.has(r)) ? [n.reason] : [])))];

  /** The row of one finding: it is looked for in the whole model, wherever it moved. */
  const oneFinding = (id: string, active: ReadonlySet<string>, rules: DesignReviewCheck["rules"]): DesignReviewCheck => {
    const finding = ordered.find((i) => i.finding.id === id)?.finding;
    const reasons = reasonsFor(active);
    if (finding) return { state: finding.acknowledged ? "acknowledged" : "found", findings: [finding], more: 0, reasons, rules };
    const skipped = run.skipped.find((s) => s.id === id);
    if (skipped) return nothingChecked("not-checked", rules, [`dp could not tell whether this is still so for ${about(skipped.target)}.`, ...reasons]);
    if (inPart) return nothingChecked("not-checked", rules, reasons.length ? reasons : [HIDDEN_NOT_CHECKED]);
    return nothingChecked(reasons.length ? "not-checked" : "gone", rules, reasons);
  };

  return (from, needed, part) => {
    if (!needed.length) return nothingChecked("none", []);
    const rules = needed.map((id) => ({ id, state: reviewRuleState(own, id) }));
    const off = rules.filter((r) => r.state === "switched-off").map((r) => r.id);
    if (off.length === rules.length) return nothingChecked("switched-off", rules);
    const active: ReadonlySet<string> = new Set(needed.filter((r) => !off.includes(r)));
    if (from.type === "finding") return oneFinding(from.id, active, rules);
    if (problem) return nothingChecked("not-checked", rules, [problem]);
    if (part && !part.scope) return nothingChecked("not-checked", rules, ["Everything this decision is about is gone from the model, so there is nothing to check."]);

    const { here, unsure } = idx && part?.scope ? narrowed(ws, idx, seen, part.scope) : seen;
    const found = here.map((i) => i.finding).filter((f) => active.has(f.rule));
    const open = found.filter((f) => !f.acknowledged);
    const skipped = [...new Set(unsure.filter((s) => active.has(s.rule)).map((s) => about(s.target)))];
    const reasons = [
      ...(skipped.length ? [`dp could not tell for ${some(skipped)}.`] : []),
      ...reasonsFor(active),
      ...(part?.reasons ?? []),
      ...(off.length ? [`Switched off in this project, so not checked: ${off.map((r) => `"${ruleDef(r).title}"`).join(", ")}.`] : []),
    ];
    const state = open.length ? "found" : found.length ? "acknowledged" : reasons.length ? "not-checked" : "clear";
    const all = [...nearFirst(open), ...nearFirst(found.filter((f) => f.acknowledged))];
    const findings = all.slice(0, REVIEW_FINDINGS_MAX);
    const outside = findings.filter(isOutside).map((f) => f.id);
    return { state, findings, ...(outside.length ? { outside } : {}), more: all.length - findings.length, reasons, rules };
  };
}

/**
 * What dp's checks say about the decisions that name a rule in their Compliance section (REC-04): `found` is "possibly violated".
 * `r` must come from a run with the rules they name (`reviewRules` over `complianceRules`).
 */
export function decisionChecker(r: ReviewRun, scope: CheckScope = { type: "project" }): (d: ReviewDecision) => DesignReviewCheck {
  const check = reviewChecker(r, scope);
  return (d) => check({ type: "decision", id: d.id }, complianceRules(d.compliance), r.index ? decisionPart(r.index, d, r.inPart) : undefined);
}

/** What the row of a decision needs of it. */
export type RowDecision = ReviewDecision & Pick<Decision, "status" | "error">;

/** Why a decision is not one the design can be held against; null when it is. */
export function notInForce({ status, error }: Pick<Decision, "status" | "error">): string | null {
  if (error !== undefined) return "The file of this decision cannot be read, so dp does not know what it says.";
  return status === "accepted" ? null : `This decision is not accepted (its status is "${status}"), so it is not in force and dp does not check the design against it.`;
}

/**
 * What dp says beside the row of a decision (Wave 11). One that is gone has nothing to check, like a note that is gone; one that is
 * no longer in force is not checked, and dp says why. `r`: the run behind `check`.
 */
export function decisionRowCheck(
  check: RowChecker,
  r: Pick<ReviewRun, "index" | "inPart">,
  from: DesignReviewOfRow["from"],
  needed: readonly RuleId[],
  decision: RowDecision | undefined,
): DesignReviewCheck {
  if (!decision) return check(from, []);
  const why = notInForce(decision);
  if (why !== null) return nothingChecked("not-checked", [], [why]);
  return check(from, needed, r.index ? decisionPart(r.index, decision, r.inPart) : undefined);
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
  decisionOf: (id: string) => RowDecision | undefined;
  /** The items made with "Follow up", by the row they come from. */
  followUps: ReadonlyMap<string, ChecklistItem[]>;
}

/** Most characters of a Compliance section that a row shows. */
const LOOK_MAX = 300;
/** The mark of a list item or a heading at the start of a line. */
const LINE_MARK = /^\s*(?:[-*+]|\d+\.|#{1,6})\s+/;

/** The first two sentences of a Compliance section, on one line; "" for none. */
function firstSentences(text: string): string {
  const line = text
    .split("\n")
    .map((l) => l.replace(LINE_MARK, "").trim())
    .filter(Boolean)
    .join(" ");
  const two = line
    .split(/(?<=[.!?])\s+/)
    .slice(0, 2)
    .join(" ");
  return two.length > LOOK_MAX
    ? `${two
        .slice(0, LOOK_MAX - 1)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd()}…`
    : two;
}

/** What a person looks for beside the row of a decision. */
function decisionLook(d: RowDecision): string {
  if (d.error !== undefined) return "The file of this decision cannot be read. Open it and repair it, or skip this row.";
  if (d.status !== "accepted") return `This decision is not accepted any more (its status is "${d.status}"), so it is no longer in force. Skip the row if it does not apply.`;
  const says = firstSentences(d.compliance);
  return says ? `The decision says how to check it: ${says}` : "Read the decision, and look whether the design still does what it says.";
}

/** Where the text of a row comes from, in words, and what to look for. */
function origin(from: DesignReviewOfRow["from"], { noteOf, decisionOf }: RowFacts): Pick<DesignReviewRow, "source" | "look" | "note" | "decision"> {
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
    case "decision": {
      const d = decisionOf(from.id);
      return d ? { source: d.title, look: decisionLook(d), decision: { id: d.id, title: d.title, accepted: !d.error && d.status === "accepted" } } : { source: null, look: "" };
    }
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
