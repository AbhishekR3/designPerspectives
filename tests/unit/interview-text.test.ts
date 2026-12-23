/** The guided import's words and rules (COD-17, ui/src/pages/interviewText.ts): where an address leads and what comes next, every count in words, what a field shows and sends, "Approve all of these" and one save for a page of rows, where a refusal stands, and the full table of what each key does. */

import { describe, expect, it } from "vitest";
import { DONT_KNOW_LABEL as SERVER_DONT_KNOW } from "../../src/import/interviewFamilies.js";
import { INTERVIEW_LIMITS } from "../../src/import/interviewState.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import { DONT_KNOW, type InterviewAnswer, type InterviewCard, type InterviewField, type InterviewPage, type InterviewSection, type InterviewSummary } from "../../src/shared/types.js";
import {
  addBackAnswer,
  answerOf,
  approvable,
  buildText,
  byWhom,
  canBuild,
  canGrow,
  cardNames,
  cardsOf,
  cardsText,
  choiceLabel,
  cleanValue,
  CONTEXT_MAX,
  DONT_KNOW_LABEL,
  draftOf,
  emptyText,
  endText,
  enterDoes,
  fieldProblems,
  fieldValue,
  FILES_MAX,
  goOnText,
  groupText,
  growText,
  hasUnsaved,
  interviewKey,
  isEmptyValue,
  keysText,
  missing,
  newOptions,
  nextOpen,
  nextSection,
  NOTE_MAX,
  ofCard,
  ownAnswerText,
  pageBody,
  pageState,
  pageWords,
  placeIn,
  positionText,
  prefillOf,
  problemUnder,
  proposalText,
  rejectedText,
  savedText,
  sectionWords,
  standingText,
  startOf,
  stateWords,
  valueLines,
  waitingText,
  type CardDraft,
  type EnterDoes,
  type KeyPress,
  type KeyState,
  type KeyTarget,
} from "../../ui/src/pages/interviewText.js";

type Of<K extends InterviewField["kind"]> = Extract<InterviewField, { kind: K }>;

const text = (key: string, value?: string, more: Partial<Of<"text">> = {}): Of<"text"> => ({ key, label: key, kind: "text", max: 200, ...(value === undefined ? {} : { value }), ...more });
const options = (...ids: string[]) => ids.map((id) => ({ id, label: `L ${id}` }));
const ticks = (more: Partial<Of<"ticks">> = {}): Of<"ticks"> => ({ key: "t", label: "Ticks", kind: "ticks", options: options("a", "b", "c"), ...more });

function card(id: string, more: Partial<InterviewCard> = {}): InterviewCard {
  return {
    id,
    step: 2,
    group: "g",
    question: `What about ${id}?`,
    why: "",
    saw: [],
    basis: "computed",
    choices: [
      { key: "yes", label: "Yes" },
      { key: "no", label: "No" },
    ],
    fields: [],
    backed: true,
    of: `of-${id}`,
    state: "open",
    ...more,
  };
}
const answer = (choice: string, more: Partial<InterviewAnswer> = {}): InterviewAnswer => ({ choice, by: null, at: "2026-01-01T00:00:00Z", ...more });
const answered = (id: string, choice = "yes", more: Partial<InterviewCard> = {}) => card(id, { state: choice === DONT_KNOW ? "unknown" : "answered", answer: answer(choice), ...more });

function section(cards: InterviewCard[], more: Partial<InterviewSection> = {}, pages?: InterviewPage[]): InterviewSection {
  const p = pages ?? cards.map((c) => ({ id: c.id, title: c.id, group: "g", rows: false, cards: [c.id] }));
  const left = p.filter((x) => pageState(cards.filter((c) => x.cards.includes(c.id))) === "left").length;
  return {
    id: "c1",
    level: "c1",
    title: "People and systems",
    state: "open",
    groups: [{ id: "g", step: 2, title: "Systems" }],
    pages: p,
    cards,
    counts: { total: p.length, answered: p.length - left, unknown: 0, left, standing: 0, cards: { total: cards.length, left: cards.filter((c) => c.state === "open").length } },
    ready: 0,
    ...more,
  };
}
const rows = (id: string, ...cards: string[]): InterviewPage => ({ id, title: "Lines", group: "g", rows: true, cards });
const single = (id: string): InterviewPage => ({ id, title: id, group: "g", rows: false, cards: [id] });
const NONE: CardDraft = { choice: null, values: {}, note: "", files: [] };

describe("what the server says too", () => {
  it("has the same label and the same limits", () => {
    expect(DONT_KNOW_LABEL).toBe(SERVER_DONT_KNOW);
    expect({ note: NOTE_MAX, context: CONTEXT_MAX, files: FILES_MAX }).toEqual({ note: INTERVIEW_LIMITS.note, context: INTERVIEW_LIMITS.context, files: INTERVIEW_LIMITS.files });
    expect(emptyText("Name")).toBe(TEXTS.empty.replace("{label}", "Name"));
  });
});

