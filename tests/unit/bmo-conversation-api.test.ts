/** Wave 33a: BMO conversations over the API: a question stored and continued, the turns of a split run to one answer, one sender per turn, whose conversation it is, planning again after "too long", and the handoff of a turn (its tag, its folder). */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BmoError, type Backend, type BmoRequest } from "../../src/assistant/backend.js";
import { withCommandLock } from "../../src/assistant/commandBackend.js";
import { ConversationStore, NOT_STORED_AS_IS, reserveTurn } from "../../src/assistant/conversations.js";
import { citedAnswer, fakeBackend, type FakeAnswer, type FakeBackend } from "../../src/assistant/fakeBackend.js";
import { EARLIER_ANSWERS } from "../../src/assistant/prompts.js";
import { parseSettings, windowTarget } from "../../src/assistant/settings.js";
import { windowKey } from "../../src/assistant/contextWindow.js";
import { removePermission } from "../../src/core/roles.js";
import { addUser, readUsers, removeUser, usersPath, writeUsers, hashPassword } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import type { AppOptions } from "../../src/server/app.js";
import type { BmoConversation, BmoConversationTurn, BmoPreview } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, ROLE_USERS, TEST_HASH, testPassword, tmpDir, writeAcceptedSettings, writeTestUsers, type Res, type TestUser } from "./helpers.js";
import { put, stubOpener } from "./openerFixture.js";

const LIST = "/api/bmo/conversations";
const QUESTION = "How do these parts work together?";
/** Twelve components of three containers: three parts in a context window of 8192 tokens, more in a smaller one. */
const TWELVE = [
  "sign-in-controller",
  "accounts-summary-controller",
  "reset-password-controller",
  "security-component",
  "mainframe-banking-system-facade",
  "e-mail-component",
  "payments-controller",
  "payment-orchestrator",
  "payment-validator",
  "fraud-check-client",
  "event-publisher",
  "event-listener",
];
const WIDE = { task: "ask", text: QUESTION, refs: TWELVE, lens: "architect" };
const SMALL = { task: "ask", text: "What does the API do?", refs: ["api-application"], lens: "architect" };
const GONE = { detail: "There is no such conversation." };

/** The body of a data block of a prompt. */
const block = (user: string, name: string): string => new RegExp(`<<<DATA name="${name}" fence="([0-9a-f]{16})">>>\\n([\\s\\S]*?)\\n<<<END DATA fence="\\1">>>`).exec(user)?.[2] ?? "";

/** An answer that cites what the prompt holds: the first statement of every part in a combine turn, the first object a part covers, or an object of the question. */
function answering(req: BmoRequest): string {
  const first = [...block(req.user, EARLIER_ANSWERS).matchAll(/^(\d+)\.1 \(/gm)].map((m) => `${m[1]}.1`);
  if (first.length) return citedAnswer(first.map((ref) => ({ text: `Part ${ref} holds.`, cites: [{ kind: "answer", ref }] })));
  const id = /This part covers:\n- .* \(([^)]+)\)/.exec(block(req.user, "part"))?.[1] ?? [...TWELVE, "api-application"].find((x) => req.user.includes(x))!;
  return citedAnswer([{ text: "This object takes requests.", cites: [{ kind: "model", ref: id }] }], ["Who owns it?"]);
}

interface Started {
  dir: string;
  c: Client;
  backend: FakeBackend;
}
/** Settings with this context window typed, for the model and for a handoff; 0: no window known, only the budget. */
const windowOf = (tokens: number) => ({ enabled: true, backend: "direct", provider: "ollama", model: "m", ...(tokens ? { contextWindows: { "ollama/m": tokens, handoff: tokens } } : {}) });
/** The demo with a model of this context window, answered by `answer`. */
async function start(tokens = 8192, o: AppOptions & { users?: true | TestUser[]; answer?: FakeAnswer } = {}): Promise<Started> {
  const { answer = answering, users, ...opts } = o;
  const dir = demoDir();
  const backend = fakeBackend({ ask: answer });
  writeSettingsFile(dir, tokens);
  return { dir, backend, c: client(dir, { bmoBackend: backend, ...opts, ...(users ? { users } : {}) }) };
}
function writeSettingsFile(dir: string, tokens: number): void {
  fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), JSON.stringify(windowOf(tokens)));
}

const refused = async (r: Promise<Res>, status: number, detail: RegExp | string, extra: object = {}) => {
  const res = await r;
  expect(res.status, res.text).toBe(status);
  if (typeof detail === "string") expect(res.json().detail).toBe(detail);
  else expect(res.json().detail).toMatch(detail);
  expect(res.json()).toMatchObject(extra);
};
const preview = (c: Client, body: object): Promise<BmoPreview> => ok(c.post("/api/bmo/preview", body));
/** Show a request and send exactly that. */
async function send(c: Client, body: object): Promise<any> {
  const { hash } = await preview(c, body);
  return ok(c.post("/api/bmo/run", { ...body, hash }));
}
async function split(c: Client, body: object = WIDE): Promise<BmoConversation> {
  const r = await c.post(LIST, body);
  expect(r.status, r.text).toBe(201);
  expect(r.headers.get("cache-control")).toBe("no-store");
  return r.json();
}
const open = (c: Client, id: string): Promise<BmoConversation> => ok(c.get(`${LIST}/${id}`));
const kinds = (conv: BmoConversation) => conv.turns.map((t) => `${t.kind}:${t.state}`);
const partsOf = (conv: BmoConversation): BmoConversationTurn[] => conv.turns.filter((t) => t.kind === "part");
const covered = (turns: BmoConversationTurn[]): string[] => turns.flatMap((t) => (t.split?.covers ?? []).map((u) => u.id));

/** The text of every file under a folder of the project ("" when there is none). */
function textUnder(dir: string, ...rel: string[]): string {
  const root = path.join(dir, ...rel);
  if (!fs.existsSync(root)) return "";
  return (fs.readdirSync(root, { recursive: true, withFileTypes: true }) as fs.Dirent[])
    .filter((e) => e.isFile())
    .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "utf-8"))
    .join("\n");
}

/** A backend that answers only when it is told to; `waiting` resolves when a prompt has come in. */
function held(): Backend & { calls: BmoRequest[]; waiting: Promise<void>; answer: (text?: string) => void } {
  const calls: BmoRequest[] = [];
  let arrived!: () => void;
  let finish!: (text: string) => void;
  const waiting = new Promise<void>((r) => (arrived = r));
  const text = new Promise<string>((r) => (finish = r));
  return {
    id: "held",
    calls,
    waiting,
    answer: (t) => finish(t ?? answering(calls[0]!)),
    async run(req) {
      calls.push(req);
      arrived();
      return { text: await text };
    },
  };
}

