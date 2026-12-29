/** BMO in the guided import, the page's rules (COD-17, Wave 15b, ui/src/pages/interviewBmoText.ts and interviewText.ts): where a suggestion stands and what its button says and does, that nothing of BMO is ever saved, approved or taken by Enter before a person put it there, what an answer to one of BMO's questions changes on the checklist, how BMO is asked and by whom, and the words that keep BMO's part apart from dp's. */

import { describe, expect, it } from "vitest";
import { bmoLineId, bmoObjectId, checkCardId } from "../../src/shared/interviewIds.js";
import { DONT_KNOW, type FilledCard, type FilledField, type InterviewBmo, type InterviewSection, type InterviewSuggestion, type InterviewSummary, type KeyCodeEntry } from "../../src/shared/types.js";
import { partsRefusal as refusal } from "../../ui/src/common/importPartsText.js";
import {
  askable,
  askMode,
  askOf,
  asksLabels,
  bmoLines,
  bmoLinesText,
  bmoPill,
  cardLabel,
  checklistChange,
  COMMAND_CANNOT,
  heldBy,
  hintButton,
  hintLine,
  hintName,
  hintPlaces,
  hintRead,
  hintsByCard,
  hasRoom,
  mayAskBmo,
  NO_HINTS,
  NO_LLM,
  notesOf,
  pageMark,
  partsOf,
  partWords,
  placed,
  problemLines,
  PROPOSED,
  proposedBy,
  runText,
  takeHint,
  takesDpsTexts,
  type AskMode,
  type PlacedSuggestion,
} from "../../ui/src/pages/interviewBmoText.js";
import {
  answerOf,
  approvable,
  bmoWords,
  changedBy,
  draftOf,
  dpWould,
  enterDoes,
  fromBmo,
  goOnText,
  groupDraft,
  groupText,
  hasUnsaved,
  nextSection,
  pageBody,
  waitingText,
  withField,
  type CardDraft,
} from "../../ui/src/pages/interviewText.js";

type Of<K extends FilledField["kind"]> = Extract<FilledField, { kind: K }>;
const text = (key: string, value?: string, more: Partial<Of<"text">> = {}): Of<"text"> => ({ key, label: key, kind: "text", max: 200, ...(value === undefined ? {} : { value }), ...more });
const option = (id: string, label: string) => ({ id, label });

