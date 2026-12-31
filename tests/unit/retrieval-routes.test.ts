/** `find` over HTTP (Wave 14b): GET /api/find and GET /api/bmo/command with what was found in files beside the hits in the model, for main, a draft and a git version; nothing is written; a search that ran out of time says so and the next one goes on, and every other cut says what it was; a code folder that dp may not read; and a project removed from a hub. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findQueryOf } from "../../src/assistant/commands.js";
import { INDEX_BYTES_MAX, INDEX_FILES_MAX } from "../../src/assistant/retrieval/search.js";
import { dropIndexOf, INDEX_FILE, INDEX_FOLDER, SEARCH_MAX_BYTES, storeOf, WordStore } from "../../src/assistant/retrieval/store.js";
import { FILES_MAX, type CodeGate, type FileListOptions } from "../../src/core/codeFiles.js";
import { initProject } from "../../src/core/project.js";
import { createHubApp } from "../../src/server/hub.js";
import type { BmoCommandResult, FindFile, FindFiles, FindResponse } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";
import { diskSearch, everything, findOnDisk, memoryCode, openGate, pathsIn, write } from "./retrievalFixture.js";

afterEach(() => vi.restoreAllMocks());

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const ZEBRA = "sample_code/api/zebra.py";
/** The demo with a code file about zebras. */
function project(): string {
  const dir = demoDir();
  fs.writeFileSync(path.join(dir, ZEBRA), "# Counts them.\ndef zebra_marker():\n    return 1\n");
  return dir;
}
const find = async (c: Client, q: string): Promise<FindResponse> => ok(c.get("/api/find", { q }));
const run = async (c: Client, line: string): Promise<BmoCommandResult> => ok(c.get("/api/bmo/command", { line }));