describe("a question in a conversation", () => {
  it("is stored with its answer after the run, never by a preview, and goes on with the earlier turns", async () => {
    const { c, dir, backend } = await start(0);
    const first = { ...SMALL, conversation: "new" };
    expect(await preview(c, first)).not.toHaveProperty("turn");
    expect(await ok(c.get(LIST))).toEqual({ conversations: [], skipped: 0, problem: null });
    expect(fs.existsSync(path.join(dir, ".dp", "bmo", "conversations"))).toBe(false);

    const one = await send(c, first);
    expect(one.answer.shown[0].status).toBe("cited");
    expect(one.conversation).toEqual({ stored: true, conversation: expect.any(String), turn: 1 });
    const id = one.conversation.conversation;

    const second = { ...SMALL, text: "And who calls it?", conversation: id };
    const pv = await preview(c, second);
    expect(pv.ask!.history).toEqual({ sent: 2, given: 2 });
    expect(block(pv.user, "earlier-conversation")).toContain("What does the API do?");
    expect(block(pv.user, "earlier-conversation")).toContain("This object takes requests.");
    expect((await send(c, second)).conversation).toEqual({ stored: true, conversation: id, turn: 2 });
    expect(backend.calls[1]!.user).toBe(pv.user);

    const conv = await open(c, id);
    expect(conv).toMatchObject({ title: "What does the API do?", task: "ask", version: "main", next: null });
    expect(conv.turns.map((t) => [t.n, t.kind, t.state, t.question])).toEqual([
      [1, "ask", "answered", "What does the API do?"],
      [2, "ask", "answered", "And who calls it?"],
    ]);
    expect(conv.turns[0]!.answer!.shown[0]!.text).toBe("This object takes requests.");
    // Nothing the server keeps for itself leaves it.
    expect(JSON.stringify(conv)).not.toMatch(/"(selectors|owner|seal|mac)"/);
    expect((await ok(c.get(LIST))).conversations).toMatchObject([{ id, title: "What does the API do?", turns: 2, waiting: 0 }]);

    expect(await ok(c.delete(`${LIST}/${id}`))).toEqual({ ok: true });
    await refused(c.delete(`${LIST}/${id}`), 404, GONE.detail);
    expect((await ok(c.get(LIST))).conversations).toEqual([]);
  });

  it("a request without a conversation stores nothing and answers as before", async () => {
    const { c, dir } = await start(0);
    expect(await send(c, { ...SMALL, history: [{ role: "you", text: "Hi" }] })).not.toHaveProperty("conversation");
    expect(fs.existsSync(path.join(dir, ".dp", "bmo", "conversations"))).toBe(false);
  });

  it("a run whose prompt is not the one shown is refused before anything is sent or stored", async () => {
    const { c, backend } = await start(0);
    const { hash } = await preview(c, { ...SMALL, conversation: "new" });
    await refused(c.post("/api/bmo/run", { ...SMALL, text: "Something else?", conversation: "new", hash }), 409, /changed/, { stale: true });
    expect(backend.calls).toEqual([]);
    expect((await ok(c.get(LIST))).conversations).toEqual([]);
  });

  it("refuses fields that would take a conversation from the client", async () => {
    const { c } = await start();
    const { id } = (await split(c)) as { id: string };
    const pv = (b: object) => c.post("/api/bmo/preview", b);
    await refused(pv({ ...SMALL, conversation: "new", history: [{ role: "you", text: "Hi" }] }), 422, /"history" is not taken with "conversation"/);
    await refused(pv({ ...SMALL, conversation: id, history: [{ role: "you", text: "Hi" }] }), 422, /"history" is not taken with "conversation"/);
    await refused(pv({ ...SMALL, conversation: 7 }), 422, /must be "new" or the ID/);
    await refused(pv({ task: "explain", element: "api-application", conversation: "new" }), 422, /only for the task "ask"/);
    const turn = { conversation: id, turn: 1 };
    for (const [key, value] of Object.entries({
      part: { index: 1, of: 1, ids: ["api-application"] },
      combine: { parts: [] },
      history: [{ role: "you", text: "Hi" }],
      text: "Another question?",
      refs: ["api-application"],
      lens: "architect",
      include: ["code:x"],
    })) {
      await refused(pv({ ...turn, [key]: value }), 422, new RegExp(`^"${key}" is not taken with "turn"`));
      if (key === "part" || key === "combine") await refused(pv({ ...SMALL, [key]: value }), 422, new RegExp(key));
    }
    await refused(pv({ ...turn, task: "explain" }), 422, /"task" is the stored turn's, "ask"/);
    await refused(pv({ conversation: "new", turn: 1 }), 422, /a turn of a stored conversation/);
    await refused(pv({ turn: 1 }), 422, /a turn of a stored conversation/);
    for (const n of [0, 1.5, "1"]) await refused(pv({ conversation: id, turn: n }), 422, /must be the number of a turn/);
    await refused(pv({ conversation: id, turn: 99 }), 404, /There is no turn 99/);
    // The plan of turns takes no choice for one run, and only a question.
    for (const k of ["sendAsIs", "localFile", "turn", "history"])
      await refused(c.post(LIST, { ...WIDE, [k]: k === "sendAsIs" ? "all" : k === "turn" ? 1 : k === "history" ? [{ role: "you", text: "Hi" }] : "/x.txt" }), 422, new RegExp(k));
    await refused(c.post(LIST, { task: "explain", element: "api-application" }), 422, /Only a question can be split/);
    await refused(c.post(`${LIST}/${id}/plan`, { only: ["x"] }), 422, /Unknown field "only"/);
  });

  it("what was sent as it is reaches the person, but no file; a run that sent everything as it is, is not stored", async () => {
    const SECRET = "hunter2-chat-value";
    const FILE = "sample_code/api/sign_in.py";
    const said = citedAnswer([{ text: `The Sign In Controller uses the password ${SECRET}.`, cites: [{ kind: "model", ref: "sign-in-controller" }] }]);
    const { c, dir } = await start(0, { answer: said });
    fs.appendFileSync(path.join(dir, FILE), `\nDB_PASSWORD = "${SECRET}"\n`);
    const line = fs
      .readFileSync(path.join(dir, FILE), "utf-8")
      .split("\n")
      .findIndex((l) => l.includes(SECRET));
    const body = { ...SMALL, refs: ["sign-in-controller"], text: "How does sign in work?", conversation: "new" };
    const one = { ...body, sendAsIs: [{ file: FILE, line: line + 1, key: "DB_PASSWORD" }] };
    expect((await preview(c, one)).user).toContain(SECRET);
    const run = await send(c, one);
    expect(run.answer.shown[0].text).toContain(SECRET);
    expect(run.conversation).toMatchObject({ stored: true, turn: 1 });
    expect((await open(c, run.conversation.conversation)).turns[0]!.answer!.shown[0]!.text).toBe("The Sign In Controller uses the password •••.");
    const all = await send(c, { ...body, sendAsIs: "all" });
    expect(all.answer.shown[0].text).toContain(SECRET);
    expect(all.conversation).toEqual({ stored: false, reason: NOT_STORED_AS_IS });
    expect((await ok(c.get(LIST))).conversations).toHaveLength(1);
    expect(textUnder(dir, ".dp")).not.toContain(SECRET);
  });
});

describe("a question split into turns", () => {
  it("runs part by part to one answer that cites the parts' statements", async () => {
    const { c, dir, backend } = await start();
    expect((await preview(c, { ...WIDE, conversation: "new" })).split).toMatchObject({ units: 12 });
    const conv = await split(c);
    expect(kinds(conv)).toEqual(["part:waiting", "part:waiting", "part:waiting", "combine:waiting"]);
    expect(conv.next).toBe(1);
    expect(covered(partsOf(conv))).toEqual(TWELVE);
    expect(backend.calls).toEqual([]);

    for (const n of [1, 2, 3]) {
      const body = { conversation: conv.id, turn: n };
      const pv = await preview(c, body);
      expect(pv.turn).toEqual({ conversation: conv.id, n, kind: "part", part: { index: n, of: 3 } });
      expect(pv.tooLarge).toBeNull();
      expect(pv.template).toMatch(/^ask-part@/);
      const run = await send(c, body);
      expect(run.conversation).toEqual({ stored: true, conversation: conv.id, turn: n });
      expect(backend.calls.at(-1)!.user).toBe(pv.user);
    }
    expect((await open(c, conv.id)).next).toBe(4);
    const pv = await preview(c, { conversation: conv.id, turn: 4, task: "ask" });
    expect(pv.turn).toEqual({ conversation: conv.id, n: 4, kind: "combine" });
    expect(pv.files).toEqual([]);
    const last = await send(c, { conversation: conv.id, turn: 4 });
    expect(last.answer.shown.map((s: any) => [s.status, s.cites[0].kind, s.cites[0].target.part])).toEqual([1, 2, 3].map((n) => ["cited", "answer", n]));

    const done = await open(c, conv.id);
    expect(kinds(done)).toEqual(["part:answered", "part:answered", "part:answered", "combine:answered"]);
    expect(done.next).toBeNull();
    expect(done.turns[3]!.answer!.shown[0]!.cites[0]!.target).toMatchObject({ to: "answer", part: 1, statement: 1 });
    // A question after the split sends the combined answer, not every part's.
    const next = await preview(c, { ...SMALL, conversation: conv.id });
    expect(next.ask!.history.given).toBe(2);
    expect(block(next.user, "earlier-conversation")).toContain("Part 1.1 holds.");
    // The run log of a turn names its conversation.
    expect(textUnder(dir, ".dp", "bmo", "runs")).toContain(`"conversation": "${conv.id}"`);
  });

  it('refuses the hash of another part, a combine turn before its parts, an answered turn, and "all" as it is', async () => {
    const { c, backend } = await start();
    const { id } = await split(c);
    const { hash } = await preview(c, { conversation: id, turn: 1 });
    await refused(c.post("/api/bmo/run", { conversation: id, turn: 2, hash }), 409, /changed/, { stale: true });
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: 4 }), 409, /not every part has its answer yet/);
    await refused(c.post("/api/bmo/run", { conversation: id, turn: 4, hash }), 409, /not every part has its answer yet/);
    for (const turn of [1, 4]) await refused(c.post("/api/bmo/preview", { conversation: id, turn, sendAsIs: "all" }), 422, /"sendAsIs": "all" is not taken for a part/);
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: 4, localFile: "/x.txt" }), 422, /reads no file/);
    expect(backend.calls).toEqual([]);
    // A prompt that was not the one shown is no try: nothing is noted on the turn.
    expect((await open(c, id)).turns.some((t) => t.problem)).toBe(false);
    await send(c, { conversation: id, turn: 1 });
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: 1 }), 409, /has its answer already/);
  });

  it("a part whose answer is of no use can be asked again until the answers are put together", async () => {
    let good = false;
    const { c, backend } = await start(8192, { answer: (req) => (good ? answering(req) : citedAnswer([{ text: "The fraud-check-client is surely slow." }])) });
    const { id } = await split(c);
    const part = { conversation: id, turn: 1 };
    await refused(c.post("/api/bmo/preview", { ...part, again: "yes" }), 422, /"again" is true/);
    await send(c, part);
    expect((await open(c, id)).turns[0]!.answer!.shown).toEqual([]);
    good = true;
    await refused(c.post("/api/bmo/preview", part), 409, /has its answer already/);
    // The prompt is the same one, so its hash alone would let a second tab send it twice: it has to be asked for.
    const { hash } = await preview(c, { ...part, again: true });
    await refused(c.post("/api/bmo/run", { ...part, hash }), 409, /has its answer already/);
    expect(backend.calls).toHaveLength(1);
    expect((await ok(c.post("/api/bmo/run", { ...part, again: true, hash }))).conversation).toEqual({ stored: true, conversation: id, turn: 1 });
    const conv = await open(c, id);
    expect(conv.turns[0]!.answer!.shown).toHaveLength(1);
    expect(kinds(conv)).toEqual(["part:answered", "part:waiting", "part:waiting", "combine:waiting"]);
    for (const turn of [2, 3, 4]) await send(c, { conversation: id, turn });
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: 1, again: true }), 409, /A part can be asked again until the answers of the parts are put together/);
    await refused(c.post("/api/bmo/preview", { ...SMALL, conversation: id, again: true }), 422, /again/);
  });

  it("a combined answer of no use can be asked again until another question follows, which has the parts' answers meanwhile", async () => {
    let good = false;
    const useless = citedAnswer([{ text: "It all holds.", cites: [{ kind: "answer", ref: "9.9" }] }]);
    const { c } = await start(16_384, { answer: (req) => (!good && block(req.user, EARLIER_ANSWERS) ? useless : answering(req)) });
    const { id, turns } = await split(c, { ...WIDE, refs: ["web-application", "api-application", "database", "payments-service", ...TWELVE] });
    for (const t of turns) await send(c, { conversation: id, turn: t.n });
    const combine = { conversation: id, turn: turns.length };
    expect((await open(c, id)).turns.at(-1)!.answer!.shown).toEqual([]);
    expect(block((await preview(c, { ...SMALL, conversation: id })).user, "earlier-conversation")).toContain("This object takes requests.");
    good = true;
    await refused(c.post("/api/bmo/preview", combine), 409, /has its answer already/);
    expect((await send(c, { ...combine, again: true })).conversation).toEqual({ stored: true, ...combine });
    expect((await open(c, id)).turns.at(-1)!.answer!.shown).not.toEqual([]);
    await send(c, { ...SMALL, conversation: id });
    await refused(c.post("/api/bmo/preview", { ...combine, again: true }), 409, /the combined answer until another question follows/);
  });

  it("a part may be sent before another, and a file on this computer may go with one run of it", async () => {
    const { c, dir } = await start(12_288, { opener: stubOpener() });
    const files = tmpDir();
    const notes = put(files, "on-call.md", "Page the payments lead first.\n");
    const here = c.from("127.0.0.1");
    await ok(here.post("/api/elements/payment-orchestrator/attachments", { add: [{ local: notes }] }));
    const conv = await split(here);
    const n = partsOf(conv).find((t) => covered([t]).includes("payment-orchestrator"))!.n;
    expect(n).toBeGreaterThan(1);
    const body = { conversation: conv.id, turn: n, localFile: notes };
    expect((await preview(here, body)).user).toContain("Page the payments lead first.");
    // From another computer it is refused as for any other request: the check is made on what the turn comes down to.
    await refused(c.from("192.0.2.7").post("/api/bmo/preview", body), 403, /this computer/);
    expect((await send(here, body)).conversation).toEqual({ stored: true, conversation: conv.id, turn: n });
    expect(kinds(await open(here, conv.id))[n - 1]).toBe("part:answered");
    expect(textUnder(dir, ".dp")).not.toContain(notes);
  });

  it("a file on this computer that does not fit is listed, and never as one to ask again with: no later turn has the file", async () => {
    const { c } = await start(8192, { opener: stubOpener() });
    const notes = put(tmpDir(), "on-call.md", "Page the payments lead first, then the platform lead.\n".repeat(400));
    const here = c.from("127.0.0.1");
    await ok(here.post("/api/elements/api-application/attachments", { add: [{ local: notes }] }));
    const pv = await preview(here, { ...SMALL, conversation: "new", localFile: notes });
    const left = pv.pack!.leftOut.filter((l) => l.what.startsWith('the contents of the file "on-call.md"'));
    expect(left).toHaveLength(1);
    expect(left[0]).not.toHaveProperty("include");
    expect(pv.pack!.leftOut.some((l) => l.include)).toBe(true);
    await refused(here.post("/api/bmo/preview", { ...SMALL, conversation: "new", localFile: notes, include: ["attachment:local:on-call.md"] }), 422, /is not something this question reads/);
  });

  it("can be asked at the end of a conversation, whose earlier turns every part then has", async () => {
    const { c } = await start();
    const id = (await send(c, { ...SMALL, conversation: "new" })).conversation.conversation;
    const conv = await split(c, { ...WIDE, conversation: id });
    expect(conv.id).toBe(id);
    expect(kinds(conv)[0]).toBe("ask:answered");
    expect(conv.turns.map((t) => t.n)).toEqual(conv.turns.map((_, i) => i + 1));
    expect(conv.next).toBe(2);
    expect(partsOf(conv)[0]!.split).toMatchObject({ group: 2, index: 1 });
    expect(block((await preview(c, { conversation: id, turn: 2 })).user, "earlier-conversation")).toContain("What does the API do?");
  });

  it("a turn planned on a draft is sent only on that draft", async () => {
    const { c } = await start();
    const draft = (await ok(c.post("/api/drafts", { title: "Rework" }))).id as string;
    const onDraft = c.at(`draft:${draft}`);
    const { id, version } = await split(onDraft);
    expect(version).toBe(`draft:${draft}`);
    const body = { conversation: id, turn: 1 };
    await refused(c.post("/api/bmo/preview", body), 409, `This turn was planned on the draft ${draft}. Switch to it, or ask the question again.`);
    await refused(c.post(`${LIST}/${id}/plan`, {}), 409, new RegExp(`planned on the draft ${draft}`));
    expect((await send(onDraft, body)).conversation).toMatchObject({ stored: true });
    const main = await split(c);
    await refused(onDraft.post("/api/bmo/preview", { conversation: main.id, turn: 1 }), 409, /planned on the main model/);
  });
});

