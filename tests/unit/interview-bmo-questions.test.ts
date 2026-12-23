/** BMO's questions at the end of the import interview (COD-17, REC-05, Wave 15b): cards made from the checklist, answered there and nowhere else, which hold nothing up: no section of dp's waits for them, and no draft is made of them. */

import { describe, expect, it } from "vitest";
import { interviewSummary } from "../../src/import/interview.js";
import { InterviewBuildRefused } from "../../src/import/interviewBuild.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import type { ChecklistItem, InterviewCard } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { BmoWalk, item, Refused, thing } from "./interviewBmoFixture.js";
import { REPOS } from "./interviewWalkFixture.js";

const question = item("bmo-1", "question", "Who runs the nightly job?");
const assumption = item("bmo-2", "assumption", "The shop keeps its prices in one place.");
const start = (...questions: ChecklistItem[]): BmoWalk => {
  const w = new BmoWalk(tmpDir(), REPOS["a monorepo"]!).begin({ who: ["customers"] });
  w.questions = questions;
  return w;
};
const cards = (w: BmoWalk): InterviewCard[] => w.section("bmo").cards;
const refusal = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof Refused || e instanceof InterviewBuildRefused) return e.message;
    throw e;
  }
  return "";
};

describe("the section", () => {
  it("is last, takes no answer of its own into a draft, and is there only when BMO asked something", () => {
    const w = start(question, assumption);
    const { sections } = w.plan();
    expect(sections.map((s) => s.id)).toEqual(["about", "c1", "c2", "c3", "bmo"]);
    const s = sections.at(-1)!;
    expect(s).toMatchObject({ level: null, title: "Questions from BMO", state: "open", ready: 0, lists: {} });
    expect(s.pages).toEqual([{ id: "rows:bmo", title: "Which of these can you answer?", group: "bmo", rows: true, cards: ["check:bmo-1", "check:bmo-2"] }]);
    w.questions = [];
    w.found = { c1: [thing("c1", "system", "Warehouse")] };
    expect(w.plan().sections.map((x) => x.id)).toEqual(["about", "c1", "c2", "c3"]);
  });

  it("keeps the order of the checklist, whatever is answered", () => {
    const w = start(assumption, { ...question, status: "done", answer: "The ops team.", doneBy: "Ann", doneAt: question.at });
    expect(cards(w).map((c) => c.id)).toEqual(["check:bmo-2", "check:bmo-1"]);
  });

  it("dp's own sections have the same bytes with it", () => {
    const w = start();
    const plain = JSON.stringify(w.plan().sections);
    w.questions = [question, assumption];
    expect(JSON.stringify(w.plan().sections.slice(0, -1))).toBe(plain);
  });

  it("takes only BMO's questions and assumptions: a person's items, dp's starters and other kinds are not asked here", () => {
    const w = start(item("p-1", "question", "Ours?", { source: "person" }), item("s-1", "question", "dp's?", { source: "starter" }), item("i-1", "item" as ChecklistItem["kind"], "Do this"), question);
    expect(cards(w).map((c) => c.id)).toEqual(["check:bmo-1"]);
  });
});

