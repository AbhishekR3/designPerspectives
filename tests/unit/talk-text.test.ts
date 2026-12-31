/** "Talk it through" (Wave 20), the page's pure rules: which round is shown and next, the words of a state, an answer and what dp left out, and the address of a round. */

import { describe, expect, it } from "vitest";
import type { BmoTalkQuestion, BmoTalkRound, BmoTalkTurn } from "../../src/shared/types.js";
import {
  addedTo,
  countsText,
  findOutText,
  pickedNotIn,
  talkOver,
  typedAnswers,
  formOf,
  leftOutText,
  nextRound,
  hasAnswer,
  holdsAnswer,
  onlyAsksText,
  openQuestions,
  pickedSum,
  progressText,
  replyLine,
  replyOf,
  roundState,
  sameForm,
  shownRound,
  tooLongText,
  waitingCount,
  waitingTurn,
} from "../../ui/src/common/talkText.js";
import { TEXT_MAX } from "../../src/core/checklist.js";
import { noteOf } from "../../src/shared/talkWords.js";
import { BMO_TALK_LIMITS } from "../../src/shared/types.js";
import { importPagePath, importPlace, importRoute, talkPath } from "../../ui/src/pages/importRoute.js";

const q = (n: number, options?: string[]): BmoTalkQuestion => ({ n, text: `Question ${n}?`, kind: options ? "choice" : "text", ...(options ? { options } : {}), evidence: "none" });
const turn = (more: Partial<BmoTalkTurn> = {}): BmoTalkTurn => ({
  n: 1,
  state: "answered",
  cap: 3,
  asked: { questions: [q(1), q(2, ["A", "B"])], heldBack: [q(3)], leftOut: { over: 0, repeated: 0 } },
  ...more,
});
const round = (id: string, state: BmoTalkRound["state"], turns: BmoTalkTurn[] = []): BmoTalkRound => ({
  id,
  name: id,
  kind: "container",
  why: "",
  by: "plan",
  state,
  counts: { children: 0, lines: 1, files: null },
  tangles: [],
  cap: 3,
  turns,
  deeper: [],
});

describe("the rounds", () => {
  const rounds = [round("a", "done"), round("b", "open"), round("c", "asked", [turn()]), round("d", "skipped")];

  it("shows the named one, else the first with something to do", () => {
    expect(shownRound(rounds, "d")?.id).toBe("d");
    expect(shownRound(rounds, "nothing")).toBeUndefined();
    expect(shownRound(rounds, null)?.id).toBe("c");
    expect(shownRound([rounds[0]!, rounds[1]!], null)?.id).toBe("b");
    expect(shownRound([rounds[0]!], null)?.id).toBe("a");
    expect(shownRound([], null)).toBeUndefined();
  });

  it("goes to the next one that is not finished, round the end", () => {
    expect(nextRound(rounds, "b")?.id).toBe("c");
    expect(nextRound(rounds, "c")?.id).toBe("b");
    expect(nextRound([rounds[0]!, rounds[3]!], "a")).toBeUndefined();
  });

  it("says where the person is", () => {
    expect(progressText({ rounds, finished: 2 }, "b")).toBe("Round 2 of about 4 · 2 finished");
    expect(progressText({ rounds: [], finished: 0 }, undefined)).toBe("No rounds yet");
  });

  it("counts the questions that wait, and none of a turn that is not shown", () => {
    const answered = turn({ replies: { "1": { skip: true, at: "" } } });
    expect(openQuestions(answered).map((x) => x.n)).toEqual([2]);
    expect(waitingCount(round("x", "asked", [answered, turn({ n: 2, notShown: true })]))).toBe(1);
    expect(roundState(round("x", "asked", [answered])).words).toBe("1 question to answer");
    expect(roundState(round("x", "open")).words).toBe("Not asked yet");
  });

  it("calls a round prepared only when its prompt was written or could not be answered, not when it was only looked at", () => {
    const looked = round("x", "waiting", [turn({ state: "waiting", asked: undefined })]);
    expect(roundState(looked).words).toBe("Not asked yet");
    expect(roundState(round("x", "waiting", [turn({ state: "waiting", asked: undefined, written: true })])).words).toBe("Prepared, no answer yet");
    expect(roundState(round("x", "waiting", [turn({ state: "waiting", asked: undefined, problem: { kind: "invalid", at: "" } })])).words).toBe("Prepared, no answer yet");
  });

  it("leaves a round with an answer where its questions stand when more were prepared, and says when the files for them are written", () => {
    const more = turn({ n: 2, state: "waiting", asked: undefined });
    expect(roundState(round("x", "asked", [turn(), more]))).toMatchObject({ words: "2 questions to answer", short: "2 to answer" });
    const inFiles: typeof more = { ...more, written: true };
    expect(roundState(round("x", "asked", [turn(), inFiles]))).toMatchObject({ words: "2 questions to answer · files written", short: "2 to answer · files written" });
    expect(roundState(round("x", "done", [turn(), more])).words).toBe("Done");
    expect(roundState(round("x", "done", [turn(), inFiles])).words).toBe("Done · files written");
  });

  it("finds the turn that waits for BMO", () => {
    expect(waitingTurn(round("x", "waiting", [turn(), turn({ n: 2, state: "waiting" })]))?.n).toBe(2);
    expect(waitingTurn(round("x", "asked", [turn()]))).toBeUndefined();
  });

  it("leaves a count out that was not made", () => {
    expect(countsText({ children: 0, lines: 1, files: null })).toBe("No parts inside · 1 connection");
    expect(countsText({ children: 2, lines: 0, files: 1 })).toBe("2 parts inside · 0 connections · 1 source file");
  });
});

