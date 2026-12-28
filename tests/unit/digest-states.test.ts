/** Where digests stand (COD-13): what makes one out of date, that a look writes nothing, what is closed later, what was built here, parts that are gone and code that is not here. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keyDir } from "../../src/core/credentials.js";
import * as ops from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { fingerprintOf, parseRecord, recordText, withMark, type DigestRecord } from "../../src/import/digestFacts.js";
import { DigestShelf, mapText, partLines, partMarkdown, readPartDigest } from "../../src/import/digests.js";
import { writeIntake } from "../../src/import/intake.js";
import { evidencePath } from "../../src/import/scan.js";
import * as words from "../../src/shared/digestWords.js";
import type { DigestChange } from "../../src/shared/types.js";
import { build, built, CODE, digestsDir, gitInit, holds, look, PARTS, recordFile, scan, shop, write } from "./digestFixture.js";
import { tmpDir } from "./helpers.js";

afterEach(() => vi.unstubAllEnvs());

/** Writes the record of a part anew, changed, with a fingerprint that fits unless `change` sets one. */
function rewrite(root: string, id: string, change: (r: DigestRecord) => Partial<DigestRecord>): void {
  const file = recordFile(root, id);
  const r = parseRecord(fs.readFileSync(file, "utf-8")) as DigestRecord;
  const next = { ...r, ...change(r) };
  fs.writeFileSync(file, recordText({ ...next, fingerprint: fingerprintOf(next) }));
}

const current = { web: "current", api: "current", orders: "current", billing: "current", kit: "current" };

describe("what makes a digest out of date", () => {
  type Change = [string, (p: Project) => void, Record<string, Partial<DigestChange>>];
  const edit = (p: Project, rel: string): void => write(p.codeRoot!, { [rel]: `${CODE[rel] ?? ""}export function added() {}\n` });
  const changes: Change[] = [
    ["a file of one part", (p) => edit(p, "src/api/orders/place.ts"), { orders: { changed: 1, paths: ["src/api/orders/place.ts"] }, api: { inside: 1 } }],
    ["a file two parts name", (p) => edit(p, "src/api/shared.ts"), { orders: { changed: 1, paths: ["src/api/shared.ts"] }, billing: { changed: 1, paths: ["src/api/shared.ts"] }, api: { inside: 2 } }],
    ["a new file", (p) => edit(p, "src/api/billing/refund.ts"), { billing: { added: 1, paths: ["src/api/billing/refund.ts"] }, api: { inside: 1 } }],
    ["a removed file", (p) => fs.rmSync(path.join(p.root, "src/api/billing/keys.ts")), { billing: { gone: 1, paths: ["src/api/billing/keys.ts"] }, api: { inside: 1 } }],
    ["a file of the container alone", (p) => edit(p, "src/api/server.ts"), { api: { changed: 1, paths: ["src/api/server.ts"] } }],
    ["a test or a doc that is edited", (p) => (edit(p, "src/api/orders/place.test.ts"), edit(p, "src/api/orders/README.md")), {}],
    ["a new doc", (p) => write(p.root, { "src/api/orders/more.md": "# More\n" }), { orders: { others: true }, api: { inside: 1 } }],
    ["a removed test", (p) => fs.rmSync(path.join(p.root, "src/api/orders/place.test.ts")), { orders: { others: true }, api: { inside: 1 } }],
    [
      "another code path",
      (p) => p.edit((ws, sc) => void ops.updateElement(ws, sc, "orders", { codePaths: ["src/api/orders"] })),
      { orders: { codePaths: true, gone: 1, paths: ["src/api/shared.ts"] }, api: { inside: 1 } },
    ],
    ["another scan fact", (p) => fs.writeFileSync(evidencePath(p.root), fs.readFileSync(evidencePath(p.root), "utf-8").replace("2 source files", "3 source files")), { api: { facts: true } }],
    ["a digest of an older version of the patterns", (p) => rewrite(p.root, "web", (r) => ({ reader: r.reader - 1 })), { web: { reader: true } }],
    [
      "a new name, pinned key code and a moved box",
      (p) =>
        p.edit((ws, sc) => {
          ops.updateElement(ws, sc, "orders", { name: "Ordering", keyCode: [{ path: "src/api/orders/place.ts", name: "placeOrder" }] });
          ws.views.containerViews[0]!.elements[0]!.x = 1234;
        }),
      {},
    ],
  ];

  it("a new file that sorts last, also where the part has a file whose name dp does not write down", async () => {
    const project = await built({ files: { ...CODE, "src/web/app\u200f.ts": "export function odd() {}\n" } });
    expect((await look(project)).states).toEqual(current);
    write(project.root, { "src/web/zoom.ts": "export function zoom() {}\n" });
    expect((await look(project)).rows.web).toMatchObject({ state: "changed", changed: { unnamed: true } });
    await build(project);
    expect((await look(project)).states).toEqual(current);
  });

  it.each(changes)("%s", async (_what, change, expected) => {
    const project = shop();
    scan(project);
    await build(project);
    expect((await look(project)).states).toEqual(current);
    change(project);
    const { res, rows, states } = await look(project);
    expect(states).toEqual({ ...current, ...Object.fromEntries(Object.keys(expected).map((id) => [id, "changed"])) });
    for (const [id, c] of Object.entries(expected)) expect(rows[id]!.changed, id).toEqual(expect.objectContaining({ changed: 0, added: 0, gone: 0, inside: 0, others: false, facts: false, ...c }));
    expect(res.changed).toBe(Object.keys(expected).length);
    expect(res.map.state).toBe(res.changed ? "changed" : "current");
  });

  it("and building the changed part again brings all back, with the others' bytes left alone", async () => {
    const project = await built();
    const others = (): unknown => Object.entries(holds(digestsDir(project.root), true)).filter(([name]) => /^(web|billing|kit)\./.test(name));
    const before = others();
    edit(project, "src/api/orders/place.ts");
    expect((await build(project, { ids: ["orders"] })).built).toEqual(["orders"]);
    expect((await look(project)).res).toMatchObject({ changed: 0, notChecked: 0, map: { state: "current" } });
    expect(others()).toEqual(before);
  });
});