function card(id: string, more: Partial<FilledCard> = {}): FilledCard {
  return {
    id,
    step: 2,
    group: "g",
    question: `What about ${id}?`,
    name: id,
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
const suggestion = (s: Partial<InterviewSuggestion> & { card: string }): InterviewSuggestion => ({ cites: [], ...s });
const hintsOf = (...list: InterviewSuggestion[]) => ({ list, also: [] });
/** The one suggestion of a card, placed. */
const only = (c: FilledCard, s: InterviewSuggestion): PlacedSuggestion => {
  const all = placed(c, hintsOf(s));
  expect(all).toHaveLength(1);
  return all[0]!;
};
const NONE: CardDraft = { choice: null, values: {}, note: "", files: [] };

/** One of each place a suggestion can have. */
const described = card("Payments", { fields: [text("description", "Takes payments"), text("technology")] });
const DESCRIPTION = suggestion({ card: "Payments", field: "description", value: "Takes card payments for orders" });
const renamed = card("api", {
  choices: [
    { key: "yes", label: "Yes" },
    { key: "rename", label: "Yes, under another name", fields: [text("name", "api", { required: true })] },
    { key: "no", label: "No" },
  ],
});
const NAME = suggestion({ card: "api", choice: "rename", field: "name", value: "Order API" });
const line = card("web > api", {
  choices: [
    { key: "yes", label: "Yes" },
    { key: "turn", label: "Yes, but the other way round" },
    { key: "no", label: "No" },
  ],
});
const TURN = suggestion({ card: "web > api", choice: "turn" });
const uses = card("Ann", {
  choices: [
    { key: "all", label: "The whole system" },
    { key: "parts", label: "Only some parts", fields: [{ key: "parts", label: "Which", kind: "ticks", options: [option("web", "Web"), option("api", "API")] }] },
  ],
});
const TICK = suggestion({ card: "Ann", choice: "parts", field: "parts", value: { tick: "api" } });
const webhook = card("hook", { choices: [{ key: "system", label: "A system", fields: [{ key: "who", label: "Which one", kind: "pick", options: [option("s1", "Stripe"), option("s2", "SAP")] }] }] });
const PICK = suggestion({ card: "hook", choice: "system", field: "who", value: { tick: "s2" } });
const files = card("orders files", {
  name: "Orders",
  choices: [{ key: "set", label: "Save", fields: [{ key: "code", label: "Key code", kind: "keyCode", name: "Orders", paths: ["src/orders"], max: 5 }] }],
});
const CODE: KeyCodeEntry[] = [{ path: "src/orders/a.ts", name: "place" }, { path: "src/orders/b.ts" }];
const FILES = suggestion({ card: "orders files", choice: "set", field: "code", value: CODE });

describe("where a suggestion stands", () => {
  it("below a field of the card, or with the other answer it belongs to; one with no place on the card is not shown", () => {
    const at = (c: FilledCard, s: InterviewSuggestion) => {
      const p = only(c, s);
      return [p.choice?.key ?? null, p.field?.key ?? null, p.option?.label ?? null];
    };
    expect(at(described, DESCRIPTION)).toEqual([null, "description", null]);
    expect(at(renamed, NAME)).toEqual(["rename", "name", null]);
    expect(at(line, TURN)).toEqual(["turn", null, null]);
    expect(at(uses, TICK)).toEqual(["parts", "parts", "API"]);
    expect(at(webhook, PICK)).toEqual(["system", "who", "SAP"]);
    expect(at(files, FILES)).toEqual(["set", "code", null]);
    // An answer, a field, an option or a kind of value the card does not have (any more).
    for (const s of [
      { ...NAME, choice: "gone" },
      { ...DESCRIPTION, field: "gone" },
      { ...DESCRIPTION, value: undefined },
      { ...TICK, value: { tick: "gone" } },
      { ...TICK, value: "API" },
      { ...FILES, value: "src/orders/a.ts" },
      { ...DESCRIPTION, value: { tick: "x" } },
      suggestion({ card: "Payments" }),
    ])
      expect(
        placed(
          [described, renamed, uses, files].find((c) => c.id === s.card)!,
          hintsOf(s),
        ),
      ).toEqual([]);
  });

  it("below its field while the answer it belongs to is picked, else below that answer", () => {
    const shown = (c: FilledCard, list: InterviewSuggestion[], choice: string | null) => {
      const place = hintPlaces(placed(c, hintsOf(...list)), choice);
      const keys = (ps: readonly PlacedSuggestion[]) => ps.map((p) => p.s.field ?? p.s.choice);
      const fields = [null, ...c.choices.map((x) => x.key)].flatMap((of) => ["label", "name", "description"].flatMap((k) => keys(place.field(k, of)).map((x) => `${of}/${x}`)));
      return { fields, below: keys(place.answers), at: Object.fromEntries(c.choices.map((x) => [x.key, keys(place.answer(x.key))]).filter(([, l]) => l!.length)) };
    };
    expect(shown(described, [DESCRIPTION], null)).toEqual({ fields: ["null/description"], below: [], at: {} });
    expect(shown(renamed, [NAME], null)).toMatchObject({ below: ["name"], at: { rename: ["name"] } });
    expect(shown(renamed, [NAME], "rename")).toEqual({ fields: ["rename/name"], below: [], at: {} });
    // The label of a line is a field of the card, and BMO's words for it are for the other direction: they come after that is picked.
    const both = card("web > api", { choices: line.choices, fields: [text("label", "Calls", { required: true })] });
    const label = suggestion({ card: both.id, choice: "turn", field: "label", value: "Pushes prices to" });
    expect(shown(both, [TURN, label], null)).toEqual({ fields: [], below: ["turn"], at: { turn: ["turn"] } });
    expect(shown(both, [TURN, label], "yes")).toEqual({ fields: [], below: ["turn"], at: { turn: ["turn"] } });
    expect(shown(both, [TURN, label], "turn")).toMatchObject({ fields: ["null/label"] });
    const p = only(both, label);
    expect([p.own, hintRead(p), hintRead(p, true)]).toEqual([
      true,
      "label (“Yes, but the other way round”): BMO suggests “Pushes prices to”",
      // Right below that answer the answer is not said again.
      "label: BMO suggests “Pushes prices to”",
    ]);
    const turned = takeHint(both, NONE, only(both, TURN));
    expect(answerOf(both, { ...takeHint(both, turned, p), choice: "turn" })).toMatchObject({ choice: "turn", values: { label: "Pushes prices to" }, filled: ["label"] });
    // Without a word of BMO's on the direction itself, one press picks it and fills the label.
    expect(shown(both, [label], null)).toEqual({ fields: [], below: ["label"], at: { turn: ["label"] } });
    expect(takeHint(both, NONE, p)).toMatchObject({ choice: "turn", values: { label: "Pushes prices to" } });
  });

  it("is found by its card, with the files BMO counts to it", () => {
    const by = hintsByCard({ suggestions: [DESCRIPTION, NAME, { ...DESCRIPTION, field: "technology" }], also: [{ card: "api", paths: ["src/x"] }], runs: {}, notes: [] });
    expect(by.get("Payments")!.list.map((s) => s.field)).toEqual(["description", "technology"]);
    expect(by.get("api")).toEqual({ list: [NAME], also: ["src/x"] });
    expect(hintsByCard(undefined).size).toBe(0);
  });
});

describe("what its line and its button say", () => {
  const all: [FilledCard, InterviewSuggestion, string, string, string][] = [
    [described, DESCRIPTION, "BMO suggests “Takes card payments for orders”", "Use this", "Use this: what BMO suggests for description, Payments"],
    [renamed, NAME, "BMO suggests “Order API”", "Use this name", "Use this name: what BMO suggests for name, api"],
    [line, TURN, "BMO suggests the answer “Yes, but the other way round”", "Use this direction", "Use this direction: what BMO suggests for web > api"],
    [uses, TICK, "BMO suggests “API”", "Tick API", "Tick API: what BMO suggests for Which, Ann"],
    [webhook, PICK, "BMO suggests “SAP”", "Pick SAP", "Pick SAP: what BMO suggests for Which one, hook"],
    [files, FILES, "BMO suggests src/orders/a.ts: place, src/orders/b.ts", "Use these files", "Use these files: what BMO suggests for Key code, Orders"],
    // A note is stored with the file, so it is in view before anybody takes it.
    [
      files,
      { ...FILES, value: [{ path: "src/orders/a.ts", name: "place", note: "The way in" }] },
      "BMO suggests src/orders/a.ts: place, “The way in”",
      "Use these files",
      "Use these files: what BMO suggests for Key code, Orders",
    ],
  ];
  it.each(all)("%#: the button's name starts with what is written on it, and says the field and the card", (c, s, said, button, name) => {
    const p = only(c, s);
    expect([hintLine(p), hintButton(p), hintName(p, cardLabel(c))]).toEqual([said, button, name]);
    expect(name.startsWith(button)).toBe(true);
    // Where nothing can be changed the line stands alone, so it says the field too.
    expect(hintRead(p)).toBe(p.field ? `${p.field.label}: ${said}` : said);
  });
  it("a card without a name is called by its question", () => expect(cardLabel({ question: "What is it for?" })).toBe("What is it for?"));
});

describe("a press on the button", () => {
  it("fills the field and nothing else: no answer is picked on a question's own page, and the draft is unsaved", () => {
    const p = only(described, DESCRIPTION);
    expect(heldBy(NONE, p)).toBe(false);
    const d = takeHint(described, NONE, p);
    expect(d).toEqual({ ...NONE, values: { description: DESCRIPTION.value }, filled: { description: DESCRIPTION.value } });
    expect([heldBy(d, p), hasUnsaved(described, d, NONE), fromBmo(described, d)]).toEqual([true, true, true]);
    // Spaces do not bring the line back; another word does.
    expect(heldBy(withField(d, "description", " Takes card  payments for orders "), p)).toBe(true);
    expect(heldBy(withField(d, "description", "Takes payments"), p)).toBe(false);
  });

  it("on a page of rows what is filled in is the first answer, as what is typed there is; an answer that is picked stays", () => {
    const p = only(described, DESCRIPTION);
    expect(takeHint(described, NONE, p, true).choice).toBe("yes");
    expect(takeHint(described, { ...NONE, choice: DONT_KNOW }, p, true).choice).toBe("yes");
    expect(takeHint(described, { ...NONE, choice: "no" }, p, true).choice).toBe("no");
    // "I don't know" writes nothing, so on a question's own page another answer has to be picked.
    expect(takeHint(described, { ...NONE, choice: DONT_KNOW }, p).choice).toBe(null);
    expect(takeHint(described, { ...NONE, choice: "yes" }, p).choice).toBe("yes");
  });

  it("a name picks its own answer and fills it; a direction only picks it, and that alone is unsaved work", () => {
    for (const row of [false, true]) {
      const name = takeHint(renamed, { ...NONE, choice: "yes" }, only(renamed, NAME), row);
      expect([name.choice, name.values, hasUnsaved(renamed, name, NONE)]).toEqual(["rename", { name: "Order API" }, true]);
      const turn = takeHint(line, NONE, only(line, TURN), row);
      expect([turn.choice, turn.values, hasUnsaved(line, turn, NONE), fromBmo(line, turn)]).toEqual(["turn", {}, true, true]);
      expect(heldBy(turn, only(line, TURN))).toBe(true);
      expect(changedBy(line, turn)).toBe(true);
    }
    // The person picks another answer after it: nothing of BMO is left.
    const back = { ...takeHint(line, NONE, only(line, TURN)), choice: "yes" };
    expect([hasUnsaved(line, back, NONE), fromBmo(line, back)]).toEqual([false, false]);
  });

  it("a tick is added to the others, a pick replaces the one before, files fill the empty list", () => {
    const some = { ...NONE, choice: "parts", values: { parts: { yes: ["web"], no: ["api"] } } };
    const ticked = takeHint(uses, some, only(uses, TICK));
    expect([ticked.values.parts, heldBy(ticked, only(uses, TICK)), ticked.filled]).toEqual([{ yes: ["web", "api"], no: [] }, true, undefined]);
    expect(takeHint(uses, ticked, only(uses, TICK)).values.parts).toEqual({ yes: ["web", "api"], no: [] });
    const picked = takeHint(webhook, { ...NONE, choice: "system", values: { who: "s1" } }, only(webhook, PICK));
    expect([picked.values.who, heldBy(picked, only(webhook, PICK))]).toEqual(["s2", true]);
    const listed = takeHint(files, NONE, only(files, FILES));
    expect([listed.choice, listed.values.code, heldBy(listed, only(files, FILES))]).toEqual(["set", CODE, true]);
  });

  it("files join the ones the person has, up to the most the field takes, and a list with something of BMO's says so until the person changes it", () => {
    const p = only(files, FILES);
    const has = (...code: KeyCodeEntry[]): CardDraft => ({ ...NONE, choice: "set", values: { code } });
    const mine = { path: "src/orders/mine.ts" };
    const joined = takeHint(files, has(mine), p);
    const all = [mine, ...CODE];
    expect([joined.values.code, heldBy(joined, p), joined.filled, fromBmo(files, joined)]).toEqual([all, true, { code: all }, true]);
    expect(answerOf(files, { ...joined, choice: "set" })).toMatchObject({ values: { code: all }, filled: ["code"] });
    const changed = withField(joined, "code", all.slice(1));
    expect([fromBmo(files, changed), heldBy(changed, p)]).toEqual([false, true]);
    expect(answerOf(files, { ...changed, choice: "set" })).not.toHaveProperty("filled");
    // One that is there already stays as the person has it.
    const noted = { ...CODE[0]!, note: "Start here" };
    expect(takeHint(files, has(noted), p).values.code).toEqual([noted, CODE[1]]);
    // Picked in the list and not added yet: the person has it too.
    const picked = takeHint(files, withField({ ...NONE, choice: "set" }, "code", undefined, mine.path), p);
    expect([picked.values.code, picked.pending, picked.filled]).toEqual([all, undefined, { code: all }]);
    // The field takes five.
    const four = ["1", "2", "3", "4"].map((n) => ({ path: `src/orders/${n}.ts` }));
    const full = takeHint(files, has(...four), p);
    expect([full.values.code, heldBy(full, p), hasRoom(has(...four), p), hasRoom(full, p)]).toEqual([[...four, CODE[0]], false, true, false]);
    expect(takeHint(files, full, p).values.code).toEqual(full.values.code);
    expect(hasRoom(withField(has(...four), "code", undefined, mine.path), p)).toBe(false);
    expect([hasRoom(NONE, p), hasRoom(NONE, only(described, DESCRIPTION)), hasRoom(NONE, only(uses, TICK))]).toEqual([true, true, true]);
  });
});

describe("what a move asks about on an answered question", () => {
  const asks = (c: FilledCard, base: CardDraft, s: InterviewSuggestion, after: (d: CardDraft) => CardDraft = (d) => d) => {
    const d = after(takeHint(c, base, only(c, s)));
    return hasUnsaved(c, d, base) && fromBmo(c, d);
  };
  const yes: CardDraft = { ...NONE, choice: "yes" };
  const some: CardDraft = { ...NONE, choice: "parts", values: { parts: { yes: ["web"], no: ["api"] } } };
  it("everything a button put there", () => {
    expect(asks(line, yes, TURN)).toBe(true);
    expect(asks(renamed, yes, NAME)).toBe(true);
    expect(asks(described, yes, DESCRIPTION)).toBe(true);
    expect(asks(uses, { ...NONE, choice: "all" }, TICK)).toBe(true);
    expect(asks(webhook, { ...NONE, choice: "system", values: { who: "s1" } }, PICK)).toBe(true);
    // Also where the answer it belongs to was the stored one already.
    expect(asks(uses, some, TICK)).toBe(true);
    expect(asks(files, { ...NONE, choice: "set", values: { code: [{ path: "src/orders/mine.ts" }] } }, FILES)).toBe(true);
    // A direction that is a field of the question itself.
    const way = card("Stripe", { fields: [{ key: "way", label: "Direction", kind: "pick", options: [option("out", "From us"), option("in", "To us")], value: "out" }] });
    expect(asks(way, yes, suggestion({ card: "Stripe", field: "way", value: { tick: "in" } }))).toBe(true);
  });

  it("not what the person wrote, picked or unticked after it: that is saved on the way", () => {
    expect(asks(described, yes, DESCRIPTION, (d) => withField(d, "description", "My own words"))).toBe(false);
    expect(asks(line, yes, TURN, (d) => ({ ...d, choice: "no" }))).toBe(false);
    expect(asks(renamed, yes, NAME, (d) => ({ ...d, choice: "no" }))).toBe(false);
    expect(asks(renamed, yes, NAME, (d) => withField(d, "name", "My API"))).toBe(false);
    expect(asks(uses, some, TICK, (d) => withField(d, "parts", { yes: ["web"], no: ["api"] }))).toBe(false);
    // BMO's words for the other direction stay in a field that this answer writes too.
    const both = card(line.id, { choices: line.choices, fields: [text("label", "Calls", { required: true })] });
    expect(asks(both, yes, suggestion({ card: both.id, choice: "turn", field: "label", value: "Pushes prices to" }), (d) => ({ ...d, choice: "yes" }))).toBe(true);
  });
});

describe("the answer names the fields a button filled and the person left so", () => {
  const p = only(described, DESCRIPTION);
  const d = { ...takeHint(described, NONE, p), choice: "yes" };
  it("a text and files; not one that was changed after it, not a tick or a pick, and nothing with “I don't know”", () => {
    expect(answerOf(described, d).filled).toEqual(["description"]);
    expect(answerOf(described, { ...withField(d, "description", "Takes card payments for orders, and refunds"), choice: "yes" })).not.toHaveProperty("filled");
    // Changed and put back by hand: it is BMO's text again.
    expect(answerOf(described, { ...withField(withField(d, "description", "x"), "description", DESCRIPTION.value as string), choice: "yes" }).filled).toEqual(["description"]);
    expect(answerOf(files, { ...takeHint(files, NONE, only(files, FILES)), choice: "set" }).filled).toEqual(["code"]);
    expect(answerOf(uses, { ...takeHint(uses, NONE, only(uses, TICK)), choice: "parts" })).not.toHaveProperty("filled");
    expect(answerOf(webhook, { ...takeHint(webhook, NONE, only(webhook, PICK)), choice: "system" })).not.toHaveProperty("filled");
    expect(answerOf(described, { ...d, choice: DONT_KNOW })).toEqual({ choice: DONT_KNOW, of: described.of });
  });
  it("a file that is picked beside BMO's and not added yet makes the list the person's own", () =>
    expect(answerOf(files, { ...withField(takeHint(files, NONE, only(files, FILES)), "code", undefined, "src/orders/c.ts"), choice: "set" })).not.toHaveProperty("filled"));
  it("an answer with nothing of BMO has the bytes it had before", () =>
    expect(JSON.stringify(answerOf(described, { ...NONE, choice: "yes" }))).toBe(JSON.stringify({ choice: "yes", values: { description: "Takes payments", technology: "" }, of: described.of })));
});

describe("nothing of BMO counts before a person puts it there", () => {
  it("Enter on an untouched card takes dp's proposal; after “Use this” it saves what is on the screen", () => {
    expect(enterDoes(described, NONE, false, false)).toBe("first");
    // The first answer with dp's own text: a suggestion is no part of a draft.
    expect(answerOf(described, { ...NONE, choice: "yes" }).values!.description).toBe("Takes payments");
    const d = takeHint(described, NONE, only(described, DESCRIPTION));
    expect(enterDoes(described, d, true, false)).toBe("first");
    expect(answerOf(described, { ...d, choice: "yes" }).values!.description).toBe(DESCRIPTION.value);
    const turn = takeHint(line, NONE, only(line, TURN));
    expect(enterDoes(line, turn, true, false)).toBe("save");
  });

  it("Enter does nothing on what only BMO found, until an answer is picked", () => {
    const extra = card(bmoObjectId("c2", "billing"), { basis: "bmo", backed: false });
    expect(enterDoes(extra, NONE, false, false)).toBe(null);
    expect(enterDoes(extra, { ...NONE, choice: "yes" }, false, false)).toBe("save");
  });

  it("“Approve all of these” sends dp's backed cards as dp wrote them, never a suggestion that was not used and never a card of BMO's", () => {
    const extra = card(bmoObjectId("c2", "billing"), { basis: "bmo", backed: true });
    expect(approvable([described, extra])).toEqual({ take: [described], own: 1 });
    expect(pageBody([described, extra], {}, true)).toEqual({ body: { approve: { Payments: described.of } }, count: 1, own: 1, wrong: [] });
  });

  it("a row a button filled goes as an answer of its own, with the field named", () => {
    const d = takeHint(described, NONE, only(described, DESCRIPTION), true);
    const b = pageBody([described, card("b")], { Payments: d }, true);
    expect(b.body.approve).toEqual({ b: "of-b" });
    expect(b.body.answers!.Payments).toEqual({ choice: "yes", values: { description: DESCRIPTION.value, technology: "" }, of: described.of, filled: ["description"] });
    expect(pageBody([line], { [line.id]: takeHint(line, NONE, only(line, TURN), true) }, false).body).toEqual({ answers: { [line.id]: { choice: "turn", of: line.of } } });
    // The same from a question's own page, where the text on screen goes with the group.
    expect(groupDraft(described, takeHint(described, NONE, only(described, DESCRIPTION)))).toMatchObject({ choice: "yes", filled: { description: DESCRIPTION.value } });
  });

  it("asked again: the words of BMO's that a person approved stay, and dp's own old text gives way to its new one", () => {
    const again = card("x", {
      state: "changed",
      fields: [text("description", "New"), text("technology", "Node.js 22")],
      answer: {
        choice: "yes",
        by: null,
        at: "2026-01-01T00:00:00Z",
        values: { description: "Of BMO", technology: "Node.js 20" },
        taken: { description: "bmo", technology: "scan" },
      },
    });
    const base = draftOf(again);
    expect(base).toEqual({ ...NONE, values: { description: "Of BMO" } });
    // They are what is stored, so nothing is unsaved, and nothing is said to be filled in now: the server knows whose they are.
    expect(hasUnsaved(again, base, base)).toBe(false);
    expect(answerOf(again, { ...base, choice: "yes" })).toEqual({ choice: "yes", values: { description: "Of BMO", technology: "Node.js 22" }, of: again.of });
  });
});

describe("BMO's questions", () => {
  const change = (choice: string, value?: string) => checklistChange({ choice, of: "-", ...(value === undefined ? {} : { values: { text: value } }) });
  it("each answer is a change of the checklist, and none leaves an older text behind", () => {
    expect(change("answer", "Twice a day")).toEqual({ status: "done", answer: "Twice a day" });
    expect(change("yes")).toEqual({ status: "done", answer: "" });
    expect(change("no", "It is a queue")).toEqual({ status: "wrong", answer: "It is a queue" });
    expect(change("no", "")).toEqual({ status: "wrong", answer: "" });
    expect(change("no")).toEqual({ status: "wrong", answer: "" });
    expect(change(DONT_KNOW)).toEqual({ status: "skipped", answer: "" });
    expect(checklistChange(null)).toEqual({ status: "open", answer: "" });
  });
});

describe("the words that keep BMO's part apart", () => {
  it("a card of BMO's says so, a question of BMO's says that it asks, a card of dp's says nothing", () => {
    expect(bmoPill(card(bmoObjectId("c1", "sap"), { basis: "bmo" }))).toBe("BMO suggests");
    expect(bmoPill(card(checkCardId("k-1"), { basis: "bmo" }))).toBe("BMO asks");
    expect(bmoPill(card("c1:self"))).toBe(null);
  });

  it("the text a field starts with is dp's, BMO's, or what a person wrote at a question of BMO's before", () => {
    expect([card("c1:self"), card(bmoObjectId("c1", "sap"), { basis: "bmo" }), card(checkCardId("k-1"), { basis: "bmo" })].map(proposedBy)).toEqual(["dp", "bmo", "before"]);
    expect(Object.values(PROPOSED).map((w) => [w.read, w.line, w.button, w.name])).toEqual([
      ["dp would write this:", "dp proposes", "Use it", "Use it: what dp proposes for"],
      ["BMO suggests this:", "BMO suggests", "Use this", "Use this: what BMO suggests for"],
      ["Written before:", "Written before:", "Use it", "Use it: what was written before for"],
    ]);
    for (const w of Object.values(PROPOSED)) expect(w.name.startsWith(w.button)).toBe(true);
  });

  it("every page that holds something of BMO's is marked in the list, an answered one too", () => {
    const cards = [described, renamed, card(bmoObjectId("c2", "x"), { basis: "bmo" }), card(checkCardId("k-1"), { basis: "bmo" })];
    const page = (...ids: string[]) => ({ id: ids[0]!, title: "", group: "g", rows: true, cards: ids });
    const hints = hintsByCard({ suggestions: [NAME], also: [{ card: "Payments", paths: ["src/a"] }], runs: {}, notes: [] });
    expect([page("Payments"), page("Payments", "api"), page(cards[2]!.id), page(cards[3]!.id)].map((p) => pageMark({ cards }, p, hints))).toEqual([null, "BMO suggests", "BMO suggests", "BMO asks"]);
  });

  it("what only BMO found is not counted as found by dp", () => {
    expect(groupText([card("a", { basis: "bmo" }), card("b", { basis: "bmo" })])).toBe("2 questions, 2 not answered");
    expect(groupText([card("a", { basis: "bmo" }), card("b")])).toBe("2 found, 2 not answered");
  });

  it("a field says whose words it holds, and dp does not claim a text of BMO's", () => {
    const [description] = described.fields as [FilledField];
    const taken = takeHint(described, NONE, only(described, DESCRIPTION));
    expect([bmoWords(described, description, NONE), bmoWords(described, description, taken)]).toEqual([null, "filled"]);
    expect([dpWould(described, NONE), dpWould(described, taken)]).toEqual([true, false]);
    // The person's own words: the line stays, so nothing jumps at the first key.
    expect(dpWould(described, withField(NONE, "description", "T"))).toBe(true);
    expect(dpWould(card("empty", { fields: [text("description")] }), NONE)).toBe(false);

    const stored = (state: "answered" | "changed", by: "bmo" | "scan" | undefined) =>
      card("Payments", {
        state,
        fields: described.fields,
        answer: { choice: "yes", by: null, at: "2026-01-01T00:00:00Z", values: { description: "Of BMO" }, ...(by ? { taken: { description: by } } : {}) },
      });
    const words = (c: FilledCard, d = draftOf(c)) => [bmoWords(c, description, d), dpWould(c, d)];
    expect(words(stored("answered", "bmo"))).toEqual(["stored", false]);
    // An answered question holds an answer, not a proposal.
    expect(words(stored("answered", "scan"))).toEqual([null, false]);
    expect(words(stored("answered", undefined))).toEqual([null, false]);
    // Asked again: BMO's words are still in the field, dp's old ones gave way to its new ones.
    expect(words(stored("changed", "bmo"))).toEqual(["stored", false]);
    expect(words(stored("changed", "scan"))).toEqual([null, true]);
    expect(bmoWords(stored("answered", "bmo"), description, withField(draftOf(stored("answered", "bmo")), "description", "Mine"))).toBe(null);
  });

  it("the button for all says that it takes dp's texts, where one of the questions it takes has something of BMO's", () => {
    const hints = hintsByCard({ suggestions: [DESCRIPTION], also: [{ card: "api", paths: ["x"] }], runs: {}, notes: [] });
    const approve = (...cards: FilledCard[]) => pageBody(cards, {}, true).body.approve;
    expect(takesDpsTexts(approve(described, renamed), hints)).toBe(true);
    expect(takesDpsTexts(approve(renamed), hints)).toBe(false);
    // One it does not take, and one the person filled in themselves.
    expect(takesDpsTexts(approve(renamed, card("Payments", { backed: false })), hints)).toBe(false);
    expect(takesDpsTexts(pageBody([described, renamed], { Payments: { ...NONE, choice: "yes", values: { description: "Mine" } } }, true).body.approve, hints)).toBe(false);
    expect(takesDpsTexts(undefined, hints)).toBe(false);
  });

  it("the notes of a part are its own and those for all", () => {
    const bmo = {
      suggestions: [],
      also: [],
      runs: {},
      notes: [
        { section: "", text: "All." },
        { section: "c1", text: "One." },
        { section: "c2", text: "Two." },
      ],
    } satisfies InterviewBmo;
    expect([notesOf(bmo, "c1"), notesOf(bmo, "c3:web"), notesOf(undefined, "c1")]).toEqual([["All.", "One."], ["All."], []]);
  });

  it("the last answer says when, by which model and who asked, as far as dp knows", () => {
    expect(runText({ at: "", by: "anna", model: "m-1", old: false }, "1/2/2026")).toBe("BMO's last answer: 1/2/2026 (m-1), asked by anna.");
    expect(runText({ at: "", by: null, model: null, old: false }, "1/2/2026")).toBe("BMO's last answer: 1/2/2026.");
  });
});

const section = (id: string, more: Partial<InterviewSection> = {}): InterviewSection => ({
  id,
  level: id === "about" || id === "bmo" ? null : (id.split(":")[0] as InterviewSection["level"]),
  ...(id.startsWith("c3:") ? { container: { id: id.slice(3), name: "Web" } } : {}),
  title: id,
  state: "open",
  groups: [],
  lists: {},
  pages: [],
  cards: [],
  counts: { total: 1, answered: 0, unknown: 0, left: 1, standing: 0, cards: { total: 1, left: 1 } },
  ready: 0,
  ...more,
});

describe("BMO's part has no draft and comes last", () => {
  it("dp goes on to it only when nothing else is open", () => {
    const at = (after: string, ...all: InterviewSection[]) => nextSection(all, after)?.id ?? null;
    const done = (id: string) => section(id, { counts: { ...section(id).counts, left: 0, answered: 1 } });
    expect(at("c1", section("about"), done("c1"), section("bmo"))).toBe("about");
    expect(at("c1", done("about"), done("c1"), section("c2"), section("bmo"))).toBe("c2");
    expect(at("c1", done("about"), done("c1"), section("bmo"))).toBe("bmo");
    expect(goOnText(section("bmo"))).toBe("Go on with BMO's questions");
  });

  it("the Import page counts its questions with their place", () => {
    const summary = (questions: number, c1: number): InterviewSummary => ({
      questions,
      levels: { about: { state: "open", left: 0 }, c1: { state: "open", left: c1 }, c2: { state: "waiting", left: 0 }, c3: { state: "waiting", left: 0 } } as unknown as InterviewSummary["levels"],
      problem: null,
    });
    expect(waitingText(summary(7, 5))).toBe("7 questions waiting: C1 5, BMO 2");
    expect(waitingText(summary(1, 0))).toBe("1 question from BMO waiting");
    expect(waitingText(summary(5, 5))).toBe("5 questions waiting in C1");
  });
});

describe("dp's question about lines it did not see, once BMO found some", () => {
  const line = (a: string, more: Partial<FilledCard> = {}) => card(bmoLineId("c2", a, "db"), { basis: "bmo", ...more });
  const page = (id: string, ...cards: FilledCard[]) => ({ id, title: `Page ${id}`, group: "g", rows: true, cards: cards.map((c) => c.id) });
  const calls = card("c2:ask:calls");
  it("counts the lines of BMO's that wait for an answer, and names the page of the first", () => {
    const [thing, a, b] = [card(bmoObjectId("c2", "cache"), { basis: "bmo" }), line("api"), line("web")];
    const of = (...cards: FilledCard[]) => bmoLines(section("c2", { cards: [calls, ...cards], pages: [page("rows:calls", calls), page("rows:bmo", ...cards)] }));
    expect(of(thing, a, b)).toMatchObject({ count: 2, page: { id: "rows:bmo" } });
    expect(of(thing, line("api", { state: "answered" }), b)).toMatchObject({ count: 1 });
    expect(of(thing, line("api", { state: "unknown" }), line("web", { state: "inModel" }))).toBe(null);
    expect(of()).toBe(null);
    expect([bmoLinesText(6), bmoLinesText(1)]).toEqual(["BMO found 6 lines. They are on the page", "BMO found 1 line. It is on the page"]);
  });
});

describe("asking BMO", () => {
  it("BMO is named only to who can ask it", () => {
    const can = (yes: boolean) => ({ can: { import: yes } }) as unknown as Parameters<typeof mayAskBmo>[1];
    expect([mayAskBmo({ enabled: true }, can(true)), mayAskBmo({ enabled: false }, can(true)), mayAskBmo({ enabled: true }, can(false)), mayAskBmo(null, can(true))]).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("a part in the words of the server's refusal", () => {
    expect([askOf(section("c1")), askOf(section("c2")), askOf(section("c3:web")), { task: "suggest-labels" as const }].map((w) => partWords(w, "Web"))).toEqual([
      "people and systems",
      "the containers",
      "inside Web",
      "the labels",
    ]);
  });

  it("on persons and systems, on containers and in each container; not on the choice of containers, not on About, not once a part is closed", () => {
    expect(["about", "c1", "c2", "c3", "c3:web", "bmo"].filter((id) => askable(section(id)))).toEqual(["c1", "c2", "c3:web"]);
    expect((["waiting", "final", "off"] as const).filter((state) => askable(section("c1", { state })))).toEqual([]);
    expect([askOf(section("c1")), askOf(section("c3:web"))]).toEqual([
      { task: "import-level", level: "c1" },
      { task: "import-level", level: "c3", container: "web" },
    ]);
    expect([askOf(section("c1")), askOf(section("c2")), askOf(section("c3:web")), { task: "suggest-labels" as const }].map(partsOf)).toEqual([
      null,
      { task: "import-level", level: "c2" },
      { task: "import-level", level: "c3", container: "web" },
      { task: "suggest-labels" },
    ]);
  });

  it("the labels are asked for where a line still waits for one", () => {
    expect(asksLabels(section("c2", { cards: [card("rel:web-api~label")] }))).toBe(true);
    expect(asksLabels(section("c2", { cards: [card("rel:web-api~label", { state: "answered" }), card("c2:line:a>b")] }))).toBe(false);
    expect(asksLabels(section("c2", { state: "final", cards: [card("rel:web-api~label")] }))).toBe(false);
  });

  const status = (o: Partial<{ enabled: boolean; route: "direct" | "handoff" | "command" | "none"; fake: boolean; reason: string }> = {}) => ({
    enabled: o.enabled ?? true,
    route: o.route ?? "direct",
    fake: o.fake ?? false,
    canRun: o.reason ? { ok: false, reason: o.reason } : { ok: true },
  });
  const own = (why: string | null = null, connect = false): AskMode => ({ how: "own", why, connect });
  it.each<[string, ReturnType<typeof status>, Parameters<typeof askMode>[1], boolean, AskMode]>([
    ["LLM use is off", status({ enabled: false }), "off", true, { how: "off" }],
    ["dp asks the LLM", status(), "direct", true, { how: "sheet" }],
    ["no bmo.run: the own agent only", status(), "direct", false, own()],
    ["the own agent was chosen here", status(), "handoff", true, own()],
    ["no LLM is connected", status({ route: "handoff" }), "connect", true, own(NO_LLM, true)],
    ["a command cannot do an import", status({ route: "command" }), "direct", true, own(COMMAND_CANNOT)],
    ["anything else with its own reason", status({ reason: "Not here." }), "blocked", true, own("Not here.")],
  ])("%s", (_, s, mode, mayRun, want) => expect(askMode(s, mode, mayRun)).toEqual(want));
});

describe("the problems of a refused reply", () => {
  it("names the field, and says the same problem once with its number of places", () => {
    const kinds = "Must be one of: box, service.";
    expect(
      problemLines([
        { pointer: "/objects/6/archType", message: kinds },
        { pointer: "/objects/7/archType", message: kinds },
        { pointer: "/objects/2/technologies/1", message: "Is empty." },
        { pointer: "/objects/3", message: "Has no name." },
        { pointer: "", message: "Not valid JSON." },
      ]),
    ).toEqual([
      { field: "archType", message: kinds, times: 2 },
      { field: "technologies", message: "Is empty.", times: 1 },
      // About one whole thing: "objects" would say that the list is wrong.
      { field: null, message: "Has no name.", times: 1 },
      { field: null, message: "Not valid JSON.", times: 1 },
    ]);
    // The same problem of two fields at the top is two problems.
    const list = "Must be a list.";
    expect(
      problemLines([
        { pointer: "/objects", message: list },
        { pointer: "/relationships", message: list },
      ]),
    ).toEqual([
      { field: "objects", message: list, times: 1 },
      { field: "relationships", message: list, times: 1 },
    ]);
    expect(problemLines([])).toEqual([]);
  });
});

describe("what parts need", () => {
  const may = (...permissions: string[]) => ({ me: { name: "eli" }, readOnlyServer: false, permissions }) as unknown as Parameters<typeof refusal>[0];
  const on = { enabled: true };
  it("for the cards the right to import, for a draft the right to make one", () => {
    const helper = may("bmo.run", "import");
    expect(refusal(helper, on, "send", "direct", true)).toBe(null);
    expect(refusal(helper, on, "cards", "direct")).toBe(null);
    expect(refusal(helper, on, "send", "direct")).toBe("Your role cannot do this here. That needs the permission “Start a draft”.");
    expect(refusal(helper, on, "draft", "direct")).toBe("Your role cannot do this here. That needs the permission “Start a draft”.");
    const drafter = may("bmo.run", "draft.create");
    expect(refusal(drafter, on, "send", "direct")).toBe(null);
    expect(refusal(drafter, on, "send", "direct", true)).toBe("Your role cannot do this here. That needs the permission “Scan code, fill the intake, check an import file, make an import draft”.");
    expect(refusal(drafter, on, "cards", "direct")).toBe("Your role cannot do this here. That needs the permission “Scan code, fill the intake, check an import file, make an import draft”.");
    expect(refusal(may("import", "draft.create"), on, "cards", "direct")).not.toBe(null);
    expect(refusal({ ...helper, readOnlyServer: true }, on, "cards", "direct")).toContain("read-only");
    expect(refusal(helper, { enabled: false }, "send", "direct", true)).toContain("LLM use is off");
    // Putting what is answered already on the cards calls no LLM.
    expect(refusal(helper, { enabled: false }, "cards", "direct")).toBe(null);
  });
});

it("a card without hints has none", () => expect(placed(described, NO_HINTS)).toEqual([]));
