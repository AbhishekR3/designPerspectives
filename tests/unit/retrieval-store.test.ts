/** The word index as it is kept (Wave 14b): only what changed is made again, what one process stored the next one uses, a file that is not this computer's or not as dp writes it is ignored and made again, nothing goes through a link, nothing is written without a key, what a save drops, nothing for a project whose model is gone or that changes while the index is written down, memory also after a search that did not end well, and a project that is deleted while its files are read. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as LocalKey from "../../src/assistant/localKey.js";
import { CONVERSATION_KEY_FILE, sealed } from "../../src/assistant/localKey.js";
import { CHUNKER_VERSION } from "../../src/assistant/retrieval/chunks.js";
import { NO_FILES, type AttachedFile } from "../../src/assistant/retrieval/inFiles.js";
import { queryWords } from "../../src/assistant/retrieval/query.js";
import { rank } from "../../src/assistant/retrieval/search.js";
import { dropIndexOf, INDEX_FILE, INDEX_FOLDER, storeOf, trimMemory, WordStore } from "../../src/assistant/retrieval/store.js";
import type { CodeGate } from "../../src/core/codeFiles.js";
import { version } from "../../src/core/project.js";
import { realLoose } from "../../src/core/util.js";
import { tmpDir } from "./helpers.js";
import { diskSearch, everything, findOnDisk, goThrough, memoryCode, openGate, pathsIn, projectDir, write, type Files } from "./retrievalFixture.js";

/** How many bytes the next index to be sealed has, whatever is in it (0: as it is), and what happens while it is written down. */
const fake = vi.hoisted(() => ({ bytes: 0, meanwhile: () => {} }));
vi.mock("../../src/assistant/localKey.js", async (original) => {
  const real = await original<typeof LocalKey>();
  return { ...real, sealed: (...a: Parameters<typeof real.sealed>) => (fake.meanwhile(), fake.bytes ? Buffer.alloc(fake.bytes) : real.sealed(...a)) };
});

let root: string;
let keys: string;
beforeEach(() => {
  root = projectDir();
  fake.bytes = 0;
  fake.meanwhile = () => {};
  keys = path.join(tmpDir(), "dp");
});
afterEach(() => vi.restoreAllMocks());

const FILES: Files = { "src/a.ts": "const zebra = parseOrder();\n", "src/b.ts": "const lion = 1;\n", "docs/c.md": "# Zebra\n\nThe zebra and the lion.\n" };
const place = () => ({ root, codeRoot: root });
/** The index as a process that just started has it. */
const process2 = (): WordStore => new WordStore(place(), () => keys);
const folder = (): string => path.join(root, INDEX_FOLDER);
const stored = (): string => path.join(folder(), INDEX_FILE);
const mode = (f: string): number => fs.statSync(f).mode & 0o777;

/** One search over `files` by a process that just started: the files it had to read anew, and what it found. */
async function searched(files: Files, o: { store?: WordStore; save?: boolean; gate?: Partial<CodeGate>; question?: string } = {}) {
  const store = o.store ?? process2();
  if (o.save) store.prepareToSave();
  const gate = openGate(o.gate);
  const { docs } = await goThrough(store, memoryCode(files), gate);
  if (o.save) store.save(new Set(docs.map((d) => d.key)));
  const found = rank(store, docs, queryWords(o.question ?? "zebra order lion"), { limit: 100 }).map((r) => [r.doc.id, r.doc.entry.first[r.chunk], r.score, r.found]);
  return { store, docs, made: [...new Set(gate.masked)].sort(), found };
}
const ALL = Object.keys(FILES).sort();

