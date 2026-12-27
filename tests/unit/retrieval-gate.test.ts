/** Which files a search may find and what it may show (Wave 14b): what BMO's gate closes is never found, counted or stored, a file closed or changed after it was indexed neither, a secret is neither in the index nor findable, and what is shown is the file as it is now, masked. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dropIndexOf, INDEX_FILE, INDEX_FOLDER } from "../../src/assistant/retrieval/store.js";
import type { CodeGate } from "../../src/core/codeFiles.js";
import { writeState } from "../../src/import/analysis.js";
import { intakePath, writeIntake } from "../../src/import/intake.js";
import { MASK } from "../../src/shared/secretFields.js";
import type { FindFiles } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { diskSearch, findOnDisk, goThrough, memoryCode, newStore, openGate, pathsIn, projectDir, write, type Files } from "./retrievalFixture.js";

const PASSWORD = "Sup3rS3cretPw!";
const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

/** Every file says "zebra" and a word of its own, so a search shows what is let through. */
const OPEN: Files = {
  "src/app.ts": "export const zebra = 1;\n",
  "docs/guide.md": "# Guide\n\nCall the zebra first.\n",
};
const CLOSED: Files = {
  ".env": "zebra=1 wombat\n",
  ".hidden/a.ts": "zebra wombat\n",
  "src/.local.ts": "zebra wombat\n",
  "private/plan.ts": "zebra wombat\n", // the intake's must-not-open list
  "src/vendor/lib.ts": "zebra wombat\n", // the intake's scope.exclude
  "legacy/old.ts": "zebra wombat\n", // the import ignore list
  "keys/server.pem": "zebra wombat\n", // denied by name
  "config/credentials.json": '{"zebra": "wombat"}\n',
  "src/my-secret-notes.txt": "zebra wombat\n",
  "deploy/prod.env": "zebra=wombat\n",
  "node_modules/pkg/index.js": "zebra wombat\n",
  "architecture/workspace.json": '{"zebra": "wombat"}\n', // the project's own folders
  "architecture/decisions/0001-x.md": "zebra wombat\n",
  "architecture/import/handoff/prompt.md": "zebra wombat\n",
  ".dp/bmo.json": '{"zebra": "wombat"}\n',
  ".dp/bmo/runs/a.json": '{"zebra": "wombat"}\n',
};
const LINKS: Record<string, string> = {
  "env-link.ts": ".env",
  "pem-link.ts": "keys/server.pem",
  "private-link.ts": "private/plan.ts",
  "model-link": "architecture",
  "notes.md": "architecture/decisions/0001-x.md",
};

let root: string;
beforeEach(() => {
  root = projectDir();
});
afterEach(() => dropIndexOf(root));

function project(more: Files = {}): void {
  write(root, { ...OPEN, ...CLOSED, ...more });
  const outside = tmpDir();
  write(outside, { "leak.ts": "zebra wombat\n" });
  for (const [link, to] of Object.entries(LINKS)) fs.symlinkSync(path.join(root, to), path.join(root, link));
  fs.symlinkSync(path.join(outside, "leak.ts"), path.join(root, "out-file.ts"));
  fs.symlinkSync(outside, path.join(root, "out-dir"));
  writeIntake(root, { mustNotOpen: ["private/**"], scope: { exclude: ["src/vendor/**"] } });
  writeState(root, { ignore: ["legacy/**"], levels: { c1: false, c2: false, c3: false, c4: false } });
}
const find = (q: string, more: Parameters<typeof findOnDisk>[2] = {}): Promise<FindFiles> => findOnDisk(root, q, { save: true, ...more });
const index = (): string => fs.readFileSync(path.join(root, INDEX_FOLDER, INDEX_FILE), "utf-8");
/** The next search starts as a new process does. */
const restart = (): void => dropIndexOf(root);
/** The gate of a search, with `later` in its place from the second time on: once the pieces are ranked, before the files are read again. */
function gateThen(later: (g: CodeGate) => CodeGate | { problem: string }, meanwhile: () => void = () => {}): () => CodeGate | { problem: string } {
  const { gate } = diskSearch(root);
  let asked = 0;
  return () => {
    if (++asked === 1) return gate();
    meanwhile();
    return later(gate() as CodeGate);
  };
}

