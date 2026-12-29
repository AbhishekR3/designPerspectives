/** The rules and words of "What the agent changed": the mark of a draft, the rows and where each stands, what taking one out does beside, going from one change to the next, and what the dialog that puts the draft back says. */
import { describe, expect, it } from "vitest";
import type { AgentChangeRow, AgentRun, ChangeSet, Gone, ObjectChange, Removed, TakenOut } from "../../src/shared/types.js";
import { timeAgo } from "../../ui/src/common/timeAgo.js";
import {
  agentGroups,
  canTake,
  idsGone,
  inDraft,
  markText,
  markTitle,
  noRunWords,
  putBackNotice,
  putBackWords,
  rowWords,
  runHead,
  runOption,
  sameTake,
  sinceWords,
  stateWords,
  stepTo,
  takeEffects,
  takenWords,
  takeVerb,
  type AgentRow,
} from "../../ui/src/drafts/agentChangesText.js";
import { stepsChangeText } from "../../ui/src/drafts/changeWords.js";

const AT = "2026-12-29T12:00:00.000Z";
const at = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const object = (id: string, over: Partial<ObjectChange> = {}): ObjectChange => ({ id, type: "element", kind: "container", name: id, change: "changed", fields: [], homeKey: null, ...over });
const row = (id: string, over: Partial<ObjectChange> = {}, state: AgentRow["state"] = "there"): AgentRow => ({ key: `el:${id}`, state, change: object(id, over) });
const changeSet = (over: Partial<ChangeSet>): ChangeSet => ({
  against: "",
  elements: [],
  relationships: [],
  flows: [],
  decisions: [],
  settings: [],
  stickies: [],
  acks: [],
  marks: [],
  inner: [],
  code: [],
  summary: { added: 0, changed: 0, removed: 0, layout: 0, code: 0 },
  ...over,
});
const removed = (...lines: Gone[]): Removed => ({ lines, leftOut: 0, diagrams: 0, looks: 0 });
const g = (kind: Gone["kind"], id: string, line = `${kind} ${id}`): Gone => ({ kind, id, line });
const taken = (over: Partial<TakenOut> = {}): TakenOut => ({ taken: ["el:a"], left: [], gone: removed(), back: removed(), changed: [], ...over });
const usable = (over: object = {}) => ({ run: 1, usable: true as const, began: AT, last: AT, by: "Ann", made: false, ...over });

describe("the mark of a draft", () => {
  it("says that an agent changed it and when, and its title for whom", () => {
    const now = Date.parse(AT) + 2 * 3600_000;
    expect(markText({ at: AT, by: "Ann" }, now)).toBe("Changed by an agent, 2 h ago");
    expect(markText({ at: AT, by: "Ann" }, Date.parse(AT))).toBe("Changed by an agent, just now");
    expect(markTitle({ at: AT, by: "Ann" })).toBe(`For Ann, ${at(AT)}`);
  });

  it("the time in short words, and the day once it is more than two weeks ago", () => {
    const ago = (s: number) => timeAgo(AT, Date.parse(AT) + s * 1000);
    expect([ago(-5), ago(59), ago(60), ago(3599), ago(86_399), ago(86_400), ago(2 * 86_400)]).toEqual(["just now", "just now", "1 min ago", "59 min ago", "23 h ago", "1 day ago", "2 days ago"]);
    expect(ago(14 * 86_400)).toBe(new Date(AT).toLocaleDateString());
  });
});