describe("what is made again", () => {
  it("nothing for the same files, and only the changed one after a change", async () => {
    const first = await searched(FILES);
    expect(first.made).toEqual(ALL);
    expect(await searched(FILES, { store: first.store })).toMatchObject({ made: [], found: first.found });
    const changed = { ...FILES, "src/b.ts": "const lion = zebra;\n" };
    const next = await searched(changed, { store: first.store });
    expect(next.made).toEqual(["src/b.ts"]);
    expect(next.found).toEqual((await searched(changed)).found);
  });

  it("a file that moved is not, nor a copy; the same text as another kind of file is, since it is cut in another way", async () => {
    const { store } = await searched(FILES);
    const { "src/a.ts": text, ...rest } = FILES;
    expect((await searched({ ...rest, "lib/new.ts": text!, "lib/copy.ts": text! }, { store })).made).toEqual([]);
    expect((await searched({ ...rest, "src/a.py": text! }, { store })).made).toEqual(["src/a.py"]);
  });

  it("nothing is kept of a text that cannot be masked", async () => {
    const { found, docs } = await searched(FILES, { save: true, gate: { mask: (p, t) => (p === "src/a.ts" ? null : t) } });
    expect(found.map(([id]) => id)).not.toContain("src/a.ts");
    expect(docs.map((d) => d.id)).toContain("src/a.ts");
    expect(fs.readFileSync(stored(), "utf-8")).not.toContain("parseorder");
  });
});

describe("on disk", () => {
  it("the next process uses what one stored, and finds the same", async () => {
    const first = await searched(FILES, { save: true });
    const next = await searched(FILES);
    expect([next.made, next.found]).toEqual([[], first.found]);
    const more = await searched({ ...FILES, "src/d.ts": "const zebra = 2;\n" });
    expect(more.made).toEqual(["src/d.ts"]);
  });

  it("the folder and the file are closed to other accounts and to git, and name no path", async () => {
    await searched({ ...FILES, "src/quokka.ts": "const wombat = 1;\n" }, { save: true });
    expect([mode(folder()), mode(stored()), mode(path.join(root, ".dp"))]).toEqual([0o700, 0o600, 0o700]);
    expect(fs.readFileSync(path.join(folder(), ".gitignore"), "utf-8")).toBe("*\n");
    expect(fs.readdirSync(folder()).sort()).toEqual([".gitignore", INDEX_FILE]);
    const text = fs.readFileSync(stored(), "utf-8");
    expect(text).toMatch(/^\{"seal":"[0-9a-f]{64}",/);
    expect(text).toContain("wombat");
    expect(text).not.toContain("quokka");
    expect(text).not.toContain(root);
  });

  it("a folder that other accounts can open is closed when the index is stored", async () => {
    fs.mkdirSync(folder(), { recursive: true });
    fs.chmodSync(folder(), 0o755);
    await searched(FILES, { save: true });
    expect(mode(folder())).toBe(0o700);
  });

  it("git sees nothing of it, though the project's own .gitignore says nothing", async () => {
    execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
    await searched(FILES, { save: true });
    expect(execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: root, encoding: "utf-8" })).toBe("");
  });

  it("the same files again write nothing, not even the same bytes", async () => {
    await searched(FILES, { save: true });
    const was = everything(root);
    await searched(FILES, { save: true });
    expect(everything(root)).toEqual(was);
  });

  it("what was read before this computer had a key is stored under it, and not read again", async () => {
    const { store } = await searched(FILES);
    expect(fs.existsSync(keys)).toBe(false);
    expect((await searched(FILES, { store, save: true })).made).toEqual([]);
    expect(fs.existsSync(stored())).toBe(true);
    expect((await searched(FILES)).made).toEqual([]);
  });
});

describe("the key of a text", () => {
  const [file, text] = ["src/a.ts", "const zebra = 1;\n"];

  it("made before this computer had a key is still known as that text's, and as no other's", () => {
    const store = process2();
    const early = store.keyOf(file, text);
    store.prepareToSave();
    expect(store.keyOf(file, text)).not.toBe(early);
    for (const key of [early, store.keyOf(file, text)]) {
      expect(store.isOf(key, file, text)).toBe(true);
      expect(store.isOf(key, "lib/other.ts", text)).toBe(true); // by its text and its kind, not by its path
      expect([store.isOf(key, file, `${text} `), store.isOf(key, "src/a.py", text)]).toEqual([false, false]);
    }
    expect(process2().isOf(early, file, text)).toBe(false); // that key was of one process
  });

  it("a search that began without a key shows the right pieces when another one makes the key meanwhile", async () => {
    write(root, FILES);
    const { gate } = diskSearch(root);
    let asked = 0;
    const own = path.join(process.env.XDG_CONFIG_HOME!, "dp");
    fs.rmSync(own, { recursive: true, force: true });
    const later = () => {
      if (++asked === 2) storeOf(place()).prepareToSave();
      return gate();
    };
    const want = await findOnDisk(root, "zebra order");
    dropIndexOf(root);
    expect(fs.existsSync(own)).toBe(false);
    expect(await findOnDisk(root, "zebra order", { gate: later })).toEqual(want);
    expect([asked, fs.existsSync(own)]).toEqual([2, true]);
  });
});