describe("GET /api/find", () => {
  it("keeps query and hits as they were, and adds the files", async () => {
    const c = client(project());
    const r = await find(c, "payments");
    expect(Object.keys(r)).toEqual(["query", "hits", "counts", "files"]);
    expect(r.query).toBe("payments");
    expect(r.hits[0]).toMatchObject({ kind: "element", title: "Payments Service" });
    // The hits are what the command finds in the model, which reads no file.
    expect(r.hits).toEqual((await run(c, "find payments")).hits);
    expect(r.files.cut).toBeNull();
    expect(r.files.files[0]).toMatchObject({ kind: expect.stringMatching(/code|doc/), path: expect.stringContaining("sample_code/"), words: ["payments"] });
  });

  it("a file, as it is said", async () => {
    const r = await find(client(project()), "zebraMarker");
    expect(r.hits).toEqual([]);
    expect(r.files).toEqual({
      files: [{ kind: "code", path: ZEBRA, name: ZEBRA, from: 1, to: 3, title: "zebra_marker", line: 2, text: "def zebra_marker():", words: ["zebraMarker", "zebra", "marker"] }],
      cut: null,
    } satisfies FindFiles);
  });

  it("is the same byte for byte the second time, and on another server", async () => {
    const dir = project();
    const c = client(dir);
    const a = await c.get("/api/find", { q: "payment order validate" });
    expect((await c.get("/api/find", { q: "payment order validate" })).text).toBe(a.text);
    dropIndexOf(dir);
    expect((await client(dir).get("/api/find", { q: "payment order validate" })).text).toBe(a.text);
  });

  it("a search whose words tell nothing says that no file was searched, an empty one says nothing, and the checks of the query are as before", async () => {
    const dir = project();
    fs.writeFileSync(path.join(dir, ZEBRA), "def work():\n    pass\n");
    const c = client(dir);
    // Words that only ask are looked for when there are no others.
    expect((await find(c, "how does it work")).files.files.map((f) => [f.path, f.words])).toContainEqual([ZEBRA, ["work"]]);
    const problem = "The files were not searched: no word of this search tells one file from another.";
    for (const q of ["of the", "what is it", "x"]) expect((await find(c, q)).files, q).toEqual({ files: [], cut: null, problem });
    for (const q of ["", "  ", "- ?!"]) expect((await find(c, q)).files, JSON.stringify(q)).toEqual({ files: [], cut: null });
    expect(await find(c, "")).toEqual({ query: "", hits: [], counts: {}, files: { files: [], cut: null } });
    expect((await c.get("/api/find")).status).toBe(422);
    expect((await c.get("/api/find", { q: "a".repeat(501) })).status).toBe(422);
  });

  it("a search with nothing but a word that is too long says so and names the limit; beside other words it is left out as before", async () => {
    const c = client(project());
    const long = "z".repeat(81);
    const problem = "The files were not searched: a word of this search is longer than 80 characters.";
    for (const q of [long, `where is ${long}`]) expect((await find(c, q)).files, q).toEqual({ files: [], cut: null, problem });
    const other = (await find(c, `zebraMarker ${long}`)).files;
    expect(other.problem).toBeUndefined();
    expect(other.files.map((f) => f.kind === "code" && f.path)).toContain(ZEBRA);
    expect((await find(c, "z".repeat(80))).files.problem).toBeUndefined();
  });

  it("words that JavaScript objects have too", async () => {
    const c = client(project());
    for (const q of ["constructor", "__proto__", "toString hasOwnProperty"])
      expect(
        (await find(c, q)).files.files.every((f) => f.words.length > 0),
        q,
      ).toBe(true);
  });

  it("a project whose code folder is gone: the model and the attached files, and why the code was not searched", async () => {
    const dir = project();
    const gone = client(dir, { codeRoot: path.join(dir, "not-there") });
    const hash = (await ok(gone.upload("A zebra.\n", "a.txt"))).hash;
    await ok(gone.post("/api/elements/payments-service/attachments", { add: [{ hash, name: "a.txt" }] }));
    const { files } = await find(gone, "zebra");
    expect(files).toEqual({ files: [expect.objectContaining({ kind: "attachment", hash })], cut: null, problem: "The code was not searched: The code folder is not there any more." });
    expect((await find(gone, "payments")).hits.length).toBeGreaterThan(0);
  });

  it("no code folder and no reason for it: nothing is said (a draft or an export may have none)", async () => {
    expect(await findOnDisk(tmpDir(), "zebra", { source: { ...memoryCode({}), hasRoot: false } })).toEqual({ files: [], cut: null });
  });

  it("an import intake that cannot be read: the hits stay, and the reason is said beside them", async () => {
    const dir = project();
    fs.mkdirSync(path.join(dir, "architecture/import"), { recursive: true });
    fs.writeFileSync(path.join(dir, "architecture/import/intake.json"), "{ not json");
    const c = client(dir);
    const r = await find(c, "payments");
    expect(r.hits.length).toBeGreaterThan(0);
    expect(r.files).toMatchObject({ files: [], cut: null, problem: expect.stringMatching(/^The code was not searched: /) });
    const lines = (await run(c, "find payments")).lines;
    // A note: said of the results, and none itself.
    expect(lines.slice(-2)).toEqual([
      { text: "In files", head: true },
      { text: r.files.problem, note: true },
    ]);
  });

  it("a viewer who is signed in finds the same, and nobody who is not", async () => {
    const dir = project();
    const c = client(dir, { users: true });
    expect(pathsIn((await find(await c.as("viewer"), "zebra")).files)).toEqual([ZEBRA]);
    expect((await c.get("/api/find", { q: "zebra" })).status).toBe(401);
    expect((await c.get("/api/bmo/command", { line: "find zebra" })).status).toBe(401);
  });
});

