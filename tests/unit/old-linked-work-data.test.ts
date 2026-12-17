/** Models written before linked work was removed still open: dp.work properties are kept untouched and never shown, and an old sidecar `work` key is kept as an unknown key. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { lensData, sidecarData, toSidecar } from "../../src/core/designPerspectivesFile.js";
import { errors } from "../../src/core/validate.js";
import { toWorkspace } from "../../src/core/workspace.js";
import { client, demoDir, element, ok } from "./helpers.js";

const WORK = '[{"type": "issue", "title": "Old item", "status": "open"}]';

function oldModel() {
  const dir = demoDir();
  const wsFile = path.join(dir, "architecture", "workspace.json");
  const raw = JSON.parse(fs.readFileSync(wsFile, "utf8"));
  const find = (o: any): any => {
    if (Array.isArray(o)) return o.map(find).find(Boolean);
    if (o && typeof o === "object") return o.id === "web-application" ? o : Object.values(o).map(find).find(Boolean);
    return undefined;
  };
  const el = find(raw.model);
  el.properties = { ...(el.properties ?? {}), "dp.work": WORK };
  fs.writeFileSync(wsFile, JSON.stringify(raw, null, 2) + "\n");
  return { dir, wsFile };
}

describe("old dp.work property", () => {
  test("opens, is not shown, and an unrelated edit keeps it", async () => {
    const { dir, wsFile } = oldModel();
    const c = client(dir);
    const state = await ok(c.get("/api/state"));
    expect(state).not.toHaveProperty("projectWork");
    expect(JSON.stringify(state)).not.toContain("Old item");
    expect(await element(c, "web-application")).not.toHaveProperty("work");
    await ok(c.patch("/api/elements/api-application", { notes: "unrelated" }));
    const written = JSON.parse(fs.readFileSync(wsFile, "utf8"));
    expect(fs.readFileSync(wsFile, "utf8")).toContain("dp.work");
    expect(JSON.stringify(written)).toContain("Old item");
    // the edited element's own data was written too
    expect((await element(c, "api-application")).notes).toBe("unrelated");
  });
});

describe("old sidecar settings", () => {
  test("work.severity is kept as an unknown key, not checked, and written back unchanged", async () => {
    expect(toSidecar({ version: 1, work: { severity: { security: "high" } } }).work).toEqual({ severity: { security: "high" } });
    expect(sidecarData(toSidecar({ version: 1, work: { severity: { security: "high" } } }))).toHaveProperty("work", { severity: { security: "high" } });
    const dir = demoDir();
    const scFile = path.join(dir, "architecture", "designperspectives.json");
    const sc = JSON.parse(fs.readFileSync(scFile, "utf8"));
    sc.work = { severity: { security: "high" } };
    fs.writeFileSync(scFile, JSON.stringify(sc, null, 2) + "\n");
    const c = client(dir);
    expect(await ok(c.get("/api/state"))).not.toHaveProperty("work");
    await ok(c.post("/api/lenses", { name: "Fresh lens" }));
    expect(JSON.parse(fs.readFileSync(scFile, "utf8")).work).toEqual({ severity: { security: "high" } });
  });

  test("a lens with a work section loads without it, but the file keeps every name in order", () => {
    const sc = toSidecar({ lenses: [{ id: "x", name: "X", visibleSections: ["cost", "work", "bogus", "notes"] }] });
    expect(sc.lenses[0]!.visibleSections).toEqual(["cost", "notes"]);
    expect((sidecarData(sc).lenses as any[])[0].visibleSections).toEqual(["cost", "work", "bogus", "notes"]);
    expect(lensData(sc.lenses[0]!).visibleSections).toEqual(["cost", "notes"]);
    expect(lensData(sc.lenses[0]!)).not.toHaveProperty("rawSections");
  });

  test("after the sections of a lens are edited the unknown names follow the known ones", () => {
    const sc = toSidecar({ lenses: [{ id: "x", name: "X", visibleSections: ["cost", "work", "notes"] }] });
    sc.lenses[0]!.visibleSections = ["notes", "details"];
    expect((sidecarData(sc).lenses as any[])[0].visibleSections).toEqual(["notes", "details", "work"]);
    const plain = toSidecar({ lenses: [{ id: "y", name: "Y", visibleSections: ["notes", "cost"] }] });
    expect((sidecarData(plain).lenses as any[])[0].visibleSections).toEqual(["notes", "cost"]);
  });

  function withLens(sections: string[]) {
    const dir = demoDir();
    const scFile = path.join(dir, "architecture", "designperspectives.json");
    const sc = JSON.parse(fs.readFileSync(scFile, "utf8"));
    sc.lenses = [{ id: "mine", name: "Mine", visibleSections: sections }];
    fs.writeFileSync(scFile, JSON.stringify(sc, null, 2) + "\n");
    return { dir, scFile, disk: () => JSON.parse(fs.readFileSync(scFile, "utf8")).lenses.find((l: any) => l.id === "mine") };
  }

  test("the lens routes never show an unknown section and keep it through an edit", async () => {
    const { dir, disk } = withLens(["work", "cost", "bogus"]);
    const c = client(dir);
    const lens = (await ok(c.get("/api/state"))).lenses.find((l: any) => l.id === "mine");
    expect(lens.visibleSections).toEqual(["cost"]);
    expect(lens).not.toHaveProperty("rawSections");
    await ok(c.put("/api/lenses/mine", { name: "Mine", visibleSections: ["notes", "cost"] }));
    expect(disk().visibleSections).toEqual(["notes", "cost", "work", "bogus"]);
    const again = (await ok(c.get("/api/state"))).lenses.find((l: any) => l.id === "mine");
    expect(again.visibleSections).toEqual(["notes", "cost"]);
  });

  test("a lens file key named rawSections is ignored: the sections are written unchanged", async () => {
    for (const bad of ["x", ["a"]]) {
      const sc = toSidecar({ lenses: [{ id: "x", name: "X", visibleSections: ["cost", "work"], rawSections: bad }] });
      expect(sc.lenses[0]!.visibleSections).toEqual(["cost"]);
      expect((sidecarData(sc).lenses as any[])[0].visibleSections).toEqual(["cost", "work"]);
      expect((sidecarData(sc).lenses as any[])[0]).not.toHaveProperty("rawSections");
    }
    const plain = toSidecar({ lenses: [{ id: "y", name: "Y", visibleSections: ["cost"], rawSections: "x" }] });
    expect((sidecarData(plain).lenses as any[])[0].visibleSections).toEqual(["cost"]);
    const { dir } = withLens(["cost", "work"]);
    const scFile = path.join(dir, "architecture", "designperspectives.json");
    const f = JSON.parse(fs.readFileSync(scFile, "utf8"));
    f.lenses[0].rawSections = "x";
    fs.writeFileSync(scFile, JSON.stringify(f, null, 2) + "\n");
    const c = client(dir);
    await ok(c.put("/api/lenses/mine", { name: "Mine", visibleSections: ["cost"] }));
    expect(JSON.parse(fs.readFileSync(scFile, "utf8")).lenses[0].visibleSections).toEqual(["cost", "work"]);
  });

  test("a new lens drops a work section: API and file show only the known ones", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/lenses", { name: "Fresh", visibleSections: ["work", "cost"] }));
    expect((await ok(c.get("/api/state"))).lenses.find((l: any) => l.id === id).visibleSections).toEqual(["cost"]);
    const file = JSON.parse(fs.readFileSync(path.join(dir, "architecture", "designperspectives.json"), "utf8"));
    const entry = file.lenses.find((l: any) => l.id === id);
    expect(entry.visibleSections).toEqual(["cost"]);
    expect(entry).not.toHaveProperty("rawSections");
  });

  test("an unknown section survives applying a draft", async () => {
    const { dir, disk } = withLens(["cost", "work", "notes"]);
    const c = client(dir);
    const d = await ok(c.post("/api/drafts", { title: "Lens draft" }));
    await ok(c.at(`draft:${d.id}`).patch("/api/elements/web-application", { description: "Changed in the draft" }));
    await ok(c.post(`/api/drafts/${d.id}/apply`, {}));
    expect(disk().visibleSections).toEqual(["cost", "work", "notes"]);
  });

  test("a lens default overlay @work:... loads as none, without a warning", () => {
    const sc = toSidecar({ lenses: [{ id: "x", name: "X", defaultOverlay: "@work:security" }] });
    expect(sc.lenses[0]!.defaultOverlay).toBeNull();
    expect(sidecarData(sc)).not.toHaveProperty("lenses.0.defaultOverlay");
    expect(JSON.stringify(sidecarData(sc))).not.toContain("defaultOverlay");
    expect(errors(toWorkspace({ name: "T", model: {}, views: {} }), sc)).toEqual([]);
  });
});
