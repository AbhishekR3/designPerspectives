/** The guided import's words and rules (COD-17, ui/src/pages/interviewText.ts): where an address leads and what comes next, every count in words, what a field shows and sends, "Approve all of these" and one save for a page of rows, where a refusal stands, and the full table of what each key does. */

import { describe, expect, it } from "vitest";
import { DONT_KNOW_LABEL as SERVER_DONT_KNOW } from "../../src/import/interviewFamilies.js";
import { INTERVIEW_LIMITS } from "../../src/import/interviewState.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import { DONT_KNOW, type FilledCard, type FilledField, type InterviewAnswer, type InterviewDropped, type InterviewPage, type InterviewSection, type InterviewSummary } from "../../src/shared/types.js";
import { buildRefusal, canBuildDraft } from "../../ui/src/pages/importPermissions.js";
import {
  addBackAnswer,
  afterBmo,
  answerOf,
  answerLabel,
  approvable,
  buildText,
  byWhom,
  canBuild,
  canGrow,
  cardNames,
  changedBy,
  cardsOf,
  cardsText,
  choiceLabel,
  cleanValue,
  CONTEXT_MAX,
  DONT_KNOW_LABEL,
  draftOf,
  droppedIn,
  emptyText,
  endText,
  enterDoes,
  fieldProblems,
  fieldValue,
  FILES_MAX,
  firstProblem,
  goOnText,
  groupDraft,
  groupText,
  growText,
  hasUnsaved,
  homePathText,
  interviewKey,
  isEmptyValue,
  keysText,
  leftText,
  levelsLeft,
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
  problemsByCard,
  problemUnder,
  proposalText,
  rejectedText,
  rowsKeysText,
  savedText,
  sectionWords,
  standingText,
  startOf,
  stateWords,
  valueLines,
  waitingText,
  withField,
  withoutAnswer,
  withoutCard,
  withPending,
  wouldText,
  type CardDraft,
  type EnterDoes,
  type KeyPress,
  type KeyState,
  type KeyTarget,
} from "../../ui/src/pages/interviewText.js";

type Of<K extends FilledField["kind"]> = Extract<FilledField, { kind: K }>;

const text = (key: string, value?: string, more: Partial<Of<"text">> = {}): Of<"text"> => ({ key, label: key, kind: "text", max: 200, ...(value === undefined ? {} : { value }), ...more });
const options = (...ids: string[]) => ids.map((id) => ({ id, label: `L ${id}` }));
const ticks = (more: Partial<Of<"ticks">> = {}): Of<"ticks"> => ({ key: "t", label: "Ticks", kind: "ticks", options: options("a", "b", "c"), ...more });

