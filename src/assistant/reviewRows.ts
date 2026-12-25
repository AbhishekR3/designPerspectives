/**
 * From BMO's answer to the rows a person reads (Wave 11, COD-18): one row for each problem or decision that was asked about, and one
 * for each characteristic BMO proposes stars for. Pure: the answer as read (`reviewAnswer.ts`), its statements as dp checked them
 * (`verifyAnswer`), and what was asked, with dp's own word about it from the time the prompt was made.
 *
 * - A row is `ok` when its verdict may be used. A verdict that says something is wrong, and stars, need a reason with at least one cite
 *   that holds; a statement dp holds back is no reason, and the text of a decision is no proof that it is not followed. "Not found", "Holds" and "Can't tell" stand as BMO's word: that something is
 *   absent has nothing to point at.
 * - What was asked and not answered is a row without a verdict. What was answered and not asked, or answered twice, is left out and
 *   said in `ignored`, on one line and cut: it is text BMO wrote, and the page shows it as text.
 * - dp's word is beside BMO's in every row, and neither changes the other.
 */

import { decisionId } from "./citations.js";
import type { RatingsAnswer, ReviewAnswer, ReviewResult } from "./reviewAnswer.js";
import { joinLines, terminalLine } from "../core/util.js";
import { bmoVerdictLabel, disagreement, entryKey, namesProblem } from "../shared/bmoReview.js";
import { nameFinder, STARS_MAX, STARS_MIN, STARS_STEP } from "../shared/characteristics.js";
import type { BmoCitedAnswer, BmoRatingRow, BmoRatings, BmoReview, BmoReviewRow, BmoReviewScope, DesignReviewCheck } from "../shared/types.js";

/** One problem or decision of a request. */
export interface AskedEntry {
  from: BmoReviewRow["from"];
  /** What the prompt calls it, and `title` beside that. */
  key: string;
  text: string;
  title: string;
  dp: DesignReviewCheck;
}

export const NO_ANSWER = "No answer.";
export const NO_CITATION = "No citation dp could check.";
export const ONLY_DECISIONS = "It cites only decisions, and nothing of the design that goes against this one.";
export const NO_STARS = "BMO proposes no stars.";
export const OFF_SCALE = `is not on the scale: ${STARS_MIN} to ${STARS_MAX} stars in steps of ${STARS_STEP}.`;

const IGNORED_MAX = 100;
const clipped = (s: string): string => {
  const t = terminalLine(s).replace(/\s+/g, " ").trim();
  const chars = [...t];
  return chars.length > IGNORED_MAX
    ? `${chars
        .slice(0, IGNORED_MAX - 1)
        .join("")
        .trimEnd()}…`
    : t;
};
const quoted = (s: string): string => `"${clipped(s)}"`;

/**
 * Which of the things asked about BMO means: its key as the prompt writes it or as a request does, or, where only one can be meant,
 * that key without its first part, the title, or the row's text; a heading or a bold text copied with its marks counts too. Undefined: none, or more
 * than one.
 */
