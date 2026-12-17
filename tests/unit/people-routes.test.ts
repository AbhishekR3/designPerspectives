/** People and roles routes, dp roles, and role changes in diffs (Wave 26 step 3): the code runs as built; the full suite is step 4's. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diffModels } from "../../src/core/diff.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, rolesPath, serializeRoles, usedRoles } from "../../src/core/roles.js";
import { changeUser, readUsers, usersPath } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { client, Client, demoDir, ok, tmpDir, writeTestUsers } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });

/** The presets with `extra` added to Engineer, as a roles.json text. */
const engineerWith = (...extra: string[]) => {
  const r = presetRoles();
  r[1]!.permissions.push(...(extra as never[]));
  return serializeRoles(r);
};

describe("people routes, single project", () => {
  it("list, add (one-time password, no-store), role change, guard, reset ends sessions, remove", async () => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    const arch = await c.as("architect");
    const list = await arch.get("/api/people");
    expect(list.status).toBe(200);
    expect(list.text).not.toMatch(/scrypt|password/);
    const body = list.json();
    expect(body.projects).toEqual([expect.objectContaining({ id: null, canManage: true })]);
    expect(body.people.map((p: any) => [p.name, p.access[0].role, p.access[0].roleName])).toEqual([
      ["architect", "architect", "Architect"],
      ["engineer", "engineer", "Engineer"],
      ["viewer", "viewer", "Viewer"],
    ]);

    const viewer = await c.as("viewer");
    const refused = await viewer.get("/api/people");
    expect(refused.status).toBe(403);
    expect(refused.text).toContain("people.manage");

    const added = await arch.post("/api/people", { name: "sam", role: "engineer" });
    expect(added.status, added.text).toBe(200);
    expect(added.headers.get("cache-control")).toBe("no-store");
    const pw = added.json().password as string;
    expect(fs.readFileSync(usersPath(dir), "utf-8")).not.toContain(pw);
    const sam = await c.as("sam", pw);
    expect((await sam.post("/api/people", { name: "x", role: "viewer" })).status).toBe(403);

    await ok(arch.patch("/api/people/sam", { role: "viewer" }));
    expect(readUsers(usersPath(dir))!.find((u) => u.name === "sam")!.role).toBe("viewer");
    expect((await arch.patch("/api/people/sam", { role: "boss" })).text).toContain("Roles: architect, engineer, viewer");
    const guard = await arch.patch("/api/people/architect", { role: "viewer" });
    expect(guard.status).toBe(422);
    expect(guard.text).toContain("people.manage");

    const reset = await arch.post("/api/people/sam/password");
    expect(reset.status).toBe(200);
    expect(reset.headers.get("cache-control")).toBe("no-store");
    expect((await sam.get("/api/state")).status).toBe(401); // signed out
    await c.as("sam", reset.json().password);

    expect((await arch.delete("/api/people/nobody")).status).toBe(404);
    await ok(arch.delete("/api/people/sam"));
    expect((await arch.delete("/api/people/architect")).status).toBe(422); // the last manager
  });

  it("a manager without hub.admin changes a role but never a hub permission", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    changeUser(usersPath(dir), "engineer", { role: "architect", hub: [] }); // manages the project, holds no hub permission
    const c = new Client(dir);
    const lead = await c.as("engineer");
    const r = await lead.patch("/api/people/viewer", { role: "architect" });
    expect(r.status, r.text).toBe(200);
    expect(r.json().person.hub).toBeNull(); // not shown without hub.admin
    expect(readUsers(usersPath(dir))!.find((u) => u.name === "viewer")).toMatchObject({ role: "architect", hub: [] });
    expect((await lead.put("/api/people/viewer/hub", { hub: ["credentials"] })).status).toBe(403);
    expect((await lead.post("/api/people", { name: "x", role: "viewer" })).status).toBe(403);
  });

  it("sign-in off: no accounts (409 on changes), the roles routes work", async () => {
    const c = client(demoDir());
    expect(await ok(c.get("/api/people"))).toEqual({ signIn: false, hubAdmin: false, projects: [], people: [] });
    expect((await c.post("/api/people", { name: "x", role: "viewer" })).status).toBe(409);
    const roles = await ok(c.get("/api/roles"));
    expect(roles.roles.map((r: any) => r.id)).toEqual(["architect", "engineer", "viewer"]);
    expect(roles).toMatchObject({ source: "presets", problem: null, canManage: true, pending: false });
  });
});

