/** Building digests (COD-13): the same code gives the same bytes, what dp may not open never gets in, and a build that is stopped writes nothing. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Project } from "../../src/core/project.js";
import { buildDigests, DigestsBusy, mapText, partLines, partMarkdown } from "../../src/import/digests.js";
import { writeIntake } from "../../src/import/intake.js";
import * as words from "../../src/shared/digestWords.js";
import { build, built, CODE, DAY, digestsDir, gitInit, holds, PARTS, SECRET, shop, write, type Files } from "./digestFixture.js";
import { tmpDir } from "./helpers.js";

afterEach(() => vi.restoreAllMocks());

/** All that can be read of the digests of a project: its files and the texts made from them. */
async function told(project: Awaited<ReturnType<typeof built>>): Promise<string> {
  return JSON.stringify([holds(digestsDir(project.root)), PARTS.map((id) => [partMarkdown(project, id), partLines(project, id, 100_000)]), await mapText(project)]);
}

describe("the same code gives the same bytes", () => {
  it("in two copies of a project, and in whatever order the folder is listed", async () => {
    const one = shop();
    const copy = tmpDir();
    fs.cpSync(one.root, copy, { recursive: true });
    await build(one);
    const two = new Project(copy);
    const list = DiskCode.prototype.files;
    const reversed = vi.spyOn(DiskCode.prototype, "files").mockImplementation(function (this: DiskCode, o) {
      return list.call(this, o).reverse();
    });
    await build(two);
    expect(reversed).toHaveBeenCalled();
    expect(Object.keys(holds(digestsDir(copy)))).toHaveLength(2 * PARTS.length + 1);
    expect(holds(digestsDir(copy))).toEqual(holds(digestsDir(one.root)));
  });

  it("and a second build on another day changes no byte and no time", async () => {
    const project = await built();
    const before = [holds(digestsDir(project.root), true), holds(path.join(project.root, ".dp"), true)];
    const again = await build(project, { today: "2027-03-05" });
    expect(again).toMatchObject({ built: [], unchanged: [...PARTS], refused: [], notes: [] });
    expect([holds(digestsDir(project.root), true), holds(path.join(project.root, ".dp"), true)]).toEqual(before);
  });
});

describe("what never gets into a digest", () => {
  /** The orders import a file that only `with` has: without it, and with it closed, everything has to be the same. */
  const importing = (from: string, to: string, over: Files = {}): Files => ({ ...CODE, [from]: `import { zzvaultName } from "${to}";\n${CODE[from]}`, ...over });
  const VAULT = 'export function zzvaultName() {\n  return "zzvaultText";\n}\n';

  const cases: [string, { file: string; from?: string; to?: string; paths?: Record<string, string[]>; close?: (root: string) => void }][] = [
    ["must not be opened", { file: "src/api/billing/zzvault.ts", close: (r) => void writeIntake(r, { mustNotOpen: ["src/api/billing/zzvault.ts"] }) }],
    ["is left out of the scope", { file: "src/api/billing/zzvault.ts", close: (r) => void writeIntake(r, { scope: { exclude: ["src/api/billing/zzvault.ts"] } }) }],
    ["git ignores", { file: "src/api/billing/zzvault.ts", close: (r) => gitInit(r, "zzvault.ts\n") }],
    ["is a dot file", { file: "src/api/billing/.zzvault.ts", to: "../billing/.zzvault.js" }],
    ["lies in architecture/", { file: "architecture/zzvault.ts", to: "../../../architecture/zzvault.js", paths: { web: ["."] } }],
    ["lies in .dp/", { file: ".dp/zzvault.ts", to: "../../../.dp/zzvault.js", paths: { web: ["."] } }],
  ];

  it.each(cases)("neither the name nor the text of a file that %s", async (_why, c) => {
    const from = "src/api/orders/place.ts";
    const files = importing(from, c.to ?? "../billing/zzvault.js");
    const of = async (more: Files): Promise<string> => {
      const project = shop({ files: { ...files, ...more }, ...(c.paths ? { paths: c.paths } : {}) });
      c.close?.(project.root);
      await build(project);
      return told(project);
    };
    const without = await of({});
    expect(without).toContain("placeOrder");
    expect(await of({ [c.file]: VAULT })).toBe(without);
  });

  it("and the same file is there when nothing closes it", async () => {
    const project = await built({ files: importing("src/api/orders/place.ts", "../billing/zzvault.js", { "src/api/billing/zzvault.ts": VAULT }) });
    expect(await told(project)).toContain("zzvaultName");
  });

  it("not a secret, and its value changes no hash", async () => {
    const project = await built();
    const before = holds(digestsDir(project.root));
    expect(await told(project)).not.toContain(SECRET);
    write(project.root, { "src/api/billing/keys.ts": CODE["src/api/billing/keys.ts"]!.replace(SECRET, "An0therS3cretPw?") });
    expect((await build(project)).built).toEqual([]);
    expect(holds(digestsDir(project.root))).toEqual(before);
  });
});

describe("a build that is stopped writes nothing", () => {
  type Stop = { why: string; words: string; options: (project: Awaited<ReturnType<typeof built>>) => Parameters<typeof build>[1] };
  const stops: Stop[] = [
    {
      why: "the one who asked may not build any more",
      words: "not yours",
      options: () => ({
        again: () => {
          throw new Error("not yours");
        },
      }),
    },
    { why: "nobody waits for it", words: words.NOBODY_WAITS, options: () => ({ signal: AbortSignal.abort() }) },
    { why: "what may be opened changed meanwhile", words: words.CLOSED_MEANWHILE, options: (p) => ({ again: () => void writeIntake(p.root, { mustNotOpen: ["src/web/**"] }) }) },
    { why: "the model is gone", words: words.MODEL_GONE, options: (p) => ({ again: () => fs.rmSync(p.wsPath) }) },
    { why: "the code folder is gone", words: "code folder", options: (p) => ({ again: () => fs.rmSync(p.codeRoot!, { recursive: true }) }) },
  ];

  it.each(stops)("when $why", async (stop) => {
    const project = await built({ apart: true });
    write(project.codeRoot!, { "src/web/app.ts": "export function other() {}\n" });
    const state = (): unknown => [holds(digestsDir(project.root), true), holds(path.join(project.root, ".dp"), true)];
    const before = state();
    await expect(build(project, stop.options(project))).rejects.toThrow(stop.words);
    expect(state()).toEqual(before);
  });

  it("and no folder is made for one that never had a digest", async () => {
    const project = shop();
    await expect(build(project, { signal: AbortSignal.abort() })).rejects.toThrow(words.NOBODY_WAITS);
    expect(fs.existsSync(path.join(project.root, "architecture", "import"))).toBe(false);
  });

  it("refuses a second build while one runs, and is free again after a build that failed", async () => {
    const project = shop();
    const first = buildDigests(project, { today: DAY });
    await expect(buildDigests(shop(), { today: DAY })).rejects.toBeInstanceOf(DigestsBusy);
    expect((await first).built).toEqual([...PARTS]);
    await expect(build(project, { signal: AbortSignal.abort() })).rejects.toThrow(words.NOBODY_WAITS);
    expect((await build(project)).unchanged).toEqual([...PARTS]);
  });
});