describe("the model changed after the split", () => {
  const CHILDREN = { task: "ask", text: QUESTION, refs: ["payments-service"], lens: "architect" };
  const remove = (c: Client, ids: string[]) => Promise.all(ids.map((id) => ok(c.delete(`/api/elements/${id}`))));
  const plan = (c: Client, id: string): Promise<BmoConversation> => ok(c.post(`${LIST}/${id}/plan`, {}));

  it("parts whose objects are all gone go away, and the answers there are can be combined", async () => {
    const { c } = await start(6144);
    const { id, turns } = await split(c, CHILDREN);
    const last = turns.at(-2)!;
    for (const t of turns.slice(0, -2)) await send(c, { conversation: id, turn: t.n });
    await remove(c, covered([last]));
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: last.n }), 422, /which the question no longer has.*plan the turns again/);
    const conv = await plan(c, id);
    expect(kinds(conv)).toEqual([...turns.slice(0, -2).map(() => "part:answered"), "combine:waiting"]);
    expect(partsOf(conv).map((t) => [t.split!.index, t.split!.of])).toEqual(turns.slice(0, -2).map((_, i) => [i + 1, turns.length - 2]));
    expect((await send(c, { conversation: id, turn: conv.turns.at(-1)!.n })).conversation).toMatchObject({ stored: true });
  });

  it("a new child is in no part until the turns are planned again, and that is said", async () => {
    const { c } = await start(6144);
    const { id } = await split(c, CHILDREN);
    await send(c, { conversation: id, turn: 1 });
    const { id: added } = await ok(c.post("/api/elements", { kind: "component", parentId: "payments-service", name: "Refund Ledger", description: "Writes refunds." }));
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: 2 }), 422, /No part of this question covers "Refund Ledger", which is new\..*plan the turns again/);
    const conv = await plan(c, id);
    expect(covered(partsOf(conv))).toContain(added);
    expect(conv.turns[0]!.state).toBe("answered");
    // The kept part knows of it too, when it is asked again.
    await preview(c, { conversation: id, turn: 1, again: true });
    for (const t of conv.turns.slice(1)) await send(c, { conversation: id, turn: t.n });
    expect((await open(c, id)).next).toBeNull();
  });

  it("one of several named objects that is gone stops its own part only, and planning again leaves it out", async () => {
    const { c } = await start();
    const { id, turns } = await split(c);
    const gone = covered([turns[2]!])[0]!;
    await send(c, { conversation: id, turn: 1 });
    await remove(c, [gone]);
    await send(c, { conversation: id, turn: 2 });
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: 3 }), 422, /which the question no longer has/);
    const conv = await plan(c, id);
    expect(covered(partsOf(conv))).toEqual(TWELVE.filter((x) => x !== gone));
    for (const t of conv.turns.slice(2)) await send(c, { conversation: id, turn: t.n });
    expect((await open(c, id)).next).toBeNull();
  });

  it("when only one object is left to ask about there is nothing to split", async () => {
    const { c } = await start(6144);
    const { id, turns } = await split(c, CHILDREN);
    await remove(
      c,
      covered(partsOf({ turns } as BmoConversation)).filter((x) => x !== "payments-service"),
    );
    await refused(c.post(`${LIST}/${id}/plan`, {}), 422, /Only one object of this question is left to ask about/);
    expect(kinds(await open(c, id))).toEqual(kinds({ turns } as BmoConversation));
  });
});