describe("where an address leads", () => {
  const s = section([card("a"), card("b"), card("c")], {}, [single("a"), rows("rows:lines", "b", "c")]);

  it("the part, a question, and a row of a page of rows by its card", () => {
    expect(placeIn([s], "c1", null)).toEqual({ section: s, at: null, row: null, gone: false });
    expect(placeIn([s], "c1", "a")).toEqual({ section: s, at: 0, row: null, gone: false });
    expect(placeIn([s], "c1", "rows:lines")).toEqual({ section: s, at: 1, row: null, gone: false });
    expect(placeIn([s], "c1", "c")).toEqual({ section: s, at: 1, row: "c", gone: false });
  });

  it("says that a question is gone, and has no place for a part that is not there", () => {
    expect(placeIn([s], "c1", "old")).toEqual({ section: s, at: null, row: null, gone: true });
    expect(placeIn([s], "c9", null)).toBeNull();
  });

  it("opens where the person left off, else a part to build, else the first open one", () => {
    const waiting = section([], { id: "c2", state: "waiting" });
    const ready = section([answered("x")], { id: "c1", ready: 1 });
    const resume = { section: "c1", page: "b" };
    expect(startOf({ sections: [s], resume })).toBe(resume);
    expect(startOf({ sections: [section([], { id: "about" }), ready], resume: null })).toEqual({ section: "c1", page: null });
    expect(startOf({ sections: [{ ...ready, draft: { draftId: "d", title: "D" } }, waiting], resume: null })).toEqual({ section: "c1", page: null });
    expect(startOf({ sections: [waiting], resume: null })).toEqual({ section: "c2", page: null });
    expect(startOf({ sections: [], resume: null })).toBeNull();
    expect(startOf({ sections: null, resume: null })).toBeNull();
  });

  it("nextOpen: the next one with something left, then the first, never the one it is asked from", () => {
    const x = section([answered("a"), card("b"), answered("c", DONT_KNOW), card("d", { state: "changed" }), card("e", { state: "inModel" })]);
    expect(nextOpen(x, null)).toBe("b");
    expect(nextOpen(x, "a")).toBe("b");
    expect(nextOpen(x, "b")).toBe("d");
    expect(nextOpen(x, "d")).toBe("b");
    expect(nextOpen(x, "e")).toBe("b");
    // One that is not there any more: from the start.
    expect(nextOpen(x, "gone")).toBe("b");
    expect(nextOpen(section([answered("a"), card("b")]), "b")).toBeNull();
    expect(nextOpen(section([answered("a")]), null)).toBeNull();
    expect(nextOpen(section([]), null)).toBeNull();
  });

  it("nextOpen counts a page of rows as one, and finds it from one of its rows", () => {
    const x = section([card("a"), answered("b"), card("c")], {}, [single("a"), rows("rows:lines", "b", "c")]);
    expect(nextOpen(x, "a")).toBe("rows:lines");
    expect(nextOpen(x, "b")).toBe("a");
  });

  it("nextSection: the next part that is open and has something left", () => {
    const all = [section([answered("a")], { id: "c1" }), section([], { id: "c2", state: "waiting" }), section([answered("b")], { id: "c3" }), section([card("d")], { id: "c3:api" })];
    expect(nextSection(all, "c1")?.id).toBe("c3:api");
    expect(nextSection(all, "c3:api")).toBeNull();
    expect(nextSection(all, "gone")).toBeNull();
  });

  it("goOnText names the level or the container", () => {
    expect(goOnText({ level: "c2", title: "Containers" })).toBe("Go on with the containers (C2)");
    expect(goOnText({ level: "c3", title: "Components" })).toBe("Go on with the components (C3)");
    expect(goOnText({ level: "c3", title: "Inside API", container: { id: "api", name: "API" } })).toBe("Go on with the parts of API (C3)");
    expect(goOnText({ level: "c1", title: "People and systems" })).toBe("Go on with People and systems");
  });
});

