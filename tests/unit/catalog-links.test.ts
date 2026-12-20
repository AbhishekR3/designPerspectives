/** Catalog usage names and "Update from catalog" (Wave 27, HUB-06): a usage entry carries the copy's own name, a project the person cannot open is not listed, and a sync takes only the name, description and technology. */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { rolesFor } from "../../src/core/roles.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, ok, ROLE_USERS, tmpDir, writeTestUsers } from "./helpers.js";

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of closers.splice(0)) await f();
});

function hub(opts: { users?: boolean; edit?: (dir: string) => void } = {}) {
  const dir = tmpDir();
  copyDemoHub(dir);
  if (opts.users) writeTestUsers(dir, ROLE_USERS);
  opts.edit?.(dir);
  const { app, hub: h } = createHubApp(dir);
  closers.push(() => h.close());
  return { dir, c: new Client("", {}, app) };
}
const on = (c: Client, project: string) => new Client("", {}, c.app, { ...c.headers, "X-DP-Project": project });
const usedBy = async (c: Client, catalogId: string) => (await ok(c.get("/api/catalog/usage"))).elements.find((e: any) => e.catalogId === catalogId);
const element = async (c: Client, id: string) => (await ok(c.get("/api/state"))).elements.find((e: any) => e.id === id);

describe("a usage entry names the copy", () => {
  it("usedBy[].name is the copy's own name, for every project that uses the entry", async () => {
    const { c } = hub();
    const entry = await usedBy(c, "customer-db");
    expect(entry.usedBy.map((u: any) => [u.project, u.elementId, u.name])).toEqual([
      ["onboarding", "customer-db", "Customer DB"],
      ["payments", "customer-db", "Customer DB"],
    ]);
    for (const u of entry.usedBy) expect(Object.keys(u)).toEqual(["project", "elementId", "name", "drift"]);
    // A system and an entry nobody uses.
    expect((await usedBy(c, "identity-provider")).usedBy.map((u: any) => u.name)).toEqual(["Identity Provider", "Identity Provider"]);
    expect((await usedBy(c, "e-mail-service")).usedBy).toEqual([]);
  });

  it("is the name the copy has now, not the catalog's, when the copy cannot take a new one", async () => {
    const { c } = hub();
    const pay = on(c, "payments");
    const { id } = await ok(pay.post("/api/elements/from-catalog", { catalogId: "e-mail-service" }));
    expect((await usedBy(c, "e-mail-service")).usedBy).toMatchObject([{ project: "payments", elementId: id, name: "E-mail Service" }]);
    // Another element already has the name the catalog moves to: the copy keeps its own.
    await ok(pay.post("/api/elements", { kind: "softwareSystem", name: "Mail" }));
    await ok(on(c, "catalog").patch("/api/elements/e-mail-service", { name: "Mail" }));
    const entry = await usedBy(c, "e-mail-service");
    expect(entry.name).toBe("Mail");
    expect(entry.usedBy).toMatchObject([{ project: "payments", elementId: id, name: "E-mail Service", drift: ["name"] }]);
    // A copy renamed after being unlinked and linked again takes the catalog's name once more.
    await ok(pay.patch(`/api/elements/${(await ok(pay.get("/api/state"))).elements.find((e: any) => e.name === "Mail").id}`, { name: "Mail (old)" }));
    await ok(pay.post(`/api/elements/${id}/catalog/sync`));
    expect((await usedBy(c, "e-mail-service")).usedBy).toMatchObject([{ name: "Mail", drift: [] }]);
  });
});

