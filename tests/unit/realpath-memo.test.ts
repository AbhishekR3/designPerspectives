/** Real paths kept for one search or key-code check (withRealpathMemo): asked once per path and gone after the call, reads resolved again, and the listings' skip test (a hidden folder is not walked). */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodePlan, DiskCode, filesOf, GitCode, inFolders, OverlayCode, type CodeEntry, type CodeGate, type CodeSource } from "../../src/core/codeFiles.js";
import { searchCode } from "../../src/core/codeSearch.js";
import { hideFolders } from "../../src/core/codeView.js";
import { realFresh, realLoose, withRealpathMemo } from "../../src/core/util.js";
import { tmpDir } from "./helpers.js";

describe("realFresh: a link whose target is not there", () => {
  it("is followed to where it points, through a chain of links and into a missing folder; a loop ends", () => {
    const dir = fs.realpathSync(tmpDir());
    fs.symlinkSync(path.join("missing", "file.ts"), path.join(dir, "a"));
    fs.symlinkSync(path.join(dir, "a"), path.join(dir, "b"));
    fs.symlinkSync("c2", path.join(dir, "c1"));
    fs.symlinkSync("c1", path.join(dir, "c2"));
    expect(realFresh(path.join(dir, "a"))).toBe(path.join(dir, "missing", "file.ts"));
    expect(realFresh(path.join(dir, "b"))).toBe(path.join(dir, "missing", "file.ts"));
    expect(realFresh(path.join(dir, "b", "x.ts"))).toBe(path.join(dir, "missing", "file.ts", "x.ts"));
    expect([path.join(dir, "c1"), path.join(dir, "c2")]).toContain(realFresh(path.join(dir, "c1")));
    // A path that is simply not there is kept as given; once the target is made, the real path is the same.
    expect(realFresh(path.join(dir, "nothing", "here.ts"))).toBe(path.join(dir, "nothing", "here.ts"));
    fs.mkdirSync(path.join(dir, "missing"));
    fs.writeFileSync(path.join(dir, "missing", "file.ts"), "x\n");
    expect(realFresh(path.join(dir, "b"))).toBe(path.join(dir, "missing", "file.ts"));
  });
});

const OPEN: CodeGate = { allows: () => true, closed: () => null, mask: (_rel, text) => text };