describe("counts in words", () => {
  const counts = (over: Partial<InterviewSection["counts"]>): InterviewSection["counts"] => ({ total: 0, answered: 0, unknown: 0, left: 0, standing: 0, cards: { total: 0, left: 0 }, ...over });

  it("the position and the lines under the parts", () => {
    expect(positionText(6, 23)).toBe("Question 7 of 23");
    expect(growText(23)).toBe("23 questions so far; some answers add more.");
    expect(growText(1)).toBe("1 question so far; some answers add more.");
    expect(standingText(6)).toBe("6 standing questions added because the scan found little to ask about.");
    expect(standingText(1)).toBe("1 standing question added because the scan found little to ask about.");
    expect(standingText(0)).toBeNull();
  });

  it("the second line is there only where a page holds several answers", () => {
    expect(cardsText(counts({ total: 3, cards: { total: 3, left: 1 } }))).toBeNull();
    expect(cardsText(counts({ total: 3, cards: { total: 40, left: 12 } }))).toBe("They hold 40 single answers, 12 left.");
    expect(cardsText(counts({ total: 3, cards: { total: 40, left: 0 } }))).toBe("They hold 40 single answers, none left.");
  });

  it("canGrow: an answer that may still be given opens questions", () => {
    const opens = [{ key: "each", label: "Each", opens: true as const }];
    expect(canGrow({ cards: [card("a"), card("b", { choices: opens })] })).toBe(true);
    expect(canGrow({ cards: [card("a"), card("b", { choices: opens, state: "inModel" })] })).toBe(false);
  });

  it("a part in the list of parts", () => {
    const c = counts({ total: 12, answered: 4, unknown: 1, left: 7 });
    expect(sectionWords({ state: "open", counts: c })).toBe("5 of 12");
    expect(sectionWords({ state: "waiting", counts: c })).toBe("waits");
    expect(sectionWords({ state: "off", counts: c })).toBe("not asked");
    expect(sectionWords({ state: "final", counts: c })).toBe("final");
  });

  it("the end of a part", () => {
    expect(endText(counts({}), true)).toBe("There is nothing to ask here.");
    expect(endText(counts({ total: 23, answered: 23 }), true)).toBe("All 23 questions are answered.");
    expect(endText(counts({ total: 1, answered: 1 }), true)).toBe("The question is answered.");
    expect(endText(counts({ total: 23, left: 5 }), true)).toBe("5 questions are still open. You can build now; what is open stays “left”.");
    expect(endText(counts({ total: 23, left: 1 }), true)).toBe("1 question is still open. You can build now; what is open stays “left”.");
    expect(endText(counts({ total: 23, left: 5 }), false)).toBe("5 questions are still open.");
  });

  it("canBuild: not without a level of its own, a container, an answer, or while something is in the way", () => {
    const s = { level: "c1" as const, ready: 2 };
    expect(canBuild(s)).toBe(true);
    expect(canBuild({ ...s, level: null })).toBe(false);
    expect(canBuild({ ...s, ready: 0 })).toBe(false);
    expect(canBuild({ ...s, blocked: "Give the system a name first (step 1)." })).toBe(false);
    expect(canBuild({ ...s, draft: { draftId: "d", title: "D" } })).toBe(false);
    expect(canBuild({ ...s, level: "c3" })).toBe(false);
    expect(canBuild({ ...s, level: "c3", container: { id: "api", name: "API" } })).toBe(true);
  });

  it("the containers come after C1 only where they are asked", () => {
    const c1 = { level: "c1", state: "open" } as const;
    expect(buildText(c1, [c1, { level: "c2", state: "waiting" }])).toMatch(/apply it\. After that, dp asks about the containers \(C2\)\.$/);
    expect(buildText(c1, [c1, { level: "c2", state: "off" }])).toMatch(/apply it\.$/);
    expect(buildText({ level: "c2" }, [c1, { level: "c2", state: "open" }])).toMatch(/apply it\.$/);
  });

  it("the line on the Import page leaves out what has nothing left", () => {
    const levels = { about: counts({ left: 4 }), c1: counts({ left: 12 }), c2: counts({ left: 7 }), c3: counts({}) };
    const s = (questions: number, l = levels): InterviewSummary => ({ questions, levels: l, problem: null });
    expect(waitingText(s(23))).toBe("23 questions waiting: About 4, C1 12, C2 7");
    expect(waitingText(s(1, { ...levels, c1: counts({}), c2: counts({}), about: counts({ left: 1 }) }))).toBe("1 question waiting: About 1");
    expect(waitingText(s(0))).toBe("Every question dp has now is answered.");
  });

  it("a save", () => {
    expect(savedText(1, 23, 23)).toBe("Saved.");
    expect(savedText(1, 23, 25)).toBe("Saved. 2 questions added.");
    expect(savedText(1, 23, 24)).toBe("Saved. 1 question added.");
    expect(savedText(4, 23, 22)).toBe("4 answers saved.");
    expect(savedText(0, 23, 23)).toBe("0 answers saved.");
  });

  it("a group", () => {
    expect(groupText([card("a"), card("b", { state: "changed" }), answered("c"), answered("d", DONT_KNOW)])).toBe("4 found, 2 not answered");
    expect(groupText([answered("c")])).toBe("1 found, all answered");
    expect(groupText([card("a", { basis: "standing" }), card("b", { basis: "person" })])).toBe("2 questions, 2 not answered");
    expect(ownAnswerText(0)).toBeNull();
    expect(ownAnswerText(1)).toBe("1 more needs its own answer: dp could not back it with the code.");
    expect(ownAnswerText(2)).toBe("2 more need their own answer: dp could not back them with the code.");
  });

  it("how a card and a page stand", () => {
    expect(stateWords(card("a"))).toBe("not answered");
    expect(stateWords(card("a", { state: "changed" }))).toBe("look at it again");
    expect(stateWords(answered("a", DONT_KNOW))).toBe("I don't know");
    expect(stateWords(card("a", { state: "inModel" }))).toBe("in the model");
    expect(stateWords(answered("a", "no"))).toBe("No");
    expect(stateWords(answered("a", "gone"))).toBe("answered");
    expect(pageWords([answered("a", "no")], false)).toBe("No");
    expect(pageWords([answered("a"), card("b"), card("c", { state: "inModel" })], true)).toBe("2 of 3 answered");
    expect(pageWords([card("b")], true)).toBe("0 of 1 answered");
    expect([pageState([answered("a"), card("b")]), pageState([answered("a"), answered("b", DONT_KNOW)]), pageState([answered("a"), card("b", { state: "inModel" })])]).toEqual([
      "left",
      "unknown",
      "answered",
    ]);
  });

  it("the rejected ones, by level and at most so many", () => {
    const r = [
      { level: "c2", name: "Old job" },
      { level: "c3", name: "helpers" },
      { level: "c2", name: "Mail relay" },
    ] as const;
    expect(rejectedText(r)).toBe("C2: Old job, Mail relay; C3: helpers");
    expect(rejectedText(r, 1)).toBe("C2: Old job, and 2 more");
  });
});

