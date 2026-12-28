/** The search for code over the API (Wave 14b): the run sends the prompt that was previewed or is refused, the run record, the hand-off and the pieces it keeps (also damaged and planted ones), rights and settings that change while dp searches, a search without room, who stores the index, a question split into turns, and the requests that search for nothing. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

/** Each search for a prompt asks what git ignores, once the index is there: what a test does then happens in the middle of a search. */
const search = vi.hoisted(() => ({ count: 0, during: null as (() => void) | null, building: null as (() => void) | null, noRoom: false }));
vi.mock("../../src/core/gitIgnored.js", async (orig) => {
  const real = await orig<typeof import("../../src/core/gitIgnored.js")>();
  return {
    gitIgnored: (...a: Parameters<typeof real.gitIgnored>) => {
      search.count++;
      const { during } = search;
      search.during = null;
      during?.();
      return real.gitIgnored(...a);
    },
  };
});

/** The searches of other projects can take all the memory there is for indexes. It is asked for while the index is made: `building` happens then. */
vi.mock("../../src/assistant/retrieval/store.js", async (orig) => {
  const real = await orig<typeof import("../../src/assistant/retrieval/store.js")>();
  return {
    ...real,
    makeRoom: (...a: Parameters<typeof real.makeRoom>) => {
      const { building } = search;
      search.building = null;
      building?.();
      return !search.noRoom && real.makeRoom(...a);
    },
  };
});