describe("roles routes", () => {
  it("save, pending, accept with the hash shown, refusals", async () => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    const arch = await c.as("architect");
    const viewer = await c.as("viewer");
    expect(await ok(viewer.get("/api/roles"))).toMatchObject({ canManage: false, pending: null });
    expect((await viewer.get("/api/roles/pending")).status).toBe(403);
    expect((await viewer.put("/api/roles", { roles: presetRoles() })).status).toBe(403);

    const r = presetRoles();
    r[2]!.permissions.push("checklist");
    const saved = await ok(arch.put("/api/roles", { roles: r }));
    expect(saved.diff.lines).toContain("Viewer gains `checklist`.");
    expect(usedRoles(dir).source).toBe("accepted");

    fs.writeFileSync(rolesPath(dir), engineerWith("draft.apply"));
    const p = await ok(arch.get("/api/roles/pending"));
    expect(p.pending.diff.lines).toContain("Engineer gains `draft.apply`.");
    expect(p.pending.diff.lines).toContain("engineer gains `draft.apply`.");
    expect((await arch.put("/api/roles", { roles: r })).status).toBe(409); // not written over unseen
    expect((await arch.post("/api/roles/accept", { hash: "0000" })).status).toBe(409);
    expect(usedRoles(dir).roles[1]!.permissions).not.toContain("draft.apply"); // nothing granted before the accept
    await ok(arch.post("/api/roles/accept", { hash: p.pending.hash }));
    expect(usedRoles(dir).roles[1]!.permissions).toContain("draft.apply");
    expect((await ok(arch.get("/api/roles/pending"))).pending).toBeNull();
  });
});

describe("people routes in a hub", () => {
  it("hub-level: every project for hub.admin, a role per project, the hub list", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir);
    const c = new Client("", {}, createHubApp(dir).app);
    const arch = await c.as("architect");
    const list = await ok(arch.get("/api/people"));
    expect(list.hubAdmin).toBe(true);
    expect(list.projects.map((p: any) => p.id)).toEqual(expect.arrayContaining(["onboarding", "payments"]));
    expect(list.people[0].hub).toEqual(["hub.admin", "credentials", "bmo.settings"]);
    const r = await ok(arch.patch("/api/people/engineer", { project: "payments", role: "none" }));
    const pay = list.projects.findIndex((p: any) => p.id === "payments");
    expect(r.person.access[pay]).toMatchObject({ role: "none", roleName: null, own: true });
    expect((await arch.patch("/api/people/engineer", { project: "nowhere", role: "viewer" })).status).toBe(404);
    await ok(arch.put("/api/people/viewer/hub", { hub: ["credentials"] }));
    expect(readUsers(usersPath(dir))!.find((u) => u.name === "viewer")!.hub).toEqual(["credentials"]);
    const eng = await c.as("engineer");
    expect((await eng.get("/api/people")).status).toBe(403);
  });
});

describe("role changes in diffs, never in drafts", () => {
  it("dp diff shows a role change in plain words; a draft never carries or applies roles.json", () => {
    const dir = demoDir({ withSampleDraft: true });
    const project = new Project(dir);
    const snap = { workspace: project.workspace, sidecar: project.sidecar, decisions: project.decisions };
    const cs = diffModels({ ...snap, roles: null }, { ...snap, roles: JSON.parse(engineerWith("draft.apply")).roles }, "x");
    expect(cs.settings).toEqual([expect.objectContaining({ kind: "role", name: "Role Engineer gains draft.apply", change: "changed" })]);
    expect(diffModels(snap, { ...snap, roles: [] }, "x").settings).toEqual([]); // compared only when both sides give roles

    fs.writeFileSync(rolesPath(dir), engineerWith("draft.apply"));
    const before = fs.readFileSync(rolesPath(dir), "utf-8");
    const drafts = new Drafts(project);
    const id = drafts.create("Try roles");
    expect(fs.readdirSync(path.join(dir, "architecture", "drafts", id))).not.toContain("roles.json");
    drafts.get(id).edit((ws) => {
      ws.name = "Renamed";
    });
    drafts.apply(id);
    expect(fs.readFileSync(rolesPath(dir), "utf-8")).toBe(before);
  });
});

describe("dp roles and dp users", () => {
  it("list, accept (exit 0, then nothing to accept), a role the project defines", () => {
    const dir = demoDir();
    expect(dp("users", "init", dir).status).toBe(0);
    const r = presetRoles();
    r.push({ id: "reviewer", name: "Reviewer", permissions: ["open", "comment", "people.manage"], defaultLens: "architect", cannotSee: [] });
    fs.writeFileSync(rolesPath(dir), serializeRoles(r));
    expect(dp("users", "add", "sam", "--role", "reviewer", dir).stderr).toContain("Roles: architect, engineer, viewer");
    const list = dp("roles", "list", dir);
    expect(list.stdout).toContain("New role Reviewer");
    const accept = dp("roles", "accept", dir);
    expect(accept.status, accept.stderr).toBe(0);
    expect(dp("roles", "accept", dir).stdout).toContain("Nothing to accept.");
    expect(dp("users", "add", "sam", "--role", "reviewer", dir).status).toBe(0);
    fs.writeFileSync(rolesPath(dir), "{");
    expect(dp("roles", "accept", dir).status).toBe(1);
  });
});
