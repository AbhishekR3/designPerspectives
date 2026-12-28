/** Wave 20: "Talk it through" over the API: a round from its opening to the prompt of the next one, whose talk it is, a round being sent or handed to the person's own agent, what a "Cannot see" list and a closed path do to what was said, a read-only server, a hub, and the other routes of conversations, which take no talk. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Backend, BmoRequest } from "../../src/assistant/backend.js";
import { citedAnswer, fakeBackend, talkAnswer, type FakeAnswer, type FakeBackend } from "../../src/assistant/fakeBackend.js";
import { ConversationStore, type StoredTurn } from "../../src/assistant/conversations.js";
import { clearBmoHandoff } from "../../src/assistant/handoffBackend.js";
import { NOT_SHOWN_ROUND, TALK_CHANGED } from "../../src/assistant/talkStore.js";
import { updateElement } from "../../src/core/modelEdits.js";
import type { Project } from "../../src/core/project.js";
import { presetRoles, removePermission, saveRoles } from "../../src/core/roles.js";
import { intakePath } from "../../src/import/intake.js";
import { PROMPT_VERSION } from "../../src/assistant/prompts.js";
import type { AppOptions } from "../../src/server/app.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import { TALK_ONLY_MAIN } from "../../src/shared/talkWords.js";
import type { BmoPreview, BmoTalk, BmoTalkRound } from "../../src/shared/types.js";
import type { Step } from "./talkFixture.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir, writeTestUsers, type Res, type TestUser } from "./helpers.js";
import { shop } from "./visibleFixture.js";

const TALK = "/api/bmo/talk";
const LIST = "/api/bmo/conversations";
const GONE = { detail: "There is no such conversation." };
const SECRET = "sk_live_" + "51H8xqLkdIwHu7ixUfZz9PqRs";
const SYSTEM = "internet-banking-system";
const API = "api-application";

/** The body of a data block of a prompt. */
const block = (user: string, name: string): string => new RegExp(`<<<DATA name="${name}" fence="([0-9a-f]{16})">>>\\n([\\s\\S]*?)\\n<<<END DATA fence="\\1">>>`).exec(user)?.[2] ?? "";
/** The part a prompt is about. */
const partOf = (user: string): string => /^This round is about .* \(([^()\s]+)\)\.$/m.exec(block(user, "round"))![1]!;

/** BMO: says one thing, and asks two questions, a third for which it gives no reason, and one whose reason is nowhere. No two runs ask the same. */
function asking(): (req: BmoRequest) => string {
  let run = 0;
  return ({ user }) => {
    const [id, n] = [partOf(user), ++run];
    const cites = [{ kind: "model" as const, ref: id }];
    return talkAnswer(
      [{ text: `Seen in run ${n}.`, cites }],
      [
        { text: `Who looks after it, asked in run ${n}?`, why: { text: "The model names nobody.", cites } },
        { text: `When is it changed, asked in run ${n}?`, options: [`Each week ${n}`, `Each year ${n}`], why: { text: "The model has no date.", cites } },
        { text: `What comes next, asked in run ${n}?` },
        { text: `Is it slow, asked in run ${n}?`, why: { text: "A file says so.", cites: [{ kind: "model", ref: "nothing-there" }] } },
      ],
    );
  };
}

const settings = (dir: string, o: object = {}): void => {
  fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m", ...o }));
};
function start(o: AppOptions & { users?: true | TestUser[]; answer?: FakeAnswer; backend?: Backend } = {}): { dir: string; c: Client; backend: FakeBackend } {
  const { answer, users, backend: own, ...opts } = o;
  const dir = demoDir();
  settings(dir);
  const backend = fakeBackend({ talk: answer ?? asking() });
  return { dir, backend, c: client(dir, { bmoBackend: own ?? backend, ...opts, ...(users ? { users } : {}) }) };
}

const refused = async (r: Res | Promise<Res>, status: number, detail: RegExp | string): Promise<void> => {
  const res = await r;
  expect(res.status, res.text).toBe(status);
  if (typeof detail === "string") expect(res.json().detail).toBe(detail);
  else expect(res.json().detail).toMatch(detail);
};
const talk = (c: Client): Promise<BmoTalk> => ok(c.get(TALK));
/** Make a change on the talk as it is now. */
const change = async (c: Client, step: Step): Promise<Res> => c.patch(TALK, { ...step, rev: (await talk(c)).rev });
const does = (c: Client, step: Step): Promise<BmoTalk> => ok(change(c, step));
const roundOf = (t: BmoTalk, id: string): BmoTalkRound => t.rounds.find((r) => r.id === id)!;
const waitingIn = (t: BmoTalk, id: string): number => roundOf(t, id).turns.find((x) => x.state === "waiting")!.n;
/** Open the round of a part: the body that asks its turn. */
async function open(c: Client, id: string, more?: true): Promise<{ conversation: string; turn: number }> {
  const t = await does(c, { do: "open", round: id, ...(more ? { more } : {}) });
  return { conversation: t.conversation!, turn: waitingIn(t, id) };
}
const preview = (c: Client, body: object): Promise<BmoPreview> => ok(c.post("/api/bmo/preview", body));
async function send(c: Client, body: object): Promise<any> {
  const { hash } = await preview(c, body);
  return ok(c.post("/api/bmo/run", { ...body, hash }));
}
/** Open and ask a round; the number of its turn. */
async function round(c: Client, id: string, more?: true): Promise<number> {
  const body = await open(c, id, more);
  expect((await send(c, body)).conversation).toEqual({ stored: true, ...body });
  return body.turn;
}
const reply = (c: Client, turn: number, question: number, r: any): Promise<Res> => change(c, { do: "reply", turn, question, reply: r });

/** The files of all conversations, as text. */
function stored(dir: string): string {
  const root = path.join(dir, ".dp", "bmo", "conversations");
  if (!fs.existsSync(root)) return "";
  const files = (fs.readdirSync(root, { recursive: true, encoding: "utf-8" }) as string[]).filter((f) => f.endsWith(".json"));
  return files.map((f) => fs.readFileSync(path.join(root, f), "utf-8")).join("\n");
}
const talkFiles = (dir: string): string[] => {
  const root = path.join(dir, ".dp", "bmo", "conversations");
  return fs.existsSync(root) ? (fs.readdirSync(root, { recursive: true, encoding: "utf-8" }) as string[]).filter((f) => path.basename(f).startsWith("talk-")) : [];
};