describe("what the gate closes", () => {
  it("is not found by its words or its name, not counted and not stored: dot files, closed, ignored and denied files, the project's own folders, and links to them", async () => {
    project();
    const r = await find("zebra");
    expect(pathsIn(r).sort()).toEqual(Object.keys(OPEN).sort());
    expect(r.cut).toBeNull();
    for (const q of ["wombat", "server pem", "credentials", "legacy old", "secret notes", "prod env", "workspace", "handoff prompt", "leak"]) expect(pathsIn(await find(q)), q).toEqual([]);
    expect(index()).not.toContain("wombat");
    // A cut search counts only what may be opened.
    dropIndexOf(root);
    fs.rmSync(path.join(root, INDEX_FOLDER), { recursive: true });
    expect((await find("zebra", { budgetMs: 0, save: false })).cut).toMatch(/^Searched 0 of 2 files /);
  });

  it("after a file was indexed: it is not found any more, in this process or the next, and its words go from the index", async () => {
    write(root, { ...OPEN, "private/plan.ts": "const wombat = zebra;\n" });
    expect(pathsIn(await find("wombat"))).toEqual(["private/plan.ts"]);
    expect(index()).toContain("wombat");
    writeIntake(root, { mustNotOpen: ["private/**"] });
    // Someone looks, without storing: the index on disk still has its words, and none of them is shown.
    expect(pathsIn(await find("wombat", { save: false }))).toEqual([]);
    restart();
    expect(pathsIn(await find("wombat zebra", { save: false })).sort()).toEqual(Object.keys(OPEN).sort());
    expect(index()).toContain("wombat");
    await find("guide");
    expect(index()).not.toContain("wombat");
  });

  it("while the files before it are being read: it is not opened", async () => {
    // More than the 4 MB that are read in one go, so the last files wait.
    const text = "const zebra = another + word;\n".repeat(7_000);
    const files = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`src/f${String(i).padStart(2, "0")}.ts`, `// ${i}\n${text}`]));
    const code = memoryCode(files);
    const opened: string[] = [];
    const source = { ...code, read: (rel: string) => (opened.push(rel), code.read(rel)) };
    const closed = new Set<string>();
    const gate = openGate({
      allows: (p) => !closed.has(p),
      mask: (_, t) => {
        closed.add("src/f23.ts");
        return t;
      },
    });
    const { docs } = await goThrough(newStore(), source, gate);
    expect(docs.map((d) => d.id)).toEqual(Object.keys(files).slice(0, -1));
    expect(opened).not.toContain("src/f23.ts");
  });

  it("between the ranking and the look at the file: that file is left out, the others are shown", async () => {
    write(root, OPEN);
    expect(pathsIn(await find("zebra"))).toHaveLength(2);
    const closing = gateThen((g) => ({ ...g, allows: (p) => p !== "src/app.ts" && g.allows(p) }));
    expect(pathsIn(await find("zebra", { gate: closing }))).toEqual(["docs/guide.md"]);
    expect(pathsIn(await find("zebra", { gate: gateThen(() => ({ problem: "no" })) }))).toEqual([]);
    const noMask = gateThen((g) => ({ ...g, mask: (p, t) => (p === "src/app.ts" ? null : g.mask(p, t)) }));
    expect(pathsIn(await find("zebra", { gate: noMask }))).toEqual(["docs/guide.md"]);
  });

  it("a gate that cannot tell what is closed: no file is searched, the reason is said, and nothing is stored", async () => {
    project();
    fs.writeFileSync(intakePath(root), "{ not json");
    const r = await find("zebra");
    expect([r.files, r.cut]).toEqual([[], null]);
    expect(r.problem).toMatch(/^The code was not searched: the import intake or ignore list has problems/);
    expect(fs.existsSync(path.join(root, INDEX_FOLDER))).toBe(false);
  });
});

describe("secrets", () => {
  const FILE = `export const zebra = 2;\nconst dbPassword = "${PASSWORD}";\nconst t = 1; const token = "${TOKEN}"; zebra();\n`;

  it("are neither in the stored index nor findable, whole or in part", async () => {
    write(root, { "src/config.ts": FILE, "docs/setup.md": `# Setup\n\npassword: ${PASSWORD}\n\nUse ${TOKEN} for zebra.\n` });
    expect(pathsIn(await find("zebra")).sort()).toEqual(["docs/setup.md", "src/config.ts"]);
    expect(index()).not.toMatch(/sup3r|s3cret|abcdefghijkl|0123456789/i);
    expect(index()).toContain("dbpassword");
    for (const q of [PASSWORD, "Sup3rS3cretPw", "sup3rs3cretpw", "s3cretpw", TOKEN, TOKEN.slice(4), "abcdefghijklmnopqrstuvwxyz0123456789"]) expect(pathsIn(await find(q)), q).toEqual([]);
  });

  it("are masked in the line that is shown", async () => {
    write(root, { "src/config.ts": FILE });
    const [byName] = (await find("dbPassword")).files;
    expect(byName).toMatchObject({ line: 2, text: expect.stringContaining(MASK) });
    const [byToken] = (await find("token zebra")).files;
    expect(byToken).toMatchObject({ line: 3, text: expect.stringContaining(MASK) });
    expect(JSON.stringify([byName, byToken])).not.toMatch(/Sup3r|ghp_/);
  });
});