describe("how large a conversation gets", () => {
  it("an answer keeps the first hundred left-out items and says how many more there were", async () => {
    const { c, dir } = await start(0);
    fs.mkdirSync(path.join(dir, "sample_code", "many"));
    for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(dir, "sample_code", "many", `f${String(i).padStart(3, "0")}.ts`), `export const a${i} = ${i};\n`);
    await ok(c.patch("/api/elements/api-application", { codePaths: ["sample_code/many"] }));
    const { conversation } = await send(c, { ...SMALL, conversation: "new" });
    const { leftOut } = (await open(c, conversation.conversation)).turns[0]!;
    expect(leftOut).toHaveLength(101);
    expect(leftOut!.at(-1)).toEqual({ what: expect.stringMatching(/^\d+ more$/), reason: "not listed here" });
  });

  it("a full one takes no further question, and says so before anything is sent", async () => {
    const { c, backend } = await start(0, { answer: () => citedAnswer(Array.from({ length: 30 }, (_, i) => ({ text: `${i} ${"word ".repeat(100)}`.trim() }))) });
    let id = "new";
    let full: Res | null = null;
    for (let n = 0; n < 60 && !full; n++) {
      const r = await c.post("/api/bmo/preview", { ...SMALL, text: `${n} ${"why ".repeat(900)}`, conversation: id });
      if (r.status !== 200) full = r;
      else id = (await send(c, { ...SMALL, text: `${n} ${"why ".repeat(900)}`, conversation: id })).conversation.conversation;
    }
    expect([full?.status, full?.json().detail]).toEqual([422, expect.stringMatching(/^This conversation is full: .* Start a new conversation/)]);
    const sent = backend.calls.length;
    await refused(c.post(LIST, { ...WIDE, conversation: id }), 422, /This conversation is full/);
    expect(backend.calls).toHaveLength(sent);
  });
});

describe("too long for the model", () => {
  const tooLong = (): never => {
    throw new BmoError("too-large", "The model's server says the prompt is too long.", { tooLarge: { estTokens: 7000, limit: null, limits: null, narrow: "", suggestedWindow: 6144 } });
  };

  it("keeps the turn waiting with a window to try; planning again gives more parts and keeps the answered one", async () => {
    let long = false;
    const { c, backend } = await start(8192, { answer: (req) => (long ? tooLong() : answering(req)) });
    const conv = await split(c);
    await send(c, { conversation: conv.id, turn: 1 });
    long = true;
    const second = { conversation: conv.id, turn: 2 };
    const { hash } = await preview(c, second);
    await refused(c.post("/api/bmo/run", { ...second, hash }), 413, /too long/, { suggestedWindow: 6144 });
    const waits = await open(c, conv.id);
    expect(kinds(waits)).toEqual(["part:answered", "part:waiting", "part:waiting", "combine:waiting"]);
    expect(waits.turns[1]!.problem).toEqual({ kind: "too-large", at: expect.any(String), suggestedWindow: 6144 });

    await ok(c.put("/api/bmo/settings", windowOf(6144)));
    long = false;
    const again: BmoConversation = await ok(c.post(`${LIST}/${conv.id}/plan`, {}));
    const parts = partsOf(again);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.map((t) => [t.split!.index, t.split!.of])).toEqual(parts.map((_, i) => [i + 1, parts.length]));
    expect(again.turns.map((t) => t.n)).toEqual(again.turns.map((_, i) => i + 1));
    expect(parts[0]!.answer).toEqual(waits.turns[0]!.answer);
    expect(covered(parts)).toEqual(TWELVE);
    expect(again.turns.some((t) => t.problem)).toBe(false);
    const sent = backend.calls.length;
    for (const t of again.turns.slice(1)) expect((await send(c, { conversation: conv.id, turn: t.n })).conversation, `turn ${t.n}`).toEqual({ stored: true, conversation: conv.id, turn: t.n });
    expect(backend.calls.length).toBe(sent + again.turns.length - 1);
    expect((await open(c, conv.id)).turns.at(-1)!.answer!.shown).toHaveLength(parts.length);
    await refused(c.post(`${LIST}/${conv.id}/plan`, {}), 409, /nothing to plan again/);
  });

  it("an answer dP cannot use, and a backend that fails, are noted by their kind only", async () => {
    let answer: FakeAnswer = "no JSON here";
    const { c } = await start(8192, { answer: (req) => (typeof answer === "function" ? answer(req) : answer) });
    const { id } = await split(c);
    const body = { conversation: id, turn: 1 };
    const { hash } = await preview(c, body);
    expect((await c.post("/api/bmo/run", { ...body, hash })).status).toBe(422);
    expect((await open(c, id)).turns[0]).toMatchObject({ state: "waiting", problem: { kind: "invalid" } });
    answer = () => {
      throw new BmoError("backend", "The provider said: SECRET-DETAIL");
    };
    expect((await c.post("/api/bmo/run", { ...body, hash })).status).toBe(502);
    const conv = await open(c, id);
    expect(conv.turns[0]!.problem!.kind).toBe("backend");
    expect(JSON.stringify(conv)).not.toContain("SECRET-DETAIL");
    answer = answering;
    await send(c, body);
    expect((await open(c, id)).turns[0]).not.toHaveProperty("problem");
  });

  it("a run the person cancelled leaves no problem on its turn", async () => {
    let arrived!: () => void;
    const waiting = new Promise<void>((r) => (arrived = r));
    const backend: Backend = {
      id: "waits",
      run: (req) =>
        new Promise((_, reject) => {
          req.signal!.addEventListener("abort", () => reject(new BmoError("backend", "The run was cancelled.")));
          arrived();
        }),
    };
    const { c } = await start(8192, { bmoBackend: backend });
    const { id } = await split(c);
    const body = { conversation: id, turn: 1 };
    const { hash } = await preview(c, body);
    const stop = new AbortController();
    const run = c.app.request("/api/bmo/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, hash }), signal: stop.signal });
    await waiting;
    stop.abort();
    expect((await run).status).toBe(502);
    const turn = (await open(c, id)).turns[0]!;
    expect(turn.state).toBe("waiting");
    expect(turn).not.toHaveProperty("problem");
  });

  it("is not planned again once another question follows", async () => {
    const { c } = await start();
    const { id } = await split(c);
    await send(c, { ...SMALL, conversation: id });
    await refused(c.post(`${LIST}/${id}/plan`, {}), 409, /Another question follows/);
  });

  it("a question that is too long is refused before anything is done with it", async () => {
    const { c } = await start();
    await refused(c.post(LIST, { ...WIDE, text: "x".repeat(4001) }), 422, "The question has 4001 characters; at most 4000. Shorten it or ask in parts.");
    expect((await ok(c.get(LIST))).conversations).toEqual([]);
  });

  it("a question that no split helps is refused, and nothing is stored", async () => {
    const { c } = await start(1024);
    await refused(c.post(LIST, SMALL), 413, /"API Application" does not fit in a turn of its own/, { suggestedWindow: null });
    expect((await ok(c.get(LIST))).conversations).toEqual([]);
  });

  it("dp bmo run says that the app can split a question", () => {
    const dir = demoDir();
    writeSettingsFile(dir, 6144);
    const args = ["src/cli.ts", "bmo", "run", "ask", dir, "--question", QUESTION, "--element", "payments-service"];
    const r = spawnSync(path.resolve("node_modules", ".bin", "tsx"), args, { encoding: "utf-8" });
    expect(r.stderr.match(/This question can be split into turns in the app \(dp serve\): in one turn, [^\n]+\./g), r.stderr).toHaveLength(1);
    expect(textUnder(dir, ".dp", "bmo")).toBe("");
  });
});