function card(id: string, more: Partial<FilledCard> = {}): FilledCard {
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
const answered = (id: string, choice = "yes", more: Partial<FilledCard> = {}) => card(id, { state: choice === DONT_KNOW ? "unknown" : "answered", answer: answer(choice), ...more });

function section(cards: FilledCard[], more: Partial<InterviewSection> = {}, pages?: InterviewPage[]): InterviewSection {
  const p = pages ?? cards.map((c) => ({ id: c.id, title: c.id, group: "g", rows: false, cards: [c.id] }));
  const left = p.filter((x) => pageState(cards.filter((c) => x.cards.includes(c.id))) === "left").length;
  return {
    id: "c1",
    level: "c1",
    title: "People and systems",
    state: "open",
    groups: [{ id: "g", step: 2, title: "Systems" }],
    lists: {},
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

describe("answers without a question", () => {
  const entry = (id: string, ...also: string[]): InterviewDropped => ({ id, choice: "yes", by: null, at: "2026-01-01T00:00:00Z", ...(also.length ? { also } : {}) });
  const all = [
    entry("about:folders"),
    entry("c1:system:Stripe", "c1:system:Stripe~line"),
    entry("c2:api"),
    entry("c3:ask:gone:entry", "c3:ask:gone:missing"),
    entry("c3:api/orders"),
    entry("el:api~about", "el:api~owner"),
    entry("el:bank~about"),
    entry("el:orders~about", "el:orders~files"),
    entry("rel:shop--bank~label"),
    entry("bmo:c2:object:cache"),
    entry("bmo:c3:gone:object:queue"),
    entry("check:i-7"),
  ];
  const listed = (sections: string[]) =>
    sections.map((id) =>
      droppedIn(
        sections.map((x) => ({ id: x })),
        id,
        all,
      ).map((d) => d.id),
    );

  it("stand with the part of their level, the ones of things main had too; the containers share theirs", () => {
    expect(listed(["about", "c1", "c2", "c3:shop", "c3:site"])).toEqual([
      ["about:folders", "check:i-7"],
      ["c1:system:Stripe", "el:bank~about", "rel:shop--bank~label"],
      ["c2:api", "el:api~about", "bmo:c2:object:cache"],
      ["c3:ask:gone:entry", "c3:api/orders", "el:orders~about", "bmo:c3:gone:object:queue"],
      [],
    ]);
  });

  it("each stands in one place, also when its level has no part", () => {
    for (const sections of [["about"], ["about", "c1"], ["about", "c1", "c2", "c3"], ["about", "c1", "c2", "c3:a", "c3:b", "c3:c"]])
      expect(listed(sections).flat().sort(), sections.join()).toEqual(all.map((d) => d.id).sort());
  });
});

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

  it("nextSection: the next open part with something left, then the ones before it, then the same one again", () => {
    const open = (id: string) => section([card(`${id}:x`)], { id });
    const done = (id: string) => section([answered(`${id}:x`)], { id });
    const waits = (id: string) => section([], { id, state: "waiting" });
    expect(nextSection([done("c1"), waits("c2"), done("c3"), open("c3:api")], "c1")?.id).toBe("c3:api");
    // Forward first, so one description left in a part does not hold the next level back.
    expect(nextSection([open("c1"), open("c2")], "c1")?.id).toBe("c2");
    // The last container is applied and an earlier one is open.
    expect(nextSection([done("c1"), done("c2"), done("c3"), open("c3:api"), open("c3:jobs")], "c3:jobs")?.id).toBe("c3:api");
    // Nothing else is open: the part itself, for the questions its own draft brought.
    expect(nextSection([done("c1"), done("c2"), open("c3:jobs")], "c3:jobs")?.id).toBe("c3:jobs");
    expect(nextSection([done("c1"), done("c2")], "c2")).toBeNull();
    expect(nextSection([open("c1")], "gone")).toBeNull();
  });

  it("BMO's questions lead to the answers that wait for their draft, else to the next part with something left", () => {
    const part = (id: string, more: Partial<InterviewSection> = {}, open = true) => section([open ? card(`${id}:x`) : answered(`${id}:x`)], { id, ...more });
    const c1 = part("c1");
    const c2 = (more: Partial<InterviewSection>, open: boolean) => part("c2", { level: "c2", title: "Containers", ...more }, open);
    const c3 = (more: Partial<InterviewSection>) => part("c3:api", { level: "c3", title: "Inside API", container: { id: "api", name: "API" }, ...more }, false);
    const bmo = part("bmo", { level: null, title: "Questions from BMO" });
    const leads = (may: boolean, ...sections: InterviewSection[]) => {
      const next = afterBmo([...sections, bmo], may);
      return next && [next.to.id, next.text];
    };
    expect(leads(true, c1, c2({ ready: 1 }, true))).toEqual(["c2", "Go on with the containers (C2)"]);
    expect(leads(true, c1, c2({ ready: 1 }, false))).toEqual(["c2", "Build the draft of Containers (1 answer ready)"]);
    expect(leads(true, c1, c3({ ready: 2 }))).toEqual(["c3:api", "Build the draft of the parts of API (2 answers ready)"]);
    expect(leads(true, c1, c2({ ready: 2, draft: { draftId: "d", title: "D" } }, false))).toEqual(["c1", "Go on with People and systems"]);
    expect(leads(true, c1, c2({ ready: 2, blocked: "Name the system first." }, false))).toEqual(["c1", "Go on with People and systems"]);
    expect(leads(false, c1, c2({ ready: 2 }, false))).toEqual(["c1", "Go on with People and systems"]);
    expect(leads(false, part("c1", {}, false), c2({ ready: 2 }, false))).toBeNull();
    expect(leads(true, part("c1", {}, false))).toBeNull();
  });

  it("a draft of the answers is offered to who may import, make a draft and change it", () => {
    const may = (over: { import?: boolean; createDraft?: boolean }, ...permissions: Parameters<typeof canBuildDraft>[0]["permissions"]) =>
      canBuildDraft({ can: { import: true, createDraft: true, ...over } as Parameters<typeof canBuildDraft>[0]["can"], permissions });
    expect(may({}, "draft.edit")).toBe(true);
    expect(may({}, "draft.edit.any")).toBe(true);
    expect(may({})).toBe(false);
    expect(may({ import: false }, "draft.edit")).toBe(false);
    expect(may({ createDraft: false }, "draft.edit")).toBe(false);
  });

  it("who may not build a draft is told which permission is missing, in the words of the People page", () => {
    const why = (permissions: Parameters<typeof canBuildDraft>[0]["permissions"], over: { readOnlyServer?: boolean; me?: null } = {}) =>
      buildRefusal({
        can: { import: permissions.includes("import"), createDraft: permissions.includes("draft.create") } as Parameters<typeof canBuildDraft>[0]["can"],
        permissions,
        me: { name: "Kim" } as Parameters<typeof buildRefusal>[0]["me"],
        readOnlyServer: false,
        ...over,
      });
    expect(why(["import", "draft.create", "draft.edit"])).toBeNull();
    expect(why(["import", "draft.create", "draft.edit.any"])).toBeNull();
    expect(why(["import"])).toBe("Your role cannot make a draft here. That needs the permission “Start a draft”.");
    expect(why(["import", "draft.create"])).toBe("Your role cannot make a draft here. That needs the permission “Change one's own drafts (model, title, description)”.");
    expect(why([], { readOnlyServer: true })).toBe("This server is read-only: no draft can be made.");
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
    expect(standingText(6)).toBe("6 general questions added, because the scan found little to ask about.");
    expect(standingText(1)).toBe("1 general question added, because the scan found little to ask about.");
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
    // Nothing is said of more questions once every one is answered.
    expect(canGrow({ cards: [card("a", { state: "answered" }), card("b", { choices: opens, state: "answered" })] })).toBe(false);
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
    expect(buildText(c1, [c1, { level: "c2", state: "waiting" }])).toMatch(/apply it\. After that, dP asks about the containers \(C2\)\.$/);
    expect(buildText(c1, [c1, { level: "c2", state: "off" }])).toMatch(/apply it\.$/);
    expect(buildText({ level: "c2" }, [c1, { level: "c2", state: "open" }])).toMatch(/apply it\.$/);
  });

  it("the line on the Import page names the one level that waits, or each with its number", () => {
    const levels = { about: counts({ left: 4 }), c1: counts({ left: 12 }), c2: counts({ left: 7 }), c3: counts({}) };
    const none = { about: counts({}), c1: counts({}), c2: counts({}), c3: counts({}) };
    const s = (questions: number, l: InterviewSummary["levels"] = levels): InterviewSummary => ({ questions, levels: l, problem: null });
    expect(waitingText(s(23))).toBe("23 questions waiting: About 4, C1 12, C2 7");
    expect(waitingText(s(7, { ...none, c3: counts({ left: 7 }) }))).toBe("7 questions waiting in C3");
    expect(waitingText(s(1, { ...none, about: counts({ left: 1 }) }))).toBe("1 question waiting in About");
    expect(waitingText(s(0))).toBe("Every question dP has now is answered.");
  });

  it("the candidates of the levels in scope only: not the source files, not the questions about the system", () => {
    const level = (id: string, candidates: number, undecided: number, inScope = true) => ({ level: id, candidates, undecided, inScope }) as never;
    const levels = [level("c1", 0, 0), level("c2", 2, 1), level("c3", 9, 9, false), level("c4", 400, 400)];
    expect(levelsLeft(levels)).toEqual({ candidates: 2, undecided: 1 });
    expect(leftText({ candidates: 2, undecided: 1 })).toBe("1 of 2 candidates decided");
    expect(leftText({ candidates: 14, undecided: 0 })).toBe("All 14 candidates decided");
    expect(leftText({ candidates: 1, undecided: 0 })).toBe("The one candidate is decided");
    expect(leftText({ candidates: 0, undecided: 0 })).toBe("No candidates to decide");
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
    expect(ownAnswerText(1)).toBe("1 more needs its own answer: dP could not back it with the code.");
    expect(ownAnswerText(2)).toBe("2 more need their own answer: dP could not back them with the code.");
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

  it("an answered card says what was typed, not only which answer: the name that will be there, the rows, the ticks", () => {
    const part = card("p", {
      name: "src/events",
      choices: [
        { key: "yes", label: "Yes, add it" },
        { key: "rename", label: "Yes, under another name", fields: [text("name", "Events", { required: true })] },
        { key: "no", label: "No" },
      ],
      fields: [text("technology", "TypeScript")],
    });
    const now = (choice: string, values?: InterviewAnswer["values"]) => stateWords({ ...part, state: "answered", answer: answer(choice, values ? { values } : {}) });
    expect(now("rename", { name: "Orders" })).toBe("Yes, under another name: Orders");
    // The name dp gives it is not the folder's.
    expect(now("yes", { technology: "TypeScript" })).toBe("Yes, add it: Events");
    expect(now("no")).toBe("No");
    // Before the answer, the same name stands in the list beside "Approve all of these".
    expect(wouldText(part)).toBe("Events · TypeScript");
    expect(wouldText({ ...part, name: "Events" })).toBe("TypeScript");

    const some = card("s", {
      choices: [
        { key: "some", label: "These", fields: [{ key: "r", label: "R", kind: "rows", max: 9, columns: [{ key: "name", label: "Name", max: 99 }] }] },
        { key: "none", label: "None" },
      ],
    });
    const rows = (...names: string[]) => stateWords({ ...some, state: "answered", answer: answer("some", { values: { r: names.map((name) => ({ name })) } }) });
    expect(rows("SAP")).toBe("These: SAP");
    expect(rows("SAP", "Mail", "Old files", "Print", "Fax")).toBe("These: SAP, Mail, Old files and 2 more");
    expect(rows("x".repeat(200))).toBe(`These: ${"x".repeat(59)}…`);
    // A row in short is what it names, or the two ends of a line: its other columns stand on the question's own page.
    const wide = card("w", {
      choices: [
        {
          key: "some",
          label: "These",
          fields: [
            {
              key: "r",
              label: "R",
              kind: "rows",
              max: 9,
              columns: [
                { key: "name", label: "Part", max: 99 },
                { key: "path", label: "File", max: 99 },
              ],
            },
          ],
        },
      ],
    });
    const parts: Record<string, string>[] = [{ name: "Reader", path: "report.py" }, { name: "Total" }];
    expect(stateWords({ ...wide, state: "answered", answer: answer("some", { values: { r: parts } }) })).toBe("Reader, Total");
    const ends = [
      { id: "a", label: "Reader" },
      { id: "b", label: "Total" },
    ];
    const lines = card("l", {
      choices: [
        {
          key: "some",
          label: "These",
          fields: [
            {
              key: "r",
              label: "R",
              kind: "rows",
              max: 9,
              columns: [
                { key: "from", label: "From", max: 99, options: ends },
                { key: "to", label: "To", max: 99, options: ends },
                { key: "what", label: "What passes", max: 99 },
              ],
            },
          ],
        },
        { key: "none", label: "None" },
      ],
    });
    expect(stateWords({ ...lines, state: "answered", answer: answer("some", { values: { r: [{ from: "b", to: "a", what: "Asks for the rows from" }] } }) })).toBe("These: Total → Reader");
    // What follows a ";" is about the rest, not about what is named here.
    const ticked = card("t", {
      choices: [
        { key: "some", label: "The ticked ones; the others are libraries", fields: [ticks()] },
        { key: "none", label: "None" },
      ],
    });
    expect(stateWords({ ...ticked, state: "answered", answer: answer("some", { values: { t: { yes: ["a"], no: ["b", "c"] } } }) })).toBe("The ticked ones: L a");
    // The only answer there is ("Save") says nothing: the value does.
    const only = card("n", { choices: [{ key: "set", label: "Save" }], fields: [text("name", "ferry")] });
    expect(stateWords({ ...only, state: "answered", answer: answer("set", { values: { name: "Island Ferries" } }) })).toBe("Island Ferries");
    expect(stateWords({ ...only, state: "answered", answer: answer("set", { values: { name: "" } }) })).toBe("answered");
  });

  it("the label of an answer stands above its values only where it says something", () => {
    const save = { key: "set", label: "Save" };
    const name = [text("name", "ferry")];
    // The only choice keeps what stands in the fields: the value is the answer.
    const only = card("n", { choices: [save], fields: name });
    expect(answerLabel(only, "set")).toBeNull();
    // The same button beside another answer ("Leave it as it is"), which does say something.
    const label = card("l", { choices: [save, { key: "keep", label: "Leave it as it is" }], fields: [text("label", "")] });
    expect(["set", "keep"].map((k) => answerLabel(label, k))).toEqual([null, "Leave it as it is"]);
    expect(stateWords({ ...label, state: "answered", answer: answer("set", { values: { label: "Orders" } }) })).toBe("Orders");
    expect(stateWords({ ...label, state: "answered", answer: answer("keep", { values: { label: "Orders" } }) })).toBe("Leave it as it is");
    // An only choice with nothing to fill in is the answer itself, and so is "I don't know".
    const no = card("b", { choices: [{ key: "no", label: "No" }] });
    expect(answerLabel(no, "no")).toBe("No");
    expect(stateWords({ ...no, state: "answered", answer: answer("no") })).toBe("No");
    expect([answerLabel(only, DONT_KNOW), answerLabel(label, DONT_KNOW), answerLabel(no, DONT_KNOW)]).toEqual([DONT_KNOW_LABEL, DONT_KNOW_LABEL, DONT_KNOW_LABEL]);
    // One of several answers keeps its label, with fields of the card or of its own.
    expect(answerLabel(card("y", { fields: name }), "yes")).toBe("Yes");
    expect(answerLabel(only, "old")).toBeNull();
  });

  it("the rejected ones, by level, with who rejected them, and at most so many", () => {
    const r = [
      { level: "c2", name: "Old job", by: "Ann" },
      { level: "c3", name: "helpers", by: null },
      { level: "c2", name: "Mail relay", by: "Ben" },
    ] as const;
    expect(rejectedText(r)).toBe("C2: Old job (Ann), Mail relay (Ben); C3: helpers");
    expect(rejectedText(r, 1)).toBe("C2: Old job (Ann), and 2 more");
  });
});

describe("fields", () => {
  it("prefillOf: dP's own value, in the shape an answer keeps", () => {
    expect(prefillOf(text("n", "X"))).toBe("X");
    expect(prefillOf(text("n"))).toBe("");
    expect(prefillOf(ticks({ value: ["b"] }))).toEqual({ yes: ["b"], no: ["a", "c"] });
    expect(prefillOf({ key: "e", label: "E", kind: "each", items: options("x", "y"), options: options("keep", "back"), value: "keep" })).toEqual({ x: "keep", y: "keep" });
    expect(prefillOf({ key: "r", label: "R", kind: "rows", columns: [], max: 3 })).toEqual([]);
    expect(prefillOf({ key: "k", label: "K", kind: "keyCode", name: "API", paths: ["api"], max: 3 })).toEqual([]);
  });

  it("fieldValue: what was typed, else dP's value; a value of another shape starts afresh", () => {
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

  it("fieldValue: an item with no decision yet gets dP's value", () => {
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
    fields: [text("d", "dP's words", { required: true })],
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

  it("to be answered again: no choice, dP's own old text gives way, what the person typed stays", () => {
    const d = draftOf({ state: "changed", answer: answer("yes", { values: { d: "dP's old words", who: "Ann" }, taken: { d: "scan" } }) });
    expect(d).toEqual({ choice: null, values: { who: "Ann" }, note: "", files: [] });
    expect(fieldValue(withFields.fields[0]!, d.values)).toBe("dP's words");
    // BMO's words that a person approved are nobody else's to replace.
    expect(draftOf({ state: "changed", answer: answer("yes", { values: { d: "BMO's words" }, taken: { d: "bmo" } }) }).values).toEqual({ d: "BMO's words" });
  });

  it("withoutAnswer: what was not saved stays once the answer is taken away, and nothing of the answer does", () => {
    const base = draftOf({ state: "answered", answer: answer("yes", { values: { d: "stored", who: "Ann" }, note: "old", files: [{ code: "a.ts" }] }) });
    expect(withoutAnswer(withFields, base, base)).toEqual(NONE);
    expect(withoutAnswer(withFields, { ...base, values: { d: "mine", who: " Ann " } }, base)).toEqual({ ...NONE, values: { d: "mine" } });
    // Text of another answer that was picked and not saved.
    expect(withoutAnswer(withFields, { ...base, choice: "no", note: "new" }, base)).toEqual({ ...NONE, note: "new" });
    expect(withoutAnswer(withFields, { ...base, files: [{ code: "a.ts" }, { code: "b.ts" }] }, base)).toEqual({ ...NONE, files: [{ code: "a.ts" }, { code: "b.ts" }] });
    // An emptied field is no text.
    expect(withoutAnswer(withFields, { ...base, note: " " }, base).note.trim()).toBe("");
    const filled = { ...base, choice: "no", picked: "no", values: { d: "of BMO", who: "Ann" }, filled: { d: "of BMO" }, pending: { who: "B" } };
    expect(withoutAnswer(withFields, filled, base)).toEqual({ ...NONE, values: { d: "of BMO" }, filled: { d: "of BMO" }, pending: { who: "B" } });
  });

  it("hasUnsaved: text, ticks, a note or a file; not a choice, not spaces, not dP's value typed again", () => {
    const base = draftOf(withFields);
    expect(hasUnsaved(withFields, base, base)).toBe(false);
    expect(hasUnsaved(withFields, { ...base, choice: "no" }, base)).toBe(false);
    expect(hasUnsaved(withFields, { ...base, values: { d: " dP's words " } }, base)).toBe(false);
    expect(hasUnsaved(withFields, { ...base, values: { d: "mine" } }, base)).toBe(true);
    expect(hasUnsaved(withFields, { ...base, values: { who: "Ann" } }, base)).toBe(true);
    expect(hasUnsaved(withFields, { ...base, values: { gone: "x" } }, base)).toBe(false);
    expect(hasUnsaved(withFields, { ...base, note: " x " }, base)).toBe(true);
    expect(hasUnsaved(withFields, { ...base, files: [{ code: "a.ts" }] }, base)).toBe(true);
  });

  it("hasUnsaved: the order in which boxes were ticked says nothing", () => {
    const c = card("t", { fields: [ticks()] });
    const base = { ...NONE, choice: "yes", values: { t: { yes: ["a", "new:Zed", "b"], no: ["c"] } } };
    expect(hasUnsaved(c, { ...base, values: { t: { yes: ["b", "a", "new:Zed"], no: [] } } }, base)).toBe(false);
    expect(hasUnsaved(c, { ...base, values: { t: { yes: ["b", "a"], no: [] } } }, base)).toBe(true);
  });

  it("changedBy: another answer counts too, and what was set back does not", () => {
    const base = draftOf(withFields);
    expect(changedBy(withFields, { ...base, choice: "no" })).toBe(true);
    expect(changedBy(withFields, { ...base, note: "x" })).toBe(true);
    expect(changedBy(withFields, { ...base, values: { d: "dP's words" } })).toBe(false);
  });

  it("what is typed or picked and not added yet is part of the answer: asked about, checked and saved", () => {
    const code: FilledField = { key: "code", label: "Files", kind: "keyCode", name: "API", paths: ["api"], max: 2, required: true };
    const c = card("a", {
      choices: [
        { key: "some", label: "These", fields: [ticks({ typed: "Another one", required: true }), code] },
        { key: "none", label: "None" },
      ],
    });
    const d: CardDraft = { ...NONE, choice: "some", values: { t: { yes: ["a"], no: [] } }, pending: { t: " Auditors ", code: "api/run.ts" } };
    expect(hasUnsaved(c, { ...NONE, pending: { t: "Auditors" } }, NONE)).toBe(true);
    expect(hasUnsaved(c, { ...NONE, pending: { t: "  " } }, NONE)).toBe(false);
    expect(missing(c, { ...NONE, choice: "some", pending: { t: "Auditors" } })?.key).toBe("code");
    expect(missing(c, { ...d, values: {} })).toBeNull();
    expect(answerOf(c, { ...d, choice: "some" }).values).toEqual({ t: { yes: ["a", "new:Auditors"], no: ["b", "c"] }, code: [{ path: "api/run.ts" }] });
    expect(pageBody([c], { a: d }, false).count).toBe(1);
    // Not twice, not over the limit, and nothing is left pending after it.
    expect(withPending(c, { ...d, values: { t: { yes: ["new:Auditors"], no: [] }, code: [{ path: "api/run.ts" }] } })).toMatchObject({
      values: { t: { yes: ["new:Auditors"], no: [] }, code: [{ path: "api/run.ts" }] },
    });
    const full = [{ path: "a.ts" }, { path: "b.ts" }];
    expect(withPending(c, { ...d, values: { code: full } }).values.code).toEqual(full);
    expect(withPending(c, d).pending).toBeUndefined();
    expect(withPending(c, NONE)).toBe(NONE);
  });

  it("withField: a value, the add box of a field, or both at once", () => {
    const typed = withField(NONE, "t", undefined, "Aud");
    expect(typed).toEqual({ ...NONE, pending: { t: "Aud" } });
    expect(withField(typed, "code", undefined, "a.ts").pending).toEqual({ t: "Aud", code: "a.ts" });
    expect(withField(typed, "t", { yes: ["new:Aud"], no: [] }, "")).toEqual({ ...NONE, values: { t: { yes: ["new:Aud"], no: [] } } });
    // A change of the value alone leaves the box as it is.
    expect(withField(typed, "t", { yes: ["a"], no: [] })).toEqual({ ...NONE, values: { t: { yes: ["a"], no: [] } }, pending: { t: "Aud" } });
  });

  it("missing: the first empty field that is needed; the card's own only for its first answer", () => {
    expect(missing(withFields, NONE)).toBeNull();
    expect(missing(withFields, { ...NONE, choice: "yes" })?.key).toBe("who");
    expect(missing(withFields, { ...NONE, choice: "yes", values: { d: " ", who: "Ann" } })?.key).toBe("d");
    expect(missing(withFields, { ...NONE, choice: "yes", values: { who: "Ann" } })).toBeNull();
    expect(missing(withFields, { ...NONE, choice: "no", values: { d: "" } })).toBeNull();
    expect(missing(withFields, { ...NONE, choice: DONT_KNOW })).toBeNull();
  });

  it("answerOf: every value the page shows, dP's own too, with the card's fingerprint", () => {
    expect(answerOf(withFields, { ...NONE, choice: "yes", values: { who: " Ann " }, note: " n ", files: [{ code: "a.ts" }] })).toEqual({
      choice: "yes",
      values: { d: "dP's words", who: "Ann" },
      note: "n",
      files: [{ code: "a.ts" }],
      of: "of-a",
    });
    // A field of another answer is not sent.
    expect(answerOf(withFields, { ...NONE, choice: "no", values: { who: "Ann" } })).toEqual({ choice: "no", values: { d: "dP's words" }, of: "of-a" });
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
    // A general question about a container is not the container, also when it is the only one in the list.
    expect(cardNames([card("c3:ask:api:missing", { name: "api" })]).get("c3:ask:api:missing")).toBe("What about c3:ask:api:missing?");
  });

  it("byWhom leaves the name out where nobody is signed in", () => {
    expect(byWhom("Answered", "anna", "1/2/2026")).toBe("Answered by anna, 1/2/2026");
    expect(byWhom("Answered", null, "1/2/2026")).toBe("Answered 1/2/2026");
  });

  it("the dialog for a file outside the code says what happens to a home folder", () => {
    expect(homePathText(true)).toMatch(/dP writes your home folder as ~\//);
    expect(homePathText(false)).toMatch(/as you type it.*Start it with ~\//);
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

  it("Approve all of these takes the question on screen as it stands there, and dP's first answer only where dP backs it", () => {
    const backed = card("b", { fields: [text("d", "dP's words")] });
    const bare = card("u", { backed: false });
    // Nothing touched: like every other one.
    expect(groupDraft(backed, NONE)).toBeNull();
    // Text typed on a proposal of dp: that proposal, with the text.
    expect(groupDraft(backed, { ...NONE, values: { d: "mine" } })).toEqual({ ...NONE, choice: "yes", values: { d: "mine" } });
    // An answer picked and not saved is the answer, whether dp backs the card or not.
    expect(groupDraft(backed, { ...NONE, choice: "no" })?.choice).toBe("no");
    expect(groupDraft(bare, { ...NONE, choice: "no" })?.choice).toBe("no");
    // A note on one dp cannot back is no answer: it stays open.
    expect(groupDraft(bare, { ...NONE, note: "only scripts" })).toBeNull();
    expect(pageBody([bare, backed], {}, true)).toMatchObject({ body: { approve: { b: "of-b" } }, own: 1 });
    // One to look at again, and one answered "I don't know", are not approved with the rest.
    expect(groupDraft(card("c", { state: "changed", answer: answer("yes") }), { ...NONE, note: "x" })).toBeNull();
    const unknown = answered("k", DONT_KNOW);
    expect(groupDraft(unknown, { ...draftOf(unknown), choice: null, note: "x" })).toBeNull();
  });

  it("the cards of a page keep its order and leave out what is not there", () => {
    const s = section(cards);
    expect(cardsOf(s, rows("r", "done", "gone", "backed")).map((c) => c.id)).toEqual(["done", "backed"]);
  });

  it("a row with ticks: what is ticked already is part of the answer, and what was seen and left is sent too", () => {
    const parts = ticks({ key: "parts", label: "Parts", options: options("api", "web"), value: ["api"], required: true });
    const c = card("c2:touch:mail", {
      backed: false,
      choices: [
        { key: "parts", label: "These parts", fields: [parts, text("label")] },
        { key: "none", label: "None of them directly" },
      ],
    });
    const picked: CardDraft = { ...NONE, choice: "parts" };
    expect(pageBody([c], { [c.id]: picked }, false)).toMatchObject({ body: { answers: { [c.id]: { choice: "parts", values: { parts: { yes: ["api"], no: ["web"] } } } } }, count: 1, wrong: [] });
    // Ticks alone say which answer is meant, and none ticked is said at the row.
    const none = withField(picked, "parts", { yes: [], no: ["api", "web"] });
    expect(pageBody([c], { [c.id]: none }, false).wrong).toEqual([{ card: c.id, field: "parts", message: emptyText("Parts") }]);
    const both = answerOf(c, { ...picked, choice: "parts", values: { parts: { yes: ["api", "web"], no: [] } } });
    const stored = { ...c, state: "answered" as const, answer: answer("parts", { values: both.values! }) };
    expect(stateWords(stored)).toContain("These parts: L api, L web");
    expect(changedBy(stored, draftOf(stored))).toBe(false);
    expect(changedBy(stored, withField(draftOf(stored), "parts", { yes: ["web"], no: ["api"] }))).toBe(true);
  });
});

describe("Add back on the Import page", () => {
  const field: FilledField = {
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

describe("a refusal, card by card", () => {
  const failed = {
    at: "rows:lines",
    message: 'Say what passes, not "Uses". This looks like it holds a secret value.',
    errors: [
      { pointer: "/answers/c1:b/values/label", message: 'Say what passes, not "Uses".' },
      { pointer: "/answers/c1:c~1d/note", message: "This looks like it holds a secret value." },
      { pointer: "/answers/c1:e/values/rows/1/to", message: "Same ends." },
    ],
  };
  const ids = ["c1:a", "c1:b", "c1:c/d", "c1:e"];

  it("goes to the first card of the page it names, at the field, or at the answer where it names no field", () => {
    expect(firstProblem(failed.errors, ids)).toEqual({ card: "c1:b", field: "label" });
    expect(firstProblem(failed.errors, ["c1:e", "c1:b"])).toEqual({ card: "c1:e", field: "rows" });
    expect(firstProblem(failed.errors, ["c1:c/d"])).toEqual({ card: "c1:c/d", field: null });
    expect(firstProblem([{ pointer: "", message: "The network is down." }], ids)).toBeNull();
  });

  it("names the card of each problem, once", () => {
    const twice = [...failed.errors, { pointer: "/answers/c1:e/values/rows/2/to", message: "Same ends." }];
    expect(problemsByCard(twice, ids)).toEqual({
      cards: [
        { card: "c1:b", message: 'Say what passes, not "Uses".' },
        { card: "c1:c/d", message: "This looks like it holds a secret value." },
        { card: "c1:e", message: "Same ends." },
      ],
      rest: [],
    });
    expect(problemsByCard([{ pointer: "/context/c1", message: "too long" }], ids)).toEqual({ cards: [], rest: ["too long"] });
  });

  it("ends for a card a person changes, and stays for the others", () => {
    const next = withoutCard(failed, "c1:b")!;
    expect(next.errors.map((e) => e.pointer)).toEqual(["/answers/c1:c~1d/note", "/answers/c1:e/values/rows/1/to"]);
    expect(next.message).toBe("This looks like it holds a secret value. Same ends.");
    expect(withoutCard(failed, "c1:a")).toBe(failed);
    expect(withoutCard({ ...failed, errors: failed.errors.slice(0, 1) }, "c1:b")).toBeNull();
    // It names no card (the network): the next change ends it.
    expect(withoutCard({ ...failed, errors: [] }, "c1:b")).toBeNull();
  });
});

describe("enterDoes", () => {
  const withFields = card("a", {
    choices: [
      { key: "yes", label: "Yes", fields: [text("who")] },
      { key: "no", label: "No" },
    ],
  });
  it("takes the first answer only where dP backs it or it is the only one", () => {
    expect(enterDoes(card("a"), NONE, false, false)).toBe("first");
    expect(enterDoes(card("a", { backed: false }), NONE, false, false)).toBeNull();
    expect(enterDoes(card("a", { backed: false, choices: [{ key: "set", label: "Save" }] }), NONE, false, false)).toBe("first");
  });
  it("does nothing on a question that is asked again until an answer is picked", () => {
    // "No" to a box that is on main since, or a thing somebody deleted: Enter must not turn it into dp's first answer.
    const again = answered("a", "no", { state: "changed", note: "It is in the model now." });
    expect(enterDoes(again, draftOf(again), false, false)).toBeNull();
    expect(enterDoes(again, { ...draftOf(again), note: "n" }, true, false)).toBeNull();
    expect(enterDoes(again, { ...draftOf(again), choice: "no" }, false, false)).toBe("save");
    const only = card("a", { state: "changed", choices: [{ key: "set", label: "Save", fields: [] }], fields: [text("owner", "Ann")] });
    expect(enterDoes(only, draftOf(only), false, false)).toBeNull();
    // Its one answer is "Save", so there is none to pick: a text typed now is saved by Enter, as in any form.
    expect(enterDoes(only, { ...draftOf(only), values: { owner: "Bob" } }, true, false)).toBe("first");
  });
  it("saves the picked answer once more after a save that failed, never another one", () => {
    expect(enterDoes(card("a"), { ...NONE, choice: "no" }, false, false)).toBe("save");
    expect(enterDoes(card("a"), { ...NONE, choice: "dont-know" }, false, false)).toBe("save");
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
    // In a list, a tick or a large text box Enter alone does not save.
    expect(keysText("save", 2, true)).toBe("Enter: save · Ctrl/Cmd+Enter: save from any field · 1 to 2: pick · 0: I don't know · ← →: other questions");
    expect(keysText("next", 2, true)).not.toMatch(/Ctrl/);
    // In a text of several lines Enter, the digits and the arrows belong to the text.
    expect(keysText("first", 4, true, "area")).toBe("Ctrl/Cmd+Enter: save as the first answer");
    expect(keysText("save", 4, true, "area")).toBe("Ctrl/Cmd+Enter: save");
    expect([keysText("next", 4, true, "area"), keysText(null, 4, true, "area")]).toEqual(["", ""]);
    // A list opens or moves with them, a check box keeps the arrows for the page, a line of text has Enter as in any form.
    expect(keysText("save", 3, true, "select")).toBe("Ctrl/Cmd+Enter: save");
    expect(keysText("save", 3, true, "radio")).toBe("Ctrl/Cmd+Enter: save");
    expect(keysText("save", 3, true, "tick")).toBe("Ctrl/Cmd+Enter: save · ← →: other questions");
    expect(keysText("save", 3, true, "input")).toBe("Enter: save · Ctrl/Cmd+Enter: save from any field");
    expect(keysText("save", 3, true, "answer")).toBe("1 to 3: pick · 0: I don't know · ← →: other questions");
    for (const at of ["button", "page"] as const) expect(keysText("save", 3, true, at), at).toBe("← →: other questions");
    expect([rowsKeysText(true, "select"), rowsKeysText(true, "input"), rowsKeysText(true, "tick"), rowsKeysText(false, "button")]).toEqual([
      "Ctrl/Cmd+Enter: save",
      "Ctrl/Cmd+Enter: save",
      "Ctrl/Cmd+Enter: save · ← →: other questions",
      "← →: other questions",
    ]);
  });
});

describe("interviewKey", () => {
  const press = (key: string, target: KeyTarget = "question", more: Partial<KeyPress> = {}): KeyPress => ({ key, mod: false, alt: false, shift: false, repeat: false, skip: false, target, ...more });
  const state = (more: Partial<KeyState> = {}): KeyState => ({ view: "card", busy: false, dialog: false, locked: false, choices: 3, enter: "first", ...more });
  const act = (e: KeyPress, s: KeyState = state()) => interviewKey(e, s).action;
  const TARGETS: KeyTarget[] = ["question", "answer", "input", "tick", "radio", "area", "select", "button", "page"];

  it("the line of keys promises what the keys do, wherever the focus is", () => {
    for (const target of TARGETS)
      for (const enter of ["first", "save", "next", null] as const)
        for (const [choices, locked] of [
          [3, false],
          [0, true],
        ] as const) {
          // A card where nothing can be answered only goes on.
          if (locked && enter !== "next") continue;
          const at = `${target} ${enter} ${locked}`;
          const s = state({ enter, choices, locked });
          const line = keysText(enter, choices, true, target);
          expect(/(^|· )Enter: /.test(line), `Enter, ${at}`).toBe(act(press("Enter", target), s) !== null);
          expect(/: pick/.test(line), `digits, ${at}`).toBe(act(press("1", target), s) !== null);
          expect(line.includes(`0: `), `0, ${at}`).toBe(act(press("0", target), s) !== null);
          expect(line.includes("← →"), `arrows, ${at}`).toBe(act(press("ArrowRight", target), s) !== null);
          // On the question the line names it for the fields that are open, where it works.
          const mod = act(press("Enter", target, { mod: true }), s) !== null;
          expect(line.includes("Ctrl/Cmd+Enter"), `Ctrl+Enter, ${at}`).toBe(target === "question" ? enter === "first" || enter === "save" : mod);
          const rows = rowsKeysText(!locked, target);
          const inRows = state({ view: "rows", enter: null, choices: 0, locked });
          expect(rows.includes("Ctrl/Cmd+Enter"), `rows, Ctrl+Enter, ${at}`).toBe(act(press("Enter", target, { mod: true }), inRows) !== null);
          expect(rows.includes("← →"), `rows, arrows, ${at}`).toBe(act(press("ArrowRight", target), inRows) !== null);
        }
  });
  it("Enter, by what has the focus and what it does on the card", () => {
    const table = TARGETS.map((t) => [t, ...(["first", "save", "next", null] as EnterDoes[]).map((enter) => act(press("Enter", t), state({ enter }))?.do ?? "-")]);
    expect(table).toEqual([
      ["question", "choose", "save", "next", "-"],
      // The browser presses the answer the focus is on.
      ["answer", "-", "-", "-", "-"],
      // A one-line text saves as in any form; every other control keeps Enter for itself.
      ["input", "choose", "save", "next", "-"],
      ["tick", "-", "-", "-", "-"],
      ["radio", "-", "-", "-", "-"],
      ["area", "-", "-", "-", "-"],
      ["select", "-", "-", "-", "-"],
      ["button", "-", "-", "-", "-"],
      ["page", "-", "-", "-", "-"],
    ]);
    expect(act(press("Enter"))).toEqual({ do: "choose", index: 0 });
    // A page of rows and a part's page have no answer for a plain Enter.
    expect([act(press("Enter"), state({ view: "rows", enter: null })), act(press("Enter"), state({ view: "section", enter: null }))]).toEqual([null, null]);
    expect(act(press("Enter", "question", { alt: true }))).toBeNull();
  });

  it("a held Enter answers once, and so does one while a save runs", () => {
    for (const t of ["question", "answer", "button", "input", "tick", "radio", "page"] as KeyTarget[]) {
      expect(interviewKey(press("Enter", t, { repeat: true }), state()), t).toEqual({ action: null, prevent: true, keep: true });
      expect(interviewKey(press("Enter", t), state({ busy: true })), t).toEqual({ action: null, prevent: true, keep: true });
    }
    // In a text it is a new line, and in a list it opens the list.
    for (const t of ["area", "select"] as KeyTarget[]) expect(interviewKey(press("Enter", t, { repeat: true }), state()), t).toEqual({ action: null, prevent: false, keep: false });
  });

  it("Ctrl or Cmd with Enter saves from every field, never from elsewhere, and only where something can be saved", () => {
    const mod = { mod: true };
    const table = TARGETS.map((t) => [t, ...(["first", "save", "next", null] as EnterDoes[]).map((enter) => act(press("Enter", t, mod), state({ enter }))?.do ?? "-")]);
    expect(table).toEqual([
      ["question", "-", "-", "-", "-"],
      ["answer", "-", "-", "-", "-"],
      ["input", "choose", "save", "-", "-"],
      ["tick", "choose", "save", "-", "-"],
      ["radio", "choose", "save", "-", "-"],
      ["area", "choose", "save", "-", "-"],
      ["select", "choose", "save", "-", "-"],
      ["button", "-", "-", "-", "-"],
      ["page", "-", "-", "-", "-"],
    ]);
    expect(act(press("Enter", "input", mod), state({ view: "rows", enter: null }))).toEqual({ do: "save" });
    expect(interviewKey(press("Enter", "area", mod), state({ view: "section", enter: null }))).toEqual({ action: null, prevent: true, keep: true });
    expect(act(press("Enter", "area", mod), state({ view: "rows", enter: null, locked: true }))).toBeNull();
  });

  it("the digits pick an answer while the focus is on the question or on an answer, and nowhere else", () => {
    const digits = ["0", "1", "2", "3", "4", "5", "9"];
    const of = (t: KeyTarget, s = state()) => digits.map((k) => act(press(k, t), s)).map((a) => (a === null ? "-" : a.do === "choose" ? a.index : a.do));
    for (const t of ["question", "answer"] as KeyTarget[]) expect(of(t), t).toEqual(["dont-know", 0, 1, 2, "-", "-", "-"]);
    for (const t of TARGETS.filter((x) => x !== "question" && x !== "answer")) expect(of(t), t).toEqual(digits.map(() => "-"));
    expect(of("question", state({ choices: 4 }))[4]).toBe(3);
    // Not on a page of rows, not where nothing can be answered, not while a save runs.
    for (const s of [state({ view: "rows" }), state({ view: "section" }), state({ locked: true }), state({ busy: true })]) expect(of("question", s)).toEqual(digits.map(() => "-"));
    // A French keyboard types its digits with Shift.
    expect(act(press("1", "question", { shift: true }))).toEqual({ do: "choose", index: 0 });
    for (const more of [{ mod: true }, { alt: true }, { repeat: true }]) expect(act(press("1", "question", more))).toBeNull();
  });

  it("the arrows walk the questions, but not in a text, a list or a set of radios", () => {
    const of = (t: KeyTarget, s = state()) => ["ArrowLeft", "ArrowRight"].map((k) => act(press(k, t), s)?.do ?? "-");
    for (const t of ["question", "answer", "tick", "button", "page"] as KeyTarget[]) expect(of(t), t).toEqual(["previous", "next"]);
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
      expect(interviewKey(press(key, "question", { skip: true }), state()).action, key).toBeNull();
    }
  });
});