describe("a look writes nothing", () => {
  const everything = async (project: Project): Promise<void> => {
    await look(project);
    await look(project, { ids: ["api"], budgetMs: 0 });
    for (const id of PARTS) {
      partMarkdown(project, id);
      partLines(project, id);
      readPartDigest(project, id);
    }
    await mapText(project);
  };
  const state = (project: Project): unknown => [holds(project.root, true), holds(keyDir(), true)];

  it.each([
    ["a project with no digest", async () => shop()],
    ["a project with digests that are out of date", async () => built()],
    [
      "a copy of a project with digests, on a computer with no key yet",
      async () => {
        const copy = tmpDir();
        fs.cpSync((await built()).root, copy, { recursive: true });
        fs.rmSync(path.join(copy, ".dp"), { recursive: true });
        vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
        return new Project(copy);
      },
    ],
  ])("in %s", async (_what, make) => {
    const project = await make();
    write(project.root, { "src/web/app.ts": "export function other() {}\n" });
    const before = state(project);
    await everything(project);
    expect(state(project)).toEqual(before);
  });
});

describe("a digest that names a path which was closed later", () => {
  /** A path in one list of a record only: no code file of that name is needed. */
  const HIDDEN = "src/zzclosed/x.ts";
  const lists: [string, (r: DigestRecord) => Partial<DigestRecord>][] = [
    ["an entry point", () => ({ entryPoints: [{ path: HIDDEN, why: "runs" }] })],
    ["an import target", (r) => ({ imports: [...r.imports, { to: HIDDEN, n: 1, from: "src/api/orders/place.ts", line: 1 }] })],
    ["the file that imports", () => ({ imports: [{ to: "src/api/billing/charge.ts", n: 1, from: HIDDEN, line: 1 }] })],
    ["the file of a definition", () => ({ definitions: [{ path: HIDDEN, names: [["zz", "function", 1]] }] })],
    ["a file that was not read", () => ({ notRead: [{ path: HIDDEN, why: "large" }] })],
    ["the file of a scan fact", () => ({ facts: [{ id: "f", path: HIDDEN, line: "f | a fact" }] })],
    ["the folder of a scan fact", () => ({ facts: [{ id: "f", path: "src/zzclosed", folder: true, line: "f | a fact" }] })],
    ["a code path", (r) => ({ paths: [...r.paths, "src/zzclosed"].sort() })],
  ];

  it.each(lists)("as %s", async (_what, change) => {
    const project = await built();
    rewrite(project.root, "orders", change);
    expect(partMarkdown(project, "orders")).not.toBeNull();
    writeIntake(project.root, { mustNotOpen: ["src/zzclosed/**"] });
    const { rows, states } = await look(project);
    expect(states).toEqual({ ...current, orders: "closed", api: "closed" });
    for (const id of ["orders", "api"]) {
      expect(rows[id]).toMatchObject({ files: null, built: null, here: false, why: words.NAMES_CLOSED });
      expect(rows[id]!.changed).toBeUndefined();
      expect([partMarkdown(project, id), partLines(project, id)]).toEqual([null, null]);
      const shelf = new DigestShelf(project);
      await shelf.ready([id]);
      expect(partLines(project, id, undefined, shelf)).toBeNull();
      expect(readPartDigest(project, id)).toMatchObject({ state: "closed", record: null, inside: [], fingerprint: null });
    }
    expect(await mapText(project)).not.toContain("zzclosed");
  });

  it("as a file, also where only another part imports it; building again brings it back without the path", async () => {
    const project = await built();
    writeIntake(project.root, { mustNotOpen: ["src/api/orders/place.ts"] });
    expect((await look(project)).states).toEqual({ ...current, web: "closed", orders: "closed", api: "closed" });
    const map = await mapText(project);
    expect(map).not.toContain("place.ts");
    expect(map).not.toContain("placeOrder");
    await build(project);
    expect((await look(project)).states).toEqual(current);
    expect(JSON.stringify([holds(digestsDir(project.root)), partMarkdown(project, "web")])).not.toContain("place.ts");
  });
});

