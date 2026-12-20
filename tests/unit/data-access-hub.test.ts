/** The hub home page's several-writers item with letters (Wave 4): writers count C, U, D and old writes, readers do not, and the item names each project's letters; a hub of two small projects built here. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createHubApp } from "../../src/server/hub.js";
import { initProject } from "../../src/core/project.js";
import { Client, ok, tmpDir } from "./helpers.js";
import { rewrite } from "./accessFixture.js";

/** A hub of the projects "alpha" and "beta" (each a service that uses the shared Ledger system) and "catalog" (the Ledger, listing the data audit_log). Returns the hub folder and a client. */
async function ledgerHub(): Promise<{ dir: string; on: (project: string) => Client }> {
  const dir = tmpDir();
  fs.writeFileSync(
    path.join(dir, "hub.json"),
    JSON.stringify(
      {
        version: 1,
        name: "Test hub",
        catalog: "catalog",
        projects: [
          { id: "alpha", path: "alpha" },
          { id: "beta", path: "beta" },
          { id: "gamma", path: "gamma" },
        ],
      },
      null,
      2,
    ),
  );
  for (const p of ["alpha", "beta", "gamma", "catalog"]) initProject(path.join(dir, p), { name: p });
  const { app } = createHubApp(dir, {});
  const on = (project: string) => new Client("", {}, app, { "X-DP-Project": project });
  const cat = on("catalog");
  await ok(cat.post("/api/elements", { kind: "softwareSystem", name: "Ledger", id: "ledger" }));
  await ok(cat.patch("/api/elements/ledger", { data: [{ name: "audit_log", kind: "table" }] }));
  for (const p of ["alpha", "beta", "gamma"]) {
    const c = on(p);
    await ok(c.post("/api/elements/from-catalog", { catalogId: "ledger" }));
    const { id } = await ok(c.post("/api/elements", { kind: "softwareSystem", name: `Service ${p}` }));
    await ok(c.post("/api/relationships", { sourceId: id, destinationId: "ledger", description: "Uses" }));
  }
  return { dir, on };
}
const relOf = async (c: Client) => (await ok(c.get("/api/state"))).relationships.find((r: any) => r.destinationId === "ledger").id as string;
const multiWriter = async (c: Client) => (await ok(c.get("/api/home"))).attention.find((a: any) => a.kind === "multi-writer")?.text as string | undefined;

describe("the several-writers item of the hub home page", () => {
  it("names each writing project's letters, counts only C, U and D, and says nothing for one writer", async () => {
    const { on } = await ledgerHub();
    const [alpha, beta, gamma] = ["alpha", "beta", "gamma"].map(on);
    await ok(alpha!.patch(`/api/relationships/${await relOf(alpha!)}`, { dataAccess: [{ asset: "audit_log", ops: "udc" }] }));
    await ok(gamma!.patch(`/api/relationships/${await relOf(gamma!)}`, { dataAccess: [{ asset: "audit_log", ops: "R" }] }));
    // One writer and one reader: no item.
    expect(await multiWriter(alpha!)).toBeUndefined();
    await ok(beta!.patch(`/api/relationships/${await relOf(beta!)}`, { dataAccess: [{ asset: "audit_log", ops: "CU" }] }));
    const text = await multiWriter(alpha!);
    expect(text).toBe('Table "audit_log" in Ledger is changed by 2 projects: alpha (CUD), beta (CU)');
    expect(text).not.toContain("gamma");
    const usage = await ok(alpha!.get("/api/catalog/usage"));
    const asset = usage.assets.find((a: any) => a.name === "audit_log");
    expect(asset).toMatchObject({ writers: 2, projects: 3, flags: ["used-by-several", "several-writers"] });
    expect(asset.access.map((x: any) => [x.project, x.ops])).toEqual(
      expect.arrayContaining([
        ["alpha", "CUD"],
        ["beta", "CU"],
        ["gamma", "R"],
      ]),
    );
  });

  it("counts an old write as a writer and says so", async () => {
    const { dir, on } = await ledgerHub();
    const alpha = on("alpha");
    await ok(alpha.patch(`/api/relationships/${await relOf(alpha)}`, { dataAccess: [{ asset: "audit_log", ops: "D" }] }));
    const beta = on("beta");
    const rel = await relOf(beta);
    // An old write, as 0.8.0 stored it.
    rewrite(path.join(dir, "beta"), (ws) => {
      for (const s of ws.model.softwareSystems)
        for (const r of s.relationships) if (r.id === rel) r.properties = { ...(r.properties ?? {}), "dp.data.access": `[{"asset": "audit_log", "mode": "write"}]` };
    });
    const { app } = createHubApp(dir, {});
    const fresh = new Client("", {}, app, { "X-DP-Project": "alpha" });
    expect(await multiWriter(fresh)).toBe('Table "audit_log" in Ledger is changed by 2 projects: alpha (D), beta (an old write)');
  });
});