describe("an answer", () => {
  it("needs a choice or words", () => {
    expect(replyOf(q(1), { pick: null, text: "  " })).toEqual({ missing: "Write an answer first." });
    expect(replyOf(q(1, ["A"]), { pick: null, text: "" })).toEqual({ missing: "Choose an answer or write one first." });
    expect(replyOf(q(1, ["A"]), { pick: "else", text: "" })).toEqual({ missing: "Write your own answer in the box." });
    expect(replyOf(q(1, ["A", "B"]), { pick: 1, text: "" })).toEqual({ reply: { choice: "B" } });
    expect(replyOf(q(1, ["A"]), { pick: 0, text: " but " })).toEqual({ reply: { choice: "A", text: "but" } });
    expect(replyOf(q(1, ["A"]), { pick: "else", text: "C" })).toEqual({ reply: { text: "C" } });
  });

  it("that is too long is said to be, by how much, and is not saved", () => {
    const long = "x".repeat(BMO_TALK_LIMITS.answerChars);
    expect(tooLongText(`${long}\n `)).toBeNull();
    expect(replyOf(q(1), { pick: null, text: long })).toEqual({ reply: { text: long } });
    expect(tooLongText(`${long}x`)).toBe("This answer is 1 character too long: at most 4,000 can be saved. Shorten it, or keep the rest somewhere else.");
    expect(tooLongText(`${long}${"x".repeat(1200)}`)).toContain("1,200 characters too long");
    expect(replyOf(q(1), { pick: null, text: `${long}xx` })).toEqual({ missing: `Not saved. ${tooLongText(`${long}xx`)}` });
  });

  it("is known again in a note or a decision, whole or by the question alone", () => {
    const said = { choice: "A", text: "mostly\nat night" };
    const note = noteOf(q(1), said);
    expect(holdsAnswer("", q(1), said)).toBeNull();
    expect(holdsAnswer(`Before.\n\n${note}\n\nAfter.`, q(1), said)).toBe("all");
    expect(holdsAnswer(note.replaceAll("\n", "\r\n"), q(1), said)).toBe("all");
    // The text was changed before it was saved, or the answer after that.
    expect(holdsAnswer(note.replace("mostly", "always"), q(1), said)).toBe("asked");
    expect(holdsAnswer(note, q(1), { text: "Something else." })).toBe("asked");
    expect(holdsAnswer(note, q(2), said)).toBeNull();
    expect(holdsAnswer("Question 1?", q(1), said)).toBeNull();
    expect(holdsAnswer(note, q(1), { skip: true })).toBeNull();
  });

  it("with questions and no statement is said to be that", () => {
    expect(onlyAsksText({ provider: "ollama", model: "m" })).toBe("BMO · ollama/m · only questions this time · not checked by a person");
    expect(onlyAsksText({ provider: "handoff", model: null })).toBe("BMO · only questions this time · not checked by a person");
  });

  it("is read back into the form", () => {
    expect(formOf(q(1, ["A", "B"]), { choice: "B" })).toEqual({ pick: 1, text: "" });
    expect(formOf(q(1, ["A"]), { text: "C" })).toEqual({ pick: "else", text: "C" });
    expect(formOf(q(1), { unknown: true })).toEqual({ pick: null, text: "" });
    expect(sameForm({ pick: 1, text: "a " }, { pick: 1, text: "a" })).toBe(true);
  });

  it("is said in one line", () => {
    expect(replyLine({ choice: "A", text: "mostly" })).toBe("You picked: A · You wrote: mostly");
    expect(replyLine({ skip: true })).toBe("You skipped this.");
    expect(replyLine({ unknown: true })).toBe("You said you do not know.");
  });

  it("says what dP left out", () => {
    expect(leftOutText({ over: 0, repeated: 0 })).toBeNull();
    expect(leftOutText({ over: 1, repeated: 1 })).toBe("dP left out 2 questions: 1 over the number asked for, 1 asked before.");
  });
});

