/**
 * The answer of a round of a talk (Wave 20): what BMO sees, and what it asks the person. Pure: the JSON of the answer, the cite index of the
 * prompt that was sent, and what was asked before.
 *
 * - `readTalk` reads the shape by hand, as the other answers (`AnswerShape`). It takes more questions than were asked for, a question without a
 *   reason, and options that are left out: a small slip never costs the round. What is too long or of a wrong type is an error with its place.
 * - `askedOf` makes the questions a person gets. The reason of each is checked like a statement (`verifyAnswer`): with a cite that holds the
 *   question is "cited", without any it says "no evidence given", and when none of its cites holds it is held back, never to be answered. A
 *   question that was asked before in this talk, and what is over the number that was asked for, is left out and counted. One that stands
 *   twice in the answer is one question, and nothing is counted. Nothing here is evidence for anything: a question is BMO's words.
 */

import { pointer } from "../import/schema.js";
import { joinLines, isObj } from "../core/util.js";
import { TALK_NO_EVIDENCE } from "../shared/talkWords.js";
import type { BmoCitedAnswer, BmoStatement, BmoTalkAsked, BmoTalkQuestion, FieldError } from "../shared/types.js";
import { AnswerShape, type AnswerStatement } from "./answerShape.js";
import { refersTo, verifyAnswer, type CiteIndex, type VerifyOptions } from "./citations.js";
import { TALK_ANSWER_LIMITS, TALK_CITE_KINDS } from "./prompts.js";

/** What is read at most: more than the schema asks for. */
const MAX_STATEMENTS = 40;
export const MAX_QUESTIONS = 40;
const MAX_OPTIONS = 20;

export interface AnswerQuestion {
  text: string;
  kind: "choice" | "text";
  options: string[];
  why: AnswerStatement;
  about: string;
}
export interface TalkAnswer {
  statements: AnswerStatement[];
  questions: AnswerQuestion[];
  errors: FieldError[];
}