describe("the runs", () => {
  it("a run is named by who, and from when to when, with the day only once", () => {
    expect(runHead(usable())).toBe(`By an agent for Ann, ${at(AT)}.`);
    const later = "2026-12-29T12:20:00.000Z";
    expect(runHead(usable({ last: later }))).toBe(`By an agent for Ann, ${at(AT)} to ${new Date(later).toLocaleTimeString(undefined, { timeStyle: "short" })}.`);
    const days = "2027-01-02T12:20:00.000Z";
    expect(runHead(usable({ last: days }))).toBe(`By an agent for Ann, ${at(AT)} to ${at(days)}.`);
  });

  it("the picker says which is the last one, and which cannot be used", () => {
    const broken: AgentRun = { run: 3, usable: false, problem: "Damaged." };
    const all = [usable(), broken];
    expect(runOption(usable(), 0, all)).toBe(`${at(AT)}, for Ann (the last)`);
    expect(runOption(usable(), 1, all)).toBe(`${at(AT)}, for Ann`);
    expect(runOption(broken, 0, all)).toBe("Cannot be used (number 3)");
  });

  it("two runs that began in one minute say the seconds, so that they are not the same line twice", () => {
    const first = usable({ run: 1, began: "2026-12-29T12:00:05.000Z" });
    const second = usable({ run: 2, began: "2026-12-29T12:00:41.000Z" });
    const other = usable({ run: 3, began: "2026-12-29T12:07:00.000Z" });
    const all = [other, second, first];
    const lines = all.map((r, i) => runOption(r, i, all));
    expect(new Set(lines).size).toBe(3);
    expect(lines[1]).toContain(":41");
    expect(lines[2]).toContain(":05");
    expect(lines[0]).toBe(`${at(other.began)}, for Ann (the last)`);
  });

  it("with no run it says that nothing is kept here, with a damaged one what is wrong", () => {
    const broken: AgentRun = { run: 2, usable: false, problem: "The copy is damaged." };
    expect(noRunWords([])).toBe("What the agent changed is not kept on this computer, or not any more, so nothing can be taken out here.");
    expect(noRunWords([broken])).toBe("The copy is damaged. So nothing can be taken out here.");
  });

  it("says what happened to the draft since", () => {
    expect(sinceWords({ changedSince: false, updatedSince: false })).toBeNull();
    expect(sinceWords({ changedSince: true, updatedSince: false })).toBe("After that the draft was changed.");
    expect(sinceWords({ changedSince: false, updatedSince: true })).toBe("After that the draft was updated from main.");
    expect(sinceWords({ changedSince: true, updatedSince: true })).toBe("After that the draft was changed and updated from main.");
  });
});

