/** Wave 26b server pieces: "only people I add" for a new hub project, the shared role and access words the People and permissions page computes (same as the server's), "What can Sam do here?", the lens list of GET /api/roles and canManagePeople. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { initProject } from "../../src/core/project.js";
import { acceptedPath, diffRoles as coreDiffRoles, presetRoles, roleChangeText as coreRoleChangeText, serializeRoles } from "../../src/core/roles.js";
import { hashPassword, onlyPeopleIAdd, readUsers, usersPath, UsersError, writeUsers, roleIn as coreRoleIn, type UserEntry } from "../../src/core/users.js";
import { copyDemoHub, createHubApp, HUB_FILE, ONLY_PEOPLE_I_ADD_OFF } from "../../src/server/hub.js";
import { HUB_PERMISSIONS, PRESETS, type RoleDef } from "../../src/shared/permissions.js";
import { accessChange, diffRoles, heldGroups, holdersIn, hubChangeLines, NO_ACCESS, roleChangeText, roleIn, whatCanDo } from "../../src/shared/roleWords.js";
import { Client, client, demoDir, ok, TEST_HASH, testPassword, tmpDir, writeTestUsers } from "./helpers.js";

function demoHub(): string {
  const dir = tmpDir();
  copyDemoHub(dir);
  return dir;
}
const hubClient = (dir: string, opts = {}) => new Client("", {}, createHubApp(dir, opts).app);
const on = (c: Client, project: string) => new Client("", {}, c.app, { ...c.headers, "X-DP-Project": project });
const usersText = (dir: string) => fs.readFileSync(usersPath(dir), "utf-8");

/** The users file text with every entry's role in `project` taken out (what the file was before a change about it). */
function without(dir: string, project: string): string {
  const users = readUsers(usersPath(dir))!.map((u) => {
    if (!u.projects) return u;
    const { [project]: _gone, ...rest } = u.projects;
    const out: UserEntry = { ...u, projects: rest };
    if (!Object.keys(rest).length) delete out.projects;
    return out;
  });
  const file = path.join(tmpDir(), "users.json");
  writeUsers(file, users);
  return fs.readFileSync(file, "utf-8");
}