describe("while an answer is on its way", () => {
  it("a second send of the same turn is refused and sends nothing; so is a new plan", async () => {
    const backend = held();
    const { c } = await start(8192, { bmoBackend: backend });
    const { id } = await split(c);
    const body = { conversation: id, turn: 1 };
    const { hash } = await preview(c, body);
    const run = c.post("/api/bmo/run", { ...body, hash });
    await backend.waiting;
    await refused(c.post("/api/bmo/run", { ...body, hash }), 409, /This turn is being sent from another tab/);
    await refused(c.post(`${LIST}/${id}/plan`, {}), 409, /This turn is being sent from another tab/);
    expect(backend.calls).toHaveLength(1);
    // Another part of the same question is not held up.
    expect((await preview(c, { conversation: id, turn: 2 })).turn!.n).toBe(2);
    backend.answer();
    expect((await ok(run)).conversation).toEqual({ stored: true, conversation: id, turn: 1 });
    // The turn was given back: what is refused now is that it has its answer.
    await refused(c.post("/api/bmo/run", { ...body, hash }), 409, /has its answer already/);
  });

  it("a part asked again while the answers are put together: what comes second is given, not stored", async () => {
    let finish!: () => void;
    const slow = new Promise<void>((r) => (finish = r));
    let arrived!: () => void;
    const waiting = new Promise<void>((r) => (arrived = r));
    const backend: Backend = {
      id: "slow-combine",
      async run(req) {
        if (block(req.user, EARLIER_ANSWERS)) {
          arrived();
          await slow;
        }
        return { text: answering(req) };
      },
    };
    const { c } = await start(8192, { bmoBackend: backend });
    const { id } = await split(c);
    for (const turn of [1, 2, 3]) await send(c, { conversation: id, turn });
    const all = send(c, { conversation: id, turn: 4 });
    await waiting;
    expect((await send(c, { conversation: id, turn: 1, again: true })).conversation.stored).toBe(true);
    finish();
    const done = await all;
    expect(done.answer.shown).toHaveLength(3);
    expect(done.conversation).toEqual({ stored: false, reason: "The conversation changed meanwhile. Open it again." });
    expect(kinds(await open(c, id))).toEqual(["part:answered", "part:answered", "part:answered", "combine:waiting"]);
  });

  it("one plan at a time in a project, and others are answered while it is made", async () => {
    const { c } = await start();
    const order: string[] = [];
    const first = c.post(LIST, WIDE).then((r) => (order.push("plan"), r));
    const second = c.post(LIST, WIDE);
    const other = ok(c.get(LIST)).then(() => order.push("list"));
    await refused(second, 409, /being planned in this project/);
    await other;
    expect((await first).status).toBe(201);
    expect(order).toEqual(["list", "plan"]);
    // The next one is free to start.
    await split(c);
  });

  it("a new question in a conversation is taken as its next turn, one at a time", async () => {
    const backend = held();
    const { c } = await start(8192, { bmoBackend: backend });
    const { id, turns } = await split(c);
    const body = { ...SMALL, conversation: id };
    const { hash } = await preview(c, body);
    const run = c.post("/api/bmo/run", { ...body, hash });
    await backend.waiting;
    await refused(c.post("/api/bmo/run", { ...body, hash }), 409, /The next turn of this conversation is being sent/);
    await refused(c.post(LIST, { ...WIDE, conversation: id }), 409, /The next turn of this conversation is being sent/);
    await refused(c.post(`${LIST}/${id}/plan`, {}), 409, /The next turn of this conversation is being sent/);
    backend.answer();
    expect((await ok(run)).conversation).toEqual({ stored: true, conversation: id, turn: turns.length + 1 });
    expect(backend.calls).toHaveLength(1);
  });

  it("a plan the person gave up while dP made it is not stored", async () => {
    const { c } = await start();
    const stop = new AbortController();
    const plan = c.app.request(LIST, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(WIDE), signal: stop.signal });
    setTimeout(() => stop.abort(), 0);
    expect(await (await plan).json()).toEqual({ detail: "The planning was cancelled, so nothing was stored." });
    expect((await ok(c.get(LIST))).conversations).toEqual([]);
  });

  it("a split planned for an account that was removed meanwhile is not stored", async () => {
    const { c, dir } = await start(8192, { users: true });
    const eng = await c.as("engineer");
    const arch = await c.as("architect");
    const plan = eng.post(LIST, WIDE);
    await ok(arch.delete("/api/people/engineer"));
    expect((await plan).status).toBe(401);
    expect(textUnder(dir, ".dp", "bmo", "conversations")).not.toContain(QUESTION);
  });

  it("a conversation deleted meanwhile stays deleted, and the person still gets the answer", async () => {
    const backend = held();
    const { c, dir } = await start(8192, { bmoBackend: backend });
    const { id } = await split(c);
    const body = { conversation: id, turn: 1 };
    const { hash } = await preview(c, body);
    const run = c.post("/api/bmo/run", { ...body, hash });
    await backend.waiting;
    await ok(c.delete(`${LIST}/${id}`));
    backend.answer();
    const done = await ok(run);
    expect(done.answer.shown).toHaveLength(1);
    expect(done.conversation).toEqual({ stored: false, reason: "The conversation was deleted meanwhile." });
    expect((await c.get(`${LIST}/${id}`)).json()).toEqual(GONE);
    expect(textUnder(dir, ".dp", "bmo", "conversations")).not.toContain("This object takes requests.");
  });

  it.each(["removed", "removed and added again"])("the answer for an account %s meanwhile is not stored, and not shown to somebody with no access", async (what) => {
    const backend = held();
    const { c, dir } = await start(0, { bmoBackend: backend, users: true });
    const eng = await c.as("engineer");
    const arch = await c.as("architect");
    const body = { ...SMALL, conversation: "new" };
    const { hash } = await preview(eng, body);
    const run = eng.post("/api/bmo/run", { ...body, hash });
    await backend.waiting;
    await ok(arch.delete("/api/people/engineer"));
    if (what !== "removed") await ok(arch.post("/api/people", { name: "engineer", role: "engineer" }));
    backend.answer();
    if (what === "removed") {
      const r = await run;
      expect([r.status, r.json().detail]).toEqual([422, expect.stringContaining("changed while BMO answered")]);
      expect(r.text).not.toContain("This object takes requests.");
    } else {
      const { answer, conversation } = await ok(run);
      expect(answer.shown.map((s: { text: string }) => s.text)).toEqual(["This object takes requests."]);
      expect(conversation).toEqual({ stored: false, reason: expect.stringContaining("Your account changed") });
    }
    expect(textUnder(dir, ".dp", "bmo", "conversations")).not.toContain("This object takes requests.");
  });
});