describe("a stored index that is not this one is ignored and made again", () => {
  const purpose = (o: { root?: string; code?: string; version?: string; format?: number } = {}): string =>
    ["dp-word-index", o.format ?? 1, CHUNKER_VERSION, o.version ?? version(), realLoose(o.root ?? root), realLoose(o.code ?? root)].join("\u0000");
  const key = (): Buffer => Buffer.from(fs.readFileSync(path.join(keys, CONVERSATION_KEY_FILE), "utf-8").trim(), "base64");
  const body = (): any => {
    const { seal: _seal, ...rest } = JSON.parse(fs.readFileSync(stored(), "utf-8"));
    return rest;
  };
  /** Stores `data` with a seal that is right, so that only its form can be refused. */
  const reseal = (data: unknown, p = purpose()): void => fs.writeFileSync(stored(), sealed(key(), p, JSON.stringify(data)));

  /** Spoils a good index: a search then reads every file anew, finds the same, and stores one that holds again. */
  async function madeAgain(spoil: () => void): Promise<void> {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const good = await searched(FILES, { save: true });
    spoil();
    const next = await searched(FILES, { save: true });
    expect([next.made, next.found]).toEqual([ALL, good.found]);
    expect((await searched(FILES)).made).toEqual([]);
  }
  const edit = (change: (text: string) => string) => () => fs.writeFileSync(stored(), change(fs.readFileSync(stored(), "utf-8")));

  it("(the seal the next tests make is the right one)", async () => {
    await searched(FILES, { save: true });
    const was = fs.readFileSync(stored());
    reseal(body());
    expect(fs.readFileSync(stored()).equals(was)).toBe(true);
    expect((await searched(FILES)).made).toEqual([]);
  });

  it.each<[string, () => void]>([
    ["empty", edit(() => "")],
    ["cut off", edit((t) => t.slice(0, -40))],
    ["no JSON", edit(() => "\u0000\u0001 not json")],
    ["one letter of a word changed", edit((t) => t.replace('"zebra"', '"zebro"'))],
    ["something added behind it", edit((t) => `${t} `)],
    ["with no seal", edit((t) => `{${t.slice(76)}`)],
    ["with a seal of nobody", edit((t) => `{"seal":"${"0".repeat(64)}",${t.slice(76)}`)],
    ["sealed for something else", () => reseal(body(), "dp-bmo-suggestions\u0000")],
    ["of another project", () => reseal(body(), purpose({ root: "/somewhere/else" }))],
    ["of another code folder", () => reseal(body(), purpose({ code: "/somewhere/else" }))],
    ["of another version of dP", () => reseal(body(), purpose({ version: "0.0.1" }))],
    ["in another format", () => reseal(body(), purpose({ format: 2 }))],
  ])("%s", async (_what, spoil) => {
    await madeAgain(spoil);
  });

  const wrong: Record<string, (d: any) => unknown> = {
    "another format number": (d) => ({ ...d, v: 2 }),
    "no words": ({ words: _w, ...d }) => d,
    "words that are no text": (d) => ({ ...d, words: d.words.map(() => 7) }),
    "words as an object": (d) => ({ ...d, words: { ...d.words } }),
    "files as an object": (d) => ({ ...d, files: { ...d.files } }),
    "a file that is no list": (d) => ({ ...d, files: [...d.files, null] }),
    "a file with a part missing": (d) => ({ ...d, files: d.files.map((f: unknown[]) => f.slice(0, 6)) }),
    "a word number that no word has": (d) => ({
      ...d,
      files: d.files.map((f: any[]) =>
        f.with(
          5,
          f[5].map(() => d.words.length),
        ),
      ),
    }),
    "a negative line": (d) => ({
      ...d,
      files: d.files.map((f: any[]) =>
        f.with(
          1,
          f[1].map(() => -1),
        ),
      ),
    }),
    "half a line": (d) => ({
      ...d,
      files: d.files.map((f: any[]) =>
        f.with(
          1,
          f[1].map(() => 1.5),
        ),
      ),
    }),
    "a line too large": (d) => ({
      ...d,
      files: d.files.map((f: any[]) =>
        f.with(
          2,
          f[2].map(() => 2 ** 33),
        ),
      ),
    }),
    "fewer counts than words": (d) => ({ ...d, files: d.files.map((f: any[]) => f.with(6, f[6].slice(1))) }),
    "pieces that hold more words than there are": (d) => ({
      ...d,
      files: d.files.map((f: any[]) =>
        f.with(
          4,
          f[4].map((n: number) => n + 1),
        ),
      ),
    }),
    "fewer last lines than first ones": (d) => ({ ...d, files: d.files.map((f: any[]) => f.with(2, [])) }),
  };
  it.each(Object.keys(wrong))("sealed right, with a wrong shape: %s", async (what) => {
    await madeAgain(() => reseal(wrong[what]!(body())));
  });

  it("larger than any that dP writes: it is not even read", async () => {
    await madeAgain(() => fs.truncateSync(stored(), 256 * 1024 * 1024 + 1));
  });

  it("copied with the folder to another place, or used for another code folder", async () => {
    await searched(FILES, { save: true });
    const copy = path.join(tmpDir(), "copy");
    fs.cpSync(root, copy, { recursive: true });
    const elsewhere = async (at: string, code: string) => (await searched(FILES, { store: new WordStore({ root: at, codeRoot: code }, () => keys) })).made;
    expect(await elsewhere(copy, copy)).toEqual(ALL);
    expect(await elsewhere(root, copy)).toEqual(ALL);
    expect(await elsewhere(root, root)).toEqual([]);
  });

  it("with the key of another computer", async () => {
    await searched(FILES, { save: true });
    keys = path.join(tmpDir(), "dp");
    expect((await searched(FILES)).made).toEqual(ALL);
    process2().prepareToSave();
    expect((await searched(FILES)).made).toEqual(ALL);
  });

  it("a folder in the file's place: the search still works", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fs.mkdirSync(stored(), { recursive: true });
    const { made, found } = await searched(FILES, { save: true });
    expect([made, found.length]).toEqual([ALL, 3]);
    expect(fs.readdirSync(stored())).toEqual([]);
  });
});

