/** Models written before linked work was removed still open: dp.work properties are kept untouched and never shown, and an old sidecar `work` key is kept as an unknown key. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { sidecarData, toSidecar } from "../../src/core/designPerspectivesFile.js";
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

  test("a lens with a work section loads without it; unknown sections are dropped", () => {
    const sc = toSidecar({ lenses: [{ id: "x", name: "X", visibleSections: ["cost", "work", "bogus", "notes"] }] });
    expect(sc.lenses[0]!.visibleSections).toEqual(["cost", "notes"]);
  });

  test("the lens routes drop the work section", async () => {
    const c = client();
    const r = await ok(c.post("/api/lenses", { name: "Mine", visibleSections: ["work", "cost"] }));
    const lens = (r.lenses ?? (await ok(c.get("/api/state"))).lenses).find((l: any) => l.name === "Mine");
    expect(lens.visibleSections).toEqual(["cost"]);
    await ok(c.put(`/api/lenses/${lens.id}`, { name: "Mine", visibleSections: ["work", "notes"] }));
    const again = (await ok(c.get("/api/state"))).lenses.find((l: any) => l.id === lens.id);
    expect(again.visibleSections).toEqual(["notes"]);
  });

  test("a lens default overlay @work:... loads as none, without a warning", () => {
    const sc = toSidecar({ lenses: [{ id: "x", name: "X", defaultOverlay: "@work:security" }] });
    expect(sc.lenses[0]!.defaultOverlay).toBeNull();
    expect(sidecarData(sc)).not.toHaveProperty("lenses.0.defaultOverlay");
    expect(JSON.stringify(sidecarData(sc))).not.toContain("defaultOverlay");
    expect(errors(toWorkspace({ name: "T", model: {}, views: {} }), sc)).toEqual([]);
  });
});
