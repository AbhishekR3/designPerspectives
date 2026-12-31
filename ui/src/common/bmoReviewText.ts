/**
 * BMO's reviews (Wave 11, COD-18) in words, counts and requests: what a row of an answer says, what a review asks about, what goes on
 * the checklist or into a comment, and which answers stand beside a row of a started review. Pure.
 */

import { BMO_SUGGESTED, bmoVerdictLabel, dpTitle, entryKey, namesProblem } from "../../../src/shared/bmoReview.js";
import { FROM_SYSTEM, isStars, neededFor } from "../../../src/shared/characteristics.js";
import {
  ANSWER_MAX,
  BMO_REVIEW_LIMITS,
  type BmoCitedAnswer,
  type BmoRatingRow,
  type BmoReviewRow,
  type ElementSummary,
  type BmoReviewScope,
  type BmoReviewVerdict,
  type BmoStatement,
  type DecisionStatus,
  type DesignReviewCheck,
  type DesignReviewRow,
  type DiagramInfo,
} from "../../../src/shared/types.js";
import { plural } from "./plural.js";
import { dpText, FOLLOW_UP_MAX, rowState, scopeGroups } from "./reviewText.js";

// ------------------------------------------------------------------ one row in words

/** What stands for the verdict: BMO's word, or why there is none. */
export const verdictWords = (row: Pick<BmoReviewRow, "verdict">): string => (row.verdict === null ? "No answer" : bmoVerdictLabel(row.verdict));

/** Why a verdict may not be used, when it says more than "No answer" already does. */
export const problemWords = (row: Pick<BmoReviewRow, "verdict" | "ok" | "problem">): string | null => (row.ok || row.verdict === null ? null : (row.problem ?? "dP cannot use it."));

/** Findings named beside a row; the rest are counted. */
const DP_TITLES = 3;

/** dp's own word about the same thing, the titles of what it found, and why it could not look at everything. */
export function dpOwn(dp: DesignReviewCheck): { text: string; titles: string[]; reasons: string[] } {
  if (dp.state === "none") return { text: "dP has no check for this.", titles: [], reasons: [] };
  const titles = dp.findings.slice(0, DP_TITLES).map((f) => dpTitle(dp, f));
  const rest = dp.findings.length - titles.length + dp.more;
  return { text: `dP's own check: ${dpText(dp)}`, titles: rest > 0 ? [...titles, `and ${rest} more`] : titles, reasons: dp.reasons };
}

/** "3 present or possible, 5 not found, 2 can't tell, 1 no answer". */
export function countsText(rows: readonly Pick<BmoReviewRow, "verdict" | "ok">[]): string {
  const count = (test: (v: BmoReviewVerdict) => boolean) => rows.filter((r) => r.ok && r.verdict !== null && test(r.verdict)).length;
  const holds = count((v) => v === "holds");
  return (
    [
      [count((v) => v === "present" || v === "possible"), "present or possible"],
      [count((v) => v === "possibly-violated"), "possibly violated"],
      [count((v) => v === "not-found"), "not found"],
      [holds, holds === 1 ? "holds" : "hold"],
      [count((v) => v === "cannot-tell"), "can't tell"],
      [rows.filter((r) => !r.ok && r.verdict !== null).length, "without a citation dP could check"],
      [rows.filter((r) => r.verdict === null).length, "no answer"],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, what]) => `${n} ${what}`)
    .join(", ");
}

/** The statements of a row that dp did not hold back, in the order BMO gave them. */
export const reasonsOf = (row: Pick<BmoReviewRow, "statements">, answer: Pick<BmoCitedAnswer, "shown">): BmoStatement[] =>
  row.statements.flatMap((i) => answer.shown.filter((s) => s.index === i && s.text.trim()));

/** What BMO would do, or why it suggests a status; undefined when it says nothing or dp holds it back. */
export const remedyOf = (row: Pick<BmoReviewRow, "remedy">, answer: Pick<BmoCitedAnswer, "shown">): BmoStatement | undefined =>
  row.remedy === undefined ? undefined : answer.shown.find((s) => s.index === row.remedy && s.text.trim());

export const suggestionText = (status: NonNullable<BmoReviewRow["status"]>): string => `BMO suggests: ${status}?`;

/** A row that names a problem BMO could show: it can go on the checklist or into a comment. */
export const canKeep = (row: Pick<BmoReviewRow, "ok" | "verdict">): boolean => row.ok && row.verdict !== null && namesProblem(row.verdict);