describe("links", () => {
  it.each([".dp", ".dp/index"])("%s is never followed: nothing is read or written behind it", async (at) => {
    const other = tmpDir();
    const was = root;
    // A good index of this very project lies behind the link: it counts for nothing.
    await searched(FILES, { save: true });
    fs.renameSync(path.join(root, at), path.join(other, "real"));
    fs.symlinkSync(path.join(other, "real"), path.join(root, at));
    const before = everything(other);
    for (const save of [false, true]) expect((await searched({ ...FILES, "new.ts": "zebra\n" }, { save })).made).toEqual([...ALL, "new.ts"].sort());
    expect(everything(other)).toEqual(before);
    expect(fs.lstatSync(path.join(was, at)).isSymbolicLink()).toBe(true);
  });

  it("words.json as a link is not read, and storing puts a plain file in its place", async () => {
    await searched(FILES, { save: true });
    const other = path.join(tmpDir(), "words.json");
    fs.renameSync(stored(), other);
    fs.symlinkSync(other, stored());
    const before = everything(path.dirname(other));
    expect((await searched(FILES)).made).toEqual(ALL);
    await searched(FILES, { save: true });
    expect(everything(path.dirname(other))).toEqual(before);
    expect(fs.lstatSync(stored()).isFile()).toBe(true);
    expect((await searched(FILES)).made).toEqual([]);
  });

  it("a .gitignore that is a link is not written through", async () => {
    fs.mkdirSync(folder(), { recursive: true });
    const other = path.join(tmpDir(), "mine");
    fs.writeFileSync(other, "mine\n");
    fs.symlinkSync(other, path.join(folder(), ".gitignore"));
    await searched(FILES, { save: true });
    expect(fs.readFileSync(other, "utf-8")).toBe("mine\n");
    expect(fs.readFileSync(path.join(folder(), ".gitignore"), "utf-8")).toBe("*\n");
  });
});