describe("fields", () => {
  it("prefillOf: dp's own value, in the shape an answer keeps", () => {
    expect(prefillOf(text("n", "X"))).toBe("X");
    expect(prefillOf(text("n"))).toBe("");
    expect(prefillOf(ticks({ value: ["b"] }))).toEqual({ yes: ["b"], no: ["a", "c"] });
    expect(prefillOf({ key: "e", label: "E", kind: "each", items: options("x", "y"), options: options("keep", "back"), value: "keep" })).toEqual({ x: "keep", y: "keep" });
    expect(prefillOf({ key: "r", label: "R", kind: "rows", columns: [], max: 3 })).toEqual([]);
    expect(prefillOf({ key: "k", label: "K", kind: "keyCode", name: "API", paths: ["api"], max: 3 })).toEqual([]);
  });

  it("fieldValue: what was typed, else dp's value; a value of another shape starts afresh", () => {
    expect(fieldValue(text("n", "X"), {})).toBe("X");
    expect(fieldValue(text("n", "X"), { n: "" })).toBe("");
    expect(fieldValue(text("n", "X"), { n: ["a"] as never })).toBe("X");
    expect(fieldValue(ticks({ value: ["a"] }), { t: "a" })).toEqual({ yes: ["a"], no: ["b", "c"] });
    // A field with a name every object has.
    expect(fieldValue(text("constructor", "X"), {})).toBe("X");
  });

  it("fieldValue: an option that is gone counts as not picked, a typed one stays", () => {
    const pick: Of<"pick"> = { key: "p", label: "P", kind: "pick", options: options("a", "b"), value: "a", typed: "Another" };
    expect(fieldValue(pick, { p: "b" })).toBe("b");
    expect(fieldValue(pick, { p: "old" })).toBe("a");
    expect(fieldValue(pick, { p: "" })).toBe("");
    expect(fieldValue(pick, { p: "new:SAP" })).toBe("new:SAP");
    expect(fieldValue(ticks(), { t: { yes: ["a", "old", "new:Zed"], no: [] } })).toEqual({ yes: ["a", "new:Zed"], no: [] });
    const r: Of<"rows"> = { key: "r", label: "R", kind: "rows", max: 3, columns: [{ key: "to", label: "To", max: 9, options: options("a") }] };
    expect(fieldValue(r, { r: [{ to: "a" }, { to: "old", name: "N" }] })).toEqual([{ to: "a" }, { to: "", name: "N" }]);
  });

  it("fieldValue: an item with no decision yet gets dp's value", () => {
    const each: Of<"each"> = { key: "e", label: "E", kind: "each", items: options("x", "y"), options: options("keep", "back"), value: "keep" };
    expect(fieldValue(each, { e: { x: "back" } })).toEqual({ x: "back", y: "keep" });
    expect(cleanValue(each, { x: "back", y: "keep", gone: "back" })).toEqual({ x: "back", y: "keep" });
  });

  it("cleanValue: what is sent", () => {
    expect(cleanValue(text("n"), "  a b \n")).toBe("a b");
    expect(cleanValue(text("n"), "new:  ")).toBe("");
    // Every option a person saw and left is said, so one that comes later is known as new.
    expect(cleanValue(ticks(), { yes: ["b", "new:Zed"], no: [] })).toEqual({ yes: ["b", "new:Zed"], no: ["a", "c"] });
    const r: Of<"rows"> = {
      key: "r",
      label: "R",
      kind: "rows",
      max: 3,
      columns: [
        { key: "name", label: "Name", max: 9 },
        { key: "to", label: "To", max: 9 },
      ],
    };
    expect(cleanValue(r, [{ name: " A ", to: "" }, {}, { name: " ", to: "new:" }, { to: "B" }])).toEqual([{ name: "A" }, { to: "B" }]);
  });

  it("isEmptyValue and newOptions", () => {
    expect([isEmptyValue(text("n"), "  "), isEmptyValue(text("n"), "x"), isEmptyValue(ticks(), { yes: [], no: ["a"] }), isEmptyValue(ticks(), { yes: ["a"], no: [] })]).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect([...newOptions(ticks(), { yes: ["a"], no: ["b"] })]).toEqual(["c"]);
    // Nothing is new where nothing was answered.
    expect(newOptions(ticks(), undefined).size).toBe(0);
  });

  it("valueLines and proposalText: a value in words", () => {
    expect(valueLines(ticks(), { yes: ["b", "new:Zed"], no: [] })).toEqual(["L b", "Zed"]);
    expect(valueLines({ key: "p", label: "P", kind: "pick", options: options("a") }, "a")).toEqual(["L a"]);
    expect(valueLines({ key: "k", label: "K", kind: "keyCode", name: "API", paths: [], max: 3 }, [{ path: "a.ts", name: "run", line: 3 }, { path: "b.ts" }])).toEqual(["a.ts: run (line 3)", "b.ts"]);
    expect(proposalText({ fields: [text("n", "Stripe"), text("d", ""), text("e", "Payments")] })).toBe("Stripe · Payments");
  });
});

