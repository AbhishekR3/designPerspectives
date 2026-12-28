/** Wave 20: "Talk it through" as it is stored: what one change does to a talk, what a round is told when it is opened, the talk as its owner gets it, and its file beside the other conversations. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { BmoError } from "../../src/assistant/backend.js";
import { askedToStore, ConversationStore, earlierTurns, fullProblem, kindOf, noRoomFor, publicConversation, type StoredConversation, type StoredTurn } from "../../src/assistant/conversations.js";
import { parseStoredSelectors } from "../../src/assistant/runTask.js";
import { NO_ROUND, NOT_SHOWN_ROUND, parseTalkChange, shownTalk, TALK_CHANGED, type TalkHeld } from "../../src/assistant/talkStore.js";
import { TASK_IDS } from "../../src/assistant/tasks.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { NotFound } from "../../src/core/project.js";
import { MASK } from "../../src/shared/secretFields.js";
import { BMO_CONVERSATION_LIMITS, BMO_TALK_LIMITS, type BmoTalk, type BmoTalkQuestion } from "../../src/shared/types.js";
import { answerOf, askedOf, cited, facts, Talk } from "./talkFixture.js";
import { tmpDir } from "./helpers.js";

const SECRET = "sk_live_" + "51H8xqLkdIwHu7ixUfZz9PqRs";
const refusal = <E extends Error>(of: new (...a: any[]) => E, fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(of);
    return (e as Error).message;
  }
  throw new Error("not refused");
};
const show = (t: Talk): BmoTalk => shownTalk(t.held, { id: "talk-1", facts: t.facts, mayRead: t.mayRead, problem: null });
const round = (t: Talk, id: string) => show(t).rounds.find((r) => r.id === id)!;

describe("the change a request brings", () => {
  const parse = (b: object) => parseTalkChange({ rev: 1, ...b });

  it("is one of seven, each with its own fields and no other", () => {
    for (const good of [
      { do: "open", round: "shop" },
      { do: "open", round: "shop", more: true },
      { do: "reply", turn: 1, question: 2, reply: { choice: "A team" } },
      { do: "reply", turn: 1, question: 2, reply: { choice: "A team", text: "The one of Ann." } },
      { do: "reply", turn: 1, question: 2, reply: { skip: true } },
      { do: "reply", turn: 1, question: 2, reply: { unknown: true } },
      { do: "reply", turn: 1, question: 2, reply: null },
      { do: "keep", turn: 1, statement: 0, keep: true },
      { do: "add", round: "orders" },
      { do: "skip", round: "shop", skip: false },
      { do: "done", round: "shop", done: true },
      { do: "enough", enough: true },
    ])
      expect(parse(good)).toEqual({ rev: 1, ...good });
    for (const [bad, why] of [
      [{}, /"do" must be one of open, reply/],
      [{ do: "constructor" }, /"do" must be one of/],
      [{ do: "open" }, /"round" must be the ID/],
      [{ do: "open", round: "x".repeat(501) }, /"round" must be the ID/],
      [{ do: "open", round: "shop", more: false }, /"more" is true/],
      [{ do: "open", round: "shop", cap: 40 }, /"cap" is not taken with "open"/],
      [{ do: "enough", enough: 1 }, /"enough" must be true or false/],
      [{ do: "keep", turn: 1, statement: -1, keep: true }, /"statement" must be a whole number, 0 or more/],
      [{ do: "reply", turn: 0, question: 1, reply: null }, /"turn" must be a whole number, 1 or more/],
      [{ do: "reply", turn: 1, question: 1 }, /"reply" must be one of/],
      [{ do: "reply", turn: 1, question: 1, reply: {} }, /"reply" must be one of/],
      [{ do: "reply", turn: 1, question: 1, reply: { skip: true, text: "x" } }, /"reply" must be one of/],
      [{ do: "reply", turn: 1, question: 1, reply: { skip: false } }, /"reply" must be one of/],
      [{ do: "reply", turn: 1, question: 1, reply: { text: " \n " } }, /Your answer is empty/],
      [{ do: "reply", turn: 1, question: 1, reply: { text: "a\u0000b" } }, /control character/],
      [{ do: "enough", enough: true, rev: "1" }, /"rev" must be/],
      [{ do: "enough", enough: true, rev: 1.5 }, /"rev" must be/],
    ] as const)
      expect(
        refusal(ModelError, () => parse(bad)),
        JSON.stringify(bad),
      ).toMatch(why);
  });

  it("a typed answer is trimmed, and one that is too long or holds a secret is refused without a word of it", () => {
    const reply = (text: string) => parse({ do: "reply", turn: 1, question: 1, reply: { text } });
    expect(reply("  Two teams.\r\nBoth in Oslo.  ")).toMatchObject({ reply: { text: "Two teams.\nBoth in Oslo." } });
    expect(parse({ do: "reply", turn: 1, question: 1, reply: { choice: "A", text: "  " } })).toMatchObject({ reply: { choice: "A" } });
    const max = BMO_TALK_LIMITS.answerChars;
    expect(reply("x ".repeat(max / 2))).toBeTruthy();
    const long = refusal(ModelError, () => reply(`${SECRET} `.repeat(max)));
    expect(long).toMatch(/^An answer can have at most 4,000 characters; this one has [\d,]+\. Nothing was saved\.$/);
    const secret = refusal(ModelError, () => reply(`The key is ${SECRET}.`));
    expect(secret).toMatch(/^Your answer looks like it holds a secret value .*, so nothing was saved\./);
    expect(secret + long).not.toContain(SECRET.slice(8));
  });

  it("a sentence that only looks like it holds a secret is refused with the way out: other words, and those are taken", () => {
    const reply = (text: string) => parse({ do: "reply", turn: 1, question: 1, reply: { text } });
    const said = refusal(ModelError, () => reply("Password: every customer sets their own, at least 12 characters."));
    expect(said).toContain('If there is none in it, other words help: dp takes what stands after a word like "password:" for a value.');
    expect(said).not.toContain("customer");
    expect(reply("Every customer sets their own password, at least 12 characters.")).toMatchObject({ do: "reply" });
  });
});

describe("a talk that is changed", () => {
  it("begins with the first change and takes one change after the other, each made on the last `rev`", () => {
    const t = new Talk();
    expect(refusal(BmoError, () => t.do({ do: "enough", enough: true }, 7))).toBe(TALK_CHANGED);
    expect(t.held).toBeNull();
    const first = t.do({ do: "enough", enough: true });
    expect(first.talk).toMatchObject({ added: [], skipped: [], done: [], enough: true });
    // It starts at the time, so that no `rev` of a talk that was deleted fits the next one.
    expect(first.talk.rev).toBeGreaterThan(1_000_000_000_000);
    expect(t.do({ do: "enough", enough: false }).talk).toEqual({ rev: first.talk.rev + 1, added: [], skipped: [], done: [] });
    expect(refusal(BmoError, () => t.do({ do: "enough", enough: true }, 0))).toBe(TALK_CHANGED);
    expect(refusal(BmoError, () => t.do({ do: "enough", enough: true }, first.talk.rev))).toBe(TALK_CHANGED);
  });

  it("a round is told what was typed, picked or not known, with whose words they are, and every question that was asked", () => {
    const t = new Talk();
    expect(t.round("shop", "Who runs it?", "When is it down? >> At night|Never", "Why two parts?", "What is next?", "Who pays?")).toBe(1);
    t.do({ do: "reply", turn: 1, question: 1, reply: { text: "A team in Oslo." } });
    t.do({ do: "reply", turn: 1, question: 2, reply: { choice: "At night", text: "Only on Sundays." } });
    t.do({ do: "reply", turn: 1, question: 3, reply: { unknown: true } });
    t.do({ do: "reply", turn: 1, question: 4, reply: { skip: true } });
    t.do({ do: "keep", turn: 1, statement: 0, keep: true });
    t.do({ do: "open", round: "web" });
    expect(t.told("web")).toEqual({
      cap: 3,
      told: [
        { round: "The shop", question: "Who runs it?", typed: "A team in Oslo." },
        { round: "The shop", question: "When is it down?", picked: "At night", typed: "Only on Sundays." },
        { round: "The shop", question: "Why two parts?", unknown: true },
      ],
      kept: [{ round: "The shop", text: "Said in 1." }],
      asked: ["Who runs it?", "When is it down?", "Why two parts?", "What is next?", "Who pays?"],
    });
  });

  it("a round knows from which files BMO's own texts were made, once for each text, and keeps that when it is stored and read back", () => {
    const from = (text: string, ...files: string[]) => ({
      ...{ index: 0, text, status: "cited" as const, refersTo: [] },
      cites: files.map((ref) => ({ kind: "file" as const, ref, ok: true, target: { to: "file" as const, path: ref, from: 1, to_: 2 } })),
    });
    const t = new Talk();
    t.do({ do: "open", round: "shop" });
    const asked = askedOf("Who runs it?", "When is it down?");
    asked.questions[0]!.why = from("Two files say it.", "src/run.ts", "src/who.ts");
    asked.heldBack.push({ ...askedOf("Is it paid?").questions[0]!, n: 3, why: { ...from("A guess."), status: "bad-cite", cites: [{ kind: "file", ref: "src/pay.ts", ok: false }] } });
    t.answer(1, asked, { ...answerOf(), shown: [{ ...from("It runs at night.", "src/run.ts") }, { ...from("Nobody kept this.", "src/other.ts"), index: 1 }] });
    t.do({ do: "reply", turn: 1, question: 1, reply: { text: "Ann." } });
    t.do({ do: "keep", turn: 1, statement: 0, keep: true });
    t.do({ do: "open", round: "web" });
    const told = t.told("web");
    // A question that was held back was not asked, so nothing of it is told.
    expect(told.cited).toEqual([
      { text: "Who runs it?", files: ["src/run.ts", "src/who.ts"] },
      { text: "It runs at night.", files: ["src/run.ts"] },
    ]);
    // A line of a digest does not say its files: what was closed at that time is told instead, and when that is not known, that it is not.
    const line = { ...from("It has two queues."), cites: [{ kind: "fact" as const, ref: "digest:shop:2", ok: true }] };
    for (const [closes, as] of [
      ["ab12", "ab12"],
      [undefined, "unknown"],
    ] as const) {
      t.do({ do: "open", round: "web", more: true });
      const { n } = t.held!.turns.find((x) => x.state === "waiting" && x.selectors.element === "web")!;
      t.answer(n, askedOf(), { ...answerOf(), shown: [line] });
      if (closes) t.held!.turns.find((x) => x.n === n)!.closes = closes;
      t.do({ do: "keep", turn: n, statement: 0, keep: true });
      t.do({ do: "open", round: "api" });
      expect(t.told("api").cited!.at(-1)).toEqual({ text: "It has two queues.", files: [], closes: as });
    }
    // A text without a cite names its file by the base name alone, or comes from a digest that BMO could not cite.
    t.do({ do: "open", round: "web", more: true });
    const { n } = t.held!.turns.find((x) => x.state === "waiting" && x.selectors.element === "web")!;
    const bare = askedOf("Why does Client.java retry?", "Who pays for it?");
    bare.questions[0]!.names = ["src/pay/Client.java"];
    delete bare.questions[1]!.why;
    t.answer(n, bare, { ...answerOf(), shown: [{ ...from("Queue.java is long."), refersTo: ["model:web", "file:src/pay/Queue.java"] }] });
    t.do({ do: "keep", turn: n, statement: 0, keep: true });
    t.do({ do: "open", round: "api" });
    const of = (text: string) => t.told("api").cited!.find((x) => x.text === text);
    expect(of("Why does Client.java retry?")).toEqual({ text: "Why does Client.java retry?", files: ["src/pay/Client.java"] });
    expect(of("Queue.java is long.")).toEqual({ text: "Queue.java is long.", files: ["src/pay/Queue.java"] });
    expect(of("Who pays for it?")).toBeUndefined();
    t.held!.turns.find((x) => x.n === n)!.closes = "ab12";
    t.do({ do: "open", round: "api" });
    expect(of("Who pays for it?")).toEqual({ text: "Who pays for it?", files: [], closes: "ab12" });
    // With a value masked in its path nobody can tell which file it was: the other files are kept, and it is not told again.
    t.held!.turns.find((x) => x.n === n)!.asked!.questions[0]!.names = ["src/pay/Client.java", `src/${MASK}/Client.java`];
    t.do({ do: "open", round: "api" });
    expect(of("Why does Client.java retry?")).toEqual({ text: "Why does Client.java retry?", files: ["src/pay/Client.java"], closes: "unknown" });
    const stored = { task: "talk", element: "web", talk: t.told("api") };
    expect(parseStoredSelectors(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
    expect(() => parseStoredSelectors({ ...stored, talk: { ...told, cited: [{ text: "x", files: [1] }] } })).toThrow(/"cited" 1: a file must be text/);
  });

  it("a round is told what was said in the order in which BMO answered, and not in that of the parts", () => {
    const t = new Talk();
    t.do({ do: "open", round: "web" }); // opened first, asked last
    t.round("shop", "Who runs it?");
    t.do({ do: "reply", turn: 2, question: 1, reply: { text: "First." } });
    t.answer(1, askedOf("Who sees it?"));
    t.do({ do: "reply", turn: 1, question: 1, reply: { text: "Second." } });
    t.do({ do: "open", round: "api" });
    expect(t.told("api").told.map((x) => x.typed)).toEqual(["First.", "Second."]);
  });

  it("what was said after a round was opened reaches it only when it is opened again, and it keeps its number", () => {
    const t = new Talk();
    t.round("shop", "Who runs it?");
    t.do({ do: "open", round: "web" });
    t.do({ do: "reply", turn: 1, question: 1, reply: { text: "Ann." } });
    expect(t.told("web").told).toEqual([]);
    t.do({ do: "open", round: "web" });
    expect(t.told("web").told).toEqual([{ round: "The shop", question: "Who runs it?", typed: "Ann." }]);
    expect(t.held!.turns.map((x) => [x.n, x.selectors.element, x.state])).toEqual([
      [1, "shop", "answered"],
      [2, "web", "waiting"],
    ]);
    t.answer(2, askedOf("What is on it?"));
    // An answered turn is never asked again: more questions are a turn of their own, and its number is a new one.
    expect(refusal(ModelError, () => t.do({ do: "open", round: "web" }))).toBe("BMO has asked about this part already. Ask for more questions instead.");
    t.do({ do: "open", round: "web", more: true });
    expect(t.held!.turns.map((x) => x.n)).toEqual([1, 2, 3]);
    expect(t.told("web")).toMatchObject({ cap: 4, more: true, asked: ["Who runs it?", "What is on it?"] });
  });

  it("a reply is changed and taken back, and fits its question or is refused", () => {
    const t = new Talk();
    t.do({ do: "open", round: "shop" });
    expect(refusal(ModelError, () => t.do({ do: "reply", turn: 1, question: 1, reply: { text: "x" } }))).toBe("BMO has not answered this yet.");
    t.answer(1, { ...askedOf("Who?", "When? >> Now|Later"), heldBack: [{ n: 3, text: "Why?", kind: "text", why: cited("x", "nothing"), evidence: "none" }] });
    const reply = (question: number, r: any, turn = 1) => t.do({ do: "reply", turn, question, reply: r });
    const replies = () => round(t, "shop").turns[0]!.replies;
    reply(1, { text: "Ann" });
    reply(1, { text: "Bob" });
    reply(2, { choice: "Now" });
    expect(replies()).toEqual({ "1": { text: "Bob", at: expect.any(String) }, "2": { choice: "Now", at: expect.any(String) } });
    reply(2, null);
    reply(2, null);
    expect(Object.keys(replies()!)).toEqual(["1"]);
    reply(1, null);
    expect(replies()).toBeUndefined();
    const before = structuredClone(t.held);
    expect(refusal(ModelError, () => reply(2, { choice: "now" }))).toMatch(/^This is not one of the answers that BMO offered/);
    expect(refusal(ModelError, () => reply(1, { choice: "Now" }))).toMatch(/^This is not one of the answers/);
    expect(refusal(ModelError, () => reply(3, { text: "x" }))).toMatch(/^dp held this question back/);
    expect(refusal(NotFound, () => reply(4, { text: "x" }))).toBe("There is no question 4 in this answer of BMO's.");
    expect(refusal(NotFound, () => reply(1, { text: "x" }, 2))).toBe("There is no answer 2 of BMO's in your talk.");
    expect(t.held).toEqual(before); // nothing that was refused changed anything
  });

  it("a statement is kept and let go again, and only one that was shown", () => {
    const t = new Talk();
    t.do({ do: "open", round: "shop" });
    t.answer(1, askedOf("Who?"), answerOf("One.", "Two.", "Three."));
    const keep = (statement: number, on = true) => t.do({ do: "keep", turn: 1, statement, keep: on });
    keep(2);
    keep(0);
    keep(0);
    expect(round(t, "shop").turns[0]!.kept).toEqual([0, 2]);
    keep(0, false);
    keep(2, false);
    expect(round(t, "shop").turns[0]).not.toHaveProperty("kept");
    expect(refusal(NotFound, () => keep(3))).toMatch(/no statement 3/);
  });

  it("a part has 16 questions at most, whatever its runs used of them", () => {
    const t = new Talk();
    const caps: number[] = [];
    for (let i = 0; i < 5; i++) {
      t.round("web", `Question ${i}?`);
      caps.push(t.held!.turns.at(-1)!.selectors.talk!.cap);
    }
    expect(caps).toEqual([3, 4, 4, 4, 1]);
    expect(round(t, "web").cap).toBe(0);
    expect(refusal(ModelError, () => t.do({ do: "open", round: "web", more: true }))).toBe(
      "This part has had the 16 questions that one part can have. Talk about a part inside it, or go on with the next one.",
    );
  });

  it("a part is added once, up to 40 of them, and only one of the model", () => {
    const t = new Talk();
    expect(show(t).rounds.map((r) => r.id)).toEqual(["shop", "web", "api"]);
    expect(round(t, "api").deeper).toEqual([{ id: "orders", name: "The orders", kind: "component" }]);
    expect(refusal(NotFound, () => t.do({ do: "open", round: "orders" }))).toBe("There is no round for this part yet. Add one first.");
    t.do({ do: "add", round: "orders" });
    t.do({ do: "add", round: "orders" });
    t.do({ do: "add", round: "web" }); // it has a round by the plan
    expect(t.held!.talk.added).toEqual(["orders"]);
    expect(round(t, "orders")).toMatchObject({ by: "person", state: "open", parent: { id: "api", name: "The api" } });
    for (const id of ["nothing", "constructor", ""]) {
      expect(
        refusal(NotFound, () => t.do({ do: "add", round: id })),
        id,
      ).toBe(NO_ROUND);
      expect(
        refusal(NotFound, () => t.do({ do: "open", round: id })),
        id,
      ).toBe(NO_ROUND);
      expect(
        refusal(NotFound, () => t.do({ do: "skip", round: id, skip: true })),
        id,
      ).toBe(NO_ROUND);
      expect(
        refusal(NotFound, () => t.do({ do: "done", round: id, done: true })),
        id,
      ).toBe(NO_ROUND);
    }
    const many = Array.from({ length: BMO_TALK_LIMITS.added }, (_, i) => ({ ...t.facts.parts.find((p) => p.id === "mail")!, id: `mail-${i}` }));
    t.facts = { ...t.facts, parts: [...t.facts.parts, ...many] };
    for (const p of many.slice(1)) t.do({ do: "add", round: p.id });
    expect(t.held!.talk.added).toHaveLength(40);
    expect(refusal(ModelError, () => t.do({ do: "add", round: "mail-0" }))).toBe("You added 40 parts already, the most there can be.");
    // One that is gone from the model makes room.
    t.facts = { ...t.facts, parts: t.facts.parts.filter((p) => p.id !== "orders") };
    expect(t.do({ do: "add", round: "mail-0" }).talk.added).toHaveLength(40);
  });
});

describe("the talk as its owner gets it", () => {
  it("is the plan before anything was said, and each round has its state", () => {
    const t = new Talk();
    expect(show(t)).toMatchObject({ rev: 0, finished: 0, enough: false, unread: null, scan: "none", problem: null });
    const state = (id = "shop") => round(t, id).state;
    expect(state()).toBe("open");
    t.do({ do: "skip", round: "shop", skip: true });
    expect([state(), show(t).finished]).toEqual(["skipped", 1]);
    t.do({ do: "open", round: "shop" }); // asked for after all
    expect(state()).toBe("waiting");
    t.answer(1, askedOf("Who?", "When?"));
    expect(state()).toBe("asked");
    t.do({ do: "done", round: "shop", done: true });
    expect([state(), show(t).finished]).toEqual(["done", 1]);
    t.do({ do: "done", round: "shop", done: false });
    expect(state()).toBe("asked");
    t.do({ do: "reply", turn: 1, question: 1, reply: { text: "Ann" } });
    t.do({ do: "reply", turn: 1, question: 2, reply: { skip: true } });
    expect(state()).toBe("done"); // each question has its reply
    t.do({ do: "reply", turn: 1, question: 2, reply: null });
    expect(state()).toBe("asked");
    t.do({ do: "enough", enough: true });
    expect(show(t).enough).toBe(true);
  });

  it("a part with an answer stays done, or stays at its questions, while more questions are prepared, and is asked again once they are there", () => {
    const t = new Talk();
    const state = () => [round(t, "shop").state, show(t).finished];
    t.round("shop", "Who?");
    t.do({ do: "open", round: "shop", more: true });
    expect(state()).toEqual(["asked", 0]);
    // Done because the person said so.
    t.do({ do: "done", round: "shop", done: true });
    t.do({ do: "open", round: "shop", more: true });
    expect(state()).toEqual(["done", 1]);
    // Done because each question has its reply.
    t.do({ do: "done", round: "shop", done: false });
    t.do({ do: "reply", turn: 1, question: 1, reply: { text: "Ann" } });
    t.do({ do: "open", round: "shop", more: true });
    expect(state()).toEqual(["done", 1]);
    expect(round(t, "shop").turns.map((x) => x.state)).toEqual(["answered", "waiting"]);
    t.answer(2, askedOf("When?"));
    expect(state()).toEqual(["asked", 0]);
  });

  it("an answer that comes to a round that was skipped or done meanwhile shows it again", () => {
    const t = new Talk();
    t.do({ do: "open", round: "shop" });
    t.do({ do: "skip", round: "shop", skip: true });
    t.answer(1, askedOf("Who?"));
    expect(round(t, "shop").state).toBe("asked");
  });

  it("a part that is gone from the model keeps what was said, under the name it had, and is asked nothing more", () => {
    const t = new Talk();
    t.round("web", "What is on it?");
    t.do({ do: "reply", turn: 1, question: 1, reply: { text: "A form." } });
    t.facts = facts((parts) => parts.filter((p) => p.id !== "web"));
    expect(show(t).rounds.map((r) => r.id)).toEqual(["shop", "api", "web"]);
    expect(round(t, "web")).toMatchObject({ name: "The web", kind: "container", gone: true, state: "done", cap: 0, turns: [{ n: 1, replies: { "1": { text: "A form." } } }] });
    expect(refusal(NotFound, () => t.do({ do: "open", round: "web", more: true }))).toBe(NO_ROUND);
    // It is told on, and a reply to it can still be changed.
    t.do({ do: "reply", turn: 1, question: 1, reply: { text: "Two forms." } });
    t.do({ do: "open", round: "shop" });
    expect(t.told("shop").told).toEqual([{ round: "The web", question: "What is on it?", typed: "Two forms." }]);
  });

  it("a part that got another name is told under the one it has now", () => {
    const t = new Talk();
    t.round("web", "What is on it?");
    t.do({ do: "reply", turn: 1, question: 1, reply: { text: "A form." } });
    t.facts = facts((parts) => parts.map((p) => (p.id === "web" ? { ...p, name: "The page" } : p)));
    t.do({ do: "open", round: "shop" });
    expect(t.told("shop").told[0]!.round).toBe("The page");
  });

  it("a turn that the person may not read now has its place alone: nothing of it is shown, told or counted", () => {
    const t = new Talk();
    t.round("web", "Where is the vault?");
    t.do({ do: "reply", turn: 1, question: 1, reply: { text: "In the cellar." } });
    t.do({ do: "keep", turn: 1, statement: 0, keep: true });
    t.mayRead = (x) => x.sight === "now";
    t.saw = { sight: "now" };
    expect(round(t, "web")).toMatchObject({ state: "open", cap: 3, turns: [{ n: 1, state: "answered", cap: 0, notShown: true }] });
    expect(show(t).finished).toBe(0);
    expect(JSON.stringify(show(t))).not.toMatch(/vault|cellar|Said in/);
    expect(() => t.do({ do: "reply", turn: 1, question: 1, reply: null })).toThrow(NOT_SHOWN_ROUND);
    expect(() => t.do({ do: "keep", turn: 1, statement: 0, keep: false })).toThrow(NOT_SHOWN_ROUND);
    // The round is asked as for the first time, under a new number.
    t.do({ do: "open", round: "web" });
    expect(t.told("web")).toEqual({ cap: 3, told: [], kept: [], asked: [] });
    expect(t.held!.turns.map((x) => x.n)).toEqual([1, 2]);
    // The part is not seen any more: its round is not there, not even as one that is gone.
    t.held!.turns.pop();
    t.facts = facts((parts) => parts.filter((p) => p.id !== "web"));
    expect(show(t).rounds.map((r) => r.id)).toEqual(["shop", "api"]);
  });
});

describe("the file of a talk", () => {
  let root: string;
  let keys: string;
  beforeEach(() => {
    root = tmpDir();
    keys = path.join(tmpDir(), "dp");
  });
  const A = "a".repeat(64);
  const folder = () => path.join(root, ".dp", "bmo", "conversations", A);
  const store = (now?: () => Date) => new ConversationStore({ projectRoot: root, owner: A, keyDir: keys, ...(now ? { now } : {}) });
  /** A talk with an answered round, one that waits, a reply and a kept statement. */
  const talked = (): TalkHeld => {
    const t = new Talk();
    t.round("shop", "Who runs it?", "When? >> Now|Later");
    t.do({ do: "reply", turn: 1, question: 1, reply: { text: "Ann." } });
    t.do({ do: "reply", turn: 1, question: 2, reply: { choice: "Now", text: "Or soon." } });
    t.do({ do: "keep", turn: 1, statement: 0, keep: true });
    t.do({ do: "add", round: "orders" });
    t.do({ do: "skip", round: "api", skip: true });
    t.do({ do: "enough", enough: true });
    return t.do({ do: "open", round: "web" });
  };
  const chat = (n: number, answered = true): StoredTurn => ({
    n,
    kind: "ask",
    state: answered ? "answered" : "waiting",
    selectors: { task: "ask", text: `Question ${n}`, refs: ["api"] },
    ...(answered ? { answer: answerOf("Yes."), at: "2026-12-22T10:00:00.000Z" } : {}),
  });

  it("holds the talk as it was given, sealed, in the same version of the format as every conversation", () => {
    expect(store().talk()).toBeNull();
    expect(fs.existsSync(path.join(root, ".dp"))).toBe(false); // looking writes nothing
    const made = store().createTalk(talked());
    expect(made.id).toMatch(/^talk-[0-9a-f]{32}$/);
    expect(made).toMatchObject({ task: "talk", version: "main", ...talked() });
    expect(store().talk()).toEqual(made);
    expect(store().get(made.id)).toEqual(made);
    expect(JSON.parse(fs.readFileSync(path.join(folder(), `${made.id}.json`), "utf-8")).v).toBe(1);
    // What a reader of the chat makes of it: no question that goes into another prompt, and none that it takes.
    expect(earlierTurns(made)).toEqual([]);
    expect(kindOf(made)).toBe("talk");
    expect(fullProblem(made)).toBe("This is your talk with BMO about the system, so it takes no question of the chat. Start a new conversation for it.");
    expect(store().delete(made.id)).toBe(true);
    expect(store().talk()).toBeNull();
  });

  it("is in no list, does not count among 50 and is never pruned, however old it is", () => {
    let at = Date.UTC(2026, 0, 1);
    const s = store(() => new Date((at += 1000)));
    const talk = s.createTalk(talked());
    const ids = Array.from({ length: BMO_CONVERSATION_LIMITS.kept }, (_, i) => s.create({ task: "ask", title: `Question ${i}`, version: "main", turns: [chat(1)] }).id);
    expect(s.list()).toMatchObject({ skipped: 0, conversations: { length: BMO_CONVERSATION_LIMITS.kept } });
    expect(s.list().conversations.map((c) => c.id)).toEqual([...ids].reverse());
    s.create({ task: "ask", title: "One more", version: "main", turns: [chat(1)] });
    expect(s.get(ids[0]!)).toBeNull(); // the oldest question went, not the older talk
    expect(s.list().conversations).toHaveLength(BMO_CONVERSATION_LIMITS.kept);
    expect(s.talk()).toEqual(talk);
  });

  it("of two that two servers made at once, always the first one is the talk", () => {
    const first = store(() => new Date("2026-12-27T10:00:00Z")).createTalk(talked());
    store(() => new Date("2026-12-27T10:00:01Z")).createTalk({ talk: { rev: 1, added: [], skipped: [], done: [] }, turns: [] });
    expect(store().talk()!.id).toBe(first.id);
  });

  it("takes nothing that is not a talk by all of its parts, and writes none of it", () => {
    const s = store();
    const made = s.createTalk(talked());
    const text = fs.readFileSync(path.join(folder(), `${made.id}.json`), "utf-8");
    const bad = (what: string, change: (c: any) => void) =>
      expect(
        () =>
          s.update(made.id, (c) => {
            const x = structuredClone(c) as any;
            change(x);
            return x as StoredConversation;
          }),
        what,
      ).toThrow(BmoError);
    bad("a question of the chat in it", (c) => c.turns.push({ ...chat(9) }));
    bad("no talk", (c) => delete c.talk);
    bad("another task", (c) => (c.task = "ask"));
    bad("a reply to a question that is not there", (c) => (c.turns[0].replies["7"] = { text: "x", at: c.created }));
    bad("a reply that is no option", (c) => (c.turns[0].replies["2"] = { choice: "Never", at: c.created }));
    bad("a reply that says two things", (c) => (c.turns[0].replies["1"] = { skip: true, text: "x", at: c.created }));
    bad("an answer that is too long", (c) => (c.turns[0].replies["1"] = { text: "x".repeat(4001), at: c.created }));
    bad("a kept statement that is not there", (c) => (c.turns[0].kept = [4]));
    bad("two questions with one number", (c) => (c.turns[0].asked.questions[1].n = 1));
    bad("an answer without its questions", (c) => (delete c.turns[0].asked, delete c.turns[0].replies));
    bad("a round about nothing", (c) => delete c.turns[0].about);
    bad("a round that is told nothing", (c) => delete c.turns[1].selectors.talk);
    bad("a round that says it is a question", (c) => (c.turns[0].kind = "ask"));
    bad("a waiting round with an answer", (c) => (c.turns[1].answer = c.turns[0].answer));
    bad("an answered round whose prompt is in files", (c) => (c.turns[0].written = true));
    bad("files that are not written", (c) => (c.turns[1].written = false));
    bad("a field of an import", (c) => (c.turns[0].warnings = []));
    expect(fs.readFileSync(path.join(folder(), `${made.id}.json`), "utf-8")).toBe(text);
    // And a chat takes nothing of a talk.
    const asked = s.create({ task: "ask", title: "Q", version: "main", turns: [chat(1)] });
    const inChat = (change: (c: any) => void) => expect(() => s.update(asked.id, (c) => (change((c = structuredClone(c))), c))).toThrow(BmoError);
    inChat((c) => (c.talk = made.talk));
    inChat((c) => c.turns.push(made.turns[1]));
    inChat((c) => c.turns.push({ ...chat(2, false), written: true }));
    inChat((c) => (c.turns[0].replies = made.turns[0]!.replies));
    // What only a round has of its selectors is not written with a question.
    expect(s.update(asked.id, (c) => ({ ...c, turns: [{ ...c.turns[0]!, selectors: { ...c.turns[0]!.selectors, element: "api" } }] }))!.turns[0]!.selectors).toEqual({
      task: "ask",
      text: "Question 1",
      refs: ["api"],
    });
  });

  it("a question of the chat that was stored before is read as before", () => {
    const s = store();
    const made = s.create({ task: "ask", title: "Q", version: "main", turns: [chat(1), chat(2, false)] });
    expect(Object.keys(made).sort()).toEqual(["created", "id", "task", "title", "turns", "updated", "version"]);
    expect(s.get(made.id)!.turns).toEqual([chat(1), chat(2, false)]);
    expect(publicConversation(made).turns).toHaveLength(2);
    expect(kindOf(made)).toBe("ask");
  });

  it("has room for the answer and for what the person says to it, or the run is refused before it", () => {
    const made = store().createTalk(talked());
    const turn = made.turns[1]!;
    expect(noRoomFor(made, turn)).toBeNull();
    const filled = { ...made, turns: made.turns.map((t) => (t.n === 1 ? { ...t, answer: answerOf("x".repeat(BMO_CONVERSATION_LIMITS.bytes - 60_000)) } : t)) };
    expect(noRoomFor(filled, turn)).toMatch(/^Your talk has no room for more: .* Start again to go on\. That deletes what was said so far\.$/);
  });
});