describe("the rows", () => {
  const rows: AgentChangeRow[] = [
    { type: "element", id: "a", key: "el:a", state: "there" },
    { type: "setting", id: "tag:x", key: "tag:x", state: "there" },
    { type: "sticky", id: "n1", key: "stk:first:n1", state: "out" },
    { type: "sticky", id: "n1", key: "stk:second:n1", state: "there" },
  ];

  it("are in the order of the change list, and two notes with one ID keep their own keys", () => {
    const changes = changeSet({
      elements: [object("a")],
      settings: [object("tag:x", { type: "setting", kind: "tag" })],
      stickies: [object("n1", { type: "sticky", homeKey: "first" }), object("n1", { type: "sticky", homeKey: "second" })],
    });
    const groups = agentGroups({ changes, rows });
    expect(groups.map((x) => x.group)).toEqual(["elements", "stickies", "settings"]);
    expect(groups.flatMap((x) => x.rows).map((r) => [r.key, r.change.homeKey, r.state])).toEqual([
      ["el:a", null, "there"],
      ["stk:first:n1", "first", "out"],
      ["stk:second:n1", "second", "there"],
      ["tag:x", null, "there"],
    ]);
  });

  it("no run gives none, and a change without a key is left out", () => {
    expect(agentGroups({ changes: null, rows: [] })).toEqual([]);
    expect(agentGroups({ changes: changeSet({ elements: [object("b")] }), rows })).toEqual([]);
  });

  it("knows whether the draft has the object, and says so where it cannot know", () => {
    const state = { elements: [{ id: "a" }], relationships: [{ id: "r" }], flows: [{ key: "flow-x" }], decisions: [{ id: "0001" }] } as unknown as Parameters<typeof inDraft>[1];
    const there = (type: ObjectChange["type"], id: string) => inDraft({ type, id }, state);
    expect([there("element", "a"), there("relationship", "r"), there("flow", "flow-x"), there("decision", "0001")]).toEqual([true, true, true, true]);
    expect([there("element", "r"), there("relationship", "a"), there("flow", "x"), there("decision", "0002")]).toEqual([false, false, false, false]);
    expect(there("setting", "a")).toBeNull();
  });

  it("say where they stand, and offer to take out only what can be", () => {
    const say = (r: AgentRow, there: boolean | null = true) => [stateWords(r, there), canTake(r, there)];
    expect(say(row("a"))).toEqual([null, true]);
    expect(say(row("a", {}, "out"))).toEqual(["Taken out.", false]);
    expect(say(row("a", { change: "removed" }, "out"))).toEqual(["Brought back.", false]);
    expect(say(row("a", {}, "since"))).toEqual(["Changed again since.", true]);
    expect(say(row("a", {}, "since"), null)).toEqual(["Changed again since.", true]);
    expect(say(row("a", {}, "since"), false)).toEqual(["Removed since.", false]);
    expect(say(row("a", { change: "removed" }, "since"))).toEqual(["Cannot be brought back: there is something new under the same ID.", false]);
    const main = say(row("a", {}, "main"));
    expect(main[0]).toMatch(/^Cannot be taken out here: the draft was updated from main since/);
    expect(main[1]).toBe(false);
  });

  it("a removal is brought back, anything else is taken out", () => {
    expect([takeVerb(row("a")), takeVerb(row("a", { change: "added" })), takeVerb(row("a", { change: "removed" }))]).toEqual(["Take out", "Take out", "Bring back"]);
    expect(rowWords(row("Cache", { change: "added" }))).toBe("Cache, container, added");
  });

  it("Next starts at the first and both stop at the ends", () => {
    const keys = ["a", "b", "c"];
    expect([stepTo(keys, null, 1), stepTo(keys, null, -1)]).toEqual(["a", null]);
    expect([stepTo(keys, "b", 1), stepTo(keys, "b", -1)]).toEqual(["c", "a"]);
    expect([stepTo(keys, "c", 1), stepTo(keys, "a", -1), stepTo([], null, 1)]).toEqual([null, null, null]);
    expect(stepTo(keys, "gone", 1)).toBe("a");
  });
});