describe("a card's draft", () => {
  const withFields = card("a", {
    fields: [text("d", "dp's words", { required: true })],
    choices: [
      { key: "yes", label: "Yes", fields: [text("who", undefined, { required: true })] },
      { key: "no", label: "No" },
    ],
  });

  it("starts with the stored answer", () => {
    expect(draftOf(card("a"))).toEqual(NONE);
    expect(draftOf({ state: "answered", answer: answer("yes", { values: { d: "mine" }, note: "n", files: [{ code: "a.ts" }] }) })).toEqual({
      choice: "yes",
      values: { d: "mine" },
      note: "n",
      files: [{ code: "a.ts" }],
    });
  });

  it("to be answered again: no choice, dp's own old text gives way, what the person typed stays", () => {
    const d = draftOf({ state: "changed", answer: answer("yes", { values: { d: "dp's old words", who: "Ann" }, taken: { d: "scan" } }) });
    expect(d).toEqual({ choice: null, values: { who: "Ann" }, note: "", files: [] });
    expect(fieldValue(withFields.fields[0]!, d.values)).toBe("dp's words");
  });

  it("hasUnsaved: text, ticks, a note or a file; not a choice, not spaces, not dp's value typed again", () => {
    const base = draftOf(withFields);
    expect(hasUnsaved(withFields, base, base)).toBe(false);
    expect(hasUnsaved(withFields, { ...base, choice: "no" }, base)).toBe(false);
    expect(hasUnsaved(withFields, { ...base, values: { d: " dp's words " } }, base)).toBe(false);
    expect(hasUnsaved(withFields, { ...base, values: { d: "mine" } }, base)).toBe(true);
    expect(hasUnsaved(withFields, { ...base, values: { who: "Ann" } }, base)).toBe(true);
    expect(hasUnsaved(withFields, { ...base, values: { gone: "x" } }, base)).toBe(false);
    expect(hasUnsaved(withFields, { ...base, note: " x " }, base)).toBe(true);
    expect(hasUnsaved(withFields, { ...base, files: [{ code: "a.ts" }] }, base)).toBe(true);
  });

  it("missing: the first empty field that is needed; the card's own only for its first answer", () => {
    expect(missing(withFields, NONE)).toBeNull();
    expect(missing(withFields, { ...NONE, choice: "yes" })?.key).toBe("who");
    expect(missing(withFields, { ...NONE, choice: "yes", values: { d: " ", who: "Ann" } })?.key).toBe("d");
    expect(missing(withFields, { ...NONE, choice: "yes", values: { who: "Ann" } })).toBeNull();
    expect(missing(withFields, { ...NONE, choice: "no", values: { d: "" } })).toBeNull();
    expect(missing(withFields, { ...NONE, choice: DONT_KNOW })).toBeNull();
  });

  it("answerOf: every value the page shows, dp's own too, with the card's fingerprint", () => {
    expect(answerOf(withFields, { ...NONE, choice: "yes", values: { who: " Ann " }, note: " n ", files: [{ code: "a.ts" }] })).toEqual({
      choice: "yes",
      values: { d: "dp's words", who: "Ann" },
      note: "n",
      files: [{ code: "a.ts" }],
      of: "of-a",
    });
    // A field of another answer is not sent.
    expect(answerOf(withFields, { ...NONE, choice: "no", values: { who: "Ann" } })).toEqual({ choice: "no", values: { d: "dp's words" }, of: "of-a" });
    expect(answerOf(withFields, { ...NONE, choice: DONT_KNOW, values: { d: "x" }, note: "ask Bo" })).toEqual({ choice: DONT_KNOW, note: "ask Bo", of: "of-a" });
    expect(answerOf(card("b"), { ...NONE, choice: "yes" })).toEqual({ choice: "yes", of: "of-b" });
  });

  it("cardNames: the name where it says which one, else the question", () => {
    const names = cardNames([card("a", { name: "SendGrid" }), card("b", { name: "api" }), card("c", { name: "api" }), card("d")]);
    expect([...names]).toEqual([
      ["a", "SendGrid"],
      ["b", "What about b?"],
      ["c", "What about c?"],
      ["d", "What about d?"],
    ]);
  });

  it("byWhom leaves the name out where nobody is signed in", () => {
    expect(byWhom("Answered", "anna", "1/2/2026")).toBe("Answered by anna, 1/2/2026");
    expect(byWhom("Answered", null, "1/2/2026")).toBe("Answered 1/2/2026");
  });

  it("choiceLabel", () => {
    expect([choiceLabel(withFields, "no"), choiceLabel(withFields, DONT_KNOW), choiceLabel(withFields, "old")]).toEqual(["No", "I don't know", null]);
  });
});