describe("without a key nothing is stored", () => {
  it("a search that does not store makes no key and no folder", async () => {
    const { store, docs } = await searched(FILES);
    store.save(new Set(docs.map((d) => d.key))); // nobody made a key for it
    expect([fs.readdirSync(root), fs.existsSync(keys)]).toEqual([["architecture"], false]);
  });

  it.each<[string, (file: string) => void]>([
    ["other accounts can read", (f) => fs.chmodSync(f, 0o644)],
    ["is damaged", (f) => fs.writeFileSync(f, "short\n")],
    ["is a link", (f) => (fs.renameSync(f, `${f}.real`), fs.symlinkSync(`${f}.real`, f))],
  ])("a key that %s: the search works, in memory", async (_what, spoil) => {
    process2().prepareToSave();
    const file = path.join(keys, CONVERSATION_KEY_FILE);
    spoil(file);
    const was = everything(keys);
    const { made, found, store } = await searched(FILES, { save: true });
    expect([made, found.length]).toEqual([ALL, 3]);
    expect((await searched(FILES, { store, save: true })).made).toEqual([]);
    expect(fs.readdirSync(root)).toEqual(["architecture"]);
    expect(everything(keys)).toEqual(was);
  });
});

describe("what a save keeps", () => {
  const words = (): string => fs.readFileSync(stored(), "utf-8");

  it("only what the search went through, so closed and deleted files go, with their words", async () => {
    await searched({ ...FILES, "gone.ts": "const wombat = 1;\n", "closed.ts": "const quokka = 1;\n" }, { save: true });
    expect(words()).toMatch(/wombat.*quokka|quokka.*wombat/);
    await searched({ ...FILES, "closed.ts": "const quokka = 1;\n" }, { save: true, gate: { allows: (p) => p !== "closed.ts" } });
    expect(words()).not.toMatch(/wombat|quokka/);
    expect(words()).toContain("zebra");
    expect((await searched(FILES)).made).toEqual([]);
  });

  it("the same when the process that stores them had them in memory", async () => {
    const { store } = await searched({ ...FILES, "gone.ts": "const wombat = 1;\n" }, { save: true });
    await searched(FILES, { store, save: true });
    expect(words()).not.toContain("wombat");
  });

  it("nothing for a project whose model is gone: another process removed it, and its folder gets nothing any more", async () => {
    const { store, found } = await searched(FILES, { save: true });
    fs.rmSync(path.join(root, "architecture"), { recursive: true });
    fs.rmSync(path.join(root, ".dp"), { recursive: true });
    const next = await searched({ ...FILES, "d.ts": "const wombat = 1;\n" }, { store, save: true, question: "zebra order lion" });
    expect(next.made).toEqual(["d.ts"]);
    expect(next.found.map(([id]) => id).sort()).toEqual(found.map(([id]) => id).sort()); // the search itself goes on
    expect(fs.readdirSync(root)).toEqual([]);
  });

  /** What happens to `root` between the start of a save and the write; `other` is a folder outside it. */
  const changes: [string, (other: string) => void][] = [
    ["architecture/ goes, as when another process removes the project", () => fs.rmSync(path.join(root, "architecture"), { recursive: true })],
    [
      "architecture/ becomes a link to nothing",
      (other) => {
        fs.rmSync(path.join(root, "architecture"), { recursive: true });
        fs.symlinkSync(path.join(other, "gone"), path.join(root, "architecture"));
      },
    ],
    [".dp/ becomes a link to another folder", (other) => fs.symlinkSync(other, path.join(root, ".dp"))],
    [
      ".dp/index/ becomes a link to another folder",
      (other) => {
        fs.mkdirSync(path.join(root, ".dp"));
        fs.symlinkSync(other, path.join(root, ".dp", "index"));
      },
    ],
  ];
  it.each(changes)("nothing when, while the index is written down, %s", async (_what, change) => {
    const other = tmpDir();
    let is: unknown;
    fake.meanwhile = () => {
      change(other);
      is = [everything(root), everything(other)];
    };
    const { store, docs, found } = await searched(FILES, { save: true });
    expect(is).toBeDefined();
    expect([everything(root), everything(other)]).toEqual(is);
    expect(found).toHaveLength(3); // the search itself goes on
    // It is not taken for stored: once the project is as it was, the next save writes it.
    fake.meanwhile = () => {};
    for (const name of ["architecture", ".dp"]) fs.rmSync(path.join(root, name), { recursive: true, force: true });
    fs.mkdirSync(path.join(root, "architecture"));
    store.save(new Set(docs.map((d) => d.key)));
    expect(fs.existsSync(stored())).toBe(true);
  });

  it("no index that is larger than what dP reads: the one that is there stays", async () => {
    await searched(FILES, { save: true });
    const was = everything(root);
    const more = { ...FILES, "d.ts": "const wombat = 1;\n" };
    fake.bytes = 256 * 1024 * 1024 + 1;
    const { store } = await searched(more, { save: true });
    expect(everything(root)).toEqual(was);
    // It is not taken for stored: the next save writes it.
    fake.bytes = 0;
    await searched(more, { store, save: true });
    expect((await searched(more)).made).toEqual([]);
  });
});