describe("whose conversation", () => {
  /** Every way to name a conversation, each answered as if there were none. */
  async function closed(c: Client, id: string): Promise<void> {
    const answers = [
      await c.get(`${LIST}/${encodeURIComponent(id)}`),
      await c.delete(`${LIST}/${encodeURIComponent(id)}`),
      await c.post(`${LIST}/${encodeURIComponent(id)}/plan`, {}),
      await c.post("/api/bmo/preview", { ...SMALL, conversation: id }),
      await c.post("/api/bmo/preview", { conversation: id, turn: 1 }),
      await c.post("/api/bmo/run", { conversation: id, turn: 1, hash: "x" }),
      await c.post("/api/bmo/handoff", { conversation: id, turn: 1, hash: "x" }),
      await c.post("/api/bmo/handoff/result", { conversation: id, turn: 1 }),
      await c.post(LIST, { ...WIDE, conversation: id }),
    ];
    for (const [i, r] of answers.entries()) expect([i, r.status, r.text], id).toEqual([i, 404, JSON.stringify(GONE)]);
  }

  it("in one project another person's, an unknown and a malformed ID have the same answer", async () => {
    const { c, dir } = await start(8192, { users: [...ROLE_USERS, { name: "engineer2", role: "engineer" }] });
    const eng = await c.as("engineer");
    const { id } = await split(eng);
    const other = await c.as("engineer2");
    for (const who of [other, await c.as("architect")]) for (const x of [id, "no-such-one", "../../users", "A B", "x".repeat(99)]) await closed(who, x);
    expect((await ok(other.get(LIST))).conversations).toEqual([]);
    // Nothing of that touched it.
    expect((await open(eng, id)).turns.length).toBeGreaterThan(1);
    expect((await c.get(LIST)).status).toBe(401);
    expect((await c.get(`${LIST}/${id}`)).status).toBe(401);
    // Who may not run BMO plans, asks and deletes nothing.
    removePermission(dir, ["viewer"], "bmo.run");
    const viewer = await c.as("viewer");
    for (const r of [viewer.post(LIST, WIDE), viewer.post(`${LIST}/${id}/plan`, {}), viewer.delete(`${LIST}/${id}`)]) expect((await r).status).toBe(403);
  });

  it("in a hub a conversation is in its project's own folder, and is not found from another project", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir, [...ROLE_USERS, { name: "engineer2", role: "engineer" }]);
    const base = new Client("", {}, createHubApp(dir, { bmoBackend: fakeBackend({ ask: citedAnswer([{ text: "Small services are easier to change." }]) }) }).app);
    const on = async (name: string, project: string) => (await base.as(name)).header("X-DP-Project", project);
    const mine = await on("engineer", "payments");
    const { conversation } = await send(mine, { task: "ask", text: "Is this small?", lens: "architect", conversation: "new" });
    expect(conversation).toMatchObject({ stored: true, turn: 1 });
    expect((await open(mine, conversation.conversation)).turns).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, "payments", ".dp", "bmo", "conversations"))).toBe(true);
    expect(fs.existsSync(path.join(dir, ".dp", "bmo", "conversations"))).toBe(false);
    for (const c of [await on("engineer2", "payments"), await on("engineer", "onboarding")]) {
      expect((await ok(c.get(LIST))).conversations).toEqual([]);
      for (const x of [conversation.conversation, "no-such-one", "../x"]) {
        expect((await c.get(`${LIST}/${encodeURIComponent(x)}`)).json()).toEqual(GONE);
        expect((await c.delete(`${LIST}/${encodeURIComponent(x)}`)).json()).toEqual(GONE);
        expect((await c.post("/api/bmo/preview", { task: "ask", text: "And?", conversation: x })).json()).toEqual(GONE);
      }
    }
    expect((await open(mine, conversation.conversation)).turns).toHaveLength(1);
  });

  it("in a hub a run the person gave up is stopped too", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    let arrived!: (s: AbortSignal | undefined) => void;
    const signal = new Promise<AbortSignal | undefined>((r) => (arrived = r));
    const backend: Backend = {
      id: "waits",
      run: (req) =>
        new Promise((_, reject) => {
          req.signal?.addEventListener("abort", () => reject(new BmoError("backend", "stopped")));
          arrived(req.signal);
        }),
    };
    const { app } = createHubApp(dir, { bmoBackend: backend });
    const c = new Client("", {}, app).header("X-DP-Project", "payments");
    const body = { task: "ask", text: "Is this small?", lens: "architect" };
    const { hash } = await preview(c, body);
    const stop = new AbortController();
    const headers = { "Content-Type": "application/json", "X-DP-Project": "payments" };
    const run = app.request("/api/bmo/run", { method: "POST", headers, body: JSON.stringify({ ...body, hash }), signal: stop.signal });
    expect((await signal)!.aborted).toBe(false);
    stop.abort();
    expect((await run).status).toBe(502);
    expect((await signal)!.aborted).toBe(true);
  });
});

describe("a turn handed to the person's own agent", () => {
  const folder = (dir: string) => path.join(dir, "architecture", "import", "handoff", "bmo");
  const files = (dir: string) => (fs.existsSync(folder(dir)) ? fs.readdirSync(folder(dir)).sort() : []);
  const manifest = (dir: string) => JSON.parse(fs.readFileSync(path.join(folder(dir), "handoff.json"), "utf-8"));
  const result = (dir: string, text: string) => fs.writeFileSync(path.join(folder(dir), "result.json"), text);
  const ANSWER = citedAnswer([{ text: "The API serves requests.", cites: [{ kind: "model", ref: "api-application" }] }]);
  const tagged = (text: string, tag: unknown): string => JSON.stringify({ dp: tag, ...JSON.parse(text) });
  /** Show a request for the handoff and write its files; gives the tag. */
  async function write(c: Client, dir: string, body: object): Promise<string> {
    const { hash } = await preview(c, { ...body, route: "handoff" });
    const offer = await ok(c.post("/api/bmo/handoff", { ...body, hash }));
    const { tag } = manifest(dir);
    expect(tag).toMatch(/^[0-9a-f]{12}$/);
    expect(offer.prompt).toContain(`"dp": "${tag}"`);
    expect(fs.readFileSync(path.join(folder(dir), "prompt.md"), "utf-8")).toBe(offer.prompt);
    const schema = JSON.parse(fs.readFileSync(path.join(folder(dir), "schema.json"), "utf-8"));
    expect(schema.required).toContain("dp");
    expect(schema.properties.dp).toMatchObject({ const: tag });
    return tag;
  }
  const read = (c: Client, body: object) => c.post("/api/bmo/handoff/result", body);
  const NEW = { ...SMALL, conversation: "new" };

  it("the answer with this prompt's tag is stored, and the folder is emptied", async () => {
    const { c, dir, backend } = await start();
    const tag = await write(c, dir, NEW);
    expect((await ok(c.get(LIST))).conversations).toEqual([]);
    result(dir, tagged(ANSWER, tag));
    const r = await ok(read(c, NEW));
    expect(r.answer.shown[0].text).toBe("The API serves requests.");
    expect(r.conversation).toMatchObject({ stored: true, turn: 1 });
    expect((await open(c, r.conversation.conversation)).turns[0]!.provider).toBe("handoff");
    expect(files(dir)).toEqual([]);
    expect(backend.calls).toEqual([]);
  });

  it("an answer for another prompt is refused, in the file and pasted, and the files stay", async () => {
    const { c, dir } = await start();
    const tag = await write(c, dir, NEW);
    for (const other of ["0123456789ab", tag.slice(0, 11), 7, null]) {
      result(dir, tagged(ANSWER, other));
      await refused(read(c, NEW), 409, /is for another prompt/, { stale: true, otherPrompt: true });
      await refused(read(c, { ...NEW, reply: tagged(ANSWER, other) }), 409, /is for another prompt/, { stale: true, otherPrompt: true });
    }
    expect(files(dir)).toContain("prompt.md");
    expect((await ok(c.get(LIST))).conversations).toEqual([]);
    // A pasted reply came from the person, so it need not say what it answers; one that does is checked.
    const pasted = await ok(read(c, { ...NEW, reply: `Here it is:\n\`\`\`json\n${tagged(ANSWER, tag)}\n\`\`\`` }));
    expect(pasted.conversation).toMatchObject({ stored: true });
    expect(files(dir)).toEqual([]);
  });

  it("an answer without a tag is taken when nobody else can write here, and refused from the file with sign-in on", async () => {
    const alone = await start();
    await write(alone.c, alone.dir, NEW);
    result(alone.dir, ANSWER);
    expect((await ok(read(alone.c, NEW))).conversation).toMatchObject({ stored: true });

    const team = await start(8192, { users: true });
    const eng = await team.c.as("engineer");
    const tag = await write(eng, team.dir, NEW);
    result(team.dir, ANSWER);
    await refused(read(eng, NEW), 409, new RegExp(`does not say which prompt it is for.*"dp": "${tag}"`));
    expect(files(team.dir)).toContain("result.json");
    expect((await ok(read(eng, { ...NEW, reply: ANSWER }))).conversation).toMatchObject({ stored: true });
    expect(files(team.dir)).toEqual([]);
  });

  it("two people with the very same question do not take each other's answer", async () => {
    const { c, dir } = await start(8192, { users: [...ROLE_USERS, { name: "engineer2", role: "engineer" }] });
    const [one, two] = [await c.as("engineer"), await c.as("engineer2")];
    const first = await write(one, dir, NEW);
    const { hash } = manifest(dir);
    const second = await write(two, dir, NEW);
    expect(manifest(dir).hash).toBe(hash);
    expect(second).not.toBe(first);
    result(dir, tagged(ANSWER, second));
    await refused(read(one, NEW), 409, /was written for another prompt/, { stale: true });
    // Nor is it taken by a request outside a conversation.
    await refused(read(two, SMALL), 409, /was written for another prompt/, { stale: true });
    expect((await ok(one.get(LIST))).conversations).toEqual([]);
    expect((await ok(read(two, NEW))).conversation).toMatchObject({ stored: true });
  });

  it("goes part by part: each its own prompt, the combine turn with its own schema", async () => {
    const { c, dir } = await start();
    const { id } = await split(c, { ...WIDE, route: "handoff" });
    const parts = partsOf(await open(c, id));
    const tags: string[] = [];
    for (const t of parts) {
      const body = { conversation: id, turn: t.n };
      tags.push(await write(c, dir, body));
      const said = citedAnswer([{ text: "This object takes requests.", cites: [{ kind: "model", ref: covered([t])[0]! }] }]);
      if (tags.length > 1) {
        result(dir, tagged(said, tags[0]));
        await refused(read(c, body), 409, /is for another prompt/);
      }
      result(dir, tagged(said, tags.at(-1)));
      expect((await ok(read(c, body))).conversation).toEqual({ stored: true, conversation: id, turn: t.n });
    }
    expect(new Set(tags).size).toBe(parts.length);
    const last = { conversation: id, turn: parts.length + 1 };
    const tag = await write(c, dir, last);
    expect(fs.readFileSync(path.join(folder(dir), "schema.json"), "utf-8")).toContain('"answer"');
    result(dir, tagged(citedAnswer([{ text: "Both hold.", cites: [{ kind: "answer", ref: "1.1" }] }]), tag));
    expect((await ok(read(c, last))).answer.shown[0].cites[0]).toMatchObject({ kind: "answer", ok: true });
    expect((await open(c, id)).next).toBeNull();
    expect(files(dir)).toEqual([]);
  });

  it("an answer dP cannot use keeps the files, so the agent can try again", async () => {
    const { c, dir } = await start();
    const { id } = await split(c);
    const body = { conversation: id, turn: 1 };
    const tag = await write(c, dir, body);
    result(dir, JSON.stringify({ dp: tag, statements: "none" }));
    expect((await read(c, body)).status).toBe(422);
    expect(files(dir)).toContain("prompt.md");
    expect((await open(c, id)).turns[0]).toMatchObject({ state: "waiting", problem: { kind: "invalid" } });
  });

  it("waits for a command run in the same folder; without a conversation the files are as before", async () => {
    const { c, dir } = await start();
    const { hash } = await preview(c, { ...NEW, route: "handoff" });
    await withCommandLock(dir, async () => refused(c.post("/api/bmo/handoff", { ...NEW, hash }), 409, /command/));
    expect(files(dir)).toEqual([]);
    const plain = await preview(c, { ...SMALL, route: "handoff" });
    const offer = await ok(c.post("/api/bmo/handoff", { ...SMALL, hash: plain.hash }));
    expect(manifest(dir)).not.toHaveProperty("tag");
    expect(offer.prompt).not.toContain('"dp"');
    result(dir, ANSWER);
    expect(await ok(read(c, SMALL))).not.toHaveProperty("conversation");
    expect(files(dir)).toContain("prompt.md");
  });
});