describe("GET /api/bmo/command", () => {
  it("find shows the hits in the model as before, then the files under a heading, each with a chip to its line", async () => {
    const c = client(project());
    const r = await run(c, "find payments");
    const at = r.lines.findIndex((l) => l.head);
    expect(r.lines[at]).toEqual({ text: "In files", head: true });
    expect(at).toBe(r.hits.length);
    expect(r.lines.slice(0, at).every((l) => /^[a-z]+[^:]*: /.test(l.text))).toBe(true);
    const [first] = r.files!.files as [FindFile];
    expect(r.lines).toHaveLength(at + 1 + r.files!.files.length);
    expect(r.lines[at + 1]!.text).toBe(`${first.path}, line ${first.line}${first.title ? ` (${first.title})` : ""} — ${first.text}`);
    expect(r.lines[at + 1]!.chip).toEqual({ label: `${path.posix.basename(first.path!)}:${first.line}`, target: { to: "file", path: first.path, from: first.line, to_: first.line } });
  });

  it("find, /find and a line that is no command search the same; the last says that it was searched instead", async () => {
    const c = client(project());
    const [plain, slash, free] = [await run(c, "find zebraMarker"), await run(c, "/find zebraMarker"), await run(c, "zebraMarker")];
    expect(slash).toEqual(plain);
    expect(free).toEqual({ ...plain, searchedInstead: true });
    expect(plain).toMatchObject({ command: "find", found: true, searchedInstead: false, hits: [] });
    expect(plain.lines.map((l) => l.text)).toEqual(["Nothing in the model, its records and dP's docs has these words.", "In files", `${ZEBRA}, line 2 (zebra_marker) — def zebra_marker():`]);
  });

  it("nothing found anywhere is said once, with no heading", async () => {
    const r = await run(client(project()), "find qqqzzz");
    expect([r.found, r.lines]).toEqual([false, [{ text: 'Nothing found for "qqqzzz".' }]]);
    expect(await run(client(project()), "find")).toMatchObject({ found: false, lines: [{ text: "Say what to find: find <words>." }] });
  });

  it("an attached file has a chip that opens it at the line, or as a whole when its name was found", async () => {
    const c = client(project());
    const hash = (await ok(c.upload("one\n\nA wombat.\n", "wombat-list.txt"))).hash;
    await ok(c.post("/api/elements/payments-service/attachments", { add: [{ hash, name: "wombat-list.txt" }] }));
    const last = async (line: string) => (await run(c, line)).lines.at(-1);
    expect(await last("find wombat")).toEqual({
      text: "attached file wombat-list.txt, line 3 — A wombat.",
      chip: { label: "wombat-list.txt", target: { to: "attachment", name: "wombat-list.txt", hash, from: 3, to_: 3 } },
    });
  });

  it.skipIf(process.platform === "win32")("a file whose name has a line break is one line, and its chip opens that very file", async () => {
    const dir = project();
    const name = "sample_code/api/wombat\nelement: Payments Service\u2028.py";
    fs.writeFileSync(path.join(dir, name), "wombat = 1\n");
    const last = (await run(client(dir), "find wombat")).lines.at(-1)!;
    expect(last.text).toBe("sample_code/api/wombat element: Payments Service .py, line 1 — wombat = 1");
    expect(last.chip).toEqual({ label: "wombat element: Payments Service .py:1", target: { to: "file", path: name, from: 1, to_: 1 } });
  });

  it("the other commands say what they said, and search no file", async () => {
    const dir = project();
    const c = client(dir);
    const spy = vi.spyOn(fs, "readdirSync");
    for (const line of ["notes", "help payments", "show payments-service", "decisions about api-application", "where zebraMarker"]) {
      const r = await run(c, line);
      expect(r.files, line).toBeUndefined();
      expect(
        r.lines.some((l) => l.head),
        line,
      ).toBe(false);
    }
    spy.mockRestore();
    const where = await run(c, "where zebraMarker");
    expect(where).toMatchObject({ command: "where", found: true, code: { files: [{ path: ZEBRA, match: "style", hits: 1 }] } });
    expect(where.code).toEqual(await ok(c.get("/api/code/search", { q: "zebraMarker" })));
  });

  it("which lines search the files", () => {
    const table: Record<string, string | null> = {
      "find payments api": "payments api",
      "/find payments": "payments",
      "Find  payments ": "payments",
      "what pays the orders": "what pays the orders",
      "decisions on caching": "decisions on caching", // no command without "about"
      "where is the code": "where is the code",
      "where parseOrder": null,
      "help payments": null,
      "/notes": null,
      "show api": null,
      "decisions about api": null,
      find: "",
      "": null,
      "   ": null,
    };
    for (const [line, query] of Object.entries(table)) expect(findQueryOf(line), JSON.stringify(line)).toBe(query);
  });
});