describe("several cards at once", () => {
  const cards = [
    card("backed"),
    card("not-backed", { backed: false }),
    card("empty", { fields: [text("name", "", { required: true })] }),
    card("changed", { state: "changed", answer: answer("yes") }),
    answered("done"),
    card("main", { state: "inModel", choices: [] }),
  ];

  it("approvable: open, backed and with nothing empty; the others need their own answer", () => {
    const r = approvable(cards);
    expect(r.take.map((c) => c.id)).toEqual(["backed"]);
    expect(r.own).toBe(3);
  });

  it("Approve all of these: the fingerprint of each it takes, nothing else", () => {
    expect(pageBody(cards, {}, true)).toEqual({ body: { approve: { backed: "of-backed" } }, count: 1, own: 3, wrong: [] });
    expect(pageBody(cards, {}, false)).toEqual({ body: {}, count: 0, own: 4, wrong: [] });
  });

  it("a row a person changed is their own answer, in the same save", () => {
    const drafts = { backed: { ...NONE, choice: "no" }, empty: { ...NONE, choice: "yes", values: { name: "Ledger" } } };
    expect(pageBody(cards, drafts, true)).toEqual({
      body: { answers: { backed: { choice: "no", of: "of-backed" }, empty: { choice: "yes", values: { name: "Ledger" }, of: "of-empty" } } },
      count: 2,
      own: 2,
      wrong: [],
    });
  });

  it("nothing changed is not sent, an answer set back is taken away", () => {
    expect(pageBody(cards, { done: draftOf(cards[4]!) }, false).count).toBe(0);
    expect(pageBody(cards, { done: { ...draftOf(cards[4]!), choice: null } }, false)).toMatchObject({ body: { answers: { done: null } }, count: 1 });
  });

  it("an empty field and a text with no answer are said first", () => {
    const drafts = { empty: { ...NONE, choice: "yes" }, backed: { ...NONE, note: "hm" } };
    expect(pageBody(cards, drafts, false).wrong).toEqual([
      { card: "backed", field: null, message: "Pick an answer for this one." },
      { card: "empty", field: "name", message: "“name” is still empty." },
    ]);
  });

  it("the cards of a page keep its order and leave out what is not there", () => {
    const s = section(cards);
    expect(cardsOf(s, rows("r", "done", "gone", "backed")).map((c) => c.id)).toEqual(["done", "backed"]);
  });
});

describe("Add back on the Import page", () => {
  const field: InterviewField = {
    key: "folders",
    label: "Folders",
    kind: "each",
    items: [
      { id: "api/tests", label: "api/tests" },
      { id: "docs", label: "docs" },
    ],
    options: options("keep", "back", "leave"),
    value: "keep",
  };
  const folders = card("about:folders", { fields: [field], choices: [{ key: "set", label: "Save" }] });

  it("sends every row, with the one folder changed", () => {
    expect(addBackAnswer(folders, "api/tests")).toEqual({ choice: "set", values: { folders: { "api/tests": "back", docs: "keep" } }, of: "of-about:folders" });
    const before = { ...folders, state: "answered" as const, answer: answer("set", { values: { folders: { docs: "leave" } }, note: "n" }) };
    expect(addBackAnswer(before, "api/tests")).toEqual({ choice: "set", values: { folders: { "api/tests": "back", docs: "leave" } }, note: "n", of: "of-about:folders" });
  });

  it("does nothing for a folder the question does not list, or without the question", () => {
    expect(addBackAnswer(folders, "other")).toBeNull();
    expect(addBackAnswer(undefined, "docs")).toBeNull();
    expect(addBackAnswer(card("about:folders"), "docs")).toBeNull();
  });
});