describe("what taking one out does beside", () => {
  it("nothing: it is done at once", () => {
    const own = taken({ gone: removed(g("element", "a")), changed: [{ type: "element", id: "a", name: "a" }] });
    expect(takeEffects(row("a", { change: "added" }), own)).toMatchObject({ any: false, nothing: false, goes: [], changes: [] });
    // A field that is empty again is the change itself.
    expect(takeEffects(row("a"), taken({ gone: removed(g("part", "a", 'Container "a" no longer has: Owner')), changed: [{ type: "element", id: "a", name: "a" }] })).any).toBe(false);
  });

  it("what goes along is listed and counted, lines before boxes", () => {
    const e = takeEffects(row("a", { change: "added" }), taken({ gone: removed(g("element", "a"), g("element", "b"), g("relationship", "r1"), g("relationship", "r2")) }));
    expect(e).toMatchObject({ any: true, goes: ["element b", "relationship r1", "relationship r2"], confirm: "Take out, with 2 lines and 1 box" });
  });

  it("a removal comes back with what went with it", () => {
    const e = takeEffects(row("a", { change: "removed" }), taken({ back: removed(g("element", "a"), g("element", "b"), g("element", "c"), g("relationship", "r1")) }));
    expect(e).toMatchObject({ any: true, comes: ["element b", "element c", "relationship r1"], confirm: "Bring back, with 1 line and 2 boxes" });
  });

  it("a flow that loses steps stays: it is touched, and does not go", () => {
    const flow = g("flow", "flow-pay", 'Flow "Pay" loses 2 of its 5 steps (2, 3)');
    const e = takeEffects(row("r1", { type: "relationship", change: "added" }), taken({ gone: removed(g("relationship", "r1"), flow), changed: [{ type: "flow", id: "flow-pay", name: "Pay" }] }));
    expect(e).toMatchObject({ any: true, goes: [], changes: ['Flow "Pay" loses 2 of its 5 steps (2, 3)'], confirm: "Take out, and change 1 other thing" });
    // One that goes with it does go.
    const gone = takeEffects(row("r1", { type: "relationship", change: "added" }), taken({ gone: removed(g("relationship", "r1"), g("flow", "flow-pay", 'Flow "Pay"')) }));
    expect(gone).toMatchObject({ goes: ['Flow "Pay"'], confirm: "Take out, with 1 flow" });
  });

  it("what is changed without a line about it is named, and a decision that loses its subject too", () => {
    const e = takeEffects(
      row("a", { change: "added" }),
      taken({
        gone: removed(g("element", "a"), g("decision", "0001", 'Decision 0001 "Use a cache" is about "a", which is no longer in the model.')),
        changed: [{ type: "element", id: "moved", name: "Cache" }],
      }),
    );
    expect(e.changes).toEqual(['Decision 0001 "Use a cache" is about "a", which is no longer in the model.', "Cache"]);
    expect(e.confirm).toBe("Take out, and change 1 other thing");
    expect(takeEffects(row("a", { change: "added" }), taken({ gone: removed(g("element", "a"), g("decision", "0001")) })).confirm).toBe("Take out all the same");
  });

  it("a change of a flow can bring lines back", () => {
    const e = takeEffects(row("flow-pay", { type: "flow" }), taken({ back: removed(g("flow", "flow-pay"), g("relationship", "r1")), changed: [{ type: "flow", id: "flow-pay", name: "Pay" }] }));
    expect(e).toMatchObject({ any: true, comes: ["relationship r1"], changes: [], confirm: "Take out, and bring back 1 line" });
  });

  it("what stays is said with why, with its name when it is another object", () => {
    const e = takeEffects(
      row("a"),
      taken({
        left: [
          { key: "el:a", name: "a", why: "Somebody changed the same since." },
          { key: "view:flow-pay", name: "Pay", why: "Somebody changed it since." },
        ],
      }),
    );
    expect(e).toMatchObject({ any: true, nothing: false, stays: ["Somebody changed the same since.", "Pay: Somebody changed it since."] });
    expect(takeEffects(row("a"), taken({ taken: [], left: [{ key: "el:a", name: "a", why: "It is gone." }] }))).toMatchObject({ any: true, nothing: true });
  });

  it("an added object that was changed since is asked about, a changed one is not", () => {
    expect(takeEffects(row("a", { change: "added" }, "since"), taken())).toMatchObject({ any: true, sinceToo: true, confirm: "Take out all the same" });
    expect(takeEffects(row("a", {}, "since"), taken())).toMatchObject({ any: false, sinceToo: false });
  });

  it("more than the server lists is counted as a whole", () => {
    const e = takeEffects(row("a", { change: "added" }), taken({ gone: { ...removed(g("element", "b"), g("element", "c")), leftOut: 40 } }));
    expect(e).toMatchObject({ goesMore: 40, confirm: "Take out, with 42 other things" });
  });

  it("an agreement holds for exactly what was shown, and the panels of what goes are known", () => {
    const plan = taken({ gone: removed(g("element", "b"), g("relationship", "r1"), g("flow", "f"), g("part", "c")) });
    expect(sameTake(plan, structuredClone(plan))).toBe(true);
    expect(sameTake(plan, { ...plan, left: [{ key: "x", name: "x", why: "y" }] })).toBe(false);
    expect([...idsGone(plan)]).toEqual(["b", "r1"]);
  });

  it("afterwards it says what was done and that Undo reverses it, then what stayed", () => {
    expect(takenWords(row("Cache"), { left: [] })).toEqual(["Taken out: Cache. Undo puts it back."]);
    expect(takenWords(row("Cache", { change: "removed" }), { left: [] })).toEqual(["Brought back: Cache. Undo takes it out again."]);
    expect(
      takenWords(row("Cache"), {
        left: [
          { key: "el:Cache", name: "Cache", why: "Somebody changed the same since." },
          { key: "view:f", name: "Pay", why: "Changed since." },
        ],
      }),
    ).toEqual(["Taken out: Cache. Undo puts it back.", "Not all of it. Somebody changed the same since.", "Pay: Changed since."]);
  });
});