describe('"only people I add" (SEC-05)', () => {
  it("everyone else gets no access, the creator keeps a role that manages it, the users file is otherwise unchanged", async () => {
    const dir = demoHub();
    writeTestUsers(dir);
    // A person with a role of their own in another project: that entry must stay as it is.
    const users = readUsers(usersPath(dir))!;
    users.find((u) => u.name === "engineer")!.projects = { payments: "viewer" };
    writeUsers(usersPath(dir), users);
    const before = usersText(dir);
    const arch = await hubClient(dir).as("architect");

    const made = await ok(arch.post("/api/hub/projects", { id: "cards", name: "Cards", onlyPeopleIAdd: true }));
    expect(made).toEqual({ id: "cards", onlyPeopleIAdd: { role: "architect", roleName: "Architect", noAccess: ["engineer", "viewer"] } });
    const after = readUsers(usersPath(dir))!;
    expect(after.map((u) => [u.name, roleIn(u, "cards")])).toEqual([
      ["architect", "architect"],
      ["engineer", NO_ACCESS],
      ["viewer", NO_ACCESS],
    ]);
    // The creator's own role there manages it: their entry is not touched.
    expect(after.find((u) => u.name === "architect")!.projects).toBeUndefined();
    expect(after.find((u) => u.name === "engineer")!.projects).toEqual({ payments: "viewer", cards: NO_ACCESS });
    // Nothing else changed, byte for byte.
    expect(without(dir, "cards")).toBe(before);

    // The others do not see it and cannot open it; the creator manages it.
    const eng = await hubClient(dir).as("engineer");
    expect((await ok(eng.get("/api/hub"))).projects.map((p: any) => p.id)).not.toContain("cards");
    expect((await on(eng, "cards").get("/api/state")).status).toBe(403);
    expect((await ok(on(arch, "cards").get("/api/roles"))).canManage).toBe(true);
    // Giving someone a role there is the ordinary PATCH.
    await ok(arch.patch("/api/people/engineer", { project: "cards", role: "engineer" }));
    await ok(on(eng, "cards").get("/api/state"));
  });

  it("a creator whose own role there cannot manage it gets Architect there", async () => {
    const dir = demoHub();
    writeTestUsers(dir, [
      { name: "architect", role: "architect" },
      { name: "ops", role: "viewer" },
    ]);
    const users = readUsers(usersPath(dir))!;
    users.find((u) => u.name === "ops")!.hub = ["hub.admin"];
    writeUsers(usersPath(dir), users);
    const ops = await hubClient(dir).as("ops");
    const made = await ok(ops.post("/api/hub/projects", { id: "cards", onlyPeopleIAdd: true }));
    expect(made.onlyPeopleIAdd).toEqual({ role: "architect", roleName: "Architect", noAccess: ["architect"] });
    const after = readUsers(usersPath(dir))!;
    expect(after.find((u) => u.name === "ops")).toMatchObject({ role: "viewer", projects: { cards: "architect" }, hub: ["hub.admin"] });
    expect(
      roleIn(
        after.find((u) => u.name === "architect")!,
        "cards",
      ),
    ).toBe(NO_ACCESS);
    expect((await ok(on(ops, "cards").get("/api/roles"))).canManage).toBe(true);
  });

  it("refused when the project defines no role that manages it; nothing is written and the project is not listed", async () => {
    const dir = demoHub();
    writeTestUsers(dir);
    // An existing folder whose accepted roles give nobody `people.manage` (adopted as it is).
    const root = path.join(dir, "legacy");
    initProject(root, { name: "Legacy" });
    fs.mkdirSync(path.dirname(acceptedPath(root)), { recursive: true });
    fs.writeFileSync(acceptedPath(root), serializeRoles(presetRoles().map((r) => ({ ...r, permissions: r.permissions.filter((p) => p !== "people.manage") }))));
    const before = usersText(dir);
    const hubBefore = fs.readFileSync(path.join(dir, HUB_FILE), "utf-8");
    const arch = await hubClient(dir).as("architect");
    const r = await arch.post("/api/hub/projects", { id: "legacy", adopt: true, onlyPeopleIAdd: true });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("people.manage");
    expect(usersText(dir)).toBe(before);
    expect(fs.readFileSync(path.join(dir, HUB_FILE), "utf-8")).toBe(hubBefore);
    // The folder that already held a model is still asked about first (409), before anything is written.
    const asked = await arch.post("/api/hub/projects", { id: "legacy", onlyPeopleIAdd: true });
    expect(asked.status).toBe(409);
    expect(usersText(dir)).toBe(before);
  });

  it("the function: one guarded write, unknown creator or project refused", () => {
    const dir = tmpDir();
    const file = usersPath(dir);
    writeUsers(
      file,
      ["ann", "bo"].map((name, i) => ({ name, role: i ? "engineer" : "architect", password: hashPassword(testPassword(name), TEST_HASH) })),
    );
    const before = fs.readFileSync(file, "utf-8");
    const scopes = [{ id: "pay", roles: PRESETS }];
    expect(() => onlyPeopleIAdd(file, "new", "ann", scopes)).toThrow(/not known/);
    expect(() => onlyPeopleIAdd(file, "pay", "zed", scopes)).toThrow(UsersError);
    expect(() => onlyPeopleIAdd(file, "Not An Id", "ann", scopes)).toThrow(/not a project ID/);
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
    // The creator's name is matched without case, as at sign-in.
    expect(onlyPeopleIAdd(file, "pay", "ANN", scopes)).toMatchObject({ role: { id: "architect" }, roleSet: false, noAccess: ["bo"] });
    expect(readUsers(file)!.map((u) => coreRoleIn(u, "pay"))).toEqual(["architect", NO_ACCESS]);
  });

  it("with sign-in off it is refused (there are no people), and nothing is made", async () => {
    const dir = demoHub();
    const c = hubClient(dir);
    const r = await c.post("/api/hub/projects", { id: "cards", onlyPeopleIAdd: true });
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe(ONLY_PEOPLE_I_ADD_OFF);
    expect(fs.existsSync(path.join(dir, "cards"))).toBe(false);
    expect(fs.existsSync(usersPath(dir))).toBe(false);
    expect(await ok(c.post("/api/hub/projects", { id: "cards", onlyPeopleIAdd: false }))).toEqual({ id: "cards", onlyPeopleIAdd: null });
  });

  it("needs hub.admin, a boolean, and a writable server; without it the users file is not written", async () => {
    const dir = demoHub();
    writeTestUsers(dir);
    const before = usersText(dir);
    const eng = await hubClient(dir).as("engineer");
    const refused = await eng.post("/api/hub/projects", { id: "cards", onlyPeopleIAdd: true });
    expect(refused.status).toBe(403);
    expect(refused.text).toContain("hub.admin");
    const arch = await hubClient(dir).as("architect");
    expect((await arch.post("/api/hub/projects", { id: "cards", onlyPeopleIAdd: "yes" })).status).toBe(422);
    expect((await (await hubClient(dir, { readOnly: true }).as("architect")).post("/api/hub/projects", { id: "cards", onlyPeopleIAdd: true })).status).toBe(403);
    expect(await ok(arch.post("/api/hub/projects", { id: "cards" }))).toEqual({ id: "cards", onlyPeopleIAdd: null });
    expect(usersText(dir)).toBe(before);
  });
});