describe("where a refusal stands", () => {
  const errors = [
    { pointer: "/answers/c1:a~1b/values/name", message: "too long" },
    { pointer: "/answers/c1:a~1b/values/rows/1/to", message: "same ends" },
    { pointer: "/answers/c1:a~1b/values/folders/api~1tests", message: "gone" },
    { pointer: "/answers/c1:a~1b/note", message: "a secret" },
    { pointer: "/answers/c1:a", message: "another card" },
  ];
  it("by field, row and item, for an ID with a slash too", () => {
    expect(fieldProblems(errors, "c1:a/b")).toEqual({ name: "too long", "rows/1/to": "same ends", "folders/api/tests": "gone" });
    expect(fieldProblems([{ pointer: "/answers/c1:a/b/values/name", message: "m" }], "c1:a/b")).toEqual({ name: "m" });
    expect(fieldProblems(errors, "c1:a")).toEqual({});
  });
  it("problemUnder and ofCard", () => {
    const p = fieldProblems(errors, "c1:a/b");
    expect([problemUnder(p, "name"), problemUnder(p, "rows"), problemUnder(p, "row")]).toEqual(["too long", "same ends", undefined]);
    // A problem of the whole row ("") is not one of its fields.
    expect(problemUnder({ "": "Pick an answer for this one." }, "name")).toBeUndefined();
    expect(ofCard(errors, "c1:a/b").length).toBe(4);
    expect(ofCard(errors, "c1:a").map((e) => e.message)).toEqual(["another card"]);
  });
});

describe("enterDoes", () => {
  const withFields = card("a", {
    choices: [
      { key: "yes", label: "Yes", fields: [text("who")] },
      { key: "no", label: "No" },
    ],
  });
  it("takes the first answer only where dp backs it or it is the only one", () => {
    expect(enterDoes(card("a"), NONE, false, false)).toBe("first");
    expect(enterDoes(card("a", { backed: false }), NONE, false, false)).toBeNull();
    expect(enterDoes(card("a", { backed: false, choices: [{ key: "set", label: "Save" }] }), NONE, false, false)).toBe("first");
    // To be answered again, it is like an open one.
    expect(enterDoes(card("a", { backed: false, state: "changed" }), NONE, false, false)).toBeNull();
  });
  it("saves an answer with fields open, and a changed one", () => {
    expect(enterDoes(withFields, { ...NONE, choice: "yes" }, false, false)).toBe("save");
    const done = answered("a");
    expect(enterDoes(done, { ...draftOf(done), note: "n" }, true, false)).toBe("save");
    expect(enterDoes(done, { ...draftOf(done), choice: "no" }, false, false)).toBe("save");
  });
  it("goes on where nothing was touched or nothing can be answered", () => {
    const done = answered("a", "no");
    expect(enterDoes(done, draftOf(done), false, false)).toBe("next");
    expect(enterDoes(card("a", { state: "inModel" }), NONE, false, false)).toBe("next");
    expect(enterDoes(card("a"), NONE, false, true)).toBe("next");
  });
  it("keysText says only what the keys do", () => {
    expect(keysText("first", 4)).toBe("Enter: first answer · 1 to 4: pick · 0: I don't know · ← →: other questions");
    expect(keysText("save", 1)).toBe("Enter: save · 1: pick · 0: I don't know · ← →: other questions");
    expect(keysText(null, 2)).toBe("1 to 2: pick · 0: I don't know · ← →: other questions");
    expect(keysText("next", 0)).toBe("Enter: go on · ← →: other questions");
  });
});