describe("putting the draft back", () => {
  const none = { changedSince: false, updatedSince: false };
  it("says where the draft goes, how much of the agent's is still in it, and that Undo brings it back", () => {
    const w = putBackWords(usable(), [row("a"), row("b")], none, 0);
    expect(w).toEqual({
      about: [`The draft goes back to how it was before the agent began, on ${at(AT)}.`, "This takes away the agent's 2 changes."],
      also: null,
      after: ["Undo brings it all back."],
    });
    expect(putBackWords(usable(), [row("a"), row("b", {}, "out")], none, 0).about[1]).toBe("This takes away the 1 change of the agent that is still in it.");
    expect(putBackWords(usable(), [row("b", {}, "out")], none, 0).about[1]).toBe("What the agent changed is taken out already.");
  });

  it("warns of what people changed since and of an update from main", () => {
    const also = (changedSince: boolean, updatedSince: boolean) => putBackWords(usable(), [row("a")], { changedSince, updatedSince }, 0).also;
    expect(also(true, false)).toBe("It also takes away everything else that was changed in the draft since, whoever changed it.");
    expect(also(false, true)).toBe("It also takes away the update from main.");
    expect(also(true, true)).toBe("It also takes away everything else that was changed in the draft since, whoever changed it, and the update from main.");
  });

  it("a draft that the agent made is empty then, unless it has planned code edits, which stay", () => {
    expect(putBackWords(usable({ made: true }), [row("a")], none, 0).after).toEqual(["The agent made this draft, so it is empty then. You can discard it.", "Undo brings it all back."]);
    expect(putBackWords(usable({ made: true }), [row("a")], none, 2).after).toEqual(["The 2 planned code edits stay.", "Undo brings it all back."]);
    expect(putBackWords(usable(), [row("a")], none, 1).after[0]).toBe("The 1 planned code edit stays.");
    expect(putBackNotice(false)).toBe("The draft is as it was before the agent began. Undo brings back what was taken away.");
    expect(putBackNotice(true)).toMatch(/The draft is empty now: discard it if you do not need it\.$/);
  });
});

describe("the steps of a flow before and after", () => {
  const step = (relationshipId: string, description: string, more: object = {}) => ({ relationshipId, description, response: false, ...more });
  it("names only the steps that one side does not have, with their places there", () => {
    const before = [step("a", "Asks"), step("b", "Checks"), step("c", "Stores")];
    expect(stepsChangeText(before, [step("a", "Asks"), step("c", "Stores", { order: "2" })])).toEqual({ before: "2. Checks", after: "—" });
    expect(stepsChangeText(before, [...before, step("d", "")])).toEqual({ before: "—", after: "4. d" });
  });
  it("a step in other words is there on both sides", () => {
    expect(stepsChangeText([step("a", "Asks"), step("b", "Checks")], [step("a", "Asks"), step("b", "Looks up")])).toEqual({ before: "2. Checks", after: "2. Looks up" });
    expect(stepsChangeText(null, undefined)).toEqual({ before: "—", after: "—" });
  });
});