/** The words and numbers of a text, in one form: two questions with the same ones are the same question. "1.5" is another number than "15". */
export const sameWords = (text: string): string =>
  (
    text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/['’]/g, "")
      .match(/\p{N}+(?:[.,:/-]\p{N}+)*|\p{L}+/gu) ?? []
  ).join(" ");

/** Options that say what the page offers beside every question. */
const ALWAYS_THERE = new Set(["other", "something else", "another answer", "i dont know", "i do not know", "dont know", "not sure", "im not sure"]);

export function readTalk(v: unknown): TalkAnswer {
  const s = new AnswerShape(TALK_CITE_KINDS);
  if (!isObj(v)) {
    s.error("", 'Must be one JSON object: {"statements": [...], "questions": [...]}.');
    return { statements: [], questions: [], errors: s.errors };
  }
  s.only(v, "", ["statements", "questions"]);
  const there = { statements: s.has(v, "", "statements"), questions: s.has(v, "", "questions") };
  const statements = there.statements ? s.statements(v.statements, "/statements", MAX_STATEMENTS) : [];
  const questions = there.questions ? s.list(v.questions, "/questions", MAX_QUESTIONS).flatMap((q, i) => question(s, q, pointer("/questions", i)) ?? []) : [];
  return { statements, questions, errors: s.errors };
}

function question(s: AnswerShape, x: unknown, at: string): AnswerQuestion | null {
  const q = s.record(x, at, ["text", "kind", "options", "why", "about"]);
  if (!q) return null;
  const text = s.has(q, at, "text") ? s.text(q.text, pointer(at, "text"), 1, TALK_ANSWER_LIMITS.question).trim() : "";
  const { kind } = q;
  if (kind !== undefined && kind !== "choice" && kind !== "text") s.error(pointer(at, "kind"), 'Must be "choice" or "text".');
  const given = absent(q.options) ? [] : s.list(q.options, pointer(at, "options"), MAX_OPTIONS);
  const options = distinct(given.map((o, i) => s.text(o, pointer(pointer(at, "options"), i), 0, TALK_ANSWER_LIMITS.option).trim()));
  const why = absent(q.why) ? { text: "", cites: [] } : s.statement(q.why, pointer(at, "why"), { min: 0, max: TALK_ANSWER_LIMITS.why });
  const about = absent(q.about) ? "" : s.text(q.about, pointer(at, "about"), 0, 500).trim();
  // One answer is no choice.
  return kind === "choice" && options.length > 1 ? { text, kind, options, why, about } : { text, kind: "text", options: [], why, about };
}

const absent = (x: unknown): boolean => x === undefined || x === null;

function distinct(options: readonly string[]): string[] {
  const seen = new Set<string>();
  // An option of signs only ("< 5", "> 5") is told apart by its signs.
  return options.filter((o) => {
    const key = /^[\p{L}\p{N}\s.,'’"!-]*$/u.test(o) ? sameWords(o) : o;
    return key !== "" && !ALWAYS_THERE.has(key) && !seen.has(key) && seen.add(key);
  });
}

export interface AskedOptions extends VerifyOptions {
  /** How many questions the prompt asked for at most. */
  cap: number;
  /** The questions of this talk so far, word for word. */
  before: readonly string[];
}

/** What stands before a file in `refersTo`. */
const FILE_REF = "file:";
/** The files in a list of `refersTo`. */
export const filesNamed = (refs: readonly string[]): string[] => refs.filter((r) => r.startsWith(FILE_REF)).map((r) => r.slice(FILE_REF.length));

/** The questions for the person, from what BMO wrote. They are numbered from 1; those that are held back follow the others. */
export function askedOf(questions: readonly AnswerQuestion[], index: CiteIndex, { cap, before, ...opts }: AskedOptions): BmoTalkAsked {
  const checked = verifyAnswer({ statements: questions.map((q) => q.why), unknowns: [] }, index, opts);
  const why = new Map<number, BmoStatement>([...checked.shown, ...checked.heldBack].map((s) => [s.index, s]));
  const earlier = new Set(before.map(sameWords));
  const here = new Set<string>();
  const [shown, held]: [Omit<BmoTalkQuestion, "n">[], Omit<BmoTalkQuestion, "n">[]] = [[], []];
  const leftOut = { over: 0, repeated: 0 };
  questions.forEach((q, i) => {
    const key = sameWords(q.text) || q.text;
    if (earlier.has(key)) leftOut.repeated++;
    if (earlier.has(key) || here.has(key)) return;
    const reason = why.get(i);
    const about = q.about ? index.objects.get(q.about) : undefined;
    const names = filesNamed(refersTo([q.text, ...(q.kind === "choice" ? q.options : [])].join("\n"), index));
    const made: Omit<BmoTalkQuestion, "n"> = {
      text: q.text,
      kind: q.kind,
      ...(q.kind === "choice" ? { options: q.options } : {}),
      ...(reason ? { why: reason } : {}),
      evidence: reason?.status === "cited" || reason?.status === "partly-cited" ? "cited" : "none",
      ...(about ? { about: { id: q.about, name: about.name } } : {}),
      ...(names.length ? { names } : {}),
    };
    // One that is held back was not asked: with a reason that holds it can come again.
    if (reason?.status === "bad-cite") {
      held.push(made);
      return;
    }
    here.add(key);
    if (shown.length === cap) leftOut.over++;
    else shown.push(made);
  });
  const number = (list: Omit<BmoTalkQuestion, "n">[], from: number): BmoTalkQuestion[] => list.map((q, i) => ({ n: from + i, ...q }));
  return { questions: number(shown, 1), heldBack: number(held, shown.length + 1), leftOut };
}

/** How a statement and a reason are written out: the page's Copy has no marks, and the command line shows the cites. */
export type TalkMark = (s: BmoStatement) => string;
const plain: TalkMark = () => "";
const line = (text: string): string => joinLines(text).trim();

/** A round as Markdown: what BMO sees, then the questions with their options and what prompted them. */
export function talkMarkdown(asked: BmoTalkAsked, answer: Pick<BmoCitedAnswer, "shown">, mark: TalkMark = plain): string {
  const out = answer.shown.map((s) => `- ${line(s.text)}${mark(s)}`);
  if (asked.questions.length) {
    if (out.length) out.push("");
    out.push("Questions:", "");
    for (const q of asked.questions) {
      out.push(`${q.n}. ${line(q.text)}`, ...(q.options ?? []).map((o) => `   - ${line(o)}`));
      out.push(`   Why: ${q.why ? `${line(q.why.text)}${mark(q.why)}` : "BMO does not say."}${q.evidence === "none" ? ` (${TALK_NO_EVIDENCE})` : ""}`);
    }
  }
  return out.join("\n");
}

/** What dp left out of the questions, in a sentence each. */
export function talkLeftOut({ heldBack, leftOut }: BmoTalkAsked): string[] {
  const questions = (n: number, was: string, were: string): string => `${n} ${n === 1 ? `question ${was}` : `questions ${were}`}`;
  return [
    ...(heldBack.length ? [`${questions(heldBack.length, "is", "are")} held back: the reason that BMO gives for ${heldBack.length === 1 ? "it" : "them"} is not in what dP sent.`] : []),
    ...(leftOut.repeated ? [`${questions(leftOut.repeated, "was", "were")} asked before and left out.`] : []),
    ...(leftOut.over ? [`${questions(leftOut.over, "was", "were")} over the number asked for and left out.`] : []),
  ];
}
