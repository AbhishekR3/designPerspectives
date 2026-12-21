/** Technology on lines (Wave 27, CAN-06): the per-diagram `lineTechnology` setting in the sidecar layouts: stored only when false, the 422, key order, a draft and a git version, the diff and the three-way merge. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSidecar, sidecarData, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { prune, syncViews } from "../../src/core/diagrams.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { syncFlows } from "../../src/core/flows.js";
import { merge3 } from "../../src/core/merge.js";
import { flatten, unflatten } from "../../src/core/modelUnits.js";
import { stableJson } from "../../src/core/util.js";
import { readWorkspace, type Workspace } from "../../src/core/workspace.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";
import { gitCommit } from "./exportFixture.js";

const KEY = "context-internet-banking-system";
const scFile = (dir: string) => path.join(dir, "architecture", "designperspectives.json");
const scText = (dir: string) => fs.readFileSync(scFile(dir), "utf-8");
const layouts = (dir: string) => JSON.parse(scText(dir)).layouts as Record<string, Record<string, unknown>>;
const put = (dir: string, key: string, body: unknown) => client(dir).put(`/api/diagrams/${key}/layout`, body);

describe("PUT /api/diagrams/:key/layout with lineTechnology", () => {
  it("false is stored; true and null remove the key", async () => {
    const dir = demoDir();
    const c = client(dir);
    expect((await c.get(`/api/diagrams/${KEY}`)).json().lineTechnology).toBe(true);
    await ok(c.put(`/api/diagrams/${KEY}/layout`, { lineTechnology: false }));
    expect(layouts(dir)[KEY]).toEqual({ lineTechnology: false });
    expect((await c.get(`/api/diagrams/${KEY}`)).json().lineTechnology).toBe(false);
    await ok(c.put(`/api/diagrams/${KEY}/layout`, { lineTechnology: true }));
    expect(layouts(dir)[KEY]).toBeUndefined();
    expect((await c.get(`/api/diagrams/${KEY}`)).json().lineTechnology).toBe(true);
    await ok(c.put(`/api/diagrams/${KEY}/layout`, { lineTechnology: false }));
    await ok(c.put(`/api/diagrams/${KEY}/layout`, { lineTechnology: null }));
    expect(layouts(dir)[KEY]).toBeUndefined();
  });

  it("a patch without the key leaves it as it is", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.put(`/api/diagrams/${KEY}/layout`, { lineTechnology: false }));
    await ok(c.put(`/api/diagrams/${KEY}/layout`, { lineShape: "curved" }));
    expect(layouts(dir)[KEY]).toEqual({ lineShape: "curved", lineTechnology: false });
    await ok(c.put(`/api/diagrams/${KEY}/layout`, { lineShape: null }));
    expect(layouts(dir)[KEY]).toEqual({ lineTechnology: false });
  });

  it("writes the keys in the order lineShape, lineTechnology, sizes, edges, positions", async () => {
    const dir = demoDir();
    const c = client(dir);
    const state = await ok(c.get(`/api/diagrams/${KEY}`));
    const [a, b] = state.nodes.map((n: any) => n.id);
    // Sent in the opposite order on purpose.
    await ok(
      c.put(`/api/diagrams/${KEY}/layout`, {
        positions: { [a]: { x: 10, y: 20 } },
        edges: { [state.edges[0].id]: { routing: "straight" } },
        sizes: { [b]: { w: 200, h: 100 } },
        lineTechnology: false,
        lineShape: "smooth",
      }),
    );
    expect(Object.keys(layouts(dir)[KEY]!)).toEqual(["lineShape", "lineTechnology", "sizes", "edges", "positions"]);
  });

  it.each([["no"], [0], [1], [{}], [[]], ["false"]])("%j is refused with 422 and writes nothing", async (bad) => {
    const dir = demoDir();
    const before = scText(dir);
    const r = await put(dir, KEY, { lineTechnology: bad });
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe("lineTechnology must be true, false or null.");
    expect(scText(dir)).toBe(before);
  });

  it("an unknown diagram is 404 and an entry left empty is dropped, so turning it on again gives back the first bytes", async () => {
    const dir = demoDir();
    expect((await put(dir, "context-nope", { lineTechnology: false })).status).toBe(404);
    const first = scText(dir);
    await ok(put(dir, KEY, { lineTechnology: false }));
    expect(scText(dir)).not.toBe(first);
    await ok(put(dir, KEY, { lineTechnology: true }));
    expect(scText(dir)).toBe(first);
    // With another setting kept, only the key goes.
    await ok(put(dir, KEY, { lineShape: "curved", lineTechnology: false }));
    await ok(put(dir, KEY, { lineTechnology: null }));
    expect(layouts(dir)[KEY]).toEqual({ lineShape: "curved" });
    await ok(put(dir, KEY, { lineShape: null }));
    expect(scText(dir)).toBe(first);
  });
});

describe("a sidecar without the key keeps its bytes", () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "designperspectives.json") files.push(p);
    }
  };
  walk(path.resolve("demo"));
  walk(path.resolve("tests", "fixtures", "compat"));

  it("finds the demo's and the compatibility fixtures' sidecars", () => {
    expect(files.length).toBeGreaterThanOrEqual(12);
  });

  it.each(files.map((f) => [path.relative(process.cwd(), f), f]))("%s is read and written byte for byte", (_name, f) => {
    // Read-only: the text is read and written back in memory, into a temporary folder.
    const text = fs.readFileSync(f, "utf-8");
    const out = path.join(tmpDir(), "designperspectives.json");
    fs.writeFileSync(out, stableJson(sidecarData(parseSidecar(text))));
    expect(fs.readFileSync(out, "utf-8")).toBe(text);
  });

  it("a layout with no lineTechnology reads as shown, and the compatibility fixtures written before 0.9.0 hold no such key", () => {
    // 0.9.0 is the first version with the key (Wave 27): its fixtures may hold it, as its demo does for the landscape.
    const before = files.filter((f) => {
      const v = /compat[\\/]0\.(\d+)\.\d+[\\/]/.exec(f);
      return !!v && Number(v[1]) < 9;
    });
    expect(before.length).toBeGreaterThan(0);
    for (const f of before) expect(fs.readFileSync(f, "utf-8")).not.toContain("lineTechnology");
  });

  it("a stored value that is not a boolean is kept as it is by a save", () => {
    const sc = parseSidecar(JSON.stringify({ version: 1, layouts: { landscape: { lineTechnology: "later" } } }));
    expect((sidecarData(sc).layouts as any).landscape).toEqual({ lineTechnology: "later" });
  });
});

describe("in a draft and at a git version", () => {
  it("Diagram.lineTechnology follows the version asked for", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Quiet lines" }));
    const draft = c.at(`draft:${id}`);
    await ok(draft.put(`/api/diagrams/${KEY}/layout`, { lineTechnology: false }));
    expect((await draft.get(`/api/diagrams/${KEY}`)).json().lineTechnology).toBe(false);
    expect((await c.get(`/api/diagrams/${KEY}`)).json().lineTechnology).toBe(true);
    expect(layouts(dir)[KEY]).toBeUndefined();

    // Main turns it off; a commit made before keeps it on, and one made after has it off.
    const before = gitCommit(dir, "Technology shown", "2025-03-14T10:00:00Z");
    await ok(c.put(`/api/diagrams/${KEY}/layout`, { lineTechnology: false }));
    const after = gitCommit(dir, "Technology hidden", "2025-03-15T10:00:00Z");
    expect((await c.at(`ref:${before}`).get(`/api/diagrams/${KEY}`)).json().lineTechnology).toBe(true);
    expect((await c.at(`ref:${after}`).get(`/api/diagrams/${KEY}`)).json().lineTechnology).toBe(false);
    // The landscape is off in the demo itself.
    expect((await c.get("/api/diagrams/landscape")).json().lineTechnology).toBe(false);
  });
});

describe("in a change and a merge", () => {
  const snapshotOf = (dir: string): Snapshot => ({ workspace: readWorkspace(path.join(dir, "architecture", "workspace.json")), sidecar: parseSidecar(scText(dir)) });
  const changed = (s: Snapshot, fn: (sc: Sidecar) => void): Snapshot => {
    const ws: Workspace = structuredClone(s.workspace);
    const sc = structuredClone(s.sidecar);
    fn(sc);
    syncViews(ws);
    syncFlows(ws);
    prune(ws, sc);
    return { workspace: ws, sidecar: sc };
  };
  const lay = (sc: Sidecar, key = KEY) => (sc.layouts[key] ??= { sizes: {}, edges: {}, positions: {} });
  const merged = (base: Snapshot, ours: Snapshot, theirs: Snapshot) => {
    const r = merge3(flatten(base.workspace, base.sidecar), flatten(ours.workspace, ours.sidecar), flatten(theirs.workspace, theirs.sidecar));
    return { conflicts: r.conflicts, sidecar: r.conflicts.length ? null : unflatten(r.units).sc };
  };

  it("turning it off is a layout change only: no object is added, changed or removed, and dp diff counts layout", () => {
    const before = snapshotOf(demoDir());
    const after = changed(before, (sc) => (lay(sc).lineTechnology = false));
    const cs = diffModels(before, after, "base");
    expect(cs.summary).toMatchObject({ added: 0, changed: 0, removed: 0 });
    expect(cs.summary.layout).toBeGreaterThan(0);
    const md = diffMarkdown(cs, before, after, "main", "head");
    expect(md).toMatch(/layout/i);
    // Turning it back on is a layout change again, and the same model compares empty.
    expect(
      diffModels(
        after,
        changed(after, (sc) => delete lay(sc).lineTechnology),
        "base",
      ).summary.layout,
    ).toBeGreaterThan(0);
    expect(
      diffModels(
        after,
        changed(after, () => {}),
        "base",
      ).summary,
    ).toEqual({ added: 0, changed: 0, removed: 0, layout: 0, code: 0 });
  });

  it("two different changes to one diagram's lineTechnology are no conflict", () => {
    const base = changed(snapshotOf(demoDir()), (sc) => {
      lay(sc).lineTechnology = false;
      lay(sc).lineShape = "curved";
    });
    const ours = changed(base, (sc) => delete lay(sc).lineTechnology); // on again
    const theirs = changed(base, (sc) => (lay(sc).lineShape = "straight")); // still off, another shape
    const r = merged(base, ours, theirs);
    expect(r.conflicts).toEqual([]);
    expect(r.sidecar).not.toBeNull();
    // Off on one side, never set on the other: no conflict either, and the change is kept.
    const plain = snapshotOf(demoDir());
    const off = changed(plain, (sc) => (lay(sc, "containers-internet-banking-system").lineTechnology = false));
    const other = changed(plain, (sc) => (lay(sc, "containers-internet-banking-system").lineShape = "smooth"));
    const both = merged(plain, off, other);
    expect(both.conflicts).toEqual([]);
    expect(both.sidecar!.layouts["containers-internet-banking-system"]).toMatchObject({ lineShape: "smooth" });
    const only = merged(plain, plain, off);
    expect(only.conflicts).toEqual([]);
    expect(only.sidecar!.layouts["containers-internet-banking-system"]).toMatchObject({ lineTechnology: false });
  });
});
