/** Building digests (COD-13): the same code gives the same bytes, what dp may not open never gets in, and a build that is stopped writes nothing. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Project } from "../../src/core/project.js";
import { buildDigests, DigestShelf, DigestsBusy, mapText, partLines, partMarkdown } from "../../src/import/digests.js";
import { writeIntake } from "../../src/import/intake.js";
import { readEvidence, writeEvidence } from "../../src/import/scan.js";
import * as words from "../../src/shared/digestWords.js";
import { build, built, CODE, DAY, digestsDir, gitInit, holds, look, PARTS, scan, SECRET, shop, write, type Files } from "./digestFixture.js";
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

  it("and from a shelf that was made ready as from one that was not", async () => {
    const project = await built();
    const lines = (shelf: DigestShelf) => PARTS.map((id) => partLines(project, id, 100_000, shelf));
    const ready = new DigestShelf(project);
    await ready.ready([...PARTS, "nobody"]);
    expect(lines(ready)).toEqual(lines(new DigestShelf(project)));
    await expect(new DigestShelf(project).ready(PARTS, AbortSignal.abort())).rejects.toThrow(words.NOBODY_WAITS);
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

const scanned = (project: Project) => readEvidence(project.root)!.facts;

describe("files of types dp does not know", () => {
  const OWN = Object.fromEntries(["a.vue", "b.vue", "c.vue", "lib.DART", "rates.csv", "app.csproj", "Dockerfile", "note.x9\u00e9"].map((f) => [`src/api/orders/${f}`, "x\n"]));

  it("are counted apart from data and named by their endings, in the digest, the lines for BMO and the map", async () => {
    const project = await built({ files: { ...CODE, ...OWN } });
    const unknown = "5 files of types dp does not read (.vue, .dart and others)";
    expect(partMarkdown(project, "orders")).toContain(`\n- 2 code files (TypeScript); beside them 1 doc, 4 data files, 1 test or sample and ${unknown}\n`);
    expect(partLines(project, "orders")![0]!.text).toMatch(/ and 5 files of types dp does not read \(\.vue, \.dart and others\)$/);
    expect(partMarkdown(project, "api")).toContain(`\n- \`The orders\`: 2 code files and ${unknown} in \`src/api/orders\`, `);
    const map = (await mapText(project))!;
    expect(map).toContain(`    - \`The orders\`: 2 code files and ${unknown} in `);
    expect(map).toContain(`| \`src/api\` | 6 | 11, of them ${unknown} |`);
    expect(map).toContain("| `src/web` | 1 | 0 |");
  });

  it("make a digest out of date by their number, and not by what is in them", async () => {
    const project = await built({ files: { ...CODE, ...OWN } });
    write(project.root, { "src/api/orders/a.vue": "another text\n" });
    expect((await look(project)).states.orders).toBe("current");
    fs.renameSync(path.join(project.root, "src/api/orders/a.vue"), path.join(project.root, "src/api/orders/a.svelte"));
    expect((await look(project)).rows.orders).toMatchObject({ state: "changed", why: "The number of other files beside its code changed: docs, data, tests, or types dp does not read." });
  });
});

describe("what the code scan found", () => {
  const service = (name: string): string => `services:\n  ${name}:\n    image: redis\n`;
  const file: Files = { "src/web/docker-compose.override.yml": service("zzhidden") };
  const folder: Files = { "src/web/zzhidden/a.ts": "export const a = 1;\n", "src/web/zzhidden/b.ts": "export const b = 2;\n" };

  it.each([
    ["a file that git ignores", file, "docker-compose.override.yml\n", false],
    ["the same file when nothing closes it", file, "", true],
    ["a folder that git ignores", folder, "zzhidden/\n", false],
    ["the same folder when nothing closes it", folder, "", true],
    ["a folder whose files alone git ignores", folder, "src/web/zzhidden/*\n", false],
    ["a folder of whose files git ignores one", folder, "src/web/zzhidden/a.ts\n", true],
  ])("in %s", async (_what, more, ignore, there) => {
    const project = shop({ files: { ...CODE, "src/web/docker-compose.yml": service("zzopen"), "src/web/package.json": '{"name": "web"}\n', "src/web/Dockerfile": "FROM node\n", ...more } });
    gitInit(project.root, ignore);
    scan(project);
    expect(JSON.stringify(scanned(project).filter((f) => f.level !== "c4"))).toContain("zzhidden");
    await build(project);
    const all = await told(project);
    expect(all).toContain("zzopen");
    expect(all.includes("zzhidden")).toBe(there);
    expect((await look(project)).states.web).toBe("current");
    expect((await look(project, { ids: ["web"] })).states.web).toBe("current");
  });

  it("of a folder whose only open file belongs to a part inside it: one part and all of them say the same", async () => {
    // The scan looks for components of a container it found, and counts those with some files.
    const files = {
      "src/web/package.json": '{"name": "web"}\n',
      "src/web/Dockerfile": "FROM node\n",
      "src/web/zzhidden/a.ts": "export const a = 1;\n",
      "src/web/zzhidden/b.ts": "export const b = 1;\n",
      "src/web/zzhidden/in/c.ts": "export const c = 2;\n",
    };
    const project = shop({ files: { ...CODE, ...files }, paths: { kit: ["src/web/zzhidden/in"] } });
    gitInit(project.root, "/src/web/zzhidden/*.ts\n");
    scan(project);
    expect(
      scanned(project)
        .filter((f) => f.kind === "component-dir")
        .map((f) => f.path),
    ).toContain("src/web/zzhidden");
    await build(project);
    expect(partMarkdown(project, "web")).toContain("src/web/zzhidden");
    expect([(await look(project)).states.web, (await look(project, { ids: ["web"] })).states.web]).toEqual(["current", "current"]);
  });

  it("in a file or folder whose name looks like a secret, or that dp could not write down, is left out", async () => {
    const [key, odd] = ["AKIA" + "Z7QX3M9K2LPT4WVB", "x\u0000/etc"];
    const project = shop({ files: { ...CODE, [`src/web/${key}/docker-compose.yml`]: service("zzkey"), "src/web/docker-compose.yml": service("zzopen") } });
    gitInit(project.root, "");
    scan(project);
    expect(JSON.stringify(scanned(project))).toContain(key);
    const evidence = readEvidence(project.root)!;
    evidence.facts.push({ ...evidence.facts.find((f) => f.kind === "component-dir")!, id: "component-dir:zzodd", path: `src/web/${odd}` });
    writeEvidence(project.root, evidence);
    expect((await build(project)).refused).toEqual([]);
    const all = await told(project);
    expect(all).toContain("zzopen");
    for (const name of [key, "zzkey", "zzodd"]) expect(all).not.toContain(name);
    expect((await look(project)).states.web).toBe("current");
  });
});

describe("files that are in the way", () => {
  const read = (project: Project, name: string): string => fs.readFileSync(path.join(digestsDir(project.root), name), "utf-8");

  it("a text dp did not write is left alone, and named", async () => {
    const project = shop();
    write(digestsDir(project.root), { "web.md": "# My notes on the web\n", "MAP.md": "# My map\n" });
    const r = await build(project);
    expect(r.refused).toEqual([{ id: "web", why: words.NOT_DPS }]);
    expect(r.notes).toEqual([`MAP.md: ${words.NOT_DPS}`]);
    expect([read(project, "web.md"), read(project, "MAP.md")]).toEqual(["# My notes on the web\n", "# My map\n"]);
  });

  it("a text of dp's that was changed since is written anew, and dp says so", async () => {
    const project = await built();
    const was = read(project, "web.md");
    write(digestsDir(project.root), { "web.md": was.replace("# ", "# My ") });
    expect((await build(project)).notes).toEqual([words.writtenAnew(["web.md"])]);
    expect(read(project, "web.md")).toBe(was);
    expect(was).toContain(words.DO_NOT_CHANGE);
  });

  it.each([
    ["that git put together from two, with the marks of a conflict in it", (was: string) => was.replace(/(<!-- dp .*-->\n)$/, "<<<<<<< HEAD\n$1=======\n$1>>>>>>> other\n")],
    ["with a line below dp's own", (was: string) => `${was}A note.\n`],
  ])("a text of dp's %s is written anew too, and dp says so", async (_what, change) => {
    const project = await built();
    const was = [read(project, "web.md"), read(project, "MAP.md")];
    write(digestsDir(project.root), { "web.md": change(was[0]!), "MAP.md": change(was[1]!) });
    expect((await look(project)).res.map).toMatchObject({ state: "changed" });
    expect(await build(project)).toMatchObject({ refused: [], notes: [words.writtenAnew(["web.md", "MAP.md"])] });
    expect([read(project, "web.md"), read(project, "MAP.md")]).toEqual(was);
  });

  it("the text of a container whose own record a newer dp made is left as it is", async () => {
    const project = await built();
    const file = path.join(digestsDir(project.root), "api.json");
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace('"schemaVersion": 1', '"schemaVersion": 2'));
    write(project.root, { "src/api/billing/charge.ts": "export function other() {}\n" });
    const was = read(project, "api.md");
    for (const o of [{}, { ids: ["billing"] }]) {
      await build(project, o);
      expect(read(project, "api.md")).toBe(was);
    }
  });
});

describe("a record that a build would remove", () => {
  it("stays when a newer dp's came in its place meanwhile", async () => {
    const project = await built();
    fs.rmSync(path.join(project.root, "src/api/server.ts")); // the last file of the container's own
    const file = path.join(digestsDir(project.root), "api.json");
    const newer = '{"schemaVersion": 2}\n';
    expect((await build(project, { again: () => fs.writeFileSync(file, newer) })).refused).toEqual([{ id: "api", why: words.problemText("newer") }]);
    expect(fs.readFileSync(file, "utf-8")).toBe(newer);
    fs.rmSync(file);
  });

  it("goes when the container has no file of its own any more", async () => {
    const project = await built();
    fs.rmSync(path.join(project.root, "src/api/server.ts"));
    expect((await build(project)).refused).toEqual([]);
    expect(Object.keys(holds(digestsDir(project.root))).filter((n) => n.startsWith("api"))).toEqual(["api.md"]);
  });

  it("goes too when dp cannot read it, as after a conflict", async () => {
    const project = await built();
    fs.rmSync(path.join(project.root, "src/api/server.ts"));
    fs.appendFileSync(path.join(digestsDir(project.root), "api.json"), "<<<<<<< HEAD\n");
    expect(await build(project)).toMatchObject({ refused: [], notes: [] });
    expect(Object.keys(holds(digestsDir(project.root))).filter((n) => n.startsWith("api"))).toEqual(["api.md"]);
    expect((await look(project)).states).toMatchObject({ api: "current" });
  });
});

describe("the day of a digest", () => {
  it("is the day of the build that made it say something else, also when only an import leads elsewhere now", async () => {
    const project = await built();
    const before = (await look(project)).rows.web!;
    fs.renameSync(path.join(project.root, "src/api/orders/place.ts"), path.join(project.root, "src/api/orders/place.js"));
    await build(project, { today: "2027-03-05" });
    expect([before.built, (await look(project)).rows.web!.built]).toEqual([DAY, "2027-03-05"]);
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

  it("when git ignores all the code, as a repository around the project can", async () => {
    const project = await built();
    const before = holds(digestsDir(project.root), true);
    gitInit(project.root, "*\n");
    await expect(build(project)).rejects.toThrow(words.ALL_IGNORED);
    expect(holds(digestsDir(project.root), true)).toEqual(before);
    expect((await look(project)).res).toMatchObject({ problem: words.ALL_IGNORED, changed: 0 });
    // One part alone says the same, not that a build would help.
    expect((await look(project, { ids: ["web"] })).res).toMatchObject({ problem: words.ALL_IGNORED, rows: [{ id: "web", state: "not-checked" }] });
  });

  it("and no folder is made for one that never had a digest", async () => {
    const project = shop();
    await expect(build(project, { signal: AbortSignal.abort() })).rejects.toThrow(words.NOBODY_WAITS);
    expect(fs.existsSync(path.join(project.root, "architecture", "import"))).toBe(false);
  });

  it("refuses a second build of the project while one runs, not one of another project, and is free again after a build that failed", async () => {
    const project = shop();
    const first = buildDigests(project, { today: DAY });
    await expect(buildDigests(new Project(project.root), { today: DAY })).rejects.toBeInstanceOf(DigestsBusy);
    expect((await build(shop())).built).toEqual([...PARTS]);
    expect((await first).built).toEqual([...PARTS]);
    await expect(build(project, { signal: AbortSignal.abort() })).rejects.toThrow(words.NOBODY_WAITS);
    expect((await build(project)).unchanged).toEqual([...PARTS]);
  });
});
