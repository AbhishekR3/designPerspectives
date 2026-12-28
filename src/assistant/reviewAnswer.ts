/**
 * The answers of BMO's reviews (Wave 11, COD-18) as data: what the schemas of `antipattern-review`, `check-decisions` and
 * `propose-ratings` ask for (`prompts.ts`), read with `AnswerShape`. Pure.
 *
 * One wrong word must not lose an answer about twenty things, and what cannot be read must not be guessed. So this takes a verdict
 * written as its label ("Can't tell"), an empty reason or remedy as none, and more items than the schema asks for; any other verdict,
 * a wrong type or an unknown field is an error, and the whole answer goes back to BMO. Whether an entry was asked about, whether the
 * stars are on the scale and whether the reasons hold is for the rows (`reviewRows.ts`).
 *
 * `statements` is every text BMO wrote as a reason, a remedy or a suggestion, in one list for the citation check
 * (`verifyAnswer`); a result points into it by index.
 */

import { pointer } from "../import/schema.js";
import { isObj } from "../core/util.js";
import { bmoVerdictLabel } from "../shared/bmoReview.js";
import { DECISION_VERDICTS, REVIEW_VERDICTS, type BmoReviewVerdict, type BmoCiteKind, type FieldError } from "../shared/types.js";
import { AnswerShape, MAX_CITES, type AnswerStatement } from "./answerShape.js";
import { REVIEW_ANSWER_LIMITS } from "./prompts.js";

export const SUGGESTED_STATUSES = ["superseded", "deprecated"] as const;
export type SuggestedStatus = (typeof SUGGESTED_STATUSES)[number];

/** One result of a review as BMO wrote it; numbers are indexes of `statements`. */
export interface ReviewResult {
  entry: string;
  verdict: BmoReviewVerdict;
  reasons: number[];
  remedy?: number;
  suggestion?: { status: SuggestedStatus; reason: number };
}
export interface RatingResult {
  name: string;
  current: number | null;
  needed: number | null;
  reasons: number[];
}

interface Read {
  statements: AnswerStatement[];
  unknowns: string[];
  errors: FieldError[];
}
export type ReviewAnswer = Read & { results: ReviewResult[] };
export type RatingsAnswer = Read & { ratings: RatingResult[] };

/** More than the schemas ask for (`REVIEW_ANSWER_LIMITS`): a second result about one thing is left out with a word, not a reason to refuse the rest. */
const MAX_RESULTS = 60;
const MAX_REASONS = 12;
/** What the schemas let an answer have: each cite is looked up in what was sent. */
const MAX_ALL_CITES = REVIEW_ANSWER_LIMITS.results * (REVIEW_ANSWER_LIMITS.statements + 1) * MAX_CITES;