describe("built on this computer, or not", () => {
  const list = (root: string): string => path.join(root, ".dp", "digests", "built.json");
  const spoil: [string, (p: Project) => Project | void][] = [
    [
      "in a copy of the project",
      (p) => {
        const copy = tmpDir();
        fs.cpSync(p.root, copy, { recursive: true });
        return new Project(copy);
      },
    ],
    ["after a record was changed", (p) => rewrite(p.root, "web", () => ({ definitions: [] }))],
    ["with a list that is broken", (p) => fs.writeFileSync(list(p.root), "{ not json")],
    [
      "with a list that is a link to a good one",
      (p) => {
        const away = path.join(tmpDir(), "built.json");
        fs.renameSync(list(p.root), away);
        fs.symlinkSync(away, list(p.root));
      },
    ],
    ["with a list sealed with another key", () => void vi.stubEnv("XDG_CONFIG_HOME", tmpDir())],
  ];

  it.each(spoil)("not %s, until it is built there", async (_what, change) => {
    const first = await built();
    expect((await look(first)).rows.web!.here).toBe(true);
    const project = change(first) ?? first;
    const { rows } = await look(project);
    expect(rows.web!.here).toBe(false);
    expect(readPartDigest(project, "web")).toMatchObject({ state: "ready", builtHere: false });
  });

  it("is again after a build, also with another key on this computer", async () => {
    const project = await built();
    vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
    await build(project);
    expect((await look(project)).res.rows.map((r) => r.here)).toEqual([true, true, true, true, true]);
  });
});