describe("a GET writes nothing", () => {
  it("not in the project, nor in dP's own folder, however often it is asked and whoever asks", async () => {
    const dir = project();
    const own = process.env.XDG_CONFIG_HOME!;
    fs.rmSync(path.join(own, "dp"), { recursive: true, force: true });
    const c = await client(dir, { users: true }).as("architect");
    const was = [everything(dir), everything(own)];
    for (const q of ["zebra", "payments", "qqqzzz"]) {
      expect((await c.get("/api/find", { q })).status).toBe(200);
      expect((await c.get("/api/bmo/command", { line: `find ${q}` })).status).toBe(200);
      expect((await c.get("/api/find", { q: "x".repeat(600) })).status).toBe(422);
    }
    expect([everything(dir), everything(own)]).toEqual(was);
  });

  it("an index that is there already is used, and left as it is", async () => {
    const dir = project();
    await findOnDisk(dir, "zebra", { save: true });
    dropIndexOf(dir);
    const was = everything(dir);
    fs.writeFileSync(path.join(dir, ZEBRA), "def lion():\n    pass\n");
    const after = { ...was, ...Object.fromEntries(Object.entries(everything(dir)).filter(([k]) => k === ZEBRA)) };
    const r = (await find(client(dir), "zebra lion")).files;
    expect(r.files[0]).toMatchObject({ path: ZEBRA, line: 1, text: "def lion():" });
    expect(everything(dir)).toEqual(after);
  });
});

describe("the version shown", () => {
  it("a draft searches its own planned files, and main its own", async () => {
    const c = client(project());
    const { id } = await ok(c.post("/api/drafts", { title: "S" }));
    const d = c.at(`draft:${id}`);
    await ok(d.post("/api/code/file", { path: "sample_code/api/planned.py", content: "def planned_zebra():\n    pass\n" }));
    expect(pathsIn((await find(d, "zebra")).files).sort()).toEqual(["sample_code/api/planned.py", ZEBRA]);
    await ok(d.delete(`/api/code/file?path=${ZEBRA}`));
    expect(pathsIn((await find(d, "zebra")).files)).toEqual(["sample_code/api/planned.py"]);
    expect(pathsIn((await find(c, "zebra")).files)).toEqual([ZEBRA]);
    expect((await run(d, "find zebra")).lines.at(-1)!.text).toContain("planned.py");
  });

  it.skipIf(!hasGit)("an older git version searches the files of that commit", async () => {
    const dir = project();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    const old = client(dir).at(`ref:${git(dir, "rev-parse", "HEAD")}`);
    fs.writeFileSync(path.join(dir, ZEBRA), "def lion():\n    pass\n");
    const now = client(dir);
    expect((await find(old, "zebra")).files.files).toEqual([expect.objectContaining({ path: ZEBRA, line: 2, text: "def zebra_marker():" })]);
    expect((await find(old, "lion")).files.files).toEqual([]);
    expect((await find(now, "zebra")).files.files.map((f) => f.words)).toEqual([["zebra"]]); // by its path alone
    expect((await find(now, "lion")).files.files).toEqual([expect.objectContaining({ path: ZEBRA, line: 1 })]);
  });
});