describe("a card", () => {
  it("asks in BMO's words and has the choices of its kind", () => {
    const [q, a] = cards(start(question, assumption));
    expect(q).toMatchObject({ question: "Who runs the nightly job?", via: "checklist", of: "-", state: "open", basis: "bmo", backed: false });
    expect(q!.choices.map((c) => c.key)).toEqual(["answer"]);
    expect(a!.question).toContain("The shop keeps its prices in one place.");
    expect(a!.choices.map((c) => c.key)).toEqual(["yes", "no"]);
  });

  it("shows what the checklist holds of it: open, answered, or nobody knows", () => {
    const by = { doneBy: "Ann", doneAt: "2026-12-23T09:00:00.000Z" };
    const state = (i: Partial<ChecklistItem>, of = question) => {
      const [c] = cards(start({ ...of, ...i }));
      return [c!.state, c!.answer?.choice, c!.answer?.values, c!.answer?.by];
    };
    expect(state({})).toEqual(["open", undefined, undefined, undefined]);
    expect(state({ status: "done", answer: "The ops team.", ...by })).toEqual(["answered", "answer", { text: "The ops team." }, "Ann"]);
    expect(state({ status: "skipped", ...by })).toEqual(["unknown", "dont-know", undefined, "Ann"]);
    expect(state({ status: "done", ...by }, assumption)).toEqual(["answered", "yes", undefined, "Ann"]);
    expect(state({ status: "wrong", answer: "There are two lists.", ...by }, assumption)).toEqual(["answered", "no", { text: "There are two lists." }, "Ann"]);
  });

  it("a text somebody wrote without closing the item is filled in, and the card stays open", () => {
    const [c] = cards(start({ ...question, answer: "Ask Marta." }));
    expect(c!.state).toBe("open");
    expect(c!.choices[0]!.fields).toEqual([expect.objectContaining({ value: "Ask Marta." })]);
  });

  it("counts each of them as a question, though they stand on one page, and nothing is ready for a draft", () => {
    const w = start(question, assumption);
    expect(w.section("bmo").counts).toMatchObject({ total: 2, left: 2, cards: { total: 2, left: 2 } });
    w.questions = [question, { ...assumption, status: "done" }];
    expect(w.section("bmo").counts).toMatchObject({ total: 2, answered: 1, left: 1, cards: { total: 2, left: 1 } });
    w.questions = [{ ...question, status: "skipped" }];
    expect(w.section("bmo").counts).toMatchObject({ total: 1, left: 0, unknown: 1 });
  });
});

describe("a save", () => {
  it("is refused with the way to answer it, also to take an answer away and for an item that is gone", () => {
    const w = start(question);
    for (const body of [
      { answers: { "check:bmo-1": { choice: "answer", of: "-", values: { text: "Ann" } } } },
      { answers: { "check:bmo-1": { choice: "dont-know", of: "-" } } },
      { answers: { "check:bmo-1": null } },
      { answers: { "check:gone": null } },
      { answers: { "check:gone": { choice: "yes", of: "-" } } },
    ])
      expect(
        refusal(() => w.merge(body)),
        JSON.stringify(body),
      ).toContain("This question is answered on the checklist.");
    const before = JSON.stringify(w.file);
    expect(w.save({ approve: { "check:bmo-1": "-" } }).skipped).toEqual([{ id: "check:bmo-1", why: TEXTS.onChecklist }]);
    expect(JSON.stringify(w.file)).toBe(before);
  });

  it("takes no text for the whole section, and one that is there can still go", () => {
    const w = start(question);
    expect(refusal(() => w.merge({ context: { bmo: { text: "All of these are for Ann." } } }))).toContain(TEXTS.bmoNoContext);
    expect(refusal(() => w.merge({ context: { bmo: null } }))).toBe("");
    // Nor when there is no such section.
    w.questions = [];
    expect(refusal(() => w.merge({ context: { bmo: { text: "x" } } }))).toContain(TEXTS.bmoNoContext);
  });
});

describe("what comes next", () => {
  it("the page goes on at dp's own questions first, and at BMO's when those are done", () => {
    const w = start(question);
    const plain = start();
    expect(w.plan().resume).toEqual(plain.plan().resume);
    const done = new BmoWalk(tmpDir(), { "a.js": "1\n" }).begin({ depth: "c1" });
    for (let n = 0; n < 40; n++) {
      const open = done.plan().sections.flatMap((s) => (s.state === "open" ? s.cards : [])).find((c) => c.state === "open"); // prettier-ignore
      if (!open) break;
      done.say(open.id, "dont-know");
    }
    expect(done.plan().resume).toBeNull();
    done.questions = [question];
    expect(done.plan().resume).toEqual({ section: "bmo", page: "rows:bmo" });
    done.questions = [{ ...question, status: "skipped" }];
    expect(done.plan().resume).toBeNull();
  });

  it("the summary counts them as questions, and neither as step 1 nor as a level", () => {
    const [w, plain] = [start(question, assumption), start()];
    const [a, b] = [w, plain].map((x) => interviewSummary(x.plan(), x.inputs(), null).interview);
    expect(a!.levels).toEqual(b!.levels);
    expect(a!.questions).toBe(b!.questions + 2);
  });

  it("no draft is made of them", () => {
    const w = start(question);
    expect(refusal(() => w.build("bmo"))).toBe(TEXTS.bmoHasNoDraft);
  });
});