describe("a read-only server", () => {
  it("runs, stores, plans and deletes conversations, and writes no handoff", async () => {
    const { c, dir } = await start(8192, { readOnly: true });
    const architecture = textUnder(dir, "architecture");
    const { id } = await split(c);
    expect((await send(c, { conversation: id, turn: 1 })).conversation).toMatchObject({ stored: true });
    expect((await ok(c.post(`${LIST}/${id}/plan`, {}))).turns[0].state).toBe("answered");
    expect((await send(c, { ...SMALL, conversation: "new" })).conversation).toMatchObject({ stored: true });
    const { hash } = await preview(c, { conversation: id, turn: 2 });
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: 2, route: "handoff" }), 403, /read-only/);
    await refused(c.post("/api/bmo/handoff", { conversation: id, turn: 2, hash }), 403, /read-only/);
    await refused(c.post(LIST, { ...WIDE, route: "handoff" }), 403, /read-only/);
    expect(await ok(c.delete(`${LIST}/${id}`))).toEqual({ ok: true });
    expect(textUnder(dir, "architecture")).toBe(architecture);
  });
});

describe("where nothing can be stored", () => {
  it("the list says why, a plan is refused before it starts, and a run still answers", async () => {
    const { c, dir } = await start();
    fs.mkdirSync(path.join(dir, ".dp", "bmo"), { recursive: true });
    fs.symlinkSync(tmpDir(), path.join(dir, ".dp", "bmo", "conversations"));
    const { problem } = await ok(c.get(LIST));
    expect(problem).toBeTruthy();
    await refused(c.post(LIST, WIDE), 422, problem);
    const run = await send(c, { ...SMALL, conversation: "new" });
    expect(run.answer.shown).toHaveLength(1);
    expect(run.conversation.stored).toBe(false);
    expect(run.conversation.reason).toBeTruthy();
  });

  it("with LLM use off nothing is planned, but what is stored can be read and deleted", async () => {
    const { c } = await start();
    const { id } = await split(c);
    await ok(c.put("/api/bmo/settings", { ...windowOf(8192), enabled: false }));
    await refused(c.post(LIST, WIDE), 409, /LLM use is off/);
    await refused(c.post("/api/bmo/preview", { conversation: id, turn: 1 }), 409, /LLM use is off/);
    expect((await open(c, id)).turns.length).toBeGreaterThan(1);
    expect(await ok(c.delete(`${LIST}/${id}`))).toEqual({ ok: true });
  });
});

/** Shows and sends every turn of a split in order, and checks what each left in the stored conversation. `received` gives what the backend got for the last run. */
async function everyTurn(c: Client, conv: BmoConversation, before: (turn: BmoConversationTurn) => void, received: (pv: BmoPreview) => void): Promise<void> {
  const hashes: string[] = [];
  for (const t of conv.turns) {
    const body = { conversation: conv.id, turn: t.n };
    before(t);
    const pv = await preview(c, body);
    const run = await ok(c.post("/api/bmo/run", { ...body, hash: pv.hash }));
    expect(run.conversation, `turn ${t.n}`).toEqual({ stored: true, conversation: conv.id, turn: t.n });
    received(pv);
    hashes.push(pv.hash);
  }
  expect(new Set(hashes).size).toBe(conv.turns.length);
  const done = await open(c, conv.id);
  expect(done.next).toBeNull();
  expect(done.turns.map((t) => [t.state, t.hash])).toEqual(hashes.map((h) => ["answered", h]));
  for (const t of done.turns) expect(t.answer!.shown.length, `turn ${t.n}`).toBeGreaterThan(0);
  const last = done.turns.at(-1)!;
  expect(last.kind).toBe("combine");
  expect(last.answer!.shown.map((s) => [s.cites[0]!.kind, s.cites[0]!.ok])).toEqual(partsOf(done).map(() => ["answer", true]));
}