describe("a search that is cut says so", () => {
  /** A project of `n` files in memory, each with "zebra" and a word of its own; a clock that goes on by `tick` for each file that is read. */
  function many(n: number, tick: number) {
    const files = memoryCode(new Map(Array.from({ length: n }, (_, i) => [`src/f${String(i).padStart(3, "0")}.ts`, `const zebra = word${i};\n`])));
    let t = 0;
    const gate = openGate({ mask: (_p, text) => ((t += tick), text) });
    const root = tmpDir();
    const search = { ...diskSearch(root), source: files, gate: (): CodeGate => gate, now: () => t };
    return { root, gate, files, find: (q: string, more = {}) => findOnDisk(root, q, { ...search, ...more }) };
  }

  it("by its time: how far it came, and the next search goes on from there until it is done", async () => {
    const p = many(100, 100);
    const seen: (string | null)[] = [];
    let last: FindFiles | null = null;
    for (let i = 0; i < 10 && last?.cut !== null; i++) seen.push((last = await p.find("zebra", { budgetMs: 2_000 })).cut);
    const said = (n: number): string => `Searched ${n} of 100 files in 2 seconds. Search again to go on from there.`;
    expect(seen).toEqual([said(20), said(40), said(60), said(80), null]);
    expect(p.gate.masked.filter((f, i, all) => all.indexOf(f) === i)).toHaveLength(100);
    // What is done finds what a search with all the time in the world finds.
    const whole = many(100, 0);
    expect(last).toEqual(await whole.find("zebra", { budgetMs: null }));
  });

  it("what is left is counted only while that is quick: it says of at least how many files", async () => {
    let t = 0;
    const files = memoryCode(new Map(Array.from({ length: 9_000 }, (_, i) => [`src/f${i}.ts`, `zebra ${i}\n`])));
    const gate = openGate({ allows: () => ((t += 1), true), mask: (_p, text) => ((t += 100), text) });
    const root = tmpDir();
    const { cut } = await findOnDisk(root, "zebra", { ...diskSearch(root), source: files, gate: () => gate, now: () => t, budgetMs: 2_000 });
    const [searched, total] = /^Searched (\d+) of at least ([\d,]+) files in 2 seconds\. Search again to go on from there\.$/
      .exec(cut!)!
      .slice(1)
      .map((n) => Number(n.replace(",", "")));
    expect(searched).toBeLessThan(total!);
    expect(total).toBeLessThan(9_000);
  });

  it("a page's search has 2 seconds unless it is told otherwise", async () => {
    const p = many(100, 100);
    expect((await p.find("zebra", { budgetMs: undefined })).cut).toMatch(/ in 2 seconds\./);
    expect((await many(100, 100).find("zebra", { budgetMs: null })).cut).toBeNull();
  });

  it("the text is in the chat too, with nothing found as well", async () => {
    const cut = "Searched 1,000 of 2,000 files in 2 seconds. Search again to go on from there.";
    const { runLine } = await import("../../src/assistant/commands.js");
    const { Project } = await import("../../src/core/project.js");
    const p = new Project(demoDir());
    const run = (files: FindFiles) => runLine("find qqqzzz", { workspace: p.workspace, decisions: p.decisions, comments: [], roles: [], corpus: [], files });
    const r = run({ files: [], cut });
    expect([r.found, r.lines]).toEqual([false, [{ text: 'Nothing found for "qqqzzz".' }, { text: "In files", head: true }, { text: cut, note: true }]]);
    // Behind a file that was found, which is no note. Both reasons, when there are two.
    const file = (await findOnDisk(tmpDir(), "zebra", { source: memoryCode({ "a.ts": "zebra\n" }), gate: () => openGate() })).files[0]!;
    const some = run({ files: [file], cut, problem: "It was not looked at." }).lines.slice(-4);
    expect(some.map((l) => [l.text, l.note, l.head, l.chip?.label])).toEqual([
      ["In files", undefined, true, undefined],
      ["a.ts, line 1 — zebra", undefined, undefined, "a.ts:1"],
      ["It was not looked at.", true, undefined, undefined],
      [cut, true, undefined, undefined],
    ]);
  });

  it("by the number of pieces that it compares", async () => {
    const add = WordStore.prototype.add;
    vi.spyOn(WordStore.prototype, "add").mockImplementation(function (this: WordStore, ...a) {
      // No text of a test has so many: each entry says that it has 40,000 pieces with nothing in them.
      return Object.assign(add.apply(this, a), { first: new Uint32Array(40_000), last: new Uint32Array(40_000), length: new Uint32Array(40_000), at: new Uint32Array(40_001) });
    });
    const p = many(10, 0);
    const said = "Searched 3 of 10 files: a search compares at most 150,000 pieces of files, code first.";
    expect((await p.find("lion", { budgetMs: null })).cut).toBe(said);
    expect((await p.find("lion", { budgetMs: null })).cut).toBe(said); // no more of them are there the next time
  });

  it("by the memory that the words of its files take", async () => {
    vi.spyOn(WordStore.prototype, "cost").mockReturnValue(SEARCH_MAX_BYTES / 3);
    const r = await many(10, 0).find("zebra", { budgetMs: null });
    expect([pathsIn(r).sort(), r.cut]).toEqual([["src/f000.ts", "src/f001.ts", "src/f002.ts"], "Searched 3 of 10 files: a search keeps the words of at most 128 MB in memory, code first."]);
  });

  it("by what other searches take in memory: no more is made, what is there is found and stays, and nothing is stored", async () => {
    const p = many(10, 0);
    fs.mkdirSync(path.join(p.root, "architecture"));
    const index = (): boolean => fs.existsSync(path.join(p.root, INDEX_FOLDER, INDEX_FILE));
    const store = storeOf({ root: p.root, codeRoot: p.root });
    const last = ["src/f006.ts", "src/f007.ts", "src/f008.ts", "src/f009.ts"];
    await p.find("zebra", { source: { ...p.files, files: () => last }, budgetMs: null });
    const add = vi.spyOn(WordStore.prototype, "add");
    const made = (): string[] => add.mock.calls.splice(0).map(([, file]) => file);
    // Another search is at work on the same project, so it cannot be dropped to make room.
    store.users++;
    const size = vi.spyOn(WordStore.prototype, "bytes", "get").mockReturnValue(513 * 1024 * 1024);
    const full = await p.find("zebra", { budgetMs: null, save: true });
    expect([pathsIn(full).sort(), full.cut]).toEqual([last, "Searched 4 of 10 files: other searches are using the memory for it. Search again in a moment."]);
    expect([made(), index()]).toEqual([[], false]);
    size.mockReturnValue(512 * 1024 * 1024); // that is as much as they may take
    expect((await p.find("zebra", { budgetMs: null, save: true })).cut).toBeNull();
    expect([made(), index()]).toEqual([[0, 1, 2, 3, 4, 5].map((i) => `src/f00${i}.ts`), true]);
    store.users--;
  });

  it("a folder that is indexed is never cut by its time, however slow it is to read", async () => {
    const p = many(100, 100);
    await p.find("zebra", { budgetMs: null });
    let t = 0;
    const slow = memoryCode(new Map(Array.from({ length: 100 }, (_, i) => [`src/f${String(i).padStart(3, "0")}.ts`, `const zebra = word${i};\n`])));
    const r = await p.find("zebra", { source: { ...slow, read: (f: string) => ((t += 1_000), slow.read(f)) }, now: () => t, budgetMs: 2_000 });
    expect([r.files.length, r.cut, t >= 100_000]).toEqual([10, null, true]);
  });

  it("by the number of files, and by the amount of text", async () => {
    const root = tmpDir();
    const search = { ...diskSearch(root), gate: (): CodeGate => openGate() };
    const files = new Map(Array.from({ length: INDEX_FILES_MAX + 5 }, (_, i) => [`src/f${i}.ts`, "zebra\n"]));
    expect((await findOnDisk(root, "zebra", { ...search, source: memoryCode(files) })).cut).toBe("Searched 10,000 of 10,005 files: a search reads at most 10,000 files, code first.");
    const mb = "x ".repeat(400_000);
    const large = new Map(Array.from({ length: 90 }, (_, i) => [`f${i}.ts`, mb]));
    expect((await findOnDisk(root, "zebra", { ...search, source: memoryCode(large) })).cut).toBe(
      `Searched ${Math.floor(INDEX_BYTES_MAX / mb.length)} of 90 files: a search reads at most 64 MB of text, code first.`,
    );
  });
});