describe("what goes into the description box", () => {
  const asked = turn({
    asked: { questions: [q(1), { ...q(2, ["A"]), about: { id: "db", name: "Database" } }, q(3, ["B"]), q(4), q(5)], heldBack: [], leftOut: { over: 0, repeated: 0 } },
    replies: {
      "1": { text: "two\n\n lines ", at: "" },
      "2": { choice: "A", text: "and more", at: "" },
      "3": { choice: "B", at: "" },
      "4": { skip: true, at: "" },
      "5": { unknown: true, at: "" },
    },
  });

  it("holds only what was typed, named by dP, and counts the picks that are left out, also beside something typed", () => {
    expect(typedAnswers(round("api", "done", [asked, turn({ n: 2, notShown: true })]))).toEqual({ lines: ["About api: two lines", "About Database: and more"], picked: 2 });
    expect(pickedNotIn(0)).toBeNull();
    expect(pickedNotIn(1)).toMatch(/^1 answer you picked/);
    expect(pickedNotIn(2)).toMatch(/^2 answers you picked/);
  });

  it("keeps what is in the box, and adds the same lines once", () => {
    expect(addedTo("  ", ["a", "b"])).toBe("a\nb");
    expect(addedTo("mine\n", ["a"])).toBe("mine\n\na");
    expect(addedTo("mine\n\na", ["a"])).toBe("mine\n\na");
  });

  it("adds only the lines that are not in the box yet, and counts the picks of each round", () => {
    expect(addedTo("mine\n\na", ["a", "b"])).toBe("mine\n\na\n\nb");
    expect(addedTo("b\nx\na", ["a", "b"])).toBe("b\nx\na");
    expect(pickedSum({ api: 1, web: 2 })).toBe(3);
    expect(pickedSum({})).toBe(0);
  });
});

describe("a part that is gone, and was never answered", () => {
  const stuck: BmoTalkRound = { ...round("old", "waiting", [turn({ state: "waiting", asked: undefined })]), gone: true };

  it("is not offered, not shown first, and does not keep the talk open", () => {
    expect(shownRound([stuck, round("b", "open")], null)?.id).toBe("b");
    expect(shownRound([stuck], "old")?.id).toBe("old");
    expect(nextRound([round("a", "done"), stuck], "a")).toBeUndefined();
    expect(talkOver({ rounds: [round("a", "done"), stuck], enough: false })).toBe(true);
    expect(talkOver({ rounds: [stuck], enough: false })).toBe(false);
  });
});

describe("words", () => {
  it("do not count an answer that is not shown", () => {
    expect(hasAnswer(round("x", "asked", [turn({ notShown: true })]))).toBe(false);
    expect(hasAnswer(round("x", "asked", [turn()]))).toBe(true);
  });

  it("cut a long question so that the checklist takes it", () => {
    const long = findOutText(`${"word ".repeat(99)}end?`);
    expect(long.length).toBe(TEXT_MAX);
    expect(long.endsWith("…")).toBe(true);
    // The cut does not leave half a character.
    const half = findOutText(`${"x".repeat(TEXT_MAX - 12)}\u{1F600}${"y".repeat(20)}`);
    expect(half).not.toMatch(/[\uD800-\uDBFF]…$/);
    expect(half.length).toBeLessThanOrEqual(TEXT_MAX);
  });
});

describe("the end of a talk", () => {
  it("is when every round is finished, or enough was said", () => {
    expect(talkOver({ rounds: [round("a", "done"), round("b", "skipped")], enough: false })).toBe(true);
    expect(talkOver({ rounds: [round("a", "done"), round("b", "open")], enough: false })).toBe(false);
    expect(talkOver({ rounds: [round("b", "open")], enough: true })).toBe(true);
    expect(talkOver({ rounds: [], enough: false })).toBe(false);
    expect(findOutText("Why?")).toBe("Find out: Why?");
  });
});

describe("the address of a talk", () => {
  it("is read back", () => {
    expect(importRoute("import/talk")).toEqual({ view: "talk", element: null });
    expect(importRoute("import/talk/api")).toEqual({ view: "talk", element: "api" });
    expect(talkPath("api")).toBe("import/talk/api");
    expect(importPagePath({ view: "talk", element: null })).toBe("import/talk");
    expect(importRoute("import/describe")).toEqual({ view: "page", level: null, container: null, describe: true });
    expect(importPagePath({ view: "page", level: null, container: null, describe: true })).toBe("import/describe");
    expect(importPlace("import/describe")).toBe("import");
    // Each round is a place of its own: leaving one asks about an answer that is not saved.
    expect(importPlace("import/talk/api")).not.toBe(importPlace("import/talk/web"));
  });
});