/** Cut to a length, without cutting a character of two halves. */
const cut = (s: string, max: number): string => (s.length > max ? s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "") : s);
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

const remedyText = (row: BmoReviewRow, answer: Pick<BmoCitedAnswer, "shown">): string => {
  const r = remedyOf(row, answer)?.text ?? "";
  if (!r) return row.status ? suggestionText(row.status) : "";
  return row.status ? `${suggestionText(row.status)} ${r}` : `What BMO would do: ${r}`;
};

/** The text of a task made from a row: one line of the checklist. */
export function taskText(row: BmoReviewRow, answer: Pick<BmoCitedAnswer, "shown">): string {
  const remedy = remedyText(row, answer);
  return cut(oneLine(remedy ? `${row.text.trimEnd()}${/[.!?]\s*$/.test(row.text) ? "" : "."} ${remedy}` : row.text), FOLLOW_UP_MAX);
}

/** The text of a comment made from a row. */
export const commentText = (row: BmoReviewRow, answer: Pick<BmoCitedAnswer, "shown">): string => [`${BMO_SUGGESTED}${row.text}`, remedyText(row, answer)].filter(Boolean).join("\n\n");

/** The note "Use this answer" starts with: BMO's reasons as plain text, after the part's name when the review is of the whole model. */
export function noteFromBmo(row: BmoReviewRow, answer: Pick<BmoCitedAnswer, "shown">, part: string | null): string {
  const reasons = reasonsOf(row, answer)
    .map((s) => oneLine(s.text))
    .join(" ");
  return cut(part === null || !reasons ? reasons : `${part}: ${reasons}`, ANSWER_MAX);
}

/** Where a comment made from a row goes: the part that was asked about, else the first thing the reasons cite, else the landscape. */
export function commentTargetOf(
  scope: BmoReviewScope,
  row: BmoReviewRow,
  answer: Pick<BmoCitedAnswer, "shown">,
  isElement: (id: string) => boolean,
  isLine: (id: string) => boolean,
): { type: "element" | "relationship" | "diagram"; id: string } {
  if (scope.type === "element" && scope.id && isElement(scope.id)) return { type: "element", id: scope.id };
  if (scope.type === "diagram" && scope.id) return { type: "diagram", id: scope.id };
  for (const s of reasonsOf(row, answer))
    for (const c of s.cites) {
      if (!c.ok || c.target?.to !== "object") continue;
      if (isElement(c.target.id)) return { type: "element", id: c.target.id };
      if (isLine(c.target.id)) return { type: "relationship", id: c.target.id };
    }
  return { type: "diagram", id: "landscape" };
}

// ------------------------------------------------------------------ accepting proposed stars

/** The stars of one characteristic of a part as they count: its own, and for a container without needed stars those of its system. */
export interface Stars {
  rating?: number;
  target?: number;
  /** `target` is the system's. */
  inherited: boolean;
}

export function starsOf(element: Pick<ElementSummary, "kind" | "characteristics">, system: Pick<ElementSummary, "characteristics"> | undefined, name: string): Stars {
  const own = element.characteristics.find((r) => r.name === name);
  const needed = neededFor(name, element.characteristics, element.kind === "container" ? (system?.characteristics ?? null) : null);
  return { ...(isStars(own?.rating) ? { rating: own.rating } : {}), ...(needed ? { target: needed.target } : {}), inherited: needed?.inherited ?? false };
}

/** "Current: 2.5 → BMO proposes 3". `now` other than at the time of the answer reads "now 3". */
export function starsLine(label: "Current" | "Needed", before: number | undefined, now: number | undefined, proposed: number | null, inherited = false): string {
  const value = now === undefined ? "not set" : `${now}${inherited ? ` (${FROM_SYSTEM})` : ""}`;
  const was = before === now ? value : `now ${value}`;
  return proposed === null ? `${label}: ${was}. BMO proposes none.` : `${label}: ${was} → BMO proposes ${proposed}`;
}

/** What "Accept" saves: the ticked proposals that are not already what counts for the part. */
export function ratingPatch(row: Pick<BmoRatingRow, "current" | "needed">, take: { current: boolean; needed: boolean }, now: Stars): { rating?: number; target?: number } {
  return {
    ...(take.current && row.current !== null && row.current !== now.rating ? { rating: row.current } : {}),
    ...(take.needed && row.needed !== null && row.needed !== now.target ? { target: row.needed } : {}),
  };
}