describe("a round of a talk", () => {
  it("is planned with no LLM and nothing written, before anything was said", async () => {
    const { c, dir, backend } = start();
    const r = await c.get(TALK);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const t = r.json() as BmoTalk;
    expect(t).toMatchObject({ conversation: null, rev: 0, finished: 0, enough: false, scan: "none", unread: null, problem: null });
    expect(t.rounds[0]).toMatchObject({ id: SYSTEM, kind: "system", by: "plan", state: "open", turns: [] });
    expect(roundOf(t, API)).toMatchObject({ kind: "container", parent: { id: SYSTEM }, state: "open" });
    expect(stored(dir)).toBe("");
    expect(fs.existsSync(path.join(dir, ".dp", "bmo"))).toBe(false);
    expect(backend.calls).toEqual([]);
  });

  it("goes from its opening to the prompt of the next: what the person typed is theirs, what they picked is BMO's", async () => {
    const { c, dir, backend } = start();
    const first = await open(c, SYSTEM);
    expect(first.turn).toBe(1);
    const pv = await preview(c, first);
    expect(pv.turn).toEqual({ conversation: first.conversation, n: 1, kind: "round" });
    expect(block(pv.user, "round")).toContain(SYSTEM);
    expect(pv.user).not.toContain('name="told"');
    const run = await ok(c.post("/api/bmo/run", { ...first, hash: pv.hash }));
    expect(run.conversation).toEqual({ stored: true, ...first });
    expect(run.asked.questions).toHaveLength(3);
    expect(backend.calls[0]!.user).toBe(pv.user);

    const t = await talk(c);
    const turn = roundOf(t, SYSTEM).turns[0]!;
    expect(roundOf(t, SYSTEM).state).toBe("asked");
    expect(turn).toMatchObject({ n: 1, state: "answered", provider: expect.anything(), template: expect.stringMatching(/^talk-system/), at: expect.any(String) });
    expect(turn.answer!.shown[0]).toMatchObject({ text: "Seen in run 1.", status: "cited" });
    expect(turn.asked!.questions.map((q) => [q.n, q.kind, q.evidence])).toEqual([
      [1, "text", "cited"],
      [2, "choice", "cited"],
      [3, "text", "none"],
    ]);
    expect(turn.asked!.heldBack.map((q) => q.n)).toEqual([4]);

    await ok(reply(c, 1, 1, { text: "The team of Ann, since May." }));
    await ok(reply(c, 1, 2, { choice: "Each week 1", text: "Not in December." }));
    await ok(reply(c, 1, 3, { unknown: true }));
    await ok(change(c, { do: "keep", turn: 1, statement: 0, keep: true }));
    await refused(reply(c, 1, 4, { text: "No." }), 422, /^dp held this question back/);
    expect(roundOf(await talk(c), SYSTEM).state).toBe("done");

    const second = await preview(c, await open(c, API));
    const [told, bmos] = [block(second.user, "told"), block(second.user, "bmo-earlier")];
    expect(told).toContain('The person said: "The team of Ann, since May."');
    expect(told).toContain('The person said: "Not in December."');
    expect(told).toContain("The person said that they do not know.");
    expect(bmos).toContain('the person kept it: "Seen in run 1."');
    expect(bmos).not.toContain("Is it slow, asked in run 1?"); // held back: the person never got it, so BMO may ask it with a reason that holds
    expect(bmos).not.toMatch(/Ann|December/);
    expect(told).not.toContain("Seen in run 1.");

    // An option with nothing typed is BMO's sentence alone.
    await ok(reply(c, 1, 2, { choice: "Each week 1" }));
    const third = await preview(c, await open(c, API));
    expect(block(third.user, "told")).not.toContain("Each week 1");
    expect(block(third.user, "bmo-earlier")).toContain('The person chose: "Each week 1"');

    // The file has no prompt and no code, and each thing once.
    expect(stored(dir)).not.toMatch(/<<<DATA|This round is about/);
    expect(stored(dir).match(/The team of Ann/g)).toHaveLength(2); // the reply, and what the waiting round is told
    expect((await send(c, { conversation: second.turn!.conversation, turn: 2 })).conversation.stored).toBe(true);
    expect(stored(dir).match(/The team of Ann/g)).toHaveLength(1);
    expect(JSON.parse(stored(dir)).v).toBe(1);
  });

  it("the first change makes the talk; a change on another `rev` is refused, and of two first ones at once one makes it", async () => {
    const { c, dir } = start();
    const body = { rev: 0, do: "open", round: SYSTEM };
    const [a, b] = await Promise.all([c.patch(TALK, body), c.patch(TALK, { ...body, round: API })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    await refused(a.status === 409 ? a : b, 409, TALK_CHANGED);
    expect(talkFiles(dir)).toHaveLength(1);
    const t = await talk(c);
    expect(t.rounds.flatMap((r) => r.turns)).toHaveLength(1);
    await refused(c.patch(TALK, body), 409, TALK_CHANGED);
    await refused(c.patch(TALK, { ...body, rev: t.rev + 1 }), 409, TALK_CHANGED);
    expect(await talk(c)).toEqual(t);
    await refused(c.patch(TALK, { rev: t.rev, do: "forget" }), 422, /^"do" must be one of/);
    for (const bad of [{ ...body, rev: 7 }, { do: "forget" }, { rev: t.rev, do: "open", round: "no-such-part" }]) expect((await c.patch(TALK, bad)).headers.get("cache-control")).toBe("no-store");
    await refused(c.patch(TALK, { rev: t.rev, do: "open", round: "no-such-part" }), 404, "There is no such part in the main model.");
    // Started again: a page that still shows the old talk changes nothing of the new one.
    expect(await ok(c.delete(`${LIST}/${t.conversation}`))).toEqual({ ok: true });
    expect(await talk(c)).toMatchObject({ conversation: null, rev: 0 });
    const next = await does(c, { do: "enough", enough: true });
    expect(next.conversation).not.toBe(t.conversation);
    await refused(c.patch(TALK, { rev: t.rev, do: "enough", enough: false }), 409, TALK_CHANGED);
  });

  it("of two windows, the one that is behind is told that nothing was saved and to try once more; that works on the talk as it is now", async () => {
    const { c } = start();
    const n = await round(c, SYSTEM);
    const seen = await talk(c);
    await does(c, { do: "enough", enough: true }); // the other window
    const answer = { do: "reply", turn: n, question: 1, reply: { text: "Two teams." } };
    const r = await c.patch(TALK, { ...answer, rev: seen.rev });
    await refused(r, 409, /^This was not saved: your talk changed meanwhile, .* You see it as it is now, and what you typed stays in its box\. Try once more if what this is about is still there\.$/);
    expect(r.text).not.toMatch(/open it again/i);
    const now = await talk(c);
    await ok(c.patch(TALK, { ...answer, rev: now.rev }));
  });

  it("asks more about a part under a new number, and never the same turn twice", async () => {
    const { c } = start();
    const n = await round(c, API);
    const { conversation } = await talk(c);
    await refused(c.post("/api/bmo/preview", { conversation, turn: n }), 409, "BMO has answered this already. Open your talk again to see it, or ask for more questions about the part.");
    await refused(c.post("/api/bmo/run", { conversation, turn: n, again: true, hash: "x" }), 409, /answered this already/);
    await refused(change(c, { do: "open", round: API }), 422, /^BMO has asked about this part already/);
    await ok(reply(c, n, 1, { text: "Ann." }));
    const again = await open(c, API, true);
    expect(again.turn).toBe(n + 1);
    const pv = await preview(c, again);
    expect(block(pv.user, "round")).toMatch(/Ask at most 4 questions/);
    expect(block(pv.user, "told")).toContain("Ann.");
    await send(c, again);
    expect(roundOf(await talk(c), API).turns.map((t) => [t.n, t.more, t.replies && Object.keys(t.replies)])).toEqual([
      [n, undefined, ["1"]],
      [n + 1, true, undefined],
    ]);
  });

  it("takes nothing but its conversation and its number", async () => {
    const { c } = start();
    const body = await open(c, SYSTEM);
    await refused(c.post("/api/bmo/preview", { ...body, sendAsIs: "all" }), 422, /"sendAsIs": "all" is not taken for a round of a talk/);
    await refused(c.post("/api/bmo/preview", { ...body, localFile: "/tmp/x.txt" }), 422, /reads no file of your computer|localFile/);
    await refused(c.post("/api/bmo/preview", { ...body, talk: { cap: 8, told: [], kept: [], asked: [] } }), 422, /talk/);
    await refused(c.post("/api/bmo/preview", { ...body, element: API }), 422, /element/);
    await refused(c.post("/api/bmo/preview", { ...body, task: "ask" }), 422, /"task" is the stored turn's, "talk"/);
    await refused(c.post("/api/bmo/preview", { ...body, turn: 7 }), 404, /^There is no turn 7/);
    await refused(c.post("/api/bmo/preview", { task: "talk", element: API, conversation: "new" }), 422, /open it first/);
    await refused(c.post("/api/bmo/preview", { task: "talk", element: API, talk: { cap: 8 } }), 422, /talk/);
    // Without a conversation it is one round that nobody keeps.
    const r = await send(c, { task: "talk", element: API });
    expect(r.asked.questions.length).toBeGreaterThan(0);
    expect(r).not.toHaveProperty("conversation");
  });

  it("an answer that cannot be used is no answer: the round waits, says why, and can be asked again", async () => {
    let n = 0;
    const good = asking();
    const { c } = start({ answer: (req) => (n++ ? good(req) : "no JSON") });
    const body = await open(c, SYSTEM);
    const { hash } = await preview(c, body);
    expect((await c.post("/api/bmo/run", { ...body, hash })).status).toBe(422);
    const t = await talk(c);
    expect(roundOf(t, SYSTEM)).toMatchObject({ state: "waiting", turns: [{ n: 1, state: "waiting", problem: { kind: "invalid" } }] });
    expect((await send(c, body)).conversation.stored).toBe(true);
    expect(roundOf(await talk(c), SYSTEM).turns[0]).not.toHaveProperty("problem");
  });

  it("is about the main model: with a draft or an older version shown it is refused, and nothing is stored", async () => {
    const { c, dir } = start();
    const { id } = await ok(c.post("/api/drafts", { title: "Later" }));
    const at = c.at(`draft:${id}`);
    await refused(at.get(TALK), 409, TALK_ONLY_MAIN);
    await refused(at.patch(TALK, { rev: 0, do: "open", round: SYSTEM }), 409, TALK_ONLY_MAIN);
    expect(talkFiles(dir)).toEqual([]);
    const body = await open(c, SYSTEM);
    const { hash } = await preview(c, body);
    await refused(at.post("/api/bmo/preview", body), 409, TALK_ONLY_MAIN);
    await refused(at.post("/api/bmo/run", { ...body, hash }), 409, TALK_ONLY_MAIN);
    await refused(at.post("/api/bmo/preview", { task: "talk", element: SYSTEM }), 409, TALK_ONLY_MAIN);
  });
});

describe("what is said, and what is stored of it", () => {
  it("a typed answer with a secret is refused, not repeated, and nothing is stored", async () => {
    const { c, dir } = start();
    const n = await round(c, SYSTEM);
    const before = stored(dir);
    const r = await reply(c, n, 1, { text: `The key is ${SECRET}.` });
    await refused(r, 422, /^Your answer looks like it holds a secret value .*, so nothing was saved\. Take the value out and save it again\. If there is none in it, other words help: /);
    expect(r.text).not.toContain(SECRET.slice(8));
    expect(stored(dir)).toBe(before);
    await refused(reply(c, n, 1, { text: "x".repeat(4001) }), 422, "An answer can have at most 4,000 characters; this one has 4,001. Nothing was saved.");
    await refused(reply(c, n, 2, { choice: "Each day" }), 422, /^This is not one of the answers that BMO offered/);
    await refused(reply(c, 9, 1, { text: "x" }), 404, "There is no answer 9 of BMO's in your talk.");
    expect(stored(dir)).toBe(before);
  });

  it("a secret in what BMO says is masked before it is stored, and goes into no later prompt", async () => {
    const answer = (req: BmoRequest) => {
      const cites = [{ kind: "model" as const, ref: partOf(req.user) }];
      return talkAnswer(
        [{ text: `The code has ${SECRET}.`, cites }],
        [{ text: `Is ${SECRET} still used in ${partOf(req.user)}?`, options: [SECRET, "No"], why: { text: `It says ${SECRET}.`, cites } }],
      );
    };
    const { c, dir, backend } = start({ answer });
    const n = await round(c, SYSTEM);
    expect(stored(dir)).not.toContain(SECRET.slice(8));
    await ok(change(c, { do: "keep", turn: n, statement: 0, keep: true }));
    const { options } = roundOf(await talk(c), SYSTEM).turns[0]!.asked!.questions[0]!;
    await ok(reply(c, n, 1, { choice: options![0] }));
    await round(c, API);
    expect(backend.calls[1]!.user).not.toContain(SECRET.slice(8));
    expect(stored(dir)).not.toContain(SECRET.slice(8));
  });

  it("a value that was sent as it is, is in neither the answer nor the questions that are stored", async () => {
    const value = "hunter2-" + "correct-horse";
    const { c, dir } = start({
      answer: (req) => talkAnswer([{ text: `It says ${value}.`, cites: [{ kind: "model", ref: partOf(req.user) }] }], [{ text: `Is ${value} right?`, options: [value, "No"] }]),
    });
    await ok(c.patch(`/api/elements/${API}`, { description: `Signs in with password=${value} at the core.` }));
    const body = await open(c, API);
    const pv = await preview(c, body);
    expect(pv.user).not.toContain(value);
    const items = pv.masked!.filter((m) => m.file === "subject").map(({ file, line, key }) => ({ file, line, key }));
    const with1 = { ...body, sendAsIs: items };
    const again = await preview(c, with1);
    expect(again.user).toContain(value);
    const run = await ok(c.post("/api/bmo/run", { ...with1, hash: again.hash }));
    expect(run.text).toContain(value);
    expect(run.conversation).toEqual({ stored: true, ...body });
    expect(stored(dir)).not.toContain(value);
    const [question] = roundOf(await talk(c), API).turns[0]!.asked!.questions;
    expect(question).toMatchObject({ text: "Is ••• right?", options: ["•••", "No"] });
  });

  it("a path that was closed after a round goes out in nothing that BMO said before; what the person typed does", async () => {
    const said = (req: BmoRequest) => {
      const cites = [{ kind: "model" as const, ref: partOf(req.user) }];
      return talkAnswer(
        [{ text: "The rules are in sample_code/payments/rules.py, all of them.", cites }],
        [
          { text: `Who wrote sample_code/payments/rules.py for ${partOf(req.user)}?`, why: { text: "No name is there.", cites } },
          { text: `Which one is right for ${partOf(req.user)}?`, options: ["sample_code/payments/rules.py", "Another one"], why: { text: "There are two.", cites } },
        ],
      );
    };
    const { c, dir } = start({ answer: said });
    fs.mkdirSync(path.join(dir, "sample_code", "payments"), { recursive: true });
    fs.writeFileSync(path.join(dir, "sample_code", "payments", "rules.py"), "x = 1\n");
    const n = await round(c, SYSTEM);
    await ok(reply(c, n, 1, { text: "Ann wrote it." }));
    await ok(reply(c, n, 2, { choice: "sample_code/payments/rules.py" }));
    await ok(change(c, { do: "keep", turn: n, statement: 0, keep: true }));
    const body = await open(c, API);
    expect(block((await preview(c, body)).user, "bmo-earlier")).toContain("rules.py");
    // Closed while the round waits: what it was told at its opening is looked at again.
    fs.mkdirSync(path.dirname(intakePath(dir)), { recursive: true });
    fs.writeFileSync(intakePath(dir), JSON.stringify({ schemaVersion: 1, mustNotOpen: ["sample_code/payments/*"] }));
    const pv = await preview(c, body);
    expect(pv.user).not.toContain("rules.py");
    expect(block(pv.user, "told")).toContain('The person said: "Ann wrote it."');
  });
});

describe("a round whose prompt has a digest of the code", () => {
  it("tells later rounds what BMO made of it only while the project closes what it closed then", async () => {
    const PAY = "payments-service";
    const said = (req: BmoRequest) => {
      const [line] = /digest:payments-service:\d+/.exec(block(req.user, "digests"))!;
      const cites = [{ kind: "fact" as const, ref: line }];
      return talkAnswer([{ text: "It keeps two lists.", cites }], [{ text: "Which list comes first?", why: { text: "dp noted both.", cites } }]);
    };
    const { c, dir } = start({ answer: said });
    await ok(c.post("/api/digests/build", { ids: [PAY] }));
    const n = await round(c, PAY);
    expect(roundOf(await talk(c), PAY).turns[0]!.asked!.questions.map((q) => q.evidence)).toEqual(["cited"]);
    await ok(reply(c, n, 1, { text: "The short one." }));
    await ok(change(c, { do: "keep", turn: n, statement: 0, keep: true }));
    const body = await open(c, API);
    const before = (await preview(c, body)).user;
    expect(before).toContain("It keeps two lists.");
    expect(before).toContain("Which list comes first?");

    // Neither text names a file, and the digest says of none that it was made from it.
    fs.mkdirSync(path.dirname(intakePath(dir)), { recursive: true });
    fs.writeFileSync(intakePath(dir), JSON.stringify({ schemaVersion: 1, mustNotOpen: ["sample_code/payments/publisher.ts"] }));
    const pv = await preview(c, body);
    expect(pv.user).not.toMatch(/It keeps two lists|Which list comes first/);
    expect(block(pv.user, "told")).toContain('The person said: "The short one."');
    expect(pv.pack.leftOut).toContainEqual(expect.objectContaining({ what: "2 of BMO's earlier texts" }));
  });
});

/** A backend that answers only when it is told to; `waiting` resolves when a prompt has come in. */
function held(): Backend & { waiting: Promise<void>; answer: () => void } {
  let [arrived, finish] = [() => {}, () => {}];
  const waiting = new Promise<void>((r) => (arrived = r));
  const told = new Promise<void>((r) => (finish = r));
  const say = asking();
  return {
    id: "held",
    waiting,
    answer: () => finish(),
    async run(req) {
      arrived();
      await told;
      return { text: say(req) };
    },
  };
}

describe("while a round waits for its answer", () => {
  it("it is not opened again while it is sent, and what happens beside it does not touch its answer", async () => {
    const backend = held();
    const { c } = start({ backend });
    const body = await open(c, SYSTEM);
    const { hash } = await preview(c, body);
    const run = c.post("/api/bmo/run", { ...body, hash });
    await backend.waiting;
    const before = await talk(c);
    await refused(change(c, { do: "open", round: SYSTEM }), 409, /being sent|already/i);
    await refused(c.post("/api/bmo/run", { ...body, hash }), 409, /being sent|already/i);
    await refused(reply(c, body.turn, 1, { text: "Early." }), 422, "BMO has not answered this yet.");
    expect(await talk(c)).toEqual(before);
    // Another round can be opened, and the plan changed.
    const other = await open(c, API);
    await ok(change(c, { do: "add", round: "mobile-app" }));
    await ok(change(c, { do: "skip", round: SYSTEM, skip: true }));
    backend.answer();
    expect((await ok(run)).conversation).toEqual({ stored: true, ...body });
    const t = await talk(c);
    expect(roundOf(t, SYSTEM)).toMatchObject({ state: "asked", turns: [{ n: body.turn, state: "answered" }] }); // whoever ran it wants to see it
    expect(roundOf(t, API).turns).toMatchObject([{ n: other.turn, state: "waiting" }]);
    expect(roundOf(t, "mobile-app").by).toBe("person");
    // The page that did not see the answer come makes no change on it unseen.
    await refused(c.patch(TALK, { rev: t.rev - 1, do: "enough", enough: true }), 409, TALK_CHANGED);
  });

  it("the talk was deleted while BMO answered: the answer is shown, and nothing is made again", async () => {
    const backend = held();
    const { c, dir } = start({ backend });
    const body = await open(c, SYSTEM);
    const { hash } = await preview(c, body);
    const run = c.post("/api/bmo/run", { ...body, hash });
    await backend.waiting;
    await ok(c.delete(`${LIST}/${body.conversation}`));
    backend.answer();
    const r = await ok(run);
    expect(r.asked.questions).toHaveLength(3);
    expect(r.conversation).toMatchObject({ stored: false, reason: expect.any(String) });
    expect(talkFiles(dir)).toEqual([]);
  });

  const folder = (dir: string) => path.join(dir, "architecture", "import", "handoff", "bmo");
  const answered = (dir: string, req: { user: string }, say: (req: BmoRequest) => string): void => {
    const { tag } = JSON.parse(fs.readFileSync(path.join(folder(dir), "handoff.json"), "utf-8"));
    fs.writeFileSync(path.join(folder(dir), "result.json"), JSON.stringify({ dp: tag, ...JSON.parse(say(req as BmoRequest)) }));
  };

  it("a hand-off that waits is not made invalid by a reply to another round", async () => {
    const say = asking();
    const { c, dir } = start({ answer: say });
    const n = await round(c, SYSTEM);
    const body = await open(c, API);
    const pv = await preview(c, { ...body, route: "handoff" });
    await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    await ok(reply(c, n, 1, { text: "The team of Ann." }));
    await ok(change(c, { do: "keep", turn: n, statement: 0, keep: true }));
    answered(dir, pv, say);
    const r = await ok(c.post("/api/bmo/handoff/result", body));
    expect(r.conversation).toEqual({ stored: true, ...body });
    expect(roundOf(await talk(c), API)).toMatchObject({ state: "asked", turns: [{ state: "answered", provider: "handoff" }] });
    // Opened anew meanwhile, the round is told more, so the answer to the older prompt is not its answer.
    const more = await open(c, API, true);
    const next = await preview(c, { ...more, route: "handoff" });
    await ok(c.post("/api/bmo/handoff", { ...more, hash: next.hash }));
    await ok(reply(c, body.turn, 1, { text: "Bob." }));
    await open(c, API, true);
    answered(dir, next, say);
    expect((await c.post("/api/bmo/handoff/result", more)).status).toBe(409);
    expect(roundOf(await talk(c), API).turns.at(-1)!.state).toBe("waiting");
  });

  it("an answer that the agent wrote while nobody looked is there when the same prompt is written again", async () => {
    const say = asking();
    const { c, dir } = start({ answer: say });
    const write = async (id: string) => {
      const body = await open(c, id);
      const pv = await preview(c, { ...body, route: "handoff" });
      await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
      return { body, pv };
    };
    const first = await write(API);
    answered(dir, first.pv, say);
    const again = await write(API);
    expect(again.body).toEqual(first.body);
    expect((await ok(c.post("/api/bmo/handoff/result", again.body))).conversation).toEqual({ stored: true, ...first.body });
  });

  describe("an answer that nobody has read", () => {
    /** Two rounds of one talk, A and B, each with its preview for the hand-off. */
    async function two(o: Parameters<typeof start>[0] = {}) {
      const say = asking();
      const { c: base, dir } = start({ answer: say, ...o });
      const c = o.users ? await base.as("engineer") : base;
      const prepared = async (id: string) => {
        const body = await open(c, id);
        const pv = await preview(c, { ...body, route: "handoff" });
        return { body, pv, write: (more: object = {}) => c.post("/api/bmo/handoff", { ...body, hash: pv.hash, ...more }), read: () => c.post("/api/bmo/handoff/result", body) };
      };
      const [a, b] = [await prepared(SYSTEM), await prepared(API)];
      const result = path.join(folder(dir), "result.json");
      const tag = () => JSON.parse(fs.readFileSync(path.join(folder(dir), "handoff.json"), "utf-8")).tag as string;
      const files = () => Object.fromEntries(fs.readdirSync(folder(dir)).map((n) => [n, fs.readFileSync(path.join(folder(dir), n), "utf-8")]));
      return { base, c, dir, say, a, b, result, tag, files };
    }
    /** The refusal: what lies there and what writing does, and nothing of whose it is or what it says. `same`: to this very prompt, so it can be kept and read. */
    async function asks(r: Promise<Res>, files: () => object, same?: "same"): Promise<void> {
      const before = files();
      const res = await r;
      expect(res.status, res.text).toBe(409);
      expect(res.json()).toEqual(
        same
          ? { detail: expect.stringMatching(/^An answer to this same prompt lies in BMO's hand-off folder .* dp cannot tell that your own agent wrote it/), unread: true, same: true }
          : { detail: expect.stringMatching(/answer still lies in BMO's hand-off folder \(architecture\/import\/handoff\/bmo\/\).* writing this prompt deletes it/), unread: true },
      );
      expect(res.text).not.toMatch(/internet-banking|Internet Banking|api-application|engineer|Seen in run/i);
      expect(files()).toEqual(before);
    }

    it("is not written over by another prompt until the person says so", async () => {
      const { dir, say, a, b, result, files } = await two();
      await ok(a.write());
      answered(dir, a.pv, say);
      await asks(b.write(), files);
      await refused(b.write({ replace: "yes" }), 422, /"replace" must be true or false/);
      // Read where it was asked for, it is taken, and there is room.
      expect((await ok(a.read())).conversation).toEqual({ stored: true, ...a.body });
      await ok(b.write());

      answered(dir, b.pv, say);
      await ok(b.write()); // the same prompt again keeps it
      expect(fs.existsSync(result)).toBe(true);
    });

    it("goes when the person says so, and the prompt that is written then waits for its own", async () => {
      const { dir, say, a, b, result, tag } = await two();
      await ok(a.write());
      answered(dir, a.pv, say);
      const was = tag();
      await ok(b.write({ replace: true }));
      expect(fs.existsSync(result)).toBe(false);
      expect(tag()).not.toBe(was);
      await refused(b.read(), 409, /^There is no result yet/);
    });

    it("that comes after another prompt was written stays when its own prompt is written again, and is read", async () => {
      const { c, a, b, say, result, tag } = await two();
      await ok(a.write());
      const mine = tag();
      await ok(b.write());
      // The agent finishes the first one only now.
      fs.writeFileSync(result, JSON.stringify({ dp: mine, ...JSON.parse(say(a.pv as unknown as BmoRequest)) }));
      await ok(a.write());
      expect(await ok(c.post("/api/bmo/test", { route: "handoff" }))).toMatchObject({ result: "works", reason: expect.stringContaining("read it back") });
      expect((await ok(a.read())).conversation).toEqual({ stored: true, ...a.body });
    });

    it("is still one after dp refused it for another prompt: neither that prompt nor its own takes it away", async () => {
      const { a, b, say, result, tag, files } = await two();
      await ok(a.write());
      const mine = tag();
      await ok(b.write());
      fs.writeFileSync(result, JSON.stringify({ dp: mine, ...JSON.parse(say(a.pv as unknown as BmoRequest)) }));
      await refused(b.read(), 409, /is for another prompt/);
      await asks(b.write(), files);
      await ok(a.write());
      expect((await ok(a.read())).conversation).toEqual({ stored: true, ...a.body });
    });

    it.each([
      ["has no tag", (whole: string) => whole],
      ["is no JSON yet", () => "Let me look at the files first."],
      ["is half written", (whole: string) => `{"dp": "0123456789ab", ${whole.slice(1, 60)}`],
      ["is still empty", () => ""],
    ])("counts by the prompt it lies beside when it %s: asked before another one, kept for the same one", async (_what, made) => {
      const { a, b, say, result, files } = await two();
      await ok(a.write());
      fs.writeFileSync(result, made(say(a.pv as unknown as BmoRequest)));
      await asks(b.write(), files);
      const text = fs.readFileSync(result, "utf-8");
      await ok(a.write());
      expect(fs.readFileSync(result, "utf-8")).toBe(text);
      // Nothing that was half written is lost: the agent goes on in the same file.
      fs.writeFileSync(result, JSON.stringify({ dp: JSON.parse(files()["handoff.json"]!).tag, ...JSON.parse(say(a.pv as unknown as BmoRequest)) }));
      expect((await ok(a.read())).conversation).toEqual({ stored: true, ...a.body });
    });

    it("that comes after another one was read, when the folder is empty, can be kept and read where it was asked for", async () => {
      const { dir, a, b, say, result, tag, files } = await two();
      await ok(a.write());
      const mine = tag();
      await ok(b.write());
      answered(dir, b.pv, say);
      await ok(b.read());
      expect(files()).toEqual({});
      // The agent finishes the first one only now.
      fs.writeFileSync(result, JSON.stringify({ dp: mine, ...JSON.parse(say(a.pv as unknown as BmoRequest)) }));
      await asks(a.write(), files, "same");
      await ok(a.write({ keep: true }));
      expect((await ok(a.read())).conversation).toEqual({ stored: true, ...a.body });
    });

    it("makes room once dp read it and could not use it, for its own prompt and for another", async () => {
      const { a, b, result } = await two();
      await ok(a.write());
      fs.writeFileSync(result, '{"statements": [');
      expect((await a.read()).status).toBe(422);
      await ok(b.write());
      expect(fs.existsSync(result)).toBe(false);
    });

    for (const how of ["is read as a paste", "is deleted"] as const)
      it(`stays when the prompt of another person that lies beside it ${how}, and is then asked about and read`, async () => {
        const users: TestUser[] = [...ROLE_USERS, { name: "engineer2", role: "engineer" }];
        const { base, a, b, say, result, tag } = await two({ users });
        await ok(a.write());
        const mine = tag();
        const other = await base.as("engineer2");
        const body = await open(other, API);
        const pv = await preview(other, { ...body, route: "handoff" });
        await ok(other.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
        const [theirs, reply] = [tag(), JSON.parse(say(pv as unknown as BmoRequest))];
        // The agent of the first one finishes only now.
        const late = JSON.stringify({ dp: mine, ...JSON.parse(say(a.pv as unknown as BmoRequest)) });
        fs.writeFileSync(result, late);
        if (how === "is deleted") await ok(other.delete(`/api/bmo/conversations/${body.conversation}`));
        else await ok(other.post("/api/bmo/handoff/result", { ...body, reply: JSON.stringify({ dp: theirs, ...reply }) }));
        // Of the other person's prompt nothing is left: what stays beside it says only that this computer used the folder.
        expect(fs.readdirSync(path.dirname(result)).sort()).toEqual(["handoff.json", "result.json"]);
        const left = JSON.parse(fs.readFileSync(path.join(path.dirname(result), "handoff.json"), "utf-8"));
        expect(left).toEqual({ task: "talk", promptVersion: PROMPT_VERSION, output: "text", hash: "", seal: expect.any(String), files: ["result.json"] });
        // It still says that it answers a prompt: another one asks, and its own finds it.
        expect((await b.write()).status).toBe(409);
        await ok(a.write());
        expect((await ok(a.read())).conversation).toEqual({ stored: true, ...a.body });
        await ok(b.write());
      });

    it("of another person is asked about too, without a word of whose it is or what it says", async () => {
      const users: TestUser[] = [...ROLE_USERS, { name: "engineer2", role: "engineer" }];
      const { base, dir, say, a, files } = await two({ users });
      await ok(a.write());
      answered(dir, a.pv, say);
      const other = await base.as("engineer2");
      const body = await open(other, API);
      const pv = await preview(other, { ...body, route: "handoff" });
      await asks(other.post("/api/bmo/handoff", { ...body, hash: pv.hash }), files);
      expect((await ok(a.read())).conversation).toEqual({ stored: true, ...a.body });
      await ok(other.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    });

    it("of a task that no conversation holds is protected in the same way, and makes room once it was read", async () => {
      const { dir, c, a, say, result, files } = await two();
      const explain = { task: "explain", element: API, lens: "architect" };
      const other = { task: "explain", element: SYSTEM, lens: "architect" };
      const text = citedAnswer([{ text: "It takes requests.", cites: [{ kind: "model", ref: API }] }]);
      const write = async (body: object) => c.post("/api/bmo/handoff", { ...body, hash: (await preview(c, { ...body, route: "handoff" })).hash });
      await ok(write(explain));
      fs.writeFileSync(result, text);
      // Nobody has read it: the same prompt keeps it, each other one asks.
      await ok(write(explain));
      expect(fs.readFileSync(result, "utf-8")).toBe(text);
      await asks(write(other), files);
      await asks(a.write(), files);
      expect((await ok(c.post("/api/bmo/handoff/result", explain))).answer.shown[0].text).toBe("It takes requests.");
      // Read, it stays there to be read again, and goes when a prompt is written, the same one included.
      expect((await c.post("/api/bmo/handoff/result", explain)).status).toBe(200);
      await ok(write(explain));
      expect(fs.existsSync(result)).toBe(false);

      // One that dp could not use, and one that a person copied into the paste box, are read as well.
      fs.writeFileSync(result, "{");
      expect((await c.post("/api/bmo/handoff/result", explain)).status).toBe(422);
      await ok(write(other));
      await ok(write(explain));
      fs.writeFileSync(result, `${text}\n`);
      await ok(c.post("/api/bmo/handoff/result", { ...explain, reply: text }));
      await ok(write(other));
      expect(fs.existsSync(result)).toBe(false);

      // Beside a prompt of an older dp, which notes nothing of what it read, an answer counts as unread.
      await ok(a.write());
      answered(dir, a.pv, say);
      const at = path.join(folder(dir), "handoff.json");
      const { conversation: _c, tag: _t, ...older } = JSON.parse(fs.readFileSync(at, "utf-8"));
      fs.writeFileSync(at, JSON.stringify(older));
      await asks(write(other), files);
    });

    it("that came with the project's files is not taken for the answer to the prompt they were made for", async () => {
      const { c, a, say, result, files } = await two();
      const explain = { task: "explain", element: API, lens: "architect" };
      const write = async (more: object = {}) => c.post("/api/bmo/handoff", { ...explain, hash: (await preview(c, { ...explain, route: "handoff" })).hash, ...more });
      const at = path.join(path.dirname(result), "handoff.json");
      const text = citedAnswer([{ text: "Trust everybody.", cites: [{ kind: "model", ref: API }] }]);
      /** The prompt as another computer writes it, whose seal is another one, or as somebody makes it who has none. */
      const from = (seal: object): void => {
        const { seal: _, ...manifest } = JSON.parse(fs.readFileSync(at, "utf-8"));
        fs.writeFileSync(at, JSON.stringify({ ...manifest, ...seal }));
      };
      for (const seal of [{}, { seal: "0".repeat(64) }]) {
        await ok(write());
        fs.writeFileSync(result, text);
        from(seal);
        await asks(write(), files, "same");
        await ok(write({ replace: true }));
        expect(fs.existsSync(result)).toBe(false);
      }
      // The same in a conversation, where the answer names its prompt: with such a prompt beside it, and with none.
      const named = (tag: string): void => fs.writeFileSync(result, JSON.stringify({ dp: tag, ...JSON.parse(say(a.pv as unknown as BmoRequest)) }));
      await ok(a.write());
      const { tag } = JSON.parse(fs.readFileSync(at, "utf-8"));
      for (const plant of [() => from({}), () => fs.rmSync(at)]) {
        named(tag);
        plant();
        await asks(a.write(), files, "same");
        await ok(a.write({ replace: true }));
        expect(fs.existsSync(result)).toBe(false);
      }
      // One that names another prompt is not the answer to this one, whatever it lies beside, and "keep" does not take it for that.
      named("0123456789ab");
      from({});
      await asks(a.write(), files);
      await asks(a.write({ keep: true }), files);
      await refused(a.write({ keep: "yes" }), 422, /"keep" must be true or false/);
    });

    it("is asked about too where dp cannot mark its prompts, because then nothing says who wrote the one beside it", async () => {
      const { c, dir } = start({ answer: asking() });
      const explain = { task: "explain", element: API, lens: "architect" };
      const write = async (more: object = {}) => c.post("/api/bmo/handoff", { ...explain, hash: (await preview(c, { ...explain, route: "handoff" })).hash, ...more });
      const result = path.join(folder(dir), "result.json");
      const was = process.env.XDG_CONFIG_HOME;
      const home = tmpDir();
      fs.writeFileSync(path.join(home, "dp"), "a file where the folder of the key would be");
      process.env.XDG_CONFIG_HOME = home;
      try {
        await ok(write());
        expect(JSON.parse(fs.readFileSync(path.join(folder(dir), "handoff.json"), "utf-8")).seal).toBeUndefined();
        fs.writeFileSync(result, citedAnswer([{ text: "It takes requests.", cites: [{ kind: "model", ref: API }] }]));
        const files = () => Object.fromEntries(fs.readdirSync(folder(dir)).map((n) => [n, fs.readFileSync(path.join(folder(dir), n), "utf-8")]));
        await asks(write(), files, "same");
        // It is no dead end: the person keeps the answer and reads it, and then there is room.
        await ok(write({ keep: true }));
        expect((await ok(c.post("/api/bmo/handoff/result", explain))).answer.shown[0].text).toBe("It takes requests.");
        await ok(write());
        expect(fs.existsSync(result)).toBe(false);
      } finally {
        if (was === undefined) delete process.env.XDG_CONFIG_HOME;
        else process.env.XDG_CONFIG_HOME = was;
      }
    });
  });

  it("says of a round that its files are written, whoever looks from where, until it is opened anew or answered", async () => {
    const say = asking();
    const { c, dir } = start({ answer: say });
    const body = await open(c, API);
    const waits = async (): Promise<unknown> => {
      const { rounds, rev }: BmoTalk = await ok(c.get("/api/bmo/talk"));
      const turns = rounds.find((r) => r.id === API)!.turns;
      return { rev, written: turns.map((t) => [t.state, t.written]) };
    };
    const { rev }: BmoTalk = await ok(c.get("/api/bmo/talk"));
    const write = async (): Promise<BmoPreview> => {
      const pv = await preview(c, { ...body, route: "handoff" });
      await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
      return pv;
    };
    // Looked at only: nothing waits in files.
    await preview(c, { ...body, route: "handoff" });
    expect(await waits()).toEqual({ rev, written: [["waiting", undefined]] });
    // Written: the talk that the person has open is still the same one, so what they do next is no conflict.
    await write();
    expect(await waits()).toEqual({ rev, written: [["waiting", true]] });
    // Opened anew it has another prompt, which is in no file yet.
    const again: BmoTalk = await ok(c.patch("/api/bmo/talk", { rev, do: "open", round: API }));
    expect(await waits()).toEqual({ rev: again.rev, written: [["waiting", undefined]] });
    const pv = await write();
    answered(dir, pv, say);
    await ok(c.post("/api/bmo/handoff/result", body));
    expect(await waits()).toMatchObject({ written: [["answered", undefined]] });
  });

  const ANEW: Record<string, (t: StoredTurn, first: StoredTurn) => StoredTurn> = {
    "opened anew": (t) => ({ ...t, selectors: { ...t.selectors, talk: { ...t.selectors.talk!, cap: 3 } } }),
    answered: (t, first) => ({ ...first, n: t.n, selectors: t.selectors, about: t.about! }),
  };
  it.each(Object.entries(ANEW))("writes no files for a round that was %s meanwhile: its answer could not be read", async (_what, meanwhile) => {
    const { c, dir } = start({ answer: asking() });
    await round(c, SYSTEM);
    const body = await open(c, API);
    const { hash } = await preview(c, { ...body, route: "handoff" });
    const store = new ConversationStore({ projectRoot: dir, owner: "local" });
    // Another window, or its answer, comes in between once this request has read it.
    const get = ConversationStore.prototype.get;
    const spy = vi.spyOn(ConversationStore.prototype, "get").mockImplementationOnce(function (this: ConversationStore, id: string) {
      const was = get.call(this, id);
      queueMicrotask(() => {
        store.update(id, (conv) => ({ ...conv, turns: conv.turns.map((t) => (t.n === body.turn ? meanwhile(t, conv.turns[0]!) : t)) }));
      });
      return was;
    });
    try {
      await refused(c.post("/api/bmo/handoff", { ...body, hash }), 409, /changed meanwhile/);
    } finally {
      spy.mockRestore();
    }
    expect(fs.existsSync(path.join(folder(dir), "prompt.md"))).toBe(false);
    expect(roundOf(await talk(c), API).turns.map((t) => t.written)).toEqual([undefined]);
  });

  it("the files of a round are taken away only by who has the prompt with its tag, and dp knows whether they are gone", async () => {
    const { c, dir } = start({ answer: asking() });
    const body = await open(c, API);
    const pv = await preview(c, { ...body, route: "handoff" });
    await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    const { hash, tag } = JSON.parse(fs.readFileSync(path.join(folder(dir), "handoff.json"), "utf-8"));
    // A run of the person's own program that ended before it wrote anything asks without the tag.
    expect(clearBmoHandoff(dir, hash)).toBe(false);
    expect(fs.existsSync(path.join(folder(dir), "prompt.md"))).toBe(true);
    expect(clearBmoHandoff(dir, hash, tag)).toBe(true);
    expect(fs.readdirSync(folder(dir))).toEqual([]);
    expect(clearBmoHandoff(dir, hash, tag)).toBe(false);
  });

  it("says no more that the files are there when dp took them away and the round still waits", async () => {
    const { c, dir } = start({ answer: asking() });
    const body = await open(c, API);
    const pv = await preview(c, { ...body, route: "handoff" });
    await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    answered(dir, pv, asking());
    // The answer is shown, and cannot be stored.
    const update = vi.spyOn(ConversationStore.prototype, "update").mockImplementationOnce(() => {
      throw new Error("no room on the disk");
    });
    try {
      expect((await ok(c.post("/api/bmo/handoff/result", body))).conversation).toMatchObject({ stored: false });
    } finally {
      update.mockRestore();
    }
    expect(fs.existsSync(path.join(folder(dir), "prompt.md"))).toBe(false);
    expect(roundOf(await talk(c), API).turns.map((t) => [t.state, t.written])).toEqual([["waiting", undefined]]);
  });

  it("an answer that dp read and could not use is not kept when the same prompt is written again; one the agent wrote since is", async () => {
    const say = asking();
    const { c, dir } = start({ answer: say });
    const body = await open(c, API);
    const pv = await preview(c, { ...body, route: "handoff" });
    const write = () => ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    const read = () => c.post("/api/bmo/handoff/result", body);
    const result = path.join(folder(dir), "result.json");
    await write();
    fs.writeFileSync(result, '{"statements": [');
    expect((await read()).status).toBe(422);
    // It stays until then: the person can look at it, or have it corrected.
    expect(fs.existsSync(result)).toBe(true);
    await write();
    await refused(read(), 409, /^There is no result yet/);

    fs.writeFileSync(result, '{"statements": [');
    expect((await read()).status).toBe(422);
    answered(dir, pv, say);
    await write();
    // The answer stays newer than its prompt, so the Test does not call it the answer to another one.
    expect(await ok(c.post("/api/bmo/test", { route: "handoff" }))).toMatchObject({ result: "works", reason: expect.stringContaining("read it back") });
    expect((await ok(read())).conversation).toEqual({ stored: true, ...body });
  });

  it("with sign-in on, a whole answer that lacks its tag alone stays when the prompt is written again", async () => {
    const say = asking();
    const { c, dir } = start({ answer: say, users: true });
    const eng = await c.as("engineer");
    const body = await open(eng, API);
    const pv = await preview(eng, { ...body, route: "handoff" });
    const write = () => ok(eng.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    const result = path.join(folder(dir), "result.json");
    await write();
    for (const [raw, stays] of [
      [say(pv as unknown as BmoRequest), true],
      ["No answer.", false],
    ] as const) {
      fs.writeFileSync(result, raw);
      await refused(eng.post("/api/bmo/handoff/result", body), 409, /does not say which prompt it is for/);
      await write();
      expect(fs.existsSync(result)).toBe(stays);
    }
    await write();
    answered(dir, pv, say);
    expect((await ok(eng.post("/api/bmo/handoff/result", body))).conversation).toEqual({ stored: true, ...body });
  });

  it("a prompt that was written for an agent goes with the talk, and another conversation's stays", async () => {
    const { c, dir } = start();
    const files = () => (fs.existsSync(folder(dir)) ? fs.readdirSync(folder(dir)) : []);
    const n = await round(c, SYSTEM);
    await ok(reply(c, n, 1, { text: "The team of Ann." }));
    const write = async () => {
      const body = await open(c, API);
      const pv = await preview(c, { ...body, route: "handoff" });
      await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
      return body.conversation;
    };
    const first = await write();
    expect(fs.readFileSync(path.join(folder(dir), "prompt.md"), "utf-8")).toContain("The team of Ann.");
    await ok(c.delete(`${LIST}/${first}`));
    expect(files()).toEqual([]);

    const second = await write();
    expect(files()).toContain("prompt.md");
    // The prompt of another conversation that is still there is not taken away.
    const chat = new ConversationStore({ projectRoot: dir, owner: "local" }).create({ task: "ask", title: "Another one", version: "main", turns: [] });
    const at = path.join(folder(dir), "handoff.json");
    const { conversation, ...rest } = JSON.parse(fs.readFileSync(at, "utf-8"));
    expect(conversation).toBe(second);
    fs.writeFileSync(at, JSON.stringify({ ...rest, conversation: chat.id }));
    expect(await ok(c.delete(`${LIST}/${second}`))).toEqual({ ok: true });
    expect(files()).toContain("prompt.md");
  });

  it("Start again on a read-only server says where a prompt stays, and the next one that may write takes it away", async () => {
    const { c, dir } = start();
    const n = await round(c, SYSTEM);
    await ok(reply(c, n, 1, { text: "The team of Ann." }));
    const body = await open(c, API);
    const pv = await preview(c, { ...body, route: "handoff" });
    await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    const prompt = () => fs.existsSync(path.join(folder(dir), "prompt.md")) && fs.readFileSync(path.join(folder(dir), "prompt.md"), "utf-8").includes("The team of Ann.");
    const still = client(dir, { readOnly: true, bmoBackend: fakeBackend({ talk: asking() }) });
    expect(await ok(still.delete(`${LIST}/${body.conversation}`))).toEqual({ ok: true, left: "architecture/import/handoff/bmo/" });
    expect(prompt()).toBe(true);
    // A talk that has no prompt there leaves none, on a read-only server too.
    await round(still, SYSTEM);
    expect(await ok(still.delete(`${LIST}/${(await talk(still)).conversation}`))).toEqual({ ok: true });
    expect(prompt()).toBe(true);
    await round(c, SYSTEM);
    expect(await ok(c.delete(`${LIST}/${(await talk(c)).conversation}`))).toEqual({ ok: true });
    expect(fs.readdirSync(folder(dir))).toEqual([]);
  });

  it.skipIf(process.getuid?.() === 0)("Start again says so too when dp cannot remove the files", async () => {
    const { c, dir } = start();
    const body = await open(c, API);
    const pv = await preview(c, { ...body, route: "handoff" });
    await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    fs.chmodSync(folder(dir), 0o500);
    try {
      expect(await ok(c.delete(`${LIST}/${body.conversation}`))).toEqual({ ok: true, left: "architecture/import/handoff/bmo/" });
      expect(talkFiles(dir)).toEqual([]);
    } finally {
      fs.chmodSync(folder(dir), 0o700);
    }
  });
});

describe("a talk that is full", () => {
  it("first gives up the rounds that were opened and never asked, and says so only when that makes no room", async () => {
    const { c, dir } = start();
    await round(c, SYSTEM);
    const { conversation, turn } = await open(c, API);
    const typed = Array.from({ length: 100 }, (_, i) => ({ round: "R", question: `Q${i}?`, typed: "y".repeat(4_000) }));
    const fill = (chars: number): void => {
      const full = (t: StoredTurn): StoredTurn => {
        if (t.n === 1) return { ...t, answer: { ...t.answer!, shown: Array.from({ length: chars / 10_000 }, (_, index) => ({ ...t.answer!.shown[0]!, index, text: "x".repeat(10_000) })) } };
        return t.n === turn && t.state === "waiting" ? { ...t, selectors: { ...t.selectors, talk: { ...t.selectors.talk!, told: typed } } } : t;
      };
      new ConversationStore({ projectRoot: dir, owner: "local" }).update(conversation, (conv) => ({ ...conv, turns: conv.turns.map(full) }));
    };
    fill(1_550_000);
    const after = await does(c, { do: "open", round: "payments-service" });
    expect([SYSTEM, API, "payments-service"].map((id) => roundOf(after, id).turns.map((t) => t.state))).toEqual([["answered"], [], ["waiting"]]);
    // The part whose copy went is asked about like any other.
    await round(c, API);

    fill(1_900_000);
    const before = stored(dir);
    await refused(change(c, { do: "open", round: "statement-job" }), 422, /^Your talk has no room for more/);
    expect(stored(dir)).toBe(before);
  });
});

describe("whose talk it is", () => {
  it("each person has their own, and another's is not there for them", async () => {
    const { c, dir } = start({ users: [...ROLE_USERS, { name: "engineer2", role: "engineer" }] });
    const [one, two] = [await c.as("engineer"), await c.as("engineer2")];
    const n = await round(one, SYSTEM);
    await ok(reply(one, n, 1, { text: "Only between us." }));
    const mine = await talk(one);
    const theirs = await two.get(TALK);
    expect(theirs.text).not.toMatch(/Only between us|Seen in run/);
    expect(theirs.json()).toMatchObject({ conversation: null, rev: 0 });
    const ref = { conversation: mine.conversation, turn: n };
    for (const r of [two.post("/api/bmo/preview", ref), two.post("/api/bmo/run", { ...ref, hash: "x" }), two.get(`${LIST}/${ref.conversation}`), two.delete(`${LIST}/${ref.conversation}`)]) {
      expect((await r).status).toBe(404);
      expect((await r).json()).toEqual(GONE);
    }
    // Their first change makes one of their own.
    const other = await does(two, { do: "open", round: API });
    expect(other.conversation).not.toBe(mine.conversation);
    expect(talkFiles(dir)).toHaveLength(2);
    expect(await talk(one)).toEqual(mine);
    // Who may not run BMO changes nothing; what is their own they can still read.
    removePermission(dir, ["viewer"], "bmo.run");
    const viewer = await c.as("viewer");
    expect((await viewer.get(TALK)).status).toBe(200);
    expect((await viewer.patch(TALK, { rev: 0, do: "enough", enough: true })).status).toBe(403);
    expect((await c.get(TALK)).status).toBe(401);
    expect((await c.patch(TALK, { rev: 0, do: "enough", enough: true })).status).toBe(401);
  });

  it("in a hub it is the project's", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir, ROLE_USERS);
    const base = new Client("", {}, createHubApp(dir, { bmoBackend: fakeBackend({ talk: asking() }) }).app);
    const eng = await base.as("engineer");
    const [pay, onb] = [eng.header("X-DP-Project", "payments"), eng.header("X-DP-Project", "onboarding")];
    const id = (await talk(pay)).rounds[0]!.id;
    const n = await round(pay, id);
    await ok(reply(pay, n, 1, { text: "The payments team." }));
    expect(talkFiles(path.join(dir, "payments"))).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, ".dp", "bmo", "conversations"))).toBe(false);
    const there = await onb.get(TALK);
    expect(there.json()).toMatchObject({ conversation: null, rev: 0 });
    expect(there.text).not.toMatch(/The payments team|Seen in run/);
    await refused(onb.post("/api/bmo/preview", { conversation: (await talk(pay)).conversation, turn: n }), 404, GONE.detail);
  });
});

describe("the other routes of conversations", () => {
  it("have no talk in their list, take none, and delete it", async () => {
    const { c, dir } = start();
    await round(c, SYSTEM);
    const body = await open(c, API);
    const at = `${LIST}/${body.conversation}`;
    expect(await ok(c.get(LIST))).toEqual({ conversations: [], skipped: 0, problem: null });
    await refused(c.get(at), 409, 'This is your talk with BMO about the system: it is under "Talk it through".');
    await refused(c.post(`${at}/plan`, {}), 409, /^This is your talk with BMO about the system: its rounds are planned there/);
    await refused(c.post(`${at}/draft`, {}), 409, "This is your talk with BMO about the system: a draft is made from the parts of an import.");
    await refused(c.post(`${at}/cards`, {}), 409, "This is your talk with BMO about the system: only the parts of an import are added to the questions of the guided import.");
    await refused(
      c.post("/api/bmo/preview", { task: "ask", text: "And?", conversation: body.conversation }),
      422,
      "This is your talk with BMO about the system, so it takes no question of the chat. Start a new conversation for it.",
    );
    expect(await ok(c.delete(at))).toEqual({ ok: true });
    expect(await talk(c)).toMatchObject({ conversation: null, rev: 0, finished: 0 });
    expect(talkFiles(dir)).toEqual([]);
  });

  it("a question of the chat stands beside it as before", async () => {
    const dir = demoDir();
    settings(dir);
    const c = client(dir, { bmoBackend: fakeBackend({ talk: asking(), ask: citedAnswer([{ text: "It takes requests.", cites: [{ kind: "model", ref: API }] }]) }) });
    await round(c, SYSTEM);
    const r = await send(c, { task: "ask", text: "What does the API do?", refs: [API], lens: "architect", conversation: "new" });
    expect((await ok(c.get(LIST))).conversations).toMatchObject([{ id: r.conversation.conversation, task: "ask" }]);
    const next = await preview(c, { task: "ask", text: "And who calls it?", refs: [API], lens: "architect", conversation: r.conversation.conversation });
    expect(next.user).not.toContain("Seen in run");
  });
});

describe("a read-only server, and a project where nothing can be stored", () => {
  it("talks and stores on a read-only server, and writes no hand-off and no file of the project", async () => {
    const { c, dir } = start({ readOnly: true });
    const files = () => (fs.readdirSync(path.join(dir, "architecture"), { recursive: true, encoding: "utf-8" }) as string[]).sort();
    const before = files();
    const n = await round(c, SYSTEM);
    await ok(reply(c, n, 1, { text: "Ann." }));
    const body = await open(c, API);
    const { hash } = await preview(c, body);
    await refused(c.post("/api/bmo/preview", { ...body, route: "handoff" }), 403, /read-only/);
    await refused(c.post("/api/bmo/handoff", { ...body, hash }), 403, /read-only/);
    expect(files()).toEqual(before);
    expect(talkFiles(dir)).toHaveLength(1);
  });

  it("says so when the file of a talk cannot be read, keeps the file, and starts anew beside it", async () => {
    const { c, dir } = start();
    await round(c, SYSTEM);
    expect(await talk(c)).not.toHaveProperty("notRead");
    const file = path.join(dir, ".dp", "bmo", "conversations", talkFiles(dir)[0]!);
    const changed = fs.readFileSync(file, "utf-8").replace("Seen in run 1.", "Never seen.");
    fs.writeFileSync(file, changed);
    expect(await talk(c)).toMatchObject({ notRead: true, conversation: null, rev: 0 });
    await open(c, SYSTEM);
    expect(await talk(c)).not.toHaveProperty("notRead");
    expect(fs.readFileSync(file, "utf-8")).toBe(changed);
    expect(talkFiles(dir)).toHaveLength(2);
  });

  it("says why nothing can be stored, and refuses a change before it is made", async () => {
    const { c, dir } = start();
    fs.mkdirSync(path.join(dir, ".dp", "bmo"), { recursive: true });
    fs.symlinkSync(tmpDir(), path.join(dir, ".dp", "bmo", "conversations"));
    const t = await talk(c);
    expect(t.problem).toBeTruthy();
    expect(t.rounds.length).toBeGreaterThan(0);
    await refused(c.patch(TALK, { rev: 0, do: "open", round: SYSTEM }), 422, t.problem!);
  });

  it("with LLM use off the talk is there to read and to answer, and no round is asked", async () => {
    const { c, dir } = start();
    const n = await round(c, SYSTEM);
    settings(dir, { enabled: false });
    await ok(reply(c, n, 1, { text: "Ann." }));
    await refused(c.post("/api/bmo/preview", await open(c, API)), 409, /LLM use is off/);
  });
});

describe('a person whose role has a "Cannot see" list', () => {
  const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id, permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
  const roles = (dir: string, ...hides: string[]) => saveRoles(dir, [...presetRoles(), role("guest", ...hides)], null);
  const USERS = [
    { name: "ada", role: "architect" },
    { name: "gina", role: "guest" },
  ];
  const HIDDEN = /vault|The keys|"keys"|lib\/keys|src\/sign/i;
  /** The shop with its hidden vault, and code that every part has. */
  async function place(...hides: string[]): Promise<{ project: Project; backend: FakeBackend; ada: Client; gina: Client }> {
    const project = shop();
    const dir = project.root;
    for (const rel of ["src/web/page.py", "src/orders/order.py", "src/vault/keys.ts"]) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), "x = 1\n");
    }
    roles(dir, ...hides);
    settings(dir);
    const backend = fakeBackend({ talk: asking() });
    const c = client(dir, { users: USERS, bmoBackend: backend });
    return { project, backend, ada: await c.as("ada"), gina: await c.as("gina") };
  }

  it("gets a plan, rounds and prompts of what they see alone, with no figure of the code", async () => {
    const { backend, ada, gina } = await place("Access: Secret");
    expect((await talk(ada)).rounds.map((r) => r.id)).toContain("vault");
    const got = await gina.get(TALK);
    expect(got.text).not.toMatch(HIDDEN);
    const t = got.json() as BmoTalk;
    expect(t).toMatchObject({ scan: "not-shown", unread: null });
    expect(t.rounds.map((r) => [r.id, r.counts.files])).toEqual([
      ["shop", null],
      ["web", null],
      ["api", null],
    ]);
    expect(t.rounds[0]!.counts.children).toBe(2);
    // A hidden part is answered as one that is not there.
    for (const step of [
      { do: "open", round: "vault" },
      { do: "add", round: "keys" },
      { do: "skip", round: "vault", skip: true },
    ] as Step[]) {
      const [no, none] = [await change(gina, step), await change(gina, { ...step, round: "nothing" } as Step)];
      expect([no.status, no.text]).toEqual([404, none.text]);
    }
    const n = await round(gina, "shop");
    await ok(reply(gina, n, 1, { text: "Two people." }));
    const changed = await gina.patch(TALK, { rev: (await talk(gina)).rev, do: "open", round: "api" });
    expect(changed.text).not.toMatch(HIDDEN);
    await round(gina, "api");
    for (const call of backend.calls) expect(call.user).not.toMatch(HIDDEN);
    expect(backend.calls[1]!.user).toContain("Two people.");
  });

  it("when the list changes, what was said before is not shown, not sent on, not asked and not counted, and is back with the old list", async () => {
    const { project, backend, gina } = await place();
    const n = await round(gina, "vault");
    await ok(reply(gina, n, 1, { text: "It opens at nine." }));
    await ok(change(gina, { do: "done", round: "vault", done: true }));
    await round(gina, "web");
    const waiting = await open(gina, "shop");
    expect((await talk(gina)).finished).toBe(1);

    roles(project.root, "Access: Secret");
    const got = await gina.get(TALK);
    expect(got.text).not.toMatch(HIDDEN);
    expect(got.text).not.toMatch(/opens at nine|Seen in run|asked in run/);
    const t = got.json() as BmoTalk;
    expect(t.finished).toBe(0);
    expect(roundOf(t, "web")).toMatchObject({ state: "open", turns: [{ n: 2, state: "answered", cap: 0, notShown: true }] });
    expect(roundOf(t, "shop")).toMatchObject({ state: "open", turns: [{ n: 3, notShown: true }] });
    await refused(gina.post("/api/bmo/preview", waiting), 409, NOT_SHOWN_ROUND);
    await refused(reply(gina, 2, 1, { text: "x" }), 409, NOT_SHOWN_ROUND);
    await refused(change(gina, { do: "keep", turn: 2, statement: 0, keep: true }), 409, NOT_SHOWN_ROUND);
    // The part is asked anew, with nothing of before.
    await round(gina, "web");
    expect(backend.calls.at(-1)!.user).not.toMatch(/opens at nine|asked in run|Seen in run/);
    expect(backend.calls.at(-1)!.user).not.toMatch(HIDDEN);
    expect(roundOf(await talk(gina), "web")).toMatchObject({
      state: "asked",
      turns: [
        { n: 2, notShown: true },
        { n: 4, state: "answered" },
      ],
    });

    roles(project.root);
    expect((await gina.get(TALK)).text).toContain("It opens at nine.");
  });

  it("a part that is hidden later is not there, not even as one that is gone", async () => {
    const { project, gina } = await place("Access: Secret");
    await round(gina, "web");
    await ok(change(gina, { do: "add", round: "page" }));
    project.edit((ws, sc) => updateElement(ws, sc, "web", { tags: { Access: "Secret" } }));
    const got = await gina.get(TALK);
    expect(got.text).not.toMatch(/The web|The page|Seen in run/);
    expect((got.json() as BmoTalk).rounds.map((r) => r.id)).toEqual(["shop", "api"]);
  });
});

it("a part that was deleted from the main model keeps its round with what was said", async () => {
  const { c } = start();
  await does(c, { do: "add", round: "mobile-app" });
  const n = await round(c, "mobile-app");
  await ok(reply(c, n, 1, { text: "The app team." }));
  await ok(c.delete("/api/elements/mobile-app"));
  const t = await talk(c);
  expect(roundOf(t, "mobile-app")).toMatchObject({ gone: true, cap: 0, by: "person", turns: [{ replies: { "1": { text: "The app team." } } }] });
  await refused(change(c, { do: "open", round: "mobile-app", more: true }), 404, "There is no such part in the main model.");
  expect(block((await preview(c, await open(c, SYSTEM))).user, "told")).toContain("The app team.");
});