function finder(asked: readonly AskedEntry[]): (written: string) => AskedEntry | undefined {
  // Null: more than one is called that.
  const names = new Map<string, AskedEntry | null>();
  const add = (name: string, e: AskedEntry) => {
    const k = name.trim().toLowerCase();
    const had = names.get(k);
    if (k) names.set(k, had === undefined || had === e ? e : null);
  };
  for (const e of asked) for (const n of [e.from.id, e.title, e.text]) add(n, e);
  const keys = new Map(asked.flatMap((e) => [entryKey(e.from), e.key].map((k) => [k.toLowerCase(), e] as const)));
  return (written) => {
    const w = written
      .trim()
      .replace(/^#{1,6}\s+/, "")
      .replace(/^["'`*]{1,2}|["'`*]{1,2}$/g, "")
      .toLowerCase();
    // What more than one of them is called is not taken for the one that its first word names.
    if (names.get(w) === null && !keys.has(w)) return undefined;
    const first = w.split(/\s/, 1)[0] ?? "";
    for (const c of [w, first, first.replace(/[:.,]$/, "")]) {
      const hit = keys.get(c) ?? names.get(c);
      if (hit) return hit;
    }
    const number = decisionId(w.split(":", 1)[0] ?? "");
    return number === null ? undefined : asked.find((e) => e.from.type === "decision" && e.from.id === number);
  };
}

/** Whether one of these statements is shown and has a cite that holds. `ofDesign`: of something else than a decision. */
const provenBy = (checked: BmoCitedAnswer, indexes: readonly number[], ofDesign = false): boolean =>
  checked.shown.some((s) => indexes.includes(s.index) && s.cites.some((c) => c.ok && !(ofDesign && c.target?.to === "decision")));

export function reviewRows(a: Pick<ReviewAnswer, "results">, checked: BmoCitedAnswer, asked: readonly AskedEntry[], scope: BmoReviewScope): BmoReview {
  const find = finder(asked);
  const given = new Map<AskedEntry, ReviewResult>();
  const ignored: string[] = [];
  for (const r of a.results) {
    const e = find(r.entry);
    if (!e) ignored.push(`${quoted(r.entry)} was not asked about.`);
    else if (given.has(e)) ignored.push(`A second answer about "${clipped(e.text)}": ${bmoVerdictLabel(r.verdict)}.`);
    else given.set(e, r);
  }
  const heldBack = new Set(checked.heldBack.map((s) => s.index));
  const rows = asked.map((e): BmoReviewRow => {
    const { from, text, dp } = e;
    const r = given.get(e);
    if (!r) return { from, text, verdict: null, statements: [], ok: false, problem: NO_ANSWER, dp };
    // A decision does not show that the design goes against one. What a draft removes has nothing else to cite, so there it counts.
    const ofDesign = from.type === "decision" && scope.type !== "changes";
    const problem = !namesProblem(r.verdict) || provenBy(checked, r.reasons, ofDesign) ? null : provenBy(checked, r.reasons) ? ONLY_DECISIONS : NO_CITATION;
    const remedy = r.remedy ?? r.suggestion?.reason;
    const apart = disagreement(dp.state, r.verdict);
    return {
      from,
      text,
      verdict: r.verdict,
      statements: r.reasons,
      ...(remedy === undefined ? {} : { remedy }),
      ...(r.suggestion && !heldBack.has(r.suggestion.reason) ? { status: r.suggestion.status } : {}),
      ok: problem === null,
      ...(problem === null ? {} : { problem }),
      dp,
      ...(apart === null ? {} : { disagreement: apart }),
    };
  });
  return { scope, rows, ignored: [...new Set(ignored)] };
}

const onScale = (n: number): boolean => n >= STARS_MIN && n <= STARS_MAX && Number.isInteger(n / STARS_STEP);

/** `names`: the project's list of characteristics. The rows are in BMO's order: the most important first. */
export function ratingRows(a: Pick<RatingsAnswer, "ratings">, checked: BmoCitedAnswer, element: string, names: readonly string[]): BmoRatings {
  const listed = nameFinder(names);
  const ignored: string[] = [];
  const rows = new Map<string, BmoRatingRow>();
  for (const r of a.ratings) {
    const name = listed(r.name);
    if (name === null) ignored.push(`${quoted(r.name)} is not in the project's list of characteristics.`);
    else if (rows.has(name)) ignored.push(`A second answer about ${quoted(name)}.`);
    else {
      const { current, needed, reasons } = r;
      const values = [current, needed].filter((n) => n !== null);
      const off = values.find((n) => !onScale(n));
      const problem = !values.length ? NO_STARS : off !== undefined ? `${off} ${OFF_SCALE}` : provenBy(checked, reasons) ? null : NO_CITATION;
      rows.set(name, { name, current, needed, statements: reasons, ok: problem === null, ...(problem === null ? {} : { problem }) });
    }
  }
  return { element, rows: [...rows.values()], ignored: [...new Set(ignored)] };
}

// ------------------------------------------------------------------ as Markdown, for Copy

/** What follows a statement, such as where its cites lead (`dp bmo run`); Copy takes the statement alone. */
export type StatementMark = (s: BmoCitedAnswer["shown"][number]) => string;
const noMark: StatementMark = () => "";

/** A row's shown statements as bullets under it; what dp holds back is not copied. */
const bullets = (checked: BmoCitedAnswer, indexes: readonly number[], mark: StatementMark, before = ""): string[] =>
  checked.shown.filter((s) => indexes.includes(s.index)).map((s) => `  - ${before}${joinLines(s.text).trim()}${mark(s)}`);

const why = (problem: string | undefined): string => (problem === undefined ? "" : ` (${problem.replace(/\.$/, "")})`);

/** Most findings named in dp's line of a row. */
const DP_FINDINGS_NAMED = 3;

/** What a row asks about, before a colon: dp's own problems are sentences. */
export const rowTitle = (text: string): string => joinLines(text).trim().replace(/\.$/, "");

/** dp's own word about a row, so that a copied answer never carries BMO's alone. It never says "nothing" where dp did not look. */
function dpLine({ state, findings, more, reasons }: DesignReviewCheck): string {
  const titles = findings.slice(0, DP_FINDINGS_NAMED).map((f) => `${joinLines(f.title)}${f.acknowledged && state === "found" ? " (acknowledged)" : ""}`);
  const rest = findings.length + more - titles.length;
  const named = `${titles.join("; ")}${rest > 0 ? ` (and ${rest} more)` : ""}`;
  const word: Record<DesignReviewCheck["state"], string> = {
    found: `found: ${named}`,
    acknowledged: `found, and it is acknowledged: ${named}`,
    clear: "found nothing",
    "not-checked": `could not check everything${reasons[0] ? `: ${joinLines(reasons[0])}` : ""}`,
    "switched-off": "did not look: the rule is switched off",
    gone: "the finding is no longer there",
    none: "has no check for this",
  };
  return `  - dp's own check: ${word[state]}`;
}

export function reviewMarkdown(r: BmoReview, checked: BmoCitedAnswer, mark: StatementMark = noMark): string {
  return r.rows
    .flatMap((row) => [
      `- ${rowTitle(row.text)}: ${row.verdict === null ? "no answer" : `**${bmoVerdictLabel(row.verdict)}**${why(row.problem)}`}`,
      ...bullets(checked, row.statements, mark),
      ...(row.remedy === undefined ? [] : bullets(checked, [row.remedy], mark, row.status ? `${row.status}? ` : "What to do: ")),
      dpLine(row.dp),
      ...(row.disagreement === undefined ? [] : [`  - ${row.disagreement}`]),
    ])
    .join("\n");
}

export function ratingsMarkdown(r: BmoRatings, checked: BmoCitedAnswer, mark: StatementMark = noMark): string {
  const stars = (n: number | null): string => (n === null ? "none" : String(n));
  return r.rows.flatMap((row) => [`- **${row.name}**: current ${stars(row.current)}, needed ${stars(row.needed)}${why(row.problem)}`, ...bullets(checked, row.statements, mark)]).join("\n");
}