describe("a digest that names a file which git ignores by now", () => {
  it("is not shown until it is built again", async () => {
    const project = await built();
    gitInit(project.root, "");
    expect((await look(project)).states).toEqual(current);
    fs.writeFileSync(path.join(project.root, ".gitignore"), "charge.ts\n");
    const shelf = new DigestShelf(project);
    const { rows } = await look(project, { shelf });
    for (const id of ["billing", "api"]) expect(rows[id]).toMatchObject({ state: "closed", why: words.NAMES_IGNORED, files: null, built: null });
    expect([partMarkdown(project, "billing", shelf), partLines(project, "api", undefined, shelf)]).toEqual([null, null]);
    await build(project);
    expect((await look(project)).states).toEqual(current);
    expect(partMarkdown(project, "billing")).not.toContain("charge.ts");
  });

  const compose = "services:\n  cache:\n    image: redis\n";
  it.each([
    ["that it only imports", "src/gen/client.ts", "export const client = 1;\n"],
    ["that the code scan found something in", "src/web/docker-compose.yml", compose],
  ])("also a file %s", async (_what, file, text) => {
    const project = shop({ files: { ...CODE, "src/web/client.ts": 'import { client } from "../gen/client.js";\nexport const c = client;\n', [file]: text } });
    gitInit(project.root, "");
    scan(project);
    await build(project);
    expect(partMarkdown(project, "web")).toContain(file);
    expect((await look(project)).states).toEqual(current);
    fs.writeFileSync(path.join(project.root, ".gitignore"), `/${file}\n`);
    for (const o of [{}, { ids: ["web"] }]) expect((await look(project, o)).rows.web).toMatchObject({ state: "closed", why: words.NAMES_IGNORED });
    await build(project);
    expect((await look(project)).states).toEqual(current);
    expect(partMarkdown(project, "web")).not.toContain(file);
  });
});

describe("parts that are gone from the model", () => {
  const without = async (): Promise<Project> => {
    const project = await built();
    project.edit((ws) => void ops.deleteElement(ws, "kit"));
    return project;
  };

  it("are removed by a build of everything, and by no other build", async () => {
    const project = await without();
    expect((await look(project)).res.gone).toEqual([{ id: "kit", files: ["kit.json", "kit.md"], summary: false }]);
    for (const o of [{ ids: ["web"] }, { level: "c3" as const }]) {
      expect((await build(project, o)).removed).toEqual([]);
      expect(fs.existsSync(recordFile(project.root, "kit"))).toBe(true);
    }
    expect(await build(project)).toMatchObject({ removed: ["kit"], gone: [] });
    expect(Object.keys(holds(digestsDir(project.root))).filter((n) => n.startsWith("kit"))).toEqual([]);
  });

  it("but an accepted summary stays and is named, and a file dp does not know is left alone", async () => {
    const project = await without();
    const dir = digestsDir(project.root);
    write(dir, { "kit.summary.md": "Accepted.\n", "notes.txt": "mine\n", "other.md": withMark("elsewhere", "# Not the file's own mark\n")!, "plain.json": "{}\n" });
    const kept = [{ id: "kit", files: ["kit.summary.md"], summary: true }];
    expect((await build(project)).gone).toEqual(kept);
    expect(Object.keys(holds(dir)).filter((n) => /^(kit|notes|other|plain)/.test(n))).toEqual(["kit.summary.md", "notes.txt", "other.md", "plain.json"]);
  });

  /** A container all of whose code belongs to the part inside has a text and no record. */
  const textOnly = async (): Promise<Project> => {
    const project = await built({ paths: { api: [], billing: [], kit: [] } });
    expect(fs.existsSync(recordFile(project.root, "api"))).toBe(false);
    project.edit((ws) => void ops.deleteElement(ws, "api"));
    return project;
  };

  it("of the text of a container that had no record: it goes when nobody changed it", async () => {
    const project = await textOnly();
    expect((await build(project)).removed).toEqual(["api", "orders"]);
  });

  it.each([
    ["changed", (was: string) => was.replace("# ", "# My ")],
    ["wrote below", (was: string) => `${was}A note.\n`],
  ])("of such a text that somebody %s: it stays and is named", async (_what, change) => {
    const project = await textOnly();
    const file = path.join(digestsDir(project.root), "api.md");
    fs.writeFileSync(file, change(fs.readFileSync(file, "utf-8")));
    expect((await build(project)).gone).toEqual([{ id: "api", files: ["api.md"], summary: false }]);
    expect(fs.existsSync(path.join(digestsDir(project.root), "api.md"))).toBe(true);
  });

  it.each([
    ["a text somebody added to", "kit.md", "A note of mine.\n"],
    ["a record that dp cannot read", "kit.json", "junk"],
  ])("keeps both files beside %s, and names them each time", async (_what, file, added) => {
    const project = await without();
    fs.appendFileSync(path.join(digestsDir(project.root), file), added);
    const kept = [{ id: "kit", files: ["kit.json", "kit.md"], summary: false }];
    expect(await build(project)).toMatchObject({ gone: kept, removed: [] });
    expect(await build(project)).toMatchObject({ gone: kept, removed: [] });
    expect((await look(project)).res.gone).toEqual(kept);
  });
});