function folder(files: Record<string, string>, dir = tmpDir()): string {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

/** Counts the real-path questions asked of the operating system. */
function countRealpaths(): { calls: () => number } {
  const spy = vi.spyOn(fs.realpathSync, "native");
  return { calls: () => spy.mock.calls.length };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("withRealpathMemo", () => {
  it("asks the disk once per path inside the call, and keeps nothing after it", () => {
    const dir = folder({ "a/b.ts": "x\n" });
    const file = path.join(dir, "a", "b.ts");
    const n = countRealpaths();
    realLoose(file);
    realLoose(file);
    expect(n.calls()).toBe(2);
    const inside = withRealpathMemo(() => [realLoose(file), realLoose(file), realLoose(`${dir}/a/../a/b.ts`)]);
    expect(n.calls()).toBe(3);
    expect(new Set(inside).size).toBe(1);
    realLoose(file);
    expect(n.calls()).toBe(4);
  });

  it("a call inside another shares its answers; realFresh always asks the disk", () => {
    const dir = folder({ "a.ts": "x\n" });
    const file = path.join(dir, "a.ts");
    const n = countRealpaths();
    withRealpathMemo(() => {
      realLoose(file);
      withRealpathMemo(() => realLoose(file));
      expect(n.calls()).toBe(1);
      realFresh(file);
      realFresh(file);
      expect(n.calls()).toBe(3);
    });
  });

  it("refuses a function that returns a promise, and keeps nothing after it", () => {
    const dir = folder({ "a.ts": "x\n" });
    expect(() => withRealpathMemo(() => Promise.resolve(1))).toThrow(/not a promise/);
    const n = countRealpaths();
    realLoose(path.join(dir, "a.ts"));
    realLoose(path.join(dir, "a.ts"));
    expect(n.calls()).toBe(2);
  });

  it("a file is read through its path resolved again: a folder swapped for a link while dp checked it opens nothing hidden", () => {
    const dir = folder({ "src/a.ts": "fine\n", ".private/a.ts": "SECRET\n" });
    const code = new DiskCode(dir);
    withRealpathMemo(() => {
      expect(code.resolved("src/a.ts")).toBe("src/a.ts");
      fs.renameSync(path.join(dir, "src"), path.join(dir, "src-old"));
      fs.symlinkSync(".private", path.join(dir, "src"));
      // A check may use the answer kept (the path was fine when it was asked)...
      expect(code.resolved("src/a.ts")).toBe("src/a.ts");
      // ...but the bytes are read through the path as it is now, which is hidden.
      expect(code.read("src/a.ts")).toBeNull();
      expect([...code.readMany("src/a.ts".split(" "))]).toEqual([["src/a.ts", null]]);
      expect(code.list("src")).toEqual([]);
    });
    expect(code.resolved("src/a.ts")).toBeNull();
  });

  it("nothing is read through a path whose real path changed since the call checked it, even to a folder that may be read", () => {
    const dir = folder({ "src/a.ts": "fine\n", "other/a.ts": "OTHER\n" });
    const code = new DiskCode(dir);
    withRealpathMemo(() => {
      expect(code.kind("src/a.ts")).toBe("file");
      fs.renameSync(path.join(dir, "src"), path.join(dir, "src-old"));
      fs.symlinkSync("other", path.join(dir, "src"));
      // other/ is inside the code folder and not hidden, but the checks of this call were made on src/a.ts as it was.
      expect(code.read("src/a.ts")).toBeNull();
      expect([...code.readMany(["src/a.ts"])]).toEqual([["src/a.ts", null]]);
    });
    // A later call checks the link as it is now: a link inside the code folder reads.
    expect(code.read("src/a.ts")).toBe("OTHER\n");
  });

  it("a file read inside the call asks the disk for its real path once, and the answer serves the checks made after it", () => {
    const dir = folder({ "src/a.ts": "fine\n", "other/a.ts": "OTHER\n" });
    const code = new DiskCode(dir);
    withRealpathMemo(() => {
      code.kind("other"); // the code folder's own real path is kept from here on
      const n = countRealpaths();
      expect(code.read("src/a.ts")).toBe("fine\n");
      expect(n.calls()).toBe(1);
      expect(code.resolved("src/a.ts")).toBe("src/a.ts");
      expect(n.calls()).toBe(1);
      // A path swapped after its first read is still caught: the next read asks the disk again and compares.
      fs.renameSync(path.join(dir, "src"), path.join(dir, "src-old"));
      fs.symlinkSync("other", path.join(dir, "src"));
      expect(code.read("src/a.ts")).toBeNull();
    });
  });

  it("a search on disk through the own-folder test asks a few real paths a file, not one for every reader", () => {
    const files: Record<string, string> = { "architecture/notes.md": "parseOrder\n" };
    for (let i = 0; i < 60; i++) files[`src/m${i % 6}/f${i}.ts`] = i % 3 ? "x\n" : "parseOrder\n";
    const dir = folder(files);
    const disk = new DiskCode(dir);
    const code = hideFolders(disk, (rel) => {
      const real = disk.resolved(rel);
      return [rel, real].some((p) => p === "architecture" || (p ?? "").startsWith("architecture/"));
    });
    const gate: CodeGate = { ...OPEN, allows: (rel) => code.kind(rel) === "file" && code.resolved?.(rel) !== null };
    const n = countRealpaths();
    const r = searchCode(code, gate, "parseOrder");
    expect(r).toMatchObject({ searched: 60, total: 60, cut: null });
    expect(r.files.map((f) => f.path)).not.toContain("architecture/notes.md");
    // One for each listed path and folder, one for each read, and the root's: well under three a file.
    expect(n.calls()).toBeLessThan(3 * 60);
  });
});

describe("the listings' skip test", () => {
  const FILES = { "a/one.ts": "1\n", "a/two.ts": "2\n", "own/x.ts": "x\n", "own/deep/y.ts": "y\n", "z.ts": "z\n" };
  const hidden = (rel: string) => rel === "own" || rel.startsWith("own/");

  /** A source with no listing of its own (filesOf walks it through `list`), recording what it was asked to list. */
  function walked(inner: CodeSource): { source: CodeSource; listed: string[] } {
    const listed: string[] = [];
    const source: CodeSource = {
      hasRoot: true,
      label: "walked",
      kind: (rel) => inner.kind(rel),
      list: (rel): CodeEntry[] => {
        listed.push(rel);
        return inner.list(rel);
      },
      read: (rel) => inner.read(rel),
    };
    return { source, listed };
  }

  it("leaves a skipped folder out of every listing, unwalked, and counts only the files it gives towards max", () => {
    const dir = folder(FILES);
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "add", "-A"], { cwd: dir });
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "x"], { cwd: dir });
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf-8" }).trim();
    const disk = new DiskCode(dir);
    const plan = new CodePlan(tmpDir());
    plan.write("own/planned.ts", "p\n", null);
    plan.write("a/three.ts", "3\n", null);
    const want = ["a/one.ts", "a/two.ts", "z.ts"];
    expect(disk.files({ skip: hidden })).toEqual(want);
    expect(new GitCode(dir, "", sha, "HEAD").files({ skip: hidden })).toEqual(want);
    expect(new OverlayCode(disk, plan).files({ skip: hidden })).toEqual(["a/one.ts", "a/three.ts", "a/two.ts", "z.ts"]);
    const w = walked(disk);
    expect(filesOf(w.source, { skip: hidden })).toEqual(want);
    expect(w.listed.some(hidden)).toBe(false);
    for (const listing of [disk.files({ skip: hidden, max: 2 }), filesOf(walked(disk).source, { skip: hidden, max: 2 })]) expect(listing).toHaveLength(2);
    expect(disk.files({ skip: hidden, under: "own" })).toEqual([]);
  });

  it("a listing on disk asks for no real path of a file or folder that is no link, however many there are", () => {
    const files: Record<string, string> = { "own/x.ts": "x\n" };
    for (let i = 0; i < 60; i++) files[`src/m${i % 6}/f${i}.ts`] = "x\n";
    const dir = folder(files);
    fs.symlinkSync(path.join("..", "own"), path.join(dir, "src", "linked"));
    fs.symlinkSync(path.join("..", "own", "x.ts"), path.join(dir, "src", "linked.ts"));
    const disk = new DiskCode(dir);
    const code = hideFolders(disk, inFolders(disk, ["own"]));
    const n = countRealpaths();
    const got = code.files?.() ?? [];
    expect(got).toHaveLength(60);
    expect(got.every((f) => f.startsWith("src/m"))).toBe(true); // and neither link into the hidden folder is listed
    expect(n.calls()).toBeLessThan(15);
  });

  it("a hidden folder is left out where it is reached through a link: as the start, or below a linked folder", () => {
    const dir = folder({ "node_modules/project/own/x.ts": "x\n", "node_modules/project/src/a.ts": "a\n" });
    fs.symlinkSync(path.join("node_modules", "project"), path.join(dir, "linked"));
    const disk = new DiskCode(dir);
    const code = hideFolders(disk, inFolders(disk, ["node_modules/project/own"]));
    // The walk leaves node_modules/ out, so the project's files are met through the link only.
    expect(disk.files()).toEqual(["linked/own/x.ts", "linked/src/a.ts"]);
    expect(code.files?.()).toEqual(["linked/src/a.ts"]);
    expect(code.files?.({ under: "linked" })).toEqual(["linked/src/a.ts"]);
    expect(code.files?.({ under: "linked/own" })).toEqual([]);
  });

  it("hideFolders lists once, never asks about what is below a hidden folder, and still gives max shown files", () => {
    const dir = folder(FILES);
    const disk = new DiskCode(dir);
    let listings = 0;
    const counting: CodeSource = Object.assign(Object.create(disk) as CodeSource, {
      files: (o?: Parameters<NonNullable<CodeSource["files"]>>[0]) => {
        listings++;
        return disk.files(o);
      },
    });
    const asked: string[] = [];
    const shown = hideFolders(counting, (rel) => {
      asked.push(rel);
      return hidden(rel);
    });
    expect(shown.files?.()).toEqual(["a/one.ts", "a/two.ts", "z.ts"]);
    expect(asked).toContain("own");
    expect(asked.filter((r) => r.startsWith("own/"))).toEqual([]);
    listings = 0;
    expect(shown.files?.({ max: 2 })).toHaveLength(2);
    expect(listings).toBe(1);
  });
});