/** Letters only: "Can't tell", "cannot tell" and "cannot-tell" read the same. */
const letters = (s: string): string =>
  s
    .toLowerCase()
    .replace(/can(?:'|’)?t\b/, "cannot")
    .replace(/[^a-z]/g, "");

function verdictOf(x: unknown, verdicts: readonly BmoReviewVerdict[]): BmoReviewVerdict | undefined {
  if (typeof x !== "string" || x.length > 40) return undefined;
  const w = letters(x);
  return verdicts.find((v) => letters(v) === w || letters(bmoVerdictLabel(v)) === w);
}

/** Null, or a statement with nothing in it: a model that has no optional fields leaves something in every one. */
const isNone = (x: unknown): boolean => x === undefined || x === null || (isObj(x) && (x.text === null || (typeof x.text === "string" && !x.text.trim())));

/** The list of an answer, each item read by `item`, with its statements in the one list. */
function read<T>(
  v: unknown,
  list: "results" | "ratings",
  kinds: readonly BmoCiteKind[],
  item: (r: Record<string, unknown>, at: string, s: AnswerShape, add: (x: AnswerStatement) => number) => T,
  keys: readonly string[],
): Read & { items: T[] } {
  const s = new AnswerShape(kinds);
  const statements: AnswerStatement[] = [];
  const add = (x: AnswerStatement): number => statements.push(x) - 1;
  if (!isObj(v)) {
    s.error("", `Must be one JSON object: {"${list}": [...], "unknowns": [...]}.`);
    return { statements, unknowns: [], errors: s.errors, items: [] };
  }
  s.only(v, "", [list, "unknowns"]);
  const items: T[] = [];
  if (s.has(v, "", list))
    s.list(v[list], `/${list}`, MAX_RESULTS).forEach((x, i) => {
      const at = pointer(`/${list}`, i);
      const r = s.record(x, at, keys);
      if (r) items.push(item(r, at, s, add));
    });
  const cites = statements.reduce((n, x) => n + x.cites.length, 0);
  if (cites > MAX_ALL_CITES) s.error(`/${list}`, `At most ${MAX_ALL_CITES} cites in the whole answer (this has ${cites}).`);
  // A person reads the results, not the questions: an answer without them is whole.
  const unknowns = v.unknowns === undefined ? [] : s.unknowns(v.unknowns);
  return { statements, unknowns, errors: s.errors, items };
}

function reasonsOf(r: Record<string, unknown>, at: string, s: AnswerShape, add: (x: AnswerStatement) => number): number[] {
  if (r.statements === undefined || r.statements === null) return [];
  const all = pointer(at, "statements");
  return s.list(r.statements, all, MAX_REASONS).flatMap((x, i) => (isNone(x) ? [] : [add(s.statement(x, pointer(all, i)))]));
}

export function readReview(v: unknown, of: "problems" | "decisions", kinds: readonly BmoCiteKind[]): ReviewAnswer {
  const verdicts: readonly BmoReviewVerdict[] = of === "decisions" ? DECISION_VERDICTS : REVIEW_VERDICTS;
  const extra = of === "decisions" ? "suggestion" : "remedy";
  const { items, ...rest } = read<ReviewResult>(
    v,
    "results",
    kinds,
    (r, at, s, add) => {
      const entry = s.has(r, at, "entry") ? s.text(typeof r.entry === "number" ? String(r.entry) : r.entry, pointer(at, "entry"), 1, 500).trim() : "";
      const verdict = verdictOf(r.verdict, verdicts);
      if (verdict === undefined) s.error(pointer(at, "verdict"), `Must be one of: ${verdicts.join(", ")}.`);
      const out: ReviewResult = { entry, verdict: verdict ?? "cannot-tell", reasons: reasonsOf(r, at, s, add) };
      const x = r[extra];
      if (isNone(x)) return out;
      const ex = pointer(at, extra);
      if (extra === "remedy") return { ...out, remedy: add(s.statement(x, ex)) };
      const reason = add(s.statement(x, ex, { more: ["status"] }));
      const status = isObj(x) ? SUGGESTED_STATUSES.find((w) => w === x.status) : undefined;
      if (status === undefined) {
        s.error(pointer(ex, "status"), `Must be one of: ${SUGGESTED_STATUSES.join(", ")}.`);
        return out;
      }
      return { ...out, suggestion: { status, reason } };
    },
    ["entry", "verdict", "statements", extra],
  );
  return { ...rest, results: items };
}

export function readRatings(v: unknown, kinds: readonly BmoCiteKind[]): RatingsAnswer {
  const stars = (x: unknown, at: string, s: AnswerShape): number | null => {
    if (x === undefined || x === null) return null;
    if (typeof x === "number" && Number.isFinite(x)) return x;
    s.error(at, "Must be a number of stars, or null.");
    return null;
  };
  const { items, ...rest } = read<RatingResult>(
    v,
    "ratings",
    kinds,
    (r, at, s, add) => ({
      name: s.has(r, at, "name") ? s.text(r.name, pointer(at, "name"), 1, 500).trim() : "",
      current: stars(r.current, pointer(at, "current"), s),
      needed: stars(r.needed, pointer(at, "needed"), s),
      reasons: reasonsOf(r, at, s, add),
    }),
    ["name", "current", "needed", "statements"],
  );
  return { ...rest, ratings: items };
}