// ------------------------------------------------------------------ asking from the form

/** A part of the design only BMO can be asked about, besides a component (which the address names). */
export type BmoPick = "diagram" | "refs" | "changes";

/** What the form starts with when a way in chose something for it. */
export interface ReviewPreset {
  /** Tick these decisions and nothing else. */
  decisions?: readonly string[];
}

export const askProblemsLabel = (n: number): string => `Ask BMO about ${plural(n, "problem")}`;
export const askDecisionsLabel = (n: number): string => `Ask BMO about ${plural(n, "decision")}`;

export const NO_WHOLE_MODEL = "BMO looks at one part at a time: choose a system, a container or the diagram.";
export const TOO_MANY = `BMO answers at most ${BMO_REVIEW_LIMITS.asked} at a time: take some ticks away.`;
export const TOO_MANY_PARTS = `BMO looks at up to ${BMO_REVIEW_LIMITS.refs} selected boxes and lines at a time: select fewer on the diagram.`;
export const NOTHING_TO_ASK = "Choose problems from the list, reference notes or decisions.";
export const NOT_ASKED = "Findings and rules are dP's own checks, so BMO is not asked about them.";
export const ONLY_BMO_SCOPE = "A review on the checklist is about the whole model, a software system or a container.";

/** Why a button that asks BMO waits; null when it may be pressed. `refs`: how many boxes and lines are selected, when they are the part. */
export const askBlocked = (hasScope: boolean, n: number, refs = 0): string | null =>
  n === 0 ? NOTHING_TO_ASK : !hasScope ? NO_WHOLE_MODEL : refs > BMO_REVIEW_LIMITS.refs ? TOO_MANY_PARTS : n > BMO_REVIEW_LIMITS.asked ? TOO_MANY : null;

/** The selected boxes or lines in words, for the list of scopes. */
export function selectionLabel(ids: readonly string[], isElement: (id: string) => boolean): string {
  const boxes = ids.filter(isElement).length;
  const lines = ids.length - boxes;
  if (ids.length === 1) return `The selected ${boxes ? "box" : "line"}`;
  if (!boxes || !lines) return boxes ? `The ${boxes} selected boxes` : `The ${lines} selected lines`;
  return `What is selected: ${plural(boxes, "box", "boxes")} and ${plural(lines, "line")}`;
}

// ------------------------------------------------------------------ leaving an answer that nothing keeps

/** Said with the question about typed text, when the answer goes too. */
export const ANSWER_GOES = "BMO's answer is not saved anywhere, and it is gone too.";

/** Asked before a chip closes the window over an answer that nothing keeps (a started review keeps its answers). `to`: where the chip goes. */
export const leaveQuestion = (to: string) => ({
  title: "Leave BMO's answer?",
  message: `BMO's answer is not saved anywhere: it is gone when you go to ${to}. Copy it first to keep it.`,
  confirmLabel: "Go",
  cancelLabel: "Stay",
});

// ------------------------------------------------------------------ asking from a started review

/** A part of the design as the answers of a review keep it. */
export type AskedPart = Pick<BmoReviewScope, "type" | "id">;
export const partKey = ({ type, id }: AskedPart): string => `${type}:${id ?? ""}`;

/** A part BMO can look at for the rows of a review of the whole model. */
export interface AskPart {
  type: "element" | "diagram";
  id: string;
  name: string;
}

/** The diagrams that draw the design itself; the code of an element and the inside of a line are asked about with their element. */
const DRAWS_DESIGN: ReadonlySet<DiagramInfo["level"]> = new Set<DiagramInfo["level"]>(["landscape", "context", "container", "component"]);

/** The parts to choose from: the systems, the containers of each, and the diagrams that have something on them. */
export function askGroups(
  elements: readonly Pick<ElementSummary, "id" | "name" | "kind" | "parentId">[],
  diagrams: readonly Pick<DiagramInfo, "key" | "level" | "scope" | "title">[],
): { label: string; options: AskPart[] }[] {
  const parents = new Set(elements.map((e) => e.parentId));
  const drawn = diagrams.filter((d) => DRAWS_DESIGN.has(d.level) && (d.level === "landscape" || d.level === "context" || parents.has(d.scope)));
  return [
    ...scopeGroups(elements).map((g) => ({ label: g.label, options: g.options.map((o): AskPart => ({ type: "element", ...o })) })),
    { label: "Diagrams", options: drawn.map((d): AskPart => ({ type: "diagram", id: d.key, name: d.title })) },
  ].filter((g) => g.options.length);
}