/** The presets changed as a person might on the Roles tab. */
function edited(): RoleDef[] {
  const r = presetRoles();
  r[1]!.permissions.push("draft.apply");
  r[2]!.name = "Reader";
  r[2]!.defaultLens = "engineer";
  return [...r, { id: "reviewer", name: "Reviewer", permissions: ["open", "comment", "comment.moderate"], defaultLens: "architect", cannotSee: [] }];
}

describe("the role diff is shared: the page's preview is what the server writes", () => {
  it("src/core/roles.ts re-exports the shared functions, and the shared module has no Node or DOM imports", () => {
    expect(coreDiffRoles).toBe(diffRoles);
    expect(coreRoleChangeText).toBe(roleChangeText);
    expect(coreRoleIn).toBe(roleIn);
    const text = fs.readFileSync(path.resolve("src/shared/roleWords.ts"), "utf-8");
    const from = [...text.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(from.every((f) => f!.startsWith("./"))).toBe(true);
    expect(text).not.toMatch(/\b(window|document|process|require)\b\./);
  });

  it("single project: diffRoles over GET /api/roles and GET /api/people equals the answer of PUT /api/roles", async () => {
    const dir = demoDir();
    const arch = await client(dir, { users: true }).as("architect");
    const info = await ok(arch.get("/api/roles"));
    const people = await ok(arch.get("/api/people"));
    const next = edited();
    const preview = diffRoles(info.roles, next, holdersIn(people, null), null);
    const saved = await ok(arch.put("/api/roles", { roles: next }));
    expect(saved.diff).toEqual(preview);
    expect(preview.lines).toEqual([
      "Engineer gains `draft.apply`.",
      "Viewer is renamed Reader.",
      "Reader starts in the engineer lens instead of architect.",
      "New role Reviewer with `open`, `comment`, `comment.moderate`.",
      "engineer gains `draft.apply`.",
    ]);
    expect(preview.roles.map(roleChangeText)).toEqual([
      "Role Engineer gains draft.apply",
      "Role Reader renamed from Viewer; starts in the engineer lens",
      "New role Reviewer with open, comment, comment.moderate",
    ]);
  });

  it("hub: the column of the project, people with no access there gain nothing", async () => {
    const dir = demoHub();
    writeTestUsers(dir);
    const users = readUsers(usersPath(dir))!;
    users.find((u) => u.name === "viewer")!.projects = { payments: "engineer" };
    users.find((u) => u.name === "engineer")!.projects = { payments: NO_ACCESS };
    writeUsers(usersPath(dir), users);
    const arch = await hubClient(dir).as("architect");
    const info = await ok(on(arch, "payments").get("/api/roles"));
    const people = await ok(arch.get("/api/people"));
    const next = edited();
    const preview = diffRoles(info.roles, next, holdersIn(people, "payments"), null);
    expect(preview.people).toEqual([{ name: "viewer", gained: ["draft.apply"], lost: [] }]);
    expect((await ok(on(arch, "payments").put("/api/roles", { roles: next }))).diff).toEqual(preview);
    // A column the list does not have names nobody (as the server's own diff with sign-in off).
    expect(holdersIn(people, "nowhere")).toEqual([]);
    expect(holdersIn({ projects: [], people: [] }, null)).toEqual([]);
  });

  it("the accept panel's diff (GET /api/roles/pending) is the same shared diff", async () => {
    const dir = demoDir();
    const arch = await client(dir, { users: true }).as("architect");
    fs.writeFileSync(path.join(dir, "architecture", "roles.json"), serializeRoles(edited()));
    const people = await ok(arch.get("/api/people"));
    const pending = (await ok(arch.get("/api/roles/pending"))).pending;
    expect(pending.diff).toEqual(diffRoles(presetRoles(), edited(), holdersIn(people, null), null));
  });
});

describe("a person's access in words", () => {
  const roles = PRESETS;
  it("role to role, to and from no access, a role the project does not define, no change", () => {
    expect(accessChange("Sam", "engineer", "viewer", roles, "Payments")).toEqual({
      line: "Sam: Engineer to Viewer in Payments.",
      gained: [],
      lost: ["draft.create", "draft.edit", "draft.discard", "code", "import", "testing", "checklist"],
      lines: ["Sam: Engineer to Viewer in Payments.", "Sam loses `draft.create`, `draft.edit`, `draft.discard`, `code`, `import`, `testing`, `checklist`."],
    });
    expect(accessChange("Sam", "engineer", NO_ACCESS, roles, "Payments")!.line).toBe("Sam: no access in Payments (was Engineer).");
    expect(accessChange("Sam", NO_ACCESS, "viewer", roles, "Payments")!.lines).toEqual(["Sam: Viewer in Payments (had no access).", "Sam gains `open`, `comment`, `bmo.run`."]);
    expect(accessChange("Sam", "old", "viewer", roles)!.line).toBe('Sam: "old" (not a role here) to Viewer.');
    expect(accessChange("Sam", "viewer", "engineer", roles, "everywhere")!.line).toBe("Sam: Viewer to Engineer everywhere.");
    expect(accessChange("Sam", "viewer", "viewer", roles, "Payments")).toBeNull();
    // With names only (PeopleProject.roles), the line without gains and losses.
    expect(
      accessChange("Sam", "engineer", "viewer", [
        { id: "engineer", name: "Engineer" },
        { id: "viewer", name: "Viewer" },
      ]),
    ).toEqual({
      line: "Sam: Engineer to Viewer.",
      gained: [],
      lost: [],
      lines: ["Sam: Engineer to Viewer."],
    });
  });

  it("hub permissions gained and lost", () => {
    expect(hubChangeLines("Sam", [], ["credentials", "hub.admin"])).toEqual(["Sam gains the hub permissions `hub.admin`, `credentials`."]);
    expect(hubChangeLines("Sam", ["hub.admin", "bmo.settings"], ["bmo.settings", "credentials"])).toEqual(["Sam gains the hub permission `credentials`.", "Sam loses the hub permission `hub.admin`."]);
    expect(hubChangeLines("Sam", ["hub.admin"], ["hub.admin"])).toEqual([]);
  });
});

describe('"What can Sam do here?"', () => {
  it("a role's permissions in the page's groups with their sentences, and the hub permissions", () => {
    const w = whatCanDo("viewer", PRESETS, []);
    expect(w.role).toEqual({ id: "viewer", name: "Viewer", defaultLens: "architect" });
    expect(w.noAccess).toBeNull();
    expect(w.groups.map((g) => [g.group, g.permissions.map((p) => p.name)])).toEqual([
      ["See", ["open"]],
      ["Comment", ["comment"]],
      ["BMO", ["bmo.run"]],
    ]);
    expect(w.groups[0]!.permissions[0]!.text).toBe("Open the project and read everything in it.");
    expect(w.hub).toEqual([]);
    expect(whatCanDo("viewer", PRESETS, null).hub).toBeNull();
    expect(whatCanDo("architect", PRESETS, ["credentials"]).hub!.map((p) => p.name)).toEqual(["credentials"]);
    expect(whatCanDo("architect", PRESETS, [...HUB_PERMISSIONS], { readOnlyServer: true }).groups.flatMap((g) => g.permissions.map((p) => p.name))).toEqual(["open", "bmo.run"]);
  });

  it("no access: none, a role the project does not define, a role without open", () => {
    expect(whatCanDo(NO_ACCESS, PRESETS, [])).toMatchObject({ role: null, groups: [], noAccess: expect.stringContaining("No access") });
    expect(whatCanDo("boss", PRESETS, []).noAccess).toContain('"boss" is not one this project defines');
    const shut = [{ id: "shut", name: "Shut", permissions: ["comment" as const], defaultLens: "architect", cannotSee: [] }];
    expect(whatCanDo("shut", shut, ["hub.admin"])).toMatchObject({ role: null, groups: [], noAccess: expect.stringContaining("`open`"), hub: [{ name: "hub.admin" }] });
  });

  it('"What can I do here?" from AppState.permissions gives the same list as whatCanDo for that person', async () => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    for (const name of ["architect", "engineer", "viewer"]) {
      const state = await ok((await c.as(name)).get("/api/state"));
      const u = readUsers(usersPath(dir))!.find((x) => x.name === name)!;
      const { role: _r, noAccess: _n, ...them } = whatCanDo(name, PRESETS, name === "architect" ? [...HUB_PERMISSIONS] : []);
      expect(heldGroups(state.permissions), name).toEqual(them);
      expect(state.me.roleName).toBe(PRESETS.find((r) => r.id === u.role)!.name);
    }
  });
});