describe("a split question over each route that calls a model", () => {
  it("over the person's own command: each turn gets exactly its previewed prompt, up to one combined answer", async () => {
    const dir = demoDir();
    const [seen, reply] = [path.join(tmpDir(), "stdin.txt"), path.join(tmpDir(), "reply.json")];
    // The program keeps what it was given and prints the answer the test put there for this turn.
    const js = `const fs=require("fs");let i="";process.stdin.on("data",d=>i+=d);process.stdin.on("end",()=>{fs.writeFileSync(${JSON.stringify(seen)},i);process.stdout.write(fs.readFileSync(${JSON.stringify(reply)},"utf-8"));});`;
    const settings = { enabled: true, backend: "command", command: { argv: [process.execPath, "-e", js] } };
    const key = windowKey(windowTarget(parseSettings(settings).settings!))!;
    writeAcceptedSettings(dir, { ...settings, contextWindows: { [key]: 8192 } });
    const c = client(dir);
    const conv = await split(c);
    expect(partsOf(conv).length).toBeGreaterThan(1);
    const answers = (t: BmoConversationTurn): string =>
      t.kind === "combine"
        ? citedAnswer(partsOf(conv).map((p) => ({ text: `Part ${p.split!.index} holds.`, cites: [{ kind: "answer", ref: `${p.split!.index}.1` }] })))
        : citedAnswer([{ text: "This object takes requests.", cites: [{ kind: "model", ref: covered([t])[0]! }] }]);
    await everyTurn(
      c,
      conv,
      (t) => fs.writeFileSync(reply, answers(t)),
      (pv) => {
        expect(pv.destination.provider).toBe("command");
        const stdin = fs.readFileSync(seen, "utf-8");
        expect(stdin.endsWith(`## Instructions\n\n${pv.system.trimEnd()}\n\n## Material\n\n${pv.user.trimEnd()}\n`), stdin.slice(0, 300)).toBe(true);
        fs.rmSync(seen);
      },
    );
    expect((await open(c, conv.id)).turns.map((t) => t.provider)).toEqual(conv.turns.map(() => "command"));
  });

  it("a command that fails leaves nothing of a conversation in the shared folder, and nothing of another run is touched", async () => {
    const dir = demoDir();
    const bmo = path.join(dir, "architecture", "import", "handoff", "bmo");
    const seen = path.join(tmpDir(), "files.json");
    // The program notes which files dp wrote for it, and fails.
    const js = `const fs=require("fs");process.stdin.resume();process.stdin.on("end",()=>{fs.writeFileSync(${JSON.stringify(seen)},JSON.stringify(fs.readdirSync(${JSON.stringify(bmo)})));process.exit(3);});`;
    writeAcceptedSettings(dir, { enabled: true, backend: "command", command: { argv: [process.execPath, "-e", js] } });
    const c = client(dir);
    const body = { ...SMALL, conversation: "new" };
    const { hash } = await preview(c, body);
    expect((await c.post("/api/bmo/run", { ...body, hash })).status).toBe(502);
    expect(JSON.parse(fs.readFileSync(seen, "utf-8"))).toContain("prompt.md");
    expect(fs.readdirSync(bmo)).toEqual([]);

    // Outside a conversation the files stay, as before; refused because another command runs, a chat removes nothing either.
    expect((await c.post("/api/bmo/run", { ...SMALL, hash })).status).toBe(502);
    expect(fs.readdirSync(bmo)).toContain("prompt.md");
    await withCommandLock(dir, async () => refused(c.post("/api/bmo/run", { ...body, hash }), 409, /command/));
    expect(fs.readdirSync(bmo)).toContain("prompt.md");
  });

  it("over the person's own command, a turn whose prompt cannot be built is refused with its reason", async () => {
    const dir = demoDir();
    // Every statement is held back (it cites nothing that was sent), so the combine turn has none to use.
    const js = `process.stdin.resume();process.stdin.on("end",()=>process.stdout.write(${JSON.stringify(citedAnswer([{ text: "The API stores cards.", cites: [{ kind: "model", ref: "no-such-object" }] }]))}));`;
    const settings = { enabled: true, backend: "command", command: { argv: [process.execPath, "-e", js] } };
    writeAcceptedSettings(dir, { ...settings, contextWindows: { [windowKey(windowTarget(parseSettings(settings).settings!))!]: 8192 } });
    const c = client(dir);
    const conv = await split(c);
    for (const t of partsOf(conv)) await send(c, { conversation: conv.id, turn: t.n });
    const combine = { conversation: conv.id, turn: conv.turns.at(-1)!.n };
    const why = (await c.post("/api/bmo/preview", combine)).json().detail;
    expect(why).toMatch(/statement/);
    await refused(c.post("/api/bmo/run", { ...combine, hash: "0".repeat(64) }), 422, why);
  });

  it("over an Ollama server: each turn sends exactly its previewed prompt, up to one combined answer", async () => {
    const calls: { url: string; messages: { role: string; content: string }[] }[] = [];
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        const { messages } = JSON.parse(body);
        calls.push({ url: req.url!, messages });
        const content = answering({ system: messages[0].content, user: messages[1].content } as BmoRequest);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ model: "m", message: { role: "assistant", content }, done: true, done_reason: "stop" }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const dir = demoDir();
      writeSettingsFile(dir, 8192);
      const file = path.join(dir, ".dp", "bmo.json");
      const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), endpoint }));
      const c = client(dir);
      const conv = await split(c);
      expect(partsOf(conv).length).toBeGreaterThan(1);
      let sent = 0;
      await everyTurn(
        c,
        conv,
        () => {},
        (pv) => {
          expect(calls).toHaveLength(++sent);
          expect(calls.at(-1)).toEqual({
            url: "/api/chat",
            messages: [
              { role: "system", content: pv.system },
              { role: "user", content: pv.user },
            ],
          });
        },
      );
      expect((await open(c, conv.id)).turns.map((t) => [t.provider, t.model])).toEqual(conv.turns.map(() => ["ollama", "m"]));
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

describe("accounts made before each account was given an ID", () => {
  it("the 0.6.0 users file opens unchanged, and only an account added now gets an ID, which no response shows", async () => {
    const dir = demoDir();
    const file = usersPath(dir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.resolve("tests", "fixtures", "compat", "0.6.0", "users", "users.json"), file);
    // Only the hashes are replaced, so that the test can sign in.
    writeUsers(
      file,
      readUsers(file)!.map((u) => ({ ...u, password: hashPassword(testPassword(u.name), TEST_HASH) })),
    );
    const before = fs.readFileSync(file, "utf-8");
    const old = readUsers(file)!.map((u) => u.name);
    const c = client(dir);
    const arch = await c.as("architect");
    for (const name of old) await ok((await c.as(name)).get("/api/state"));
    await ok(arch.get("/api/people"));
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
    expect(readUsers(file)!.filter((u) => u.id !== undefined)).toEqual([]);

    const added = await arch.post("/api/people", { name: "kim", role: "engineer" });
    expect(added.status, added.text).toBe(200);
    const ids = readUsers(file)!.map((u) => u.id);
    expect(ids.slice(0, -1)).toEqual(old.map(() => undefined));
    const id = ids.at(-1)!;
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    const kim = await c.as("kim", added.json().password);
    const responses = [
      added,
      await arch.get("/api/people"),
      await kim.get("/api/state"),
      await arch.patch("/api/people/kim", { role: "viewer" }),
      await arch.put("/api/people/kim/hub", { hub: ["credentials"] }),
      await arch.post("/api/people/kim/password"),
    ];
    for (const [i, r] of responses.entries()) {
      expect(r.status, `${i}: ${r.text}`).toBe(200);
      expect(r.text, String(i)).not.toContain(id);
    }
    expect(readUsers(file)!.at(-1)!.id).toBe(id);
  });
});

describe("refusals while something else happens to a conversation", () => {
  /** Resolves once a request holds that turn (sign-in off), which it does while it plans. */
  async function taken(dir: string, id: string, n: number | "next"): Promise<void> {
    for (;;) {
      try {
        reserveTurn(dir, "local", id, n)();
      } catch {
        return;
      }
      await new Promise((r) => setImmediate(r));
    }
  }

  it("a store that cannot be used refuses a plan in words, and a run still answers but says it was not stored", async () => {
    const { c, dir, backend } = await start();
    fs.mkdirSync(path.join(dir, ".dp", "bmo"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".dp", "bmo", "conversations"), "not a folder");
    const why = (await ok(c.get(LIST))).problem as string;
    expect(why).toMatch(/conversations/);
    await refused(c.post(LIST, WIDE), 422, why);
    const run = await send(c, { ...SMALL, conversation: "new" });
    expect(run.answer.shown).toHaveLength(1);
    expect(run.conversation).toEqual({ stored: false, reason: why });
    expect(backend.calls).toHaveLength(1);
  });

  it("a question planned into a conversation that was deleted meanwhile is refused", async () => {
    const { c, dir } = await start();
    const id = (await send(c, { ...SMALL, conversation: "new" })).conversation.conversation as string;
    const plan = c.post(LIST, { ...WIDE, conversation: id });
    await taken(dir, id, "next");
    await ok(c.delete(`${LIST}/${id}`));
    await refused(plan, 404, GONE.detail);
    expect((await ok(c.get(LIST))).conversations).toEqual([]);
  });

  it("planning the rest again for a conversation that was deleted meanwhile is refused", async () => {
    const { c, dir } = await start();
    const { id } = await split(c);
    const plan = c.post(`${LIST}/${id}/plan`, {});
    await taken(dir, id, 1);
    await ok(c.delete(`${LIST}/${id}`));
    await refused(plan, 404, GONE.detail);
    expect((await ok(c.get(LIST))).conversations).toEqual([]);
  });

  it("planning the rest again is refused when the waiting turns were changed meanwhile, and leaves them as they were", async () => {
    const { c, dir } = await start();
    const { id } = await split(c);
    const plan = c.post(`${LIST}/${id}/plan`, {});
    await taken(dir, id, 1);
    // Another dp on the same folder notes a failed try on the first part.
    const problem = { kind: "backend" as const, at: "2026-12-22T10:00:00.000Z" };
    new ConversationStore({ projectRoot: dir, owner: "local" }).update(id, (conv) => ({ ...conv, turns: conv.turns.map((t) => (t.n === 1 ? { ...t, problem } : t)) }));
    await refused(plan, 409, "The conversation changed meanwhile. Open it again.");
    expect((await open(c, id)).turns[0]!.problem).toEqual(problem);
  });

  it("planning the rest again is refused when none of the named objects is left and no part has an answer", async () => {
    const { c } = await start();
    const { id, turns } = await split(c);
    for (const x of TWELVE) await ok(c.delete(`/api/elements/${x}`));
    await refused(c.post(`${LIST}/${id}/plan`, {}), 422, "Nothing of this question is left to ask about.");
    expect(kinds(await open(c, id))).toEqual(kinds({ turns } as BmoConversation));
  });

  it("a split is not stored for an account that was removed and added again under the same name while it was planned", async () => {
    const { c, dir } = await start(8192, { users: true });
    const eng = await c.as("engineer");
    const plan = eng.post(LIST, WIDE);
    // The second plan is refused because the first one is being made, so the first has read whose it is.
    await refused(eng.post(LIST, WIDE), 409, /being planned in this project/);
    removeUser(usersPath(dir), "engineer");
    addUser(usersPath(dir), "engineer", "engineer", "another-password", TEST_HASH);
    expect((await plan).status).toBe(401);
    expect(textUnder(dir, ".dp", "bmo", "conversations")).not.toContain(QUESTION);
  });
});