import { citedAnswer, fakeBackend, type FakeBackend } from "../../src/assistant/fakeBackend.js";
import { ConversationStore } from "../../src/assistant/conversations.js";
import { bmoHandoffDir, readFound, writeBmoHandoff } from "../../src/assistant/handoffBackend.js";
import { runsDir } from "../../src/assistant/providerBackend.js";
import { planWithSearch, planWritten } from "../../src/assistant/retrieval/forPrompt.js";
import { PIECE_B, using } from "../../src/assistant/retrieval/search.js";
import { parseSelectors, planOptionsOf, planTask } from "../../src/assistant/runTask.js";
import { defaultSettings, writeSettings } from "../../src/assistant/settings.js";
import { preview as build } from "../../src/assistant/tasks.js";
import { filesOf } from "../../src/core/codeFiles.js";
import { DotPathList } from "../../src/core/dotPathList.js";
import { updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { K1 } from "../../src/core/wordIndex.js";
import type { AppOptions } from "../../src/server/app.js";
import { PROJECT_PERMISSIONS, type ProjectPermission, type RoleDef } from "../../src/shared/permissions.js";
import { LLM_OFF, type BmoConversation, type BmoPreview } from "../../src/shared/types.js";
import { ask, CODE, envOf, foundIn, foundPaths, git, hasIndex, indexFile, LONG, place, QUESTION, TAIL_AT } from "./bmoSearchFixture.js";
import { client, demoDir, ok, tmpDir, type Client } from "./helpers.js";
import { newStore, write } from "./retrievalFixture.js";

beforeEach(() => {
  search.count = 0;
  search.during = null;
  search.building = null;
  search.noRoom = false;
});
afterEach(() => vi.restoreAllMocks());

const OTHER = "lib/other.ts";
const ANSWER = citedAnswer([{ text: "The wombat has no quokka.", cites: [{ kind: "file", ref: LONG, lines: `${TAIL_AT}-${TAIL_AT + 1}` }] }]);

interface Started {
  root: string;
  c: Client;
  backend: FakeBackend;
}
function start(o: AppOptions & { files?: Record<string, string>; answer?: string } = {}): Started {
  const { files, answer = ANSWER, ...opts } = o;
  const { root } = place(files);
  const backend = fakeBackend({ ask: answer, explain: answer });
  return { root, backend, c: client(root, { bmoBackend: backend, ...opts }) };
}
const preview = (c: Client, body: object): Promise<BmoPreview> => ok(c.post("/api/bmo/preview", body));

describe("what was previewed is what is sent", () => {
  it.each([
    ["no object", ask()],
    ["an object", ask(QUESTION, { refs: ["orders"] })],
  ])("the run has the hash and the bytes of the preview, and its cite of a found piece holds: %s", async (_what, body) => {
    const { c, backend } = start();
    const pv = await preview(c, body);
    expect(foundIn(pv)).toContain(`${LONG}:${TAIL_AT}`);
    const run = await ok(c.post("/api/bmo/run", { ...body, hash: pv.hash }));
    expect(backend.calls).toHaveLength(1);
    expect([backend.calls[0]!.system, backend.calls[0]!.user]).toEqual([pv.system, pv.user]);
    expect(run.answer.heldBack).toEqual([]);
    expect(run.answer.shown).toHaveLength(1);
  });

  it("a found file that changed since: the run is refused as a stale preview, and nothing is sent", async () => {
    const { root, c, backend } = start();
    const pv = await preview(c, ask());
    write(root, { [OTHER]: "export const wombatQuokkaElsewhere = 'another quokka';\n" });
    const r = await c.post("/api/bmo/run", { ...ask(), hash: pv.hash });
    expect([r.status, r.json().stale]).toEqual([409, true]);
    expect(backend.calls).toEqual([]);
    const next = await preview(c, ask());
    expect((await c.post("/api/bmo/run", { ...ask(), hash: next.hash })).status).toBe(200);
  });

  it("so is one for which the search finds something else now; a file that says nothing of it changes nothing", async () => {
    const { root, c, backend } = start();
    const pv = await preview(c, ask());
    write(root, { "src/new.ts": "export const nothing = 1;\n" });
    expect((await preview(c, ask())).hash).toBe(pv.hash);
    write(root, { "src/better.ts": "wombat(quokka);\n" });
    const r = await c.post("/api/bmo/run", { ...ask(), hash: pv.hash });
    expect([r.status, r.json().stale, backend.calls.length]).toEqual([409, true, 0]);
  });

  it("the run record says which pieces were found and by which figures, and nothing of the question", async () => {
    const { root, c } = start();
    const pv = await preview(c, ask());
    await ok(c.post("/api/bmo/run", { ...ask(), hash: pv.hash }));
    const plain = ask("Where is the platypus?");
    await ok(c.post("/api/bmo/run", { ...plain, hash: (await preview(c, plain)).hash }));
    const dir = runsDir(path.join(root, ".dp"));
    const texts = fs
      .readdirSync(dir)
      .sort()
      .map((f) => fs.readFileSync(path.join(dir, f), "utf-8"));
    const records = texts.map((t) => JSON.parse(t) as { attachments: unknown[]; search?: unknown });
    const [found, none] = [records.find((r) => r.attachments.length)!, records.find((r) => !r.attachments.length)!];
    expect(found.search).toEqual({ k1: K1, b: PIECE_B, found: pv.files.map((f) => ({ path: f.path, first: f.first, lines: f.lines, rank: f.found!.rank })) });
    expect(none).not.toHaveProperty("search");
    expect(texts.join("")).not.toMatch(/quokka|platypus/i);
  });
});

describe("the hand-off", () => {
  const HANDOFF = { route: "handoff" };
  const folder = (root: string): string => bmoHandoffDir(root);
  const foundFile = (root: string): string => path.join(folder(root), "found.json");
  async function written(s: Started, body = ask()): Promise<BmoPreview> {
    const pv = await preview(s.c, { ...body, ...HANDOFF });
    await ok(s.c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    return pv;
  }
  const result = (c: Client, body = ask()) => c.post("/api/bmo/handoff/result", { ...body, reply: ANSWER });

  it("keeps beside the prompt which pieces were found: where they are, and nothing of what they say", async () => {
    const s = start();
    const pv = await written(s);
    const kept = JSON.parse(fs.readFileSync(foundFile(s.root), "utf-8")) as { pieces: { path: string; first: number }[] };
    expect(kept.pieces.map((p) => `${p.path}:${p.first}`).sort()).toEqual(foundIn(pv).sort());
    expect(Object.keys(kept.pieces[0]!).sort()).toEqual(["first", "last", "line", "path", "words"]);
    expect(readFound(s.root)).toEqual(kept);
    expect(fs.readFileSync(foundFile(s.root), "utf-8")).not.toMatch(/export|password/);
  });

  it("the reply is taken after another file changed so that a search would find something else; no search is made for it", async () => {
    const s = start();
    const was = await written(s);
    write(s.root, { "src/better.ts": "wombat(quokka, wombat, quokka);\n" });
    expect((await preview(s.c, { ...ask(), ...HANDOFF })).hash).not.toBe(was.hash);
    search.count = 0;
    const r = await ok(result(s.c));
    expect(r.answer.shown).toHaveLength(1);
    expect(search.count).toBe(0);
    // The file in the folder is read the same way as a pasted reply.
    fs.writeFileSync(path.join(folder(s.root), "result.json"), ANSWER);
    expect((await ok(s.c.post("/api/bmo/handoff/result", ask()))).answer.shown).toHaveLength(1);
  });

  it("and refused after a found file changed, in its text or in its lines", async () => {
    for (const change of [CODE[LONG]!.replace("times < 3", "times < 4"), `\n${CODE[LONG]!}`]) {
      const s = start();
      await written(s);
      write(s.root, { [LONG]: change });
      const r = await result(s.c);
      expect([r.status, r.json().stale]).toEqual([409, true]);
    }
  });

  it("a question whose conversation is deleted while dp searches writes no prompt, as nobody would take it away again", async () => {
    const { root, c } = start();
    const first = { ...ask(), conversation: "new" };
    const id: string = (await ok(c.post("/api/bmo/run", { ...first, hash: (await preview(c, first)).hash }))).conversation.conversation;
    const body = { ...ask(), conversation: id };
    const { hash } = await preview(c, { ...body, route: "handoff" });
    write(root, { "src/new.ts": "export const nothing = 1;\n" });
    let gone = false;
    search.building = () => (gone = new ConversationStore({ projectRoot: root, owner: "local" }).delete(id));
    const r = await c.post("/api/bmo/handoff", { ...body, hash });
    expect(gone).toBe(true);
    expect([r.status, r.json()]).toEqual([404, { detail: "There is no such conversation." }]);
    expect(fs.existsSync(path.join(bmoHandoffDir(root), "prompt.md"))).toBe(false);
  });

  it("the next hand-off without found code takes the old list away", async () => {
    const s = start();
    await written(s);
    expect(fs.existsSync(foundFile(s.root))).toBe(true);
    const plain = ask("Where is the platypus?");
    await written(s, plain);
    expect(fs.existsSync(foundFile(s.root))).toBe(false);
    expect((await result(s.c, plain)).status).toBe(200);
  });

  describe("a found.json that dp did not write", () => {
    const good = { path: LONG, first: TAIL_AT, last: TAIL_AT + 4, line: TAIL_AT, words: ["wombat"] };
    const SHAPES: [string, string][] = [
      ["no JSON", "{ not json"],
      ["empty", ""],
      ["a list", "[]"],
      ["null", "null"],
      ["no pieces", "{}"],
      ["pieces that are no list", '{"pieces": {"length": 1}}'],
      ["very deep", "[".repeat(50_000)],
      ...[1, null, "x", [good], {}].map((p): [string, string] => [`a piece that is ${JSON.stringify(p)?.slice(0, 20)}`, JSON.stringify({ pieces: [good, p] })]),
      ...Object.entries({ path: [1, null], first: [0, -1, 1.5, "1", null, 1e300], last: [0, "9"], line: [null, 0], words: ["wombat", [1], null] }).flatMap(([k, vs]) =>
        vs.map((v): [string, string] => [`${k}: ${JSON.stringify(v)}`, JSON.stringify({ pieces: [{ ...good, [k]: v }] })]),
      ),
      ...["../secret.ts", "/etc/passwd", "src/../.env", "./lib/other.ts", "src\\a.ts", "lib//other.ts", " lib/other.ts"].map((p): [string, string] => [
        `the path ${p}`,
        JSON.stringify({ pieces: [{ ...good, path: p }] }),
      ]),
    ];
    const plant = (root: string, text: string): void => {
      fs.mkdirSync(folder(root), { recursive: true });
      fs.writeFileSync(foundFile(root), text);
    };

    it.each(SHAPES)("%s: it counts for nothing", (_what, text) => {
      const { root } = place({});
      plant(root, text);
      expect(readFound(root)).toBeNull();
    });

    it("more pieces than one prompt gets: it is not read, and as many are", async () => {
      const s = start();
      const pieces = (n: number): object[] => Array.from({ length: n }, (_, i) => ({ ...good, path: OTHER, first: 1, last: 1, line: 1, words: [`w${i}`] }));
      plant(s.root, JSON.stringify({ pieces: pieces(12) }));
      expect(readFound(s.root)!.pieces).toHaveLength(12);
      plant(s.root, JSON.stringify({ pieces: pieces(13) }));
      expect(readFound(s.root)).toBeNull();
    });

    it("too large, a folder, or a link: it is not read", () => {
      const { root } = place({});
      const list = JSON.stringify({ pieces: [good] });
      plant(root, list);
      expect(readFound(root)).toEqual({ pieces: [good] });
      plant(root, `${list}${" ".repeat(256 * 1024)}`);
      expect(readFound(root)).toBeNull();
      const outside = path.join(tmpDir(), "found.json");
      fs.writeFileSync(outside, list);
      fs.rmSync(foundFile(root));
      fs.symlinkSync(outside, foundFile(root));
      expect(readFound(root)).toBeNull();
      fs.rmSync(foundFile(root));
      fs.mkdirSync(foundFile(root));
      expect(readFound(root)).toBeNull();
    });

    it("it never opens a closed file, and never breaks the reading of a reply: the prompt is another one, so the reply is refused", async () => {
      const s = start({ files: { ...CODE, ".env": "ZQX=1\nZQX=2\n", "keys/server.pem": "ZQX\n", "src/a b.ts": "const zqx = 1;\n" } });
      fs.symlinkSync("../.env", path.join(s.root, "src", "env-link.ts"));
      await written(s);
      const env = envOf(new Project(s.root));
      const opened: string[] = [];
      const { code } = env.view;
      const read = code.read.bind(code);
      vi.spyOn(code, "read").mockImplementation((rel) => {
        opened.push(rel);
        return read(rel);
      });
      const at = (p: string, more: object = {}): object => ({ ...good, path: p, first: 1, last: 2, line: 1, ...more });
      const LISTS: object[][] = [
        [at(".env")],
        [at("src/env-link.ts")],
        [at("keys/server.pem")],
        [at("architecture/workspace.json")],
        [at(".dp/bmo.json")],
        [at("gone.ts")],
        [at("")],
        [at("src")],
        [at("a\u0000b.ts")],
        [at(`${"x".repeat(5_000)}.ts`)],
        [at(LONG, { first: 9_999, last: 10_000, line: 1 })],
        [at(LONG, { first: 20, last: 10, line: 15 })],
        [at(LONG, { last: Number.MAX_SAFE_INTEGER, line: Number.MAX_SAFE_INTEGER })],
        Array.from({ length: 1_500 }, (_, i) => at(OTHER, { first: 1, last: i + 1 })),
      ];
      for (const pieces of LISTS) {
        const what = JSON.stringify(pieces).slice(0, 90);
        plant(s.root, JSON.stringify({ pieces }));
        const plan = await planWritten(env, parseSelectors({ ...ask() }), planOptionsOf(defaultSettings(), { handoff: true }));
        expect(build(plan.task, plan.inputs, plan.context).user, what).not.toMatch(/ZQX/);
        const r = await result(s.c);
        expect([r.status, r.json().stale], what).toEqual([409, true]);
        expect(r.text, what).not.toMatch(/ZQX/);
      }
      expect(opened).not.toEqual(expect.arrayContaining([expect.stringMatching(/\.env|env-link|\.pem|^architecture|^\.dp/)]));
    });

    it("a list for a git-ignored file beside a prompt made for it is read back as any other; a new prompt never has that file", async () => {
      const s = start({ files: { ...CODE, ".gitignore": "ignored.ts\n", "src/ignored.ts": "wombat(quokka);\n" } });
      git(s.root, "init", "-q");
      expect(foundPaths(await preview(s.c, ask()))).not.toContain("src/ignored.ts");
    });
  });

  it("somebody else cannot learn from it what was found for the question: a part of the code that only the search knows is refused as one that nobody knows", async () => {
    const { root } = place();
    saveRoles(root, [...presetRoles(), roleOf(PROJECT_PERMISSIONS)], null);
    const c = client(root, { bmoBackend: fakeBackend({}), users: SIGNED });
    const [ada, bob] = [await c.as("ada"), await c.as("bob")];
    const pv = await preview(ada, { ...ask(), ...HANDOFF });
    await ok(ada.post("/api/bmo/handoff", { ...ask(), hash: pv.hash }));
    const found = readFound(root)!;
    const keys = found.pieces.map((p) => `file:${p.path}:${p.first}`);
    // They are the keys of the found pieces: with the pieces such a request is taken.
    const taken = () => planTask(envOf(new Project(root)), parseSelectors({ ...ask("What is this?"), include: keys }), { ...planOptionsOf(defaultSettings(), { handoff: true }), found });
    expect(taken).not.toThrow();
    for (const key of [...keys, `file:${OTHER}:77`]) {
      const r = await bob.post("/api/bmo/handoff/result", { ...ask("What is this?"), include: [key], reply: ANSWER });
      expect([r.status, (r.json() as { detail: string }).detail], key).toEqual([422, expect.stringContaining("is not something this question reads")]);
    }
  });

  it("a found piece is no reason to keep a prompt that is written by hand: writeBmoHandoff without a list leaves none", async () => {
    const s = start();
    await written(s);
    const env = envOf(place());
    const plan = await planWithSearch(env, parseSelectors({ ...ask() }), planOptionsOf(defaultSettings(), { handoff: true }));
    writeBmoHandoff(s.root, plan.task, build(plan.task, plan.inputs, plan.context), { template: "ask@6" });
    expect(fs.existsSync(foundFile(s.root))).toBe(false);
  });
});

it("a role whose list hides nothing here can read what was found, also where the found part takes the place of its section: no block says that only some can", async () => {
  const some = (n: number, word: string): string => Array.from({ length: n }, (_, i) => `${word} ${i} is a line with some more words to give it a length.\n`).join("");
  const { root } = place({ "docs/guide.md": `## The api\n\n${some(60, "Before")}The wombat gets a quokka here.\n${some(30, "After")}` });
  saveRoles(root, [...presetRoles(), roleOf(PROJECT_PERMISSIONS, "Nobody has this tag")], null);
  writeSettings(root, { enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 8192 } });
  const ada = await client(root, { bmoBackend: fakeBackend({}), users: SIGNED }).as("ada");
  const pv = await preview(ada, ask(QUESTION, { diagram: "containers-shop" }));
  expect(foundIn(pv)).toHaveLength(1);
  expect(pv.pack.blocks.filter((b) => b.seenBy === "some").map((b) => b.name)).toEqual([]);
  expect(pv.pack.blocks.find((b) => b.name === "code")!.seenBy).toBe("anyone");
});

const SIGNED = [
  { name: "ada", role: "architect" },
  { name: "bob", role: "worker" },
];
const roleOf = (permissions: readonly ProjectPermission[], ...cannotSee: string[]): RoleDef => ({ id: "worker", name: "Worker", permissions: [...permissions], defaultLens: "architect", cannotSee });

describe("rights that change while dp searches", () => {
  const all = PROJECT_PERMISSIONS;
  async function signedIn(before: RoleDef): Promise<Started & { ada: Client; bob: Client; change: (to: RoleDef) => void }> {
    const { root } = place(CODE, (ws, sc) => updateElement(ws, sc, "vault", { codePaths: ["src/vault"] }));
    const change = (to: RoleDef): void => void saveRoles(root, [...presetRoles(), to], null);
    change(before);
    const backend = fakeBackend({ ask: ANSWER });
    const c = client(root, { bmoBackend: backend, users: SIGNED });
    return { root, c, backend, change, ada: await c.as("ada"), bob: await c.as("bob") };
  }
  const SENDS = ["/api/bmo/preview", "/api/bmo/run", "/api/bmo/handoff"] as const;
  /** Asks with the hash that was right before, and gives the status and the words of the refusal. */
  async function during(s: Awaited<ReturnType<typeof signedIn>>, url: (typeof SENDS)[number], to: RoleDef): Promise<{ status: number; detail: string; text: string }> {
    const route = url === "/api/bmo/handoff" ? { route: "handoff" } : {};
    const { hash } = await preview(s.bob, { ...ask(), ...route });
    search.count = 0;
    search.during = () => s.change(to);
    const r = await s.bob.post(url, { ...ask(), ...(url === "/api/bmo/preview" ? {} : { hash }) });
    expect(search.count).toBe(1);
    return { status: r.status, detail: (r.json() as { detail: string }).detail, text: r.text };
  }

  it.each(SENDS)("%s: the permission bmo.run is gone: 403, and nothing is sent or written", async (url) => {
    const s = await signedIn(roleOf(all));
    const r = await during(s, url, roleOf(all.filter((p) => p !== "bmo.run")));
    expect(r.status, r.text).toBe(403);
    expect(r.text).not.toMatch(/wombat/);
    expect(s.backend.calls).toEqual([]);
    expect(fs.existsSync(bmoHandoffDir(s.root))).toBe(false);
  });

  it.each(SENDS)('%s: a "Cannot see" list is there now, or another one: 409, and nothing is sent or written', async (url) => {
    const [none, open, secret] = [roleOf(all), roleOf(all, "Access: Open"), roleOf(all, "Access: Secret")];
    for (const [before, after] of [
      [none, secret],
      [open, secret],
      [secret, none],
    ] as const) {
      const s = await signedIn(before);
      const r = await during(s, url, after);
      expect(r, `${before.cannotSee} to ${after.cannotSee}`).toMatchObject({
        status: 409,
        detail: expect.stringContaining("What you can see in this project changed while dp searched the code, so nothing was sent."),
      });
      expect(r.text).not.toMatch(/wombat/);
      expect(s.backend.calls).toEqual([]);
      expect(fs.existsSync(bmoHandoffDir(s.root))).toBe(false);
    }
  });

  it("what changes for others, or nothing of what the person may do, stops nothing", async () => {
    const s = await signedIn(roleOf(all));
    const more: RoleDef = { ...roleOf([], "Access: Secret"), id: "another", name: "Another" };
    search.during = () => void saveRoles(s.root, [...presetRoles(), roleOf(all.filter((p) => p !== "attach")), more], null);
    expect((await s.bob.post("/api/bmo/preview", ask())).status).toBe(200);
    expect(search.count).toBe(1);
  });
});

describe("settings that change while dp searches", () => {
  const CHANGED = "The BMO settings, or the dot files dp may read, changed while dp searched the code, so nothing was sent. Ask again.";
  const SETTINGS = { enabled: true, backend: "handoff", contextWindows: { handoff: 100_000 } };
  const dotsOf = (root: string): DotPathList => new DotPathList({ projectRoot: root, codeRoot: root, usersFiles: [] });
  /** What happens in the middle of the search, and what is said then. */
  const CHANGES: [string, (root: string) => void, string][] = [
    ["LLM use is switched off", (root) => writeSettings(root, { ...SETTINGS, enabled: false }), LLM_OFF],
    ["another setting changes", (root) => writeSettings(root, { ...SETTINGS, contextWindows: { handoff: 90_000 } }), CHANGED],
    ["the provider changes", (root) => writeSettings(root, { ...SETTINGS, backend: "direct", provider: "ollama", model: "m" }), CHANGED],
    ["a dot path is taken off the list", (root) => dotsOf(root).save([]), CHANGED],
    ["a dot path is added to it", (root) => dotsOf(root).save([".more/", ".tools/"]), CHANGED],
  ];
  function withDots(): Started {
    const s = start({ files: { ...CODE, ".tools/zoo.md": "The wombat gets a quokka.\n", ".more/zoo.md": "The wombat gets a quokka.\n" } });
    writeSettings(s.root, SETTINGS);
    dotsOf(s.root).save([".tools/"]);
    return s;
  }
  const refusedWith = async (r: Promise<{ status: number; text: string; json: () => unknown }>, detail: string): Promise<void> => {
    const { status, text, json } = await r;
    expect([status, (json() as { detail: string }).detail]).toEqual([409, detail]);
    expect(text).not.toMatch(/wombat/);
  };

  describe.each(CHANGES)("%s: 409", (_what, change, detail) => {
    it.each(["/api/bmo/preview", "/api/bmo/run", "/api/bmo/handoff"])("%s, and nothing is sent or written", async (url) => {
      const { root, c, backend } = withDots();
      const route = url === "/api/bmo/handoff" ? { route: "handoff" } : {};
      const pv = await preview(c, { ...ask(), ...route });
      expect(foundPaths(pv)).toEqual([".tools/zoo.md", OTHER, LONG]);
      search.during = () => change(root);
      await refusedWith(c.post(url, { ...ask(), ...(url === "/api/bmo/preview" ? {} : { hash: pv.hash }) }), detail);
      expect(search.during).toBeNull();
      expect(backend.calls).toEqual([]);
      expect(fs.existsSync(bmoHandoffDir(root))).toBe(false);
      expect(fs.existsSync(runsDir(path.join(root, ".dp")))).toBe(false);
    });
  });

  it("settings that are saved again as they were, and the same list, stop nothing", async () => {
    const { root, c } = withDots();
    search.during = () => {
      writeSettings(root, SETTINGS);
      dotsOf(root).save([".tools/"]);
    };
    expect((await c.post("/api/bmo/preview", ask())).status).toBe(200);
    expect(search.during).toBeNull();
  });
});

describe("a search that finds no room in memory", () => {
  it("the preview says why nothing was searched, for a question about an object too, and nothing is stored; once there is room the same question finds what it finds", async () => {
    const NOTE = "The code was not searched: other searches are using the memory for it. Try again in a moment.";
    const { root, c } = start();
    search.noRoom = true;
    for (const body of [ask(), ask(QUESTION, { refs: ["orders"] })]) {
      const pv = await preview(c, body);
      expect(pv.search).toEqual({ pieces: 0, words: [], note: NOTE });
      expect(foundIn(pv)).toEqual([]);
    }
    expect(hasIndex(root)).toBe(false);
    search.noRoom = false;
    const pv = await preview(c, ask());
    expect([foundIn(pv).length, pv.search!.note, hasIndex(root)]).toEqual([2, undefined, true]);
  });

  it("half an index is not searched either: what is there already is not all there is", async () => {
    const { root, c } = start();
    await preview(c, ask());
    const was = fs.readFileSync(indexFile(root), "utf-8");
    write(root, { "src/better.ts": "wombat(quokka);\n" });
    search.noRoom = true;
    expect((await preview(c, ask())).files).toEqual([]);
    expect(fs.readFileSync(indexFile(root), "utf-8")).toBe(was);
  });
});

describe("who stores the index", () => {
  it("a preview on main of somebody who sees everything, for a question that names no object: closed to other accounts", async () => {
    const { root, c } = start();
    await preview(c, ask());
    expect(hasIndex(root)).toBe(true);
    expect(fs.statSync(indexFile(root)).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(indexFile(root), "utf-8")).toContain('"quokka"');
  });

  it("not a question that names an object, a read-only server, a draft or a version in git", async () => {
    const named = start();
    expect(foundIn(await preview(named.c, ask(QUESTION, { refs: ["orders"] })))).toHaveLength(1);
    expect(hasIndex(named.root)).toBe(false);

    const readOnly = start({ readOnly: true });
    expect(foundIn(await preview(readOnly.c, ask()))).toHaveLength(2);
    expect(hasIndex(readOnly.root)).toBe(false);

    const other = start();
    const { id } = await ok(other.c.post("/api/drafts", { title: "D" }));
    git(other.root, "init", "-q");
    git(other.root, "add", "-A");
    git(other.root, "commit", "-q", "-m", "All of it");
    for (const version of [`draft:${id}`, "ref:HEAD"]) {
      expect(foundIn(await preview(other.c.at(version), ask())), version).toHaveLength(2);
      expect(hasIndex(other.root), version).toBe(false);
    }
  });

  it("not somebody who lost the permission while it was made", async () => {
    const { root } = place();
    const all = PROJECT_PERMISSIONS;
    const change = (to: RoleDef): void => void saveRoles(root, [...presetRoles(), to], null);
    change(roleOf(all));
    const bob = await client(root, { bmoBackend: fakeBackend({}), users: SIGNED }).as("bob");
    search.building = () => change(roleOf(all.filter((p) => p !== "bmo.run")));
    expect((await bob.post("/api/bmo/preview", ask())).status).toBe(403);
    expect(search.building).toBeNull();
    expect(hasIndex(root)).toBe(false);
  });

  it('not a person whose role has a "Cannot see" list, and what somebody else stored stays as it is', async () => {
    const { root } = place();
    saveRoles(root, [...presetRoles(), roleOf(PROJECT_PERMISSIONS, "Access: Secret")], null);
    const c = client(root, { bmoBackend: fakeBackend({}), users: SIGNED });
    const [ada, bob] = [await c.as("ada"), await c.as("bob")];
    expect(foundIn(await preview(bob, ask()))).toHaveLength(2);
    expect(hasIndex(root)).toBe(false);
    await preview(ada, ask());
    const was = fs.readFileSync(indexFile(root), "utf-8");
    write(root, { "src/new.ts": "export const platypus = wombat(quokka);\n" });
    await preview(bob, ask());
    expect(fs.readFileSync(indexFile(root), "utf-8")).toBe(was);
  });
});

describe("a question split into turns", () => {
  const LIST = "/api/bmo/conversations";
  const FILES = { "zoo/wombat.ts": "export const wombat = quokka;\n", "zoo/quokka.md": "# Quokka\n\nIt lives with the wombat.\n" };
  /** The demo's containers, asked about with files that are about something else: too large for one turn of the small window, and split because the person wants it in the other. */
  const [TOO_LARGE, OFFERED] = [8192, 10_000];
  const BODY = { task: "ask", text: QUESTION, diagram: "containers-internet-banking-system" };
  function splitPlace(window: number, users?: typeof SIGNED): Started {
    const root = demoDir();
    write(root, FILES);
    writeSettings(root, { enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": window, handoff: window } });
    const backend = fakeBackend({ ask: citedAnswer([{ text: "The API Application serves the banking data.", cites: [{ kind: "model", ref: "api-application" }] }]) });
    if (users) saveRoles(root, [...presetRoles(), roleOf(PROJECT_PERMISSIONS)], null);
    return { root, backend, c: client(root, { bmoBackend: backend, ...(users ? { users } : {}) }) };
  }
  async function split(window: number, users?: typeof SIGNED): Promise<Started & { conv: BmoConversation }> {
    const s = splitPlace(window, users);
    const c = users ? await s.c.as("bob") : s.c;
    const r = await c.post(LIST, BODY);
    expect(r.status, r.text).toBe(201);
    return { ...s, c, conv: r.json() };
  }

  it.each([TOO_LARGE, OFFERED])("that names no object, in a window of %i tokens: what is found goes with its first part only, and every part still fits", async (window) => {
    const { c, conv } = await split(window);
    const parts = conv.turns.filter((t) => t.kind === "part");
    expect(parts.length).toBeGreaterThan(1);
    for (const t of parts) {
      const pv = await preview(c, { conversation: conv.id, turn: t.n });
      expect(pv.tooLarge, `${t.n}`).toBeNull();
      expect(foundPaths(pv), `${t.n}`).toEqual(t === parts[0] ? Object.keys(FILES).sort() : []);
      if (t !== parts[0]) expect(pv, `${t.n}`).not.toHaveProperty("search");
      // The plan was made with what the search finds, also when the whole question is too large to be sent. It is a few characters more, never less.
      const over = t.estTokens! - pv.estTokens!;
      expect(over >= 0 && over < 5, `part ${t.n}: planned ${t.estTokens}, sent ${pv.estTokens}`).toBe(true);
    }
  });

  it("a plan whose search waits for others holds up no other plan of the project", async () => {
    const { c, conv: first } = await split(OFFERED);
    let end = (): void => {};
    const others = new Promise<void>((r) => (end = r));
    onTestFinished(() => end()); // or every later search would wait for them too
    // As many searches as there may be at a time are at work elsewhere.
    const busy = Array.from({ length: 4 }, () => using(newStore(), { budgetMs: null }, () => others));
    let done = false;
    const waits = c.post(LIST, BODY).finally(() => (done = true));
    // It is on its way before the other one starts.
    await new Promise((r) => setTimeout(r, 50));
    // The object that is named makes this one no question for a search.
    const refs = ["single-page-application", "mobile-app", "web-application", "api-application", "database", "payments-service", "notification-service"];
    const other = await c.post(LIST, { task: "ask", text: "How do these work together?", refs });
    expect(other.status, other.text).toBe(201);
    expect(done).toBe(false);
    end();
    await Promise.all(busy);
    const late = await waits;
    expect(late.status, late.text).toBe(201);
    expect((late.json() as BmoConversation).turns.map((t) => t.estTokens)).toEqual(first.turns.map((t) => t.estTokens));
  });

  it("the turn that puts the answers together has no code and searches for none", async () => {
    const { c, conv } = await split(TOO_LARGE);
    for (const t of conv.turns.filter((x) => x.kind === "part")) {
      const { hash } = await preview(c, { conversation: conv.id, turn: t.n });
      await ok(c.post("/api/bmo/run", { conversation: conv.id, turn: t.n, hash }));
    }
    const last = conv.turns.find((t) => t.kind === "combine")!;
    search.count = 0;
    const pv = await preview(c, { conversation: conv.id, turn: last.n });
    expect([pv.files, pv.search, search.count]).toEqual([[], undefined, 0]);
  });

  describe("rights that change while dp searches for the split", () => {
    const BEFORE = roleOf(PROJECT_PERMISSIONS);
    const CHANGES: [string, RoleDef, number, RegExp][] = [
      ["bmo.run is gone", roleOf(PROJECT_PERMISSIONS.filter((p) => p !== "bmo.run")), 403, /You need `bmo\.run` here/],
      ['a "Cannot see" list is there now', roleOf(PROJECT_PERMISSIONS, "Database"), 409, /^What you can see in this project changed while dp searched the code, so nothing was sent\. Ask again\.$/],
    ];
    const change = (root: string, to: RoleDef): void => void saveRoles(root, [...presetRoles(), to], null);
    /** Every stored conversation, by its file. */
    const stored = (root: string): Record<string, string> => {
      const dir = path.join(root, ".dp", "bmo", "conversations");
      const files = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, encoding: "utf-8" }).filter((f) => fs.statSync(path.join(dir, f)).isFile()) : [];
      return Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(dir, f), "utf-8")]));
    };
    async function refused(root: string, c: Client, url: string, [, to, status, why]: (typeof CHANGES)[number]): Promise<void> {
      const was = stored(root);
      search.count = 0;
      search.during = () => change(root, to);
      const r = await c.post(url, url === LIST ? BODY : {});
      expect(search.count).toBe(1);
      expect([r.status, (r.json() as { detail: string }).detail]).toEqual([status, expect.stringMatching(why)]);
      expect(r.text).not.toMatch(/wombat|"turns"/);
      expect(stored(root)).toEqual(was);
      // The same request is planned once the right, or the view, is as it was.
      change(root, BEFORE);
      expect((await c.post(url, url === LIST ? BODY : {})).status).toBe(url === LIST ? 201 : 200);
      expect(stored(root)).not.toEqual(was);
    }

    it("a new split, bmo.run is gone while the index is made: no index is stored either", async () => {
      const { root, c } = splitPlace(OFFERED, SIGNED);
      const bob = await c.as("bob");
      search.building = () => change(root, CHANGES[0]![1]);
      expect((await bob.post(LIST, BODY)).status).toBe(403);
      expect(search.building).toBeNull();
      expect(hasIndex(root)).toBe(false);
    });

    it.each(CHANGES)("a new split, %s: it is refused, and no conversation is stored", async (...change) => {
      const { root, c, backend } = splitPlace(OFFERED, SIGNED);
      const bob = await c.as("bob");
      await refused(root, bob, LIST, change);
      expect((await ok(bob.get(LIST))).conversations).toHaveLength(1);
      expect(backend.calls).toEqual([]);
    });

    it.each(CHANGES)("planning the rest again, %s: it is refused, and the conversation stays as it was", async (...change) => {
      const { root, c, conv } = await split(OFFERED, SIGNED);
      const { hash } = await preview(c, { conversation: conv.id, turn: 1 });
      await ok(c.post("/api/bmo/run", { conversation: conv.id, turn: 1, hash }));
      await refused(root, c, `${LIST}/${conv.id}/plan`, change);
    });
  });
});