describe("code that is not on this computer", () => {
  /** A project whose code folder is beside it, built there. */
  const apart = async (): Promise<Project> => built({ apart: true });
  const empty = (p: Project): void => {
    for (const name of fs.readdirSync(p.codeRoot!)) fs.rmSync(path.join(p.codeRoot!, name), { recursive: true });
  };

  it("is not checked, never up to date, and a build keeps the digests", async () => {
    const project = await apart();
    empty(project);
    const before = holds(digestsDir(project.root), true);
    const { rows, states } = await look(project);
    expect(states).toEqual(Object.fromEntries(PARTS.map((id) => [id, "not-checked"])));
    expect(rows.orders!.why).toBe(words.NOT_HERE);
    await expect(build(project)).rejects.toThrow(words.NO_CODE_OF_PARTS);
    expect(holds(digestsDir(project.root), true)).toEqual(before);
  });

  it.each([
    ["an empty folder, as git leaves one for a submodule that was not fetched", (dir: string) => fs.mkdirSync(dir, { recursive: true })],
    ["a folder with nothing but installed packages", (dir: string) => write(dir, { "node_modules/left/index.js": "exports.left = 1;\n" })],
  ])("when what is left of a part is %s", async (_what, leave) => {
    const project = await apart();
    const [all, web] = [holds(digestsDir(project.root)), recordFile(project.root, "web")];
    fs.rmSync(path.join(project.codeRoot!, "src/web"), { recursive: true });
    leave(path.join(project.codeRoot!, "src/web"));
    expect((await look(project)).rows.web).toMatchObject({ state: "not-checked", why: words.NOT_HERE });
    expect((await build(project)).refused).toEqual([{ id: "web", why: words.NOT_HERE_KEPT }]);
    expect(fs.readFileSync(web, "utf-8")).toBe(all["web.json"]);
    fs.rmSync(path.join(project.codeRoot!, "src/api"), { recursive: true });
    for (const dir of ["src/api/orders", "src/api/billing", "src/api/examples/kit"]) leave(path.join(project.codeRoot!, dir));
    await expect(build(project)).rejects.toThrow(words.NO_CODE_OF_PARTS);
  });

  it("when the code path is the whole code folder, and all that is there is the project's own folder with a draft's planned code", async () => {
    const project = await built({ paths: { web: ["."], api: [], orders: [], billing: [], kit: [] } });
    for (const dir of ["src", "tools"]) fs.rmSync(path.join(project.root, dir), { recursive: true });
    write(project.root, { "architecture/drafts/d1/code/src/new.ts": "export const planned = 1;\n" });
    expect((await look(project)).rows.web).toMatchObject({ state: "not-checked", why: words.NOT_HERE });
    await expect(build(project)).rejects.toThrow(words.NO_CODE_OF_PARTS);
  });

  it("of a part that was not asked for: a build of another one keeps the map", async () => {
    const project = await apart();
    const map = (): string => fs.readFileSync(path.join(digestsDir(project.root), "MAP.md"), "utf-8");
    const was = map();
    fs.rmSync(path.join(project.codeRoot!, "src/web"), { recursive: true });
    write(project.codeRoot!, { "src/api/billing/more.ts": "export const more = 1;\n" });
    expect(await build(project, { ids: ["billing"] })).toMatchObject({ built: ["billing"], refused: [], notes: [words.MAP_KEPT] });
    expect(map()).toBe(was);
  });

  it("of one part only: that digest and the map are kept, the others are built", async () => {
    const project = await apart();
    const map = (): string => fs.readFileSync(path.join(digestsDir(project.root), "MAP.md"), "utf-8");
    const [was, web] = [map(), fs.readFileSync(recordFile(project.root, "web"), "utf-8")];
    fs.rmSync(path.join(project.codeRoot!, "src/web"), { recursive: true });
    write(project.codeRoot!, { "src/api/server.ts": "export function other() {}\n" });
    const result = await build(project);
    expect(result).toMatchObject({ built: ["api"], refused: [{ id: "web", why: words.NOT_HERE_KEPT }], notes: [words.MAP_KEPT] });
    expect([map(), fs.readFileSync(recordFile(project.root, "web"), "utf-8")]).toEqual([was, web]);
    expect((await look(project)).res.map).toMatchObject({ state: "not-checked", why: words.MAP_NOT_HERE });
  });

  it.each([
    ["moved into a part inside", (p: Project) => fs.renameSync(path.join(p.root, "src/api/server.ts"), path.join(p.root, "src/api/orders/server.ts")), "api"],
    ["went, and a doc stays", (p: Project) => (write(p.root, { "src/web/README.md": "# Web\n" }), fs.rmSync(path.join(p.root, "src/web/app.ts"))), "web"],
  ])("is not what dp says when the last code file of a part %s", async (_what, move, id) => {
    const project = await built();
    move(project);
    expect((await look(project)).rows[id]).toMatchObject({ state: "changed", changed: { gone: 1 } });
    expect(await build(project)).toMatchObject({ refused: [], notes: [] });
    expect((await look(project)).res).toMatchObject({ changed: 0, notChecked: 0, map: { state: "current" } });
  });

  it("of one part: its digest still counts as built here", async () => {
    const project = await apart();
    fs.rmSync(path.join(project.codeRoot!, "src/web"), { recursive: true });
    await build(project);
    expect((await look(project)).rows.web!.here).toBe(true);
  });

  it("when the project has no code folder at all", async () => {
    const project = new Project((await built()).root, { codeRoot: null, codeOff: "No code folder here." });
    const { states } = await look(project);
    expect(states).toEqual(Object.fromEntries(PARTS.map((id) => [id, "not-checked"])));
    await expect(build(project)).rejects.toThrow("No code folder here.");
  });
});