describe("in memory", () => {
  const MORE: Files = { "x/one.ts": "const wombat = zebra;\n", "x/two.ts": "const quokka = lion;\n" };

  it("a text that is added again counts once, and so does one that was stored", async () => {
    const { store } = await searched(FILES, { save: true });
    const was = store.bytes;
    const text = FILES["src/a.ts"]!;
    store.add(store.keyOf("src/a.ts", text), "src/a.ts", text, (t) => t);
    expect(store.bytes).toBe(was);
    const next = process2();
    next.load();
    expect(next.bytes).toBe(was);
    next.shrink(0);
    expect([next.bytes, next.words]).toEqual([0, []]);
  });

  it("what a search takes is its entries and each of their words once: all of it is the store", async () => {
    const { store, docs } = await searched({ ...FILES, ...MORE });
    const seen = new Uint8Array(store.words.length);
    const first = docs.reduce((n, d) => n + store.cost(d.entry, seen), 0);
    expect(first).toBe(store.bytes);
    // Once more: the words are counted already.
    const again = docs.reduce((n, d) => n + store.cost(d.entry, seen), 0);
    expect(again).toBe(first - store.words.reduce((n, w) => n + 60 + 2 * w.length, 0));
  });

  it("every search makes the indexes keep to the limit, also one without a code folder", async () => {
    const text = (name: string, t: string): AttachedFile => ({ hash: name.repeat(8), name: `${name}.txt`, type: "text", size: t.length, read: () => Buffer.from(t) });
    const [a, b] = [text("a", "The wombat.\n"), text("b", "The quokka.\n")];
    const other = projectDir();
    const store = storeOf(place());
    const its = storeOf({ root: other, codeRoot: other });
    const source = { ...memoryCode({}), hasRoot: false };
    await findOnDisk(root, "wombat", { source, attached: [a, b] });
    expect(store.words).toEqual(expect.arrayContaining(["wombat", "quokka"]));
    // The limit cannot be reached in a test: each store says that it is that large.
    const size = vi.spyOn(WordStore.prototype, "bytes", "get").mockReturnValue(300 * 1024 * 1024);
    const shrink = vi.spyOn(store, "shrink");
    await findOnDisk(root, "wombat", { source, attached: [a] });
    size.mockRestore();
    expect(storeOf({ root: other, codeRoot: other })).not.toBe(its);
    expect([storeOf(place()) === store, shrink.mock.calls]).toEqual([true, [[256 * 1024 * 1024]]]);
  });

  /** The index of twenty files, of which the first three were used last. */
  async function used() {
    const files: Files = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${10 + i}.ts`, `const word${i}a = other${i}b;\n`]));
    const last = Object.fromEntries(Object.entries(files).slice(0, 3));
    const { store } = await searched(files, { store: storeOf(place()) });
    await searched(last, { store });
    /** The files whose entries it has. */
    const has = (): string[] => Object.keys(files).filter((f) => store.get(store.keyOf(f, files[f]!), f, files[f]!));
    return { store, files, last: Object.keys(last), has };
  }

  it("of one index what was used longest ago goes first, no more of it than has to", async () => {
    const { store, files, last, has } = await used();
    const all = store.bytes;
    trimMemory(store, all);
    expect(store.bytes).toBe(all);
    trimMemory(store, all / 2);
    expect(store.bytes).toBeLessThanOrEqual(all / 2);
    expect(store.bytes).toBeGreaterThan(all * 0.4);
    const kept = has();
    expect(kept.slice(0, 3)).toEqual(last);
    expect(kept.slice(3)).toEqual(Object.keys(files).slice(-(kept.length - 3))); // and of the others the last ones
    expect(store.words.filter((w) => w.startsWith("word"))).toHaveLength(kept.length); // no word without a file
  });

  it("half of the limit is its own, however much the indexes take that other searches are using; one in use keeps all", async () => {
    const { store } = await used();
    const at = tmpDir();
    const busy = storeOf({ root: at, codeRoot: at });
    await searched(MORE, { store: busy });
    const [all, its] = [store.bytes, busy.bytes];
    const size = vi.spyOn(busy, "bytes", "get").mockReturnValue(10 * all);
    busy.users = 1;
    store.users = 1;
    trimMemory(store, all);
    expect(store.bytes).toBe(all);
    store.users = 0;
    trimMemory(store, all);
    expect(store.bytes).toBeLessThanOrEqual(all / 2);
    expect(store.bytes).toBeGreaterThan(all * 0.4);
    size.mockRestore();
    expect([storeOf({ root: at, codeRoot: at }) === busy, busy.bytes]).toEqual([true, its]);
    busy.users = 0;
    dropIndexOf(at);
  });

  it("room for more is made by dropping the indexes that no search uses", async () => {
    write(root, FILES);
    const other = projectDir();
    const [store, its] = [storeOf(place()), storeOf({ root: other, codeRoot: other })];
    vi.spyOn(WordStore.prototype, "bytes", "get").mockImplementation(function (this: WordStore) {
      return (this === store || this === its ? 300 : 0) * 1024 * 1024;
    });
    // While a search uses the other one nothing can be made for this one.
    its.users++;
    const search = () => findOnDisk(root, "zebra", { source: memoryCode(FILES), gate: () => openGate() });
    expect(await search()).toEqual({ files: [], cut: "Searched 0 of 3 files: other searches are using the memory for it. Search again in a moment." });
    expect(storeOf({ root: other, codeRoot: other })).toBe(its);
    its.users--;
    expect(await search()).toMatchObject({ files: [{}, {}], cut: null });
    expect(storeOf({ root: other, codeRoot: other })).not.toBe(its);
  });

  it("a search that was stopped, and one that failed, keep to the limit too, and leave an index that is within it as it was", async () => {
    write(root, FILES);
    const gone = new AbortController();
    const ends: [string, () => void, AbortSignal | undefined][] = [
      ["stopped", () => gone.abort(), gone.signal],
      [
        "failed",
        () => {
          throw new Error("broken");
        },
        undefined,
      ],
    ];
    for (const [what, end, signal] of ends) {
      const other = projectDir();
      const [store, its] = [storeOf(place()), storeOf({ root: other, codeRoot: other })];
      await findOnDisk(root, "zebra", { source: memoryCode({ ...FILES, ...MORE }), gate: () => openGate() });
      expect(store.words, what).toEqual(expect.arrayContaining(["zebra", "wombat"]));
      // Together more than they may keep, and not so much that nothing more is made.
      const size = vi.spyOn(WordStore.prototype, "bytes", "get").mockImplementation(function (this: WordStore) {
        return (this === store ? 300 : this === its ? 100 : 0) * 1024 * 1024;
      });
      // It reads the first file, which is there already, and ends at the next one, which is new.
      const gate = openGate({ mask: (_p, t) => (end(), t) });
      const search = findOnDisk(root, "zebra", {
        source: memoryCode({ "src/a.ts": FILES["src/a.ts"]!, "src/new.ts": "const walrus = 1;\n", "src/next.ts": "const okapi = 1;\n" }),
        gate: () => gate,
        signal,
      });
      if (what === "failed") await expect(search).rejects.toThrow("broken");
      else expect(await search).toEqual(NO_FILES);
      size.mockRestore();
      expect(storeOf({ root: other, codeRoot: other }), what).not.toBe(its);
      expect([storeOf(place()) === store, store.users, store.words.includes("zebra"), store.words.includes("wombat")], what).toEqual([true, 0, true, true]);
      dropIndexOf(root);
      dropIndexOf(other);
    }
  });

  it("what is let go changes no ranking of what is kept, and is read again when it is asked for", async () => {
    const want = (await searched(FILES)).found;
    const { store } = await searched({ ...MORE, ...FILES }, { store: storeOf(place()) });
    await goThrough(store, memoryCode(FILES));
    const alone = (await searched(FILES)).store.bytes;
    expect(store.bytes).toBeGreaterThan(alone);
    trimMemory(store, alone);
    expect(store.bytes).toBe(alone);
    expect(store.words).not.toContain("wombat");
    const next = await searched(FILES, { store });
    expect([next.made, next.found]).toEqual([[], want]);
    expect((await searched({ ...MORE, ...FILES }, { store })).made).toEqual(Object.keys(MORE));
  });

  it("nothing is let go within the limit", async () => {
    const { store } = await searched({ ...MORE, ...FILES }, { store: storeOf(place()) });
    trimMemory(store);
    expect((await searched({ ...MORE, ...FILES }, { store })).made).toEqual([]);
  });

  it("the stores of other projects go first, the one used longest ago before others, and one in use stays", async () => {
    const [a, b, c, d] = [0, 1, 2, 3].map(() => {
      const at = tmpDir();
      return { root: at, codeRoot: at };
    });
    const made = [a!, b!, c!, d!].map(storeOf);
    for (const s of made) await searched(FILES, { store: s });
    expect(storeOf(a!)).toBe(made[0]); // a is now used later than b and c
    made[1]!.users = 1;
    const each = made[3]!.bytes;
    trimMemory(made[3]!, each * 3 + 10);
    expect([storeOf(a!) === made[0], storeOf(b!) === made[1], storeOf(d!) === made[3], storeOf(c!) === made[2]]).toEqual([true, true, true, false]);
    expect((await searched(FILES, { store: made[3]! })).made).toEqual([]);
    made[1]!.users = 0;
    for (const p of [a!, b!, c!, d!]) dropIndexOf(p.root);
  });
});

describe("a project that is deleted", () => {
  beforeEach(() => write(root, FILES));

  it("while its files are read: the search ends with nothing, and its .dp/ does not come back", async () => {
    let asked = 0;
    const s = diskSearch(root, { save: true });
    const gate = () => {
      const g = s.gate() as CodeGate;
      return {
        ...g,
        mask: (p: string, t: string) => {
          if (++asked === 2) {
            dropIndexOf(root);
            fs.rmSync(root, { recursive: true });
          }
          return g.mask(p, t);
        },
      };
    };
    expect(await findOnDisk(root, "zebra", { save: true, gate })).toEqual(NO_FILES);
    expect(asked).toBe(2);
    await new Promise((r) => setTimeout(r, 20));
    expect(fs.existsSync(root)).toBe(false);
  });

  it("while a search waits for its turn: that one ends too", async () => {
    const other = projectDir();
    write(other, FILES);
    const all = [findOnDisk(other, "zebra", { save: true }), findOnDisk(root, "zebra", { save: true })];
    dropIndexOf(root);
    const [first, second] = await Promise.all(all);
    expect(pathsIn(first!).sort()).toEqual(["docs/c.md", "src/a.ts"]);
    expect(second).toEqual(NO_FILES);
    expect(fs.existsSync(folder())).toBe(false);
  });

  it("a project whose folder only starts with the same letters keeps its index, and a new one in the place starts anew", async () => {
    const [shop, shop2] = [path.join(root, "shop"), path.join(root, "shop2")];
    for (const at of [shop, shop2]) write(at, { ...FILES, "architecture/workspace.json": "{}" });
    const place2 = { root: shop2, codeRoot: shop2 };
    const [one, two] = [storeOf({ root: shop, codeRoot: shop }), storeOf(place2)];
    dropIndexOf(shop);
    expect(storeOf(place2)).toBe(two);
    expect(storeOf({ root: shop, codeRoot: shop })).not.toBe(one);
    expect(pathsIn(await findOnDisk(shop, "zebra", { save: true })).sort()).toEqual(["docs/c.md", "src/a.ts"]);
    expect(fs.existsSync(path.join(shop, INDEX_FOLDER, INDEX_FILE))).toBe(true);
  });
});