describe("a folder with more files than dP lists", () => {
  /** `n` pictures and a file that has the word, the last of all. */
  const search = async (n: number): Promise<FindFiles> => {
    const root = tmpDir();
    const all = ["a/order.ts", ...Array.from({ length: n - 2 }, (_, i) => `b/${String(i).padStart(6, "0")}.png`), "z/zebra.ts"];
    const source = { ...memoryCode({ "a/order.ts": "zebra\n", "z/zebra.ts": "zebra\n" }), files: (o: FileListOptions = {}) => all.slice(0, o.max ?? FILES_MAX) };
    return findOnDisk(root, "zebra", { ...diskSearch(root), source, gate: () => openGate() });
  };
  it("says that not every file was searched, and does not say how many there are", async () => {
    const r = await search(FILES_MAX + 1);
    expect(pathsIn(r)).toEqual(["a/order.ts"]);
    expect(r.cut).toBe("Searched 1 of at least 1 files: the code folder holds more than 50,000 files, and only the first are listed.");
  });
  it("with exactly as many: all of it is searched", async () => {
    const r = await search(FILES_MAX);
    expect([pathsIn(r).sort(), r.cut]).toEqual([["a/order.ts", "z/zebra.ts"], null]);
  });
});

describe("a project removed from its hub", () => {
  it.each([
    ["with the whole folder dP made", true],
    ["with its architecture/ and .dp/, while the code stays", false],
  ])("%s, while a search of it runs: the search ends, and its .dp/ does not come back", async (_, madeByDp) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, "hub.json"), JSON.stringify({ version: 1, name: "Hub", projects: [{ id: "alpha", path: "alpha", ...(madeByDp ? { madeByDp } : {}) }] }));
    const root = path.join(dir, "alpha");
    initProject(root, { name: "alpha" });
    const count = 3_000;
    write(root, Object.fromEntries(Array.from({ length: count }, (_, i) => [`src/f${i}.ts`, `const zebra = word${i};\n`])));
    const { app, hub } = createHubApp(dir, {});
    const c = new Client("", {}, app);
    const { paths } = await ok(c.get("/api/hub/projects/alpha/removal"));
    const s = diskSearch(root);
    let made = 0;
    let removal: Promise<unknown> | null = null;
    const gate = (): CodeGate => {
      const g = s.gate() as CodeGate;
      return {
        ...g,
        mask: (p, text) => {
          made++;
          removal ??= ok(c.req("DELETE", "/api/hub/projects/alpha", { deleteFiles: true, paths }));
          return g.mask(p, text);
        },
      };
    };
    // A clock that runs fast, so that the search gives way to others after each file.
    const r = await findOnDisk(root, "zebra", { save: true, gate, now: () => performance.now() * 1_000 });
    await removal;
    expect(made).toBeLessThan(count);
    expect(r).toEqual({ files: [], cut: null });
    expect(fs.existsSync(path.join(root, ".dp"))).toBe(false);
    expect(fs.existsSync(path.join(root, "src/f0.ts"))).toBe(!madeByDp);
    await hub.close();
  });
});