describe("the map of the code, while some parts have no digest", () => {
  const mapOf = (project: Project): string => fs.readFileSync(path.join(digestsDir(project.root), "MAP.md"), "utf-8");
  /** The lines of the parts, without their code paths. */
  const partsIn = (map: string): string[] =>
    map
      .split("\n")
      .filter((l) => /^ +- `/.test(l))
      .map((l) => l.trim().replace(/ in `.*?`(?=,? without|, and|$)/, ""));

  it("says so of each, and never that such a part has 0 code files", async () => {
    const project = shop();
    await build(project, { ids: ["orders"] });
    expect(partsIn(mapOf(project))).toEqual([
      "- `The api`: 2 code files, and code of its own that has no digest",
      "- `The billing`: no digest",
      "- `The kit`: no digest",
      "- `The orders`: 2 code files",
      "- `The web`: no digest",
    ]);
    await build(project); // everything
    expect(mapOf(project)).not.toContain("no digest");
    project.edit((ws, sc) => {
      ops.createElement(ws, { kind: "component", id: "stock", name: "The stock", parentId: "api" });
      ops.updateElement(ws, sc, "stock", { codePaths: ["tools"] });
    });
    await build(project, { ids: ["web"] });
    expect(partsIn(mapOf(project)).slice(0, 5)).toEqual([
      "- `The api`: 6 code files, without 1 part that has no digest",
      "- `The billing`: 3 code files",
      "- `The kit`: 1 code file",
      "- `The orders`: 2 code files",
      "- `The stock`: no digest",
    ]);
  });

  it("is out of date once a part gets code and has no digest yet, and a container with nothing to digest still has 0 files", async () => {
    const project = shop({ paths: { kit: [], web: [] } });
    await build(project);
    expect(partsIn(mapOf(project)).join("\n")).not.toContain("no digest");
    expect((await look(project)).res.map).toMatchObject({ state: "current" });
    project.edit((ws, sc) => ops.updateElement(ws, sc, "kit", { codePaths: ["src/api/examples/kit"] }));
    expect((await look(project)).res.map).toMatchObject({ state: "changed" });
  });
});