/** Which parts of the whole model were asked about, in counts. The systems and containers are the whole; a diagram shows some of them again. */
export const askedText = (asked: number, notAsked: number): string => `Asked: ${plural(asked, "part")}. Not asked: ${plural(notAsked, "system or container", "systems and containers")}.`;

export type AskKind = "problems" | "decisions";

/** Whether BMO can be asked about a row: dp's own list, a reference note that is there, an accepted decision that is there. */
export function askKind(
  row: Pick<DesignReviewRow, "source" | "decision"> & { item: Pick<DesignReviewRow["item"], "review"> },
  statusOf: (decision: string) => DecisionStatus | undefined,
): AskKind | null {
  const type = row.item.review?.from.type;
  if (type === "list") return "problems";
  if (type === "note") return row.source === null ? null : "problems";
  return type === "decision" && row.decision && statusOf(row.decision.id) === "accepted" ? "decisions" : null;
}

export interface ReviewAsk {
  /** What the request asks about: at most `BMO_REVIEW_LIMITS.asked`. */
  ids: string[];
  /** How many of them BMO has not answered for this part; `ids` are the first of these. */
  unanswered: number;
  /** All rows of this kind BMO can be asked about. */
  total: number;
  /** Rows marked "Does not apply", which are left out. */
  skipped: number;
}

/** What "Ask BMO about these rows" asks for one part: the first rows BMO has not answered for it, else the first rows again. */
export function reviewAsk(rows: readonly DesignReviewRow[], kind: AskKind, answered: ReadonlySet<string>, statusOf: (decision: string) => DecisionStatus | undefined): ReviewAsk {
  const mine = rows.filter((r) => askKind(r, statusOf) === kind);
  const open = mine.filter((r) => rowState(r.item) !== "skipped");
  const id = (r: DesignReviewRow) => entryKey(fromOf(r));
  const left = open.filter((r) => !answered.has(id(r)));
  return { ids: (left.length ? left : open).slice(0, BMO_REVIEW_LIMITS.asked).map(id), unanswered: left.length, total: open.length, skipped: mine.length - open.length };
}

export function reviewAskText(a: ReviewAsk): string {
  if (!a.total) return "Every one of these rows is marked “Does not apply”.";
  if (!a.unanswered)
    return `BMO has answered ${a.total === 1 ? "it" : "all of them"} for this part. Asking again asks about ${a.ids.length === a.total ? "the same" : `the first ${a.ids.length}`} once more.`;
  return a.unanswered > a.ids.length
    ? `Asks about the first ${a.ids.length} of ${a.unanswered} that BMO has not answered for this part. Ask again for the rest.`
    : `Asks about ${plural(a.ids.length, "row")} that BMO has not answered for this part.`;
}

/** A row of a started review as BMO's rows name it. */
export const fromOf = (row: Pick<DesignReviewRow, "item">): BmoReviewRow["from"] => ({
  type: (row.item.review?.from.type ?? "list") as BmoReviewRow["from"]["type"],
  id: row.item.review?.from.id ?? "",
});

// ------------------------------------------------------------------ the answers a started review holds

/** BMO's word about one row for one part, kept until the page is reloaded. */
export interface KeptAnswer {
  /** The project's ID in a hub; null for a server of one project. A copy of a project has the same review IDs. */
  project: string | null;
  review: string;
  /** The version it was asked in (`state.model.ref`), and the model as it was then (`state.version`). */
  ref: string;
  version: string;
  part: BmoReviewScope;
  row: BmoReviewRow;
  answer: BmoCitedAnswer;
}

const sameAnswer = (a: KeptAnswer, b: KeptAnswer): boolean =>
  a.project === b.project && a.review === b.review && a.ref === b.ref && partKey(a.part) === partKey(b.part) && entryKey(a.row.from) === entryKey(b.row.from);

/** The answers with the new ones in: the latest per row and part. A row BMO said nothing about keeps what was said of it before. */
export function keepAnswers(before: readonly KeptAnswer[], made: readonly KeptAnswer[]): KeptAnswer[] {
  const news = made.filter((m) => m.row.verdict !== null || !before.some((b) => sameAnswer(b, m)));
  return [...before.filter((b) => !news.some((m) => sameAnswer(b, m))), ...news];
}