describe("interviewKey", () => {
  const press = (key: string, target: KeyTarget = "page", more: Partial<KeyPress> = {}): KeyPress => ({ key, mod: false, alt: false, shift: false, repeat: false, skip: false, target, ...more });
  const state = (more: Partial<KeyState> = {}): KeyState => ({ view: "card", busy: false, dialog: false, locked: false, choices: 3, enter: "first", ...more });
  const act = (e: KeyPress, s: KeyState = state()) => interviewKey(e, s).action;
  const TARGETS: KeyTarget[] = ["page", "button", "input", "area", "select", "radio"];

  it("Enter, by what has the focus and what it does on the card", () => {
    const table = TARGETS.map((t) => [t, ...(["first", "save", "next", null] as EnterDoes[]).map((enter) => act(press("Enter", t), state({ enter }))?.do ?? "-")]);
    expect(table).toEqual([
      ["page", "choose", "save", "next", "-"],
      ["button", "-", "-", "-", "-"],
      ["input", "choose", "save", "next", "-"],
      ["area", "-", "-", "-", "-"],
      ["select", "-", "-", "-", "-"],
      ["radio", "choose", "save", "next", "-"],
    ]);
    expect(act(press("Enter"))).toEqual({ do: "choose", index: 0 });
    // A page of rows and a part's page have no answer for a plain Enter.
    expect([act(press("Enter"), state({ view: "rows", enter: null })), act(press("Enter"), state({ view: "section", enter: null }))]).toEqual([null, null]);
    expect(act(press("Enter", "page", { alt: true }))).toBeNull();
  });

  it("a held Enter answers once, and so does one while a save runs", () => {
    for (const t of ["page", "button", "input", "radio"] as KeyTarget[]) {
      expect(interviewKey(press("Enter", t, { repeat: true }), state()), t).toEqual({ action: null, prevent: true, keep: true });
      expect(interviewKey(press("Enter", t), state({ busy: true })), t).toEqual({ action: null, prevent: true, keep: true });
    }
    // In a text it is a new line, and in a list it opens the list.
    for (const t of ["area", "select"] as KeyTarget[]) expect(interviewKey(press("Enter", t, { repeat: true }), state()), t).toEqual({ action: null, prevent: false, keep: false });
  });

  it("Ctrl or Cmd with Enter saves from a text, never from elsewhere, and only where something can be saved", () => {
    const mod = { mod: true };
    const table = TARGETS.map((t) => [t, ...(["first", "save", "next", null] as EnterDoes[]).map((enter) => act(press("Enter", t, mod), state({ enter }))?.do ?? "-")]);
    expect(table).toEqual([
      ["page", "-", "-", "-", "-"],
      ["button", "-", "-", "-", "-"],
      ["input", "choose", "save", "-", "-"],
      ["area", "choose", "save", "-", "-"],
      ["select", "-", "-", "-", "-"],
      ["radio", "-", "-", "-", "-"],
    ]);
    expect(act(press("Enter", "input", mod), state({ view: "rows", enter: null }))).toEqual({ do: "save" });
    expect(interviewKey(press("Enter", "area", mod), state({ view: "section", enter: null }))).toEqual({ action: null, prevent: true, keep: true });
    expect(act(press("Enter", "area", mod), state({ view: "rows", enter: null, locked: true }))).toBeNull();
  });

  it("the digits pick an answer on the page, and stay digits in a text", () => {
    const digits = ["0", "1", "2", "3", "4", "5", "9"];
    const of = (t: KeyTarget, s = state()) => digits.map((k) => act(press(k, t), s)).map((a) => (a === null ? "-" : a.do === "choose" ? a.index : a.do));
    for (const t of ["page", "button", "radio"] as KeyTarget[]) expect(of(t), t).toEqual(["dont-know", 0, 1, 2, "-", "-", "-"]);
    for (const t of ["input", "area", "select"] as KeyTarget[]) expect(of(t), t).toEqual(digits.map(() => "-"));
    expect(of("page", state({ choices: 4 }))[4]).toBe(3);
    // Not on a page of rows, not where nothing can be answered, not while a save runs.
    for (const s of [state({ view: "rows" }), state({ view: "section" }), state({ locked: true }), state({ busy: true })]) expect(of("page", s)).toEqual(digits.map(() => "-"));
    // A French keyboard types its digits with Shift.
    expect(act(press("1", "page", { shift: true }))).toEqual({ do: "choose", index: 0 });
    for (const more of [{ mod: true }, { alt: true }, { repeat: true }]) expect(act(press("1", "page", more))).toBeNull();
  });

  it("the arrows walk the questions, but not in a text, a list or a set of radios", () => {
    const of = (t: KeyTarget, s = state()) => ["ArrowLeft", "ArrowRight"].map((k) => act(press(k, t), s)?.do ?? "-");
    for (const t of ["page", "button"] as KeyTarget[]) expect(of(t), t).toEqual(["previous", "next"]);
    for (const t of ["input", "area", "select", "radio"] as KeyTarget[]) expect(of(t), t).toEqual(["-", "-"]);
    expect(of("page", state({ view: "rows" }))).toEqual(["previous", "next"]);
    expect(of("page", state({ locked: true }))).toEqual(["previous", "next"]);
    expect(of("page", state({ view: "section" }))).toEqual(["-", "-"]);
    for (const more of [{ mod: true }, { alt: true }, { shift: true }, { repeat: true }]) expect(act(press("ArrowRight", "page", more))).toBeNull();
    expect(act(press("ArrowRight"), state({ busy: true }))).toBeNull();
  });

  it("keeps from the hidden diagram what would change it, and lets the app's own keys pass", () => {
    const keep = (key: string, more: Partial<KeyPress> = {}, s = state()) => {
      const r = interviewKey(press(key, "page", more), s);
      return [r.keep, r.prevent];
    };
    for (const key of ["Delete", "Backspace", "F2", "l", "L", "ArrowUp", "ArrowDown"]) expect(keep(key), key).toEqual([true, false]);
    for (const key of ["z", "Z", "y", "d", "v"]) expect(keep(key, { mod: true }), key).toEqual([true, false]);
    for (const key of ["?", "Escape", "Tab", "a", "z"]) expect(keep(key), key).toEqual([false, false]);
    for (const key of ["k", "s", "c"]) expect(keep(key, { mod: true }), key).toEqual([false, false]);
    // On a part's page the arrows do nothing, and still do not move a selected box.
    expect(keep("ArrowLeft", {}, state({ view: "section" }))).toEqual([true, false]);
  });

  it("leaves every key to an open dialog, and to whoever took it already", () => {
    for (const key of ["Enter", "1", "0", "ArrowRight", "Delete"]) {
      expect(interviewKey(press(key), state({ dialog: true })), key).toEqual({ action: null, prevent: false, keep: false });
      expect(interviewKey(press(key, "page", { skip: true }), state()).action, key).toBeNull();
    }
  });
});