describe("a project the person cannot open is not listed", () => {
  const onlyPeopleIAdd = (dir: string) => {
    const file = path.join(dir, "hub.json");
    const h = JSON.parse(fs.readFileSync(file, "utf-8"));
    h.projects.find((p: any) => p.id === "payments").onlyPeopleIAdd = true;
    fs.writeFileSync(file, JSON.stringify(h, null, 2) + "\n");
  };

  it("with “Only people I add”, a person with no role of their own there does not see the project's copy", async () => {
    const { dir, c } = hub({ users: true, edit: onlyPeopleIAdd });
    const viewer = await c.as("viewer");
    expect((await on(viewer, "payments").get("/api/state")).status).toBe(403);
    const entry = await usedBy(viewer, "customer-db");
    expect(entry.usedBy.map((u: any) => u.project)).toEqual(["onboarding"]);
    expect(JSON.stringify(await ok(viewer.get("/api/catalog/usage")))).not.toContain('"project":"payments"');
    // Someone given a role of their own there sees it.
    const file = usersPath(dir);
    setRole(file, "engineer", "engineer", "payments", [{ id: "payments", roles: rolesFor(path.join(dir, "payments")), onlyPeopleIAdd: true }]);
    const eng = await c.as("engineer");
    expect((await on(eng, "payments").get("/api/state")).status).toBe(200);
    expect((await usedBy(eng, "customer-db")).usedBy.map((u: any) => [u.project, u.name])).toEqual([
      ["onboarding", "Customer DB"],
      ["payments", "Customer DB"],
    ]);
  });

  it("with no access to a project, a person sees none of its copies", async () => {
    const { dir, c } = hub({ users: true });
    setRole(usersPath(dir), "viewer", "none", "onboarding");
    const viewer = await c.as("viewer");
    expect((await usedBy(viewer, "customer-db")).usedBy.map((u: any) => u.project)).toEqual(["payments"]);
    const arch = await c.as("architect");
    expect((await usedBy(arch, "customer-db")).usedBy.map((u: any) => u.project)).toEqual(["onboarding", "payments"]);
  });
});

describe("Update from catalog", () => {
  it("takes the name, the description and the technology, and leaves the owner, notes, cost and tags alone", async () => {
    const { c } = hub();
    const pay = on(c, "payments");
    await ok(pay.post("/api/tag-groups", { name: "Tier", values: [{ name: "Tier 1", color: "#c00" }] }));
    await ok(pay.patch("/api/elements/customer-db", { owner: "DBA team", notes: "Our own note", cost: [{ item: "Hosting", monthly: 120 }], tags: { Tier: "Tier 1" } }));
    const mine = await element(pay, "customer-db");
    expect(mine).toMatchObject({ owner: "DBA team", notes: "Our own note", tags: { Tier: "Tier 1" } });
    // The catalog moves on; its copies follow (HUB-07), and the explicit update has nothing left to do.
    const cat = on(c, "catalog");
    await ok(
      cat.patch("/api/elements/customer-db", {
        description: "Customers and accounts.",
        technology: ["PostgreSQL 16"],
        owner: "Catalog owner",
        notes: "Catalog note",
        cost: [{ item: "Other", monthly: 1 }],
      }),
    );
    await ok(pay.post("/api/elements/customer-db/catalog/sync"));
    const after = await element(pay, "customer-db");
    expect(after).toMatchObject({ name: "Customer DB", description: "Customers and accounts.", technologies: ["PostgreSQL 16"] });
    expect(after.owner).toBe("DBA team");
    expect(after.notes).toBe("Our own note");
    expect(after.tags).toEqual({ Tier: "Tier 1" });
    expect(after.cost).toEqual(mine.cost);
    // The other project's copy takes the same three fields and keeps whatever it has of its own.
    const other = await element(on(c, "onboarding"), "customer-db");
    expect(other).toMatchObject({ description: "Customers and accounts.", technologies: ["PostgreSQL 16"] });
    expect(other.owner).not.toBe("Catalog owner");
    expect(other.notes).not.toBe("Catalog note");
  });

  it("the explicit update after a name conflict takes the name and still leaves the project's own fields", async () => {
    const { c } = hub();
    const pay = on(c, "payments");
    const { id } = await ok(pay.post("/api/elements/from-catalog", { catalogId: "e-mail-service" }));
    await ok(pay.patch(`/api/elements/${id}`, { owner: "Mail team", notes: "ours" }));
    const blocker = await ok(pay.post("/api/elements", { kind: "softwareSystem", name: "Mail" }));
    await ok(on(c, "catalog").patch("/api/elements/e-mail-service", { name: "Mail", description: "Sends the e-mail." }));
    expect((await element(pay, id)).name).toBe("E-mail Service");
    expect((await pay.post(`/api/elements/${id}/catalog/sync`)).status).toBe(422); // another element is called Mail
    await ok(pay.patch(`/api/elements/${blocker.id}`, { name: "Mailer" }));
    await ok(pay.post(`/api/elements/${id}/catalog/sync`));
    expect(await element(pay, id)).toMatchObject({ name: "Mail", description: "Sends the e-mail.", owner: "Mail team", notes: "ours" });
  });
});