describe("what is shown is the file as it is now", () => {
  const fn = (name: string, word: string): string =>
    `function ${name}() {\n${Array.from({ length: 12 }, (_, i) => `  use(step${i}, value${i}, more${i}, rest${i});\n`).join("")}  return ${word};\n}\n`;

  it("the piece, its title, and the line with most of the words", async () => {
    write(root, { "src/a.ts": `${fn("first", "lion")}\n${fn("second", "zebraLion")}` });
    const r = await find("zebra lion");
    expect(r.files[0]).toEqual({
      kind: "code",
      path: "src/a.ts",
      name: "src/a.ts",
      from: 17,
      to: 31,
      title: "second",
      line: 30,
      text: "return zebraLion;",
      words: ["zebra", "lion"],
    });
    write(root, { "docs/a.md": "# Zebra lines\n\nAbout it.\n" });
    expect((await find("zebra lines")).files.find((f) => f.path === "docs/a.md")).toMatchObject({
      kind: "doc",
      title: "Zebra lines",
      from: 1,
      line: 1,
      text: "# Zebra lines",
      words: ["zebra", "lines"],
    });
  });

  it("a later piece of a long function is found by the function's name, which does not stand in it", async () => {
    const root = projectDir();
    write(root, { "src/a.ts": `export function retryScoring() {\n${Array.from({ length: 70 }, (_, i) => `  use(value${i});\n`).join("")}}\n` });
    const { files } = await findOnDisk(root, "retry scoring");
    expect(files.map((f) => [f.line, f.title])).toEqual([
      [1, "retryScoring"],
      [41, "retryScoring"],
    ]);
  });

  it("a file found by its path alone shows its first line that says something", async () => {
    write(root, { "src/zebra/a.ts": "\n\nconst lion = 1;\n" });
    expect((await find("zebra")).files).toEqual([expect.objectContaining({ path: "src/zebra/a.ts", line: 3, text: "const lion = 1;", words: ["zebra"] })]);
  });

  it("a long line is cut", async () => {
    write(root, { "a.md": `zebra ${"lion ".repeat(200)}\n` });
    const { text } = (await find("zebra")).files[0]!;
    expect(text.length).toBeLessThanOrEqual(200);
    expect(text).toMatch(/^zebra lion .*…$/);
  });

  it("changed since the last search, in this process or by the time of the next: the new lines are found and shown", async () => {
    write(root, { "src/a.ts": "const zebra = 1;\n" });
    expect((await find("zebra")).files[0]).toMatchObject({ line: 1, text: "const zebra = 1;" });
    write(root, { "src/a.ts": "// moved\n\nconst zebra = 2;\n" });
    expect((await find("zebra")).files[0]).toMatchObject({ line: 3, text: "const zebra = 2;" });
    restart();
    write(root, { "src/a.ts": "const lion = 3;\n" });
    expect((await find("zebra")).files).toEqual([]);
    expect((await find("lion")).files[0]).toMatchObject({ line: 1, text: "const lion = 3;" });
  });

  it("changed between the ranking and the look at it: the new text is cut again and shown, masked, or left out when the words are gone", async () => {
    const was = `${fn("first", "lion")}\n${fn("second", "zebra")}`;
    const next = async (text: string | null): Promise<FindFiles> => {
      write(root, { "src/a.ts": was });
      const changing = gateThen(
        (g) => g,
        () => (text === null ? fs.rmSync(path.join(root, "src/a.ts")) : write(root, { "src/a.ts": text })),
      );
      return find("zebra", { gate: changing });
    };
    expect((await next(was)).files[0]).toMatchObject({ line: 30, title: "second" });
    const moved = (await next(`// one\n// two\n\n${fn("third", "zebra")}\n${fn("fourth", "lion")}`)).files;
    expect(moved).toEqual([expect.objectContaining({ line: 17, title: "third", text: "return zebra;" })]);
    const secret = (await next(`const zebraPassword = "${PASSWORD}";\n`)).files;
    expect(secret).toEqual([expect.objectContaining({ line: 1, text: expect.stringContaining(MASK) })]);
    expect((await next(fn("other", "lion"))).files).toEqual([]);
    expect((await next("")).files).toEqual([]);
    expect((await next(null)).files).toEqual([]);
  });

  it("two pieces of a file at most, ten in all, and never the same one twice", async () => {
    write(root, Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`src/f${String(i).padStart(2, "0")}.ts`, [1, 2, 3].map((n) => fn(`f${n}`, "zebra")).join("\n")])));
    const r = await find("zebra");
    expect(r.files.map((f) => `${f.path}:${f.from}`)).toEqual([0, 1, 2, 3, 4].flatMap((i) => [`src/f0${i}.ts:1`, `src/f0${i}.ts:17`]));
    expect(r.cut).toBeNull();
  });
});