describe("the questions of an answer, as they are stored", () => {
  const why = cited(`It says ${SECRET}.`);
  const q = (more: Partial<BmoTalkQuestion>): BmoTalkQuestion => ({ n: 1, text: "Who?", kind: "text", evidence: "cited", ...more });

  it("hold nothing that looks like a secret, and nothing that a choice let through", () => {
    const quoted = { ...why, cites: [{ ...why.cites[0]!, quote: "const x = 1;" }] };
    const asked = {
      questions: [
        q({ text: `Is ${SECRET} still used?`, why: quoted, about: { id: "api", name: `The ${SECRET}` } }),
        q({ n: 2, text: "Is hunter2 right?", kind: "choice", options: ["hunter2", "No"] }),
        q({ n: 3, kind: "choice", options: ["hunter2", SECRET] }),
      ],
      heldBack: [q({ n: 4, text: `And ${SECRET}?`, evidence: "none" })],
      leftOut: { over: 1, repeated: 2 },
    };
    const kept = askedToStore(asked, { values: ["hunter2"], complete: true })!;
    expect(JSON.stringify(kept)).not.toMatch(/hunter2|sk_live|const x/);
    expect(kept.questions.map((x) => [x.n, x.kind, x.options])).toEqual([
      [1, "text", undefined],
      [2, "choice", ["•••", "No"]],
      [3, "text", undefined], // all of its options are one now
    ]);
    expect(kept.leftOut).toEqual({ over: 1, repeated: 2 });
    expect(askedToStore(asked, { values: [], complete: false })).toBeNull();
  });

  it("every task has its kind of conversation, or none", () => {
    expect(TASK_IDS.filter((t) => kindOf({ task: t }) !== null).sort()).toEqual(["ask", "import-level", "suggest-labels", "talk"]);
  });
});