describe("what the page reads besides", () => {
  it("GET /api/roles lists the lenses a role may start in (built-in, then the project's own)", async () => {
    const info = await ok(client().get("/api/roles"));
    expect(info.lenses.slice(0, 2).map((l: any) => l.id)).toEqual(["engineer", "architect"]);
    expect(info.lenses.map((l: any) => l.id)).toContain("security-review");
    expect(info.lenses.every((l: any) => typeof l.name === "string" && Object.keys(l).length === 2)).toBe(true);
  });

  it("GET /api/hub says whether the People and permissions page is for the caller", async () => {
    expect((await ok(client().get("/api/hub"))).canManagePeople).toBe(true); // sign-in off
    const dir = demoHub();
    writeTestUsers(dir);
    const c = hubClient(dir);
    expect((await ok((await c.as("architect")).get("/api/hub"))).canManagePeople).toBe(true);
    expect((await ok((await c.as("engineer")).get("/api/hub"))).canManagePeople).toBe(false);
    // A role that manages one project is enough.
    const users = readUsers(usersPath(dir))!;
    users.find((u) => u.name === "engineer")!.projects = { payments: "architect" };
    writeUsers(usersPath(dir), users);
    expect((await ok((await c.as("engineer")).get("/api/hub"))).canManagePeople).toBe(true);
    // Single project: people.manage there.
    const single = client(demoDir(), { users: true });
    expect((await ok((await single.as("architect")).get("/api/hub"))).canManagePeople).toBe(true);
    expect((await ok((await single.as("viewer")).get("/api/hub"))).canManagePeople).toBe(false);
  });
});