describe("what searches for nothing", () => {
  it("the reading routes: a context pack and every fixed command but find", async () => {
    const { root, c } = start();
    for (const target of ["orders", "api", "containers-shop"])
      for (const f of ["explain", "review", "code"]) {
        const r = await c.get("/api/context", { target, for: f, code: "1" });
        expect(r.status, r.text).toBe(200);
      }
    for (const line of ["show orders", "notes orders", "where wombat", "decisions about api", "help draft"]) {
      const r = await c.get("/api/bmo/command", { line });
      expect(r.status, r.text).toBe(200);
    }
    expect(search.count).toBe(0);
    expect(hasIndex(root)).toBe(false);
  });

  it("explaining a diagram, a challenge, a check of decisions, stars, key code, help, labels and an import", async () => {
    const root = demoDir({ unlabelled: true });
    write(root, { "sample_code/payments/fraud-client.ts": CODE[LONG]! });
    const c = client(root, { bmoBackend: fakeBackend({}) });
    await ok(c.post("/api/import/scan"));
    for (const body of [
      { task: "explain", diagram: "containers-internet-banking-system", lens: "architect" },
      { task: "challenge", diagram: "containers-internet-banking-system" },
      { task: "check-decisions", element: "payments-service" },
      { task: "propose-ratings", element: "payments-service" },
      { task: "propose-key-code", element: "fraud-check-client" },
      { task: "help", text: "How do I ask about a wombat and a quokka?" },
      { task: "suggest-labels" },
      { task: "import-level", level: "c2" },
      { task: "describe-to-model", text: "A wombat with a quokka." },
    ]) {
      const pv = await preview(c, body);
      expect(pv, body.task).not.toHaveProperty("search");
      expect(
        pv.files.filter((f) => f.found),
        body.task,
      ).toEqual([]);
    }
    expect(search.count).toBe(0);
    expect(hasIndex(root)).toBe(false);
    // The same file is searched for the tasks that do look.
    expect(foundIn(await preview(c, ask(QUESTION, { refs: ["fraud-check-client"] })))).toHaveLength(1);
    expect(search.count).toBe(1);
  });

  it("the walk of the code folder is the one of the file gate: the project's own folders are in no listing", () => {
    const env = envOf(place());
    expect(filesOf(env.view.code, { under: "" }).some((p) => p.startsWith("architecture/"))).toBe(false);
  });
});
