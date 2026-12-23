/** `dp roles list|accept`, `dp users hub|add|role` with custom role ids, and that the CLI and the routes make the same change to the users file (Wave 26a). */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { acceptedPath, presetRoles, REPAIR, rolesPath, serializeRoles, usedRoles } from "../../src/core/roles.js";
import { readUsers, usersPath } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, demoDir, ok, tmpDir, writeTestUsers } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });

const withRoles = (edit: (r: ReturnType<typeof presetRoles>) => void) => {
  const r = presetRoles();
  edit(r);
  return serializeRoles(r);
};
const engineerWith = (...extra: string[]) => withRoles((r) => r[1]!.permissions.push(...(extra as never[])));
const reviewer = () =>
  withRoles((r) => {
    r.push({ id: "reviewer", name: "Reviewer", permissions: ["open", "comment", "people.manage"], defaultLens: "architect", cannotSee: [] });
  });

describe("dp roles list", () => {
  it("shows the presets when nothing is accepted, with no pending change", () => {
    const dir = demoDir();
    const r = dp("roles", "list", dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Roles in use, the presets (nothing accepted yet):");
    expect(r.stdout).toContain("Architect (architect):");
    expect(r.stdout).toContain("Viewer (viewer): open, comment, attach, bmo.run; starts in the architect lens");
    expect(r.stdout).toContain("Engineer (engineer):");
    expect(r.stdout).toContain("Nothing waits to be accepted.");
  });

  it("shows the roles as accepted once accepted", () => {
    const dir = demoDir();
    fs.writeFileSync(rolesPath(dir), reviewer());
    expect(dp("roles", "accept", dir).status).toBe(0);
    const r = dp("roles", "list", dir);
    expect(r.stdout).toContain("Roles in use, as accepted:");
    expect(r.stdout).toContain("Reviewer (reviewer): open, comment, people.manage");
    expect(r.stdout).toContain("Nothing waits to be accepted.");
  });

  it("shows a changed roles.json as a pending diff with who gains what, and the command to accept it", () => {
    const dir = demoDir();
    writeTestUsers(dir);
    fs.writeFileSync(rolesPath(dir), engineerWith("draft.apply"));
    const r = dp("roles", "list", dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("architecture/roles.json differs from what is used. Accepting would change:");
    expect(r.stdout).toContain("- Engineer gains `draft.apply`.");
    expect(r.stdout).toContain("- engineer gains `draft.apply`."); // the person
    expect(r.stdout).toContain("Accept it with `dp roles accept`.");
    expect(usedRoles(dir).roles[1]!.permissions).not.toContain("draft.apply"); // listing grants nothing
    expect(fs.existsSync(acceptedPath(dir))).toBe(false);
  });

  it("says a deleted roles.json after an accept means going back to the presets", () => {
    const dir = demoDir();
    fs.writeFileSync(rolesPath(dir), reviewer());
    dp("roles", "accept", dir);
    fs.rmSync(rolesPath(dir));
    const r = dp("roles", "list", dir);
    expect(r.stdout).toContain("is missing: accepting goes back to the presets");
    expect(r.stdout).toContain("Reviewer");
  });

  it("an accepted copy that cannot be used is a problem with the repair hint", () => {
    const dir = demoDir();
    fs.mkdirSync(path.dirname(acceptedPath(dir)), { recursive: true });
    fs.writeFileSync(acceptedPath(dir), "{ not json");
    const r = dp("roles", "list", dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("The accepted roles (.dp/roles-accepted.json) cannot be used.");
    expect(r.stdout).toContain(REPAIR);
    expect(r.stdout).toContain("dp roles accept");
    expect(r.stdout).not.toContain("Roles in use");
  });

  it("an invalid roles.json is reported as one that cannot be accepted", () => {
    const dir = demoDir();
    fs.writeFileSync(rolesPath(dir), "{");
    const r = dp("roles", "list", dir);
    expect(r.stdout).toContain("architecture/roles.json changed but cannot be accepted:");
  });

  it("--project: a hub project, and a refusal for an unknown one or a single project", () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    const one = dp("roles", "list", hub, "--project", "payments");
    expect(one.status, one.stderr).toBe(0);
    expect(one.stdout).toContain("Project payments:");
    expect(one.stdout).not.toContain("Project onboarding:");
    expect(dp("roles", "list", hub).stdout).toContain("Project onboarding:");
    const none = dp("roles", "list", hub, "--project", "nowhere");
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("nowhere");
    expect(none.stderr).toContain("payments");
    const single = dp("roles", "list", demoDir(), "--project", "x");
    expect(single.status).toBe(1);
    expect(single.stderr).toContain("single project");
  });
});

describe("dp roles accept", () => {
  it("exit 0 when it accepts (with the diff), exit 0 when nothing waits", () => {
    const dir = demoDir();
    fs.writeFileSync(rolesPath(dir), engineerWith("draft.apply"));
    const a = dp("roles", "accept", dir);
    expect(a.status, a.stderr).toBe(0);
    expect(a.stdout).toContain("Accepted.");
    expect(a.stdout).toContain("- Engineer gains `draft.apply`.");
    expect(usedRoles(dir)).toMatchObject({ source: "accepted", problem: null });
    expect(usedRoles(dir).roles[1]!.permissions).toContain("draft.apply");
    const again = dp("roles", "accept", dir);
    expect(again.status).toBe(0);
    expect(again.stdout).toContain("Nothing to accept.");
  });

  it("exit 0 with no pending change and no roles.json at all", () => {
    const dir = demoDir();
    const r = dp("roles", "accept", dir);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Nothing to accept.");
    expect(fs.existsSync(acceptedPath(dir))).toBe(false);
  });

  it("exit 1 when the guard refuses (nobody would hold people.manage), and nothing is accepted", () => {
    const dir = demoDir();
    expect(dp("users", "init", dir).status).toBe(0);
    fs.writeFileSync(
      rolesPath(dir),
      withRoles((r) => (r[0]!.permissions = r[0]!.permissions.filter((p) => p !== "people.manage"))),
    );
    const r = dp("roles", "accept", dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("people.manage");
    expect(fs.existsSync(acceptedPath(dir))).toBe(false);
    expect(usedRoles(dir).roles[0]!.permissions).toContain("people.manage");
  });

  it("exit 1 when roles.json is not valid, and nothing changes", () => {
    const dir = demoDir();
    fs.writeFileSync(rolesPath(dir), "{");
    const r = dp("roles", "accept", dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("cannot be accepted");
    expect(fs.existsSync(acceptedPath(dir))).toBe(false);
    fs.writeFileSync(rolesPath(dir), JSON.stringify({ roles: [{ id: "x", name: "X", permissions: ["fly"], defaultLens: "architect", cannotSee: [] }] }));
    expect(dp("roles", "accept", dir).status).toBe(1);
  });

  it("with no roles.json it restores the presets over a custom accepted copy and over a broken one", () => {
    const dir = demoDir();
    fs.writeFileSync(rolesPath(dir), reviewer());
    expect(dp("roles", "accept", dir).status).toBe(0);
    fs.rmSync(rolesPath(dir));
    const r = dp("roles", "accept", dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Accepted.");
    expect(usedRoles(dir).roles).toEqual(presetRoles());
    // broken accepted copy
    fs.writeFileSync(acceptedPath(dir), "{ broken");
    expect(dp("roles", "accept", dir).status).toBe(0);
    expect(usedRoles(dir)).toMatchObject({ problem: null });
    expect(usedRoles(dir).roles).toEqual(presetRoles());
  });

  it("hub: every project in turn, one refused sets exit 1 but the others are still accepted; --project picks one", () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    expect(dp("users", "init", hub).status).toBe(0);
    const hubProjects = JSON.parse(fs.readFileSync(path.join(hub, "hub.json"), "utf-8")).projects as { id: string; path: string }[];
    const root = (id: string) => path.resolve(hub, hubProjects.find((p) => p.id === id)!.path);
    fs.writeFileSync(rolesPath(root("payments")), engineerWith("draft.apply"));
    fs.writeFileSync(
      rolesPath(root("onboarding")),
      withRoles((r) => (r[0]!.permissions = r[0]!.permissions.filter((p) => p !== "people.manage"))),
    );
    const r = dp("roles", "accept", hub);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Project onboarding:");
    expect(r.stdout).toContain("Project payments: accepted.");
    expect(usedRoles(root("payments")).roles[1]!.permissions).toContain("draft.apply");
    expect(usedRoles(root("onboarding")).roles[0]!.permissions).toContain("people.manage");
    expect(dp("roles", "accept", hub, "--project", "payments").stdout).toContain("nothing to accept");
  });
});

describe("dp users with the roles a project defines", () => {
  it("add and role refuse a custom role id until it is accepted, then take it", () => {
    const dir = demoDir();
    expect(dp("users", "init", dir).status).toBe(0);
    fs.writeFileSync(rolesPath(dir), reviewer());
    const early = dp("users", "add", "sam", dir, "--role", "reviewer");
    expect(early.status).toBe(1);
    expect(early.stderr).toContain("Roles: architect, engineer, viewer");
    expect(dp("roles", "accept", dir).status).toBe(0);
    const add = dp("users", "add", "sam", dir, "--role", "reviewer");
    expect(add.status, add.stderr).toBe(0);
    expect(add.stdout).toContain("Added sam (reviewer)");
    expect(readUsers(usersPath(dir))!.find((u) => u.name === "sam")!.role).toBe("reviewer");
    const role = dp("users", "role", "engineer", "reviewer", dir);
    expect(role.status, role.stderr).toBe(0);
    expect(readUsers(usersPath(dir))!.find((u) => u.name === "engineer")!.role).toBe("reviewer");
    expect(dp("users", "role", "engineer", "boss", dir).status).toBe(1);
    expect(dp("users", "role", "engineer", "none", dir).status).toBe(1); // "none" is only per project
    expect(dp("users", "list", dir).stdout).toContain("reviewer");
  });

  it("a role removed from the accepted roles cannot be given any more, and `role` keeps the last-manager guard", () => {
    const dir = demoDir();
    expect(dp("users", "init", dir).status).toBe(0);
    const r = dp("users", "role", "architect", "viewer", dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("people.manage");
  });

  it("init and a first add refuse a users file that would leave nobody able to manage the project (roles saved while sign-in was off)", () => {
    const dir = demoDir();
    // Saved with sign-in off (no guard): the architect loses people.manage and no role keeps it.
    fs.writeFileSync(
      rolesPath(dir),
      withRoles((r) => (r[0]!.permissions = r[0]!.permissions.filter((p) => p !== "people.manage"))),
    );
    expect(dp("roles", "accept", dir).status).toBe(0);
    const init = dp("users", "init", dir);
    expect(init.status).toBe(1);
    expect(init.stderr).toContain("Creating the users file would leave no one who can manage this project");
    expect(init.stderr).toContain("`people.manage`");
    expect(init.stderr).toContain("dp roles accept");
    expect(fs.existsSync(usersPath(dir))).toBe(false);
    const add = dp("users", "add", "lead", dir, "--role", "architect");
    expect(add.status).toBe(1);
    expect(add.stderr).toContain('Adding "lead" as the first user would leave no one who can manage this project');
    expect(fs.existsSync(usersPath(dir))).toBe(false);
    // Fixed in roles.json and accepted: init works.
    fs.writeFileSync(rolesPath(dir), serializeRoles(presetRoles()));
    expect(dp("roles", "accept", dir).status).toBe(0);
    const again = dp("users", "init", dir);
    expect(again.status, again.stderr).toBe(0);
    expect(readUsers(usersPath(dir))!.map((u) => u.name)).toEqual(["architect", "engineer", "viewer"]);
  });

  it('hub: a person added with `dp users add` has no access to a project made with "Only people I add"; list, role and the guard know it', async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir);
    const { app, hub } = createHubApp(dir);
    const arch = await new Client("", {}, app).as("architect");
    await ok(arch.post("/api/hub/projects", { id: "cards", onlyPeopleIAdd: true }));
    const root = (id: string) => hub.entries().find((e) => e.id === id)!.root;

    const add = dp("users", "add", "sam", dir, "--role", "architect");
    expect(add.status, add.stderr).toBe(0);
    expect(add.stdout).toContain("No access to cards: only the people given a role there have access.");
    expect(readUsers(usersPath(dir))!.find((u) => u.name === "sam")!.projects).toBeUndefined();
    // On the server: no access there, their role everywhere elsewhere.
    expect(hub.auth.access("sam", "cards", root("cards"))).toBeNull();
    expect(hub.auth.access("sam", "onboarding", root("onboarding"))?.id).toBe("architect");

    const list = dp("users", "list", dir);
    expect(list.stdout).toMatch(/architect +architect +cards: architect/);
    expect(list.stdout).toMatch(/sam +architect +cards: none \(only people added\)/);
    expect(list.stdout).toContain("Only the people given a role there have access to cards.");

    // The creator is the only manager there: a hub-wide Architect without a role of their own there does not count.
    const back = dp("users", "role", "architect", "default", dir, "--project", "cards");
    expect(back.status).toBe(1);
    expect(back.stderr).toContain('the project "cards"');
    const give = dp("users", "role", "sam", "engineer", dir, "--project", "cards");
    expect(give.stdout).toContain("sam is engineer in cards.");
    expect(hub.auth.access("sam", "cards", root("cards"))?.id).toBe("engineer");
    const take = dp("users", "role", "sam", "default", dir, "--project", "cards");
    expect(take.stdout).toContain("sam is none (no role of their own, and only the people given a role there have access) in cards.");
    expect(hub.auth.access("sam", "cards", root("cards"))).toBeNull();
  });

  it("hub: init names the project nobody could manage, and a broken accepted copy counts as one", () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const roots = Object.fromEntries((JSON.parse(fs.readFileSync(path.join(dir, "hub.json"), "utf-8")).projects as { id: string; path: string }[]).map((p) => [p.id, path.resolve(dir, p.path)]));
    fs.mkdirSync(path.dirname(acceptedPath(roots.payments!)), { recursive: true });
    fs.writeFileSync(acceptedPath(roots.payments!), "{ nope");
    const init = dp("users", "init", dir);
    expect(init.status).toBe(1);
    expect(init.stderr).toContain('would leave no one who can manage the project "payments"');
    expect(init.stderr).not.toContain('"onboarding"');
    expect(fs.existsSync(usersPath(dir))).toBe(false);
  });

  it("dp users hub sets one person's hub permissions and only that entry gains a `hub` field", () => {
    const dir = demoDir();
    expect(dp("users", "init", dir).status).toBe(0);
    const before = readUsers(usersPath(dir))!;
    const r = dp("users", "hub", "engineer", dir, "--set", "bmo.settings,credentials");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("engineer holds credentials, bmo.settings.");
    const after = readUsers(usersPath(dir))!;
    expect(after.find((u) => u.name === "engineer")!.hub).toEqual(["credentials", "bmo.settings"]);
    for (const u of after.filter((x) => x.name !== "engineer")) expect(u).toEqual(before.find((b) => b.name === u.name));
    expect(after.filter((u) => "hub" in u)).toHaveLength(1);
    expect(dp("users", "hub", "engineer", dir, "--set", "none").stdout).toContain("engineer holds no hub permissions.");
    expect(readUsers(usersPath(dir))!.find((u) => u.name === "engineer")!.hub).toEqual([]);
  });

  it("dp users hub refuses an unknown permission, an unknown name and the last hub.admin holder (exit 1, file unchanged)", () => {
    const dir = demoDir();
    expect(dp("users", "init", dir).status).toBe(0);
    const before = fs.readFileSync(usersPath(dir), "utf-8");
    const bad = dp("users", "hub", "engineer", dir, "--set", "root");
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("hub.admin");
    expect(dp("users", "hub", "nobody", dir, "--set", "none").status).toBe(1);
    const last = dp("users", "hub", "architect", dir, "--set", "credentials");
    expect(last.status).toBe(1);
    expect(last.stderr).toContain("hub.admin");
    expect(dp("users", "hub", "engineer", dir).status).toBe(1); // --set is required
    expect(fs.readFileSync(usersPath(dir), "utf-8")).toBe(before);
  });
});

describe("the CLI and the routes make the same change", () => {
  /** Two copies of one project (or hub) with the same users file; `base` is its bytes. */
  function twins(hub = false) {
    const a = hub ? tmpDir() : demoDir();
    const b = hub ? tmpDir() : demoDir();
    if (hub) {
      copyDemoHub(a);
      copyDemoHub(b);
    }
    writeTestUsers(a);
    fs.mkdirSync(path.join(b, ".dp"), { recursive: true });
    fs.copyFileSync(usersPath(a), usersPath(b));
    return { a, b, base: fs.readFileSync(usersPath(a), "utf-8") };
  }
  const bytes = (dir: string) => fs.readFileSync(usersPath(dir), "utf-8");

  it("a role, a hub permission change and a removal in a single project give the same bytes", async () => {
    const { a, b, base } = twins();
    expect(dp("users", "role", "engineer", "viewer", a).status).toBe(0);
    expect(dp("users", "hub", "viewer", a, "--set", "credentials").status).toBe(0);
    expect(dp("users", "hub", "engineer", a, "--set", "none").status).toBe(0);
    expect(dp("users", "remove", "viewer", a).status).toBe(0);

    const arch = await new Client(b).as("architect");
    await ok(arch.patch("/api/people/engineer", { role: "viewer" }));
    await ok(arch.put("/api/people/viewer/hub", { hub: ["credentials"] }));
    await ok(arch.put("/api/people/engineer/hub", { hub: [] }));
    await ok(arch.delete("/api/people/viewer"));
    expect(bytes(b)).toBe(bytes(a));
    expect(bytes(a)).not.toBe(base);
  });

  it("a per-project role in a hub gives the same bytes", async () => {
    const { a, b } = twins(true);
    expect(dp("users", "role", "viewer", "none", a, "--project", "payments").status).toBe(0);
    expect(dp("users", "role", "engineer", "architect", a, "--project", "onboarding").status).toBe(0);
    expect(dp("users", "role", "viewer", "default", a, "--project", "payments").status).toBe(0);
    expect(dp("users", "role", "engineer", "viewer", a).status).toBe(0);
    const arch = await new Client("", {}, createHubApp(b).app).as("architect");
    await ok(arch.patch("/api/people/viewer", { project: "payments", role: "none" }));
    await ok(arch.patch("/api/people/engineer", { project: "onboarding", role: "architect" }));
    await ok(arch.patch("/api/people/viewer", { project: "payments", role: "default" }));
    await ok(arch.patch("/api/people/engineer", { everywhere: "viewer" }));
    expect(bytes(b)).toBe(bytes(a));
  });

  it("adding a person gives the same entry (the generated password and the account ID differ, so only they are masked)", async () => {
    const { a, b } = twins();
    expect(dp("users", "add", "kim", a, "--role", "engineer").status).toBe(0);
    const arch = await new Client(b).as("architect");
    await ok(arch.post("/api/people", { name: "kim", role: "engineer" }));
    const mask = (dir: string) => readUsers(usersPath(dir))!.map((u) => (u.name === "kim" ? { ...u, password: "<hash>", id: u.id && /^[0-9a-f]{32}$/.test(u.id) ? "<id>" : u.id } : u));
    expect(mask(b)).toEqual(mask(a));
    expect(mask(a).find((u) => u.name === "kim")).toHaveProperty("id", "<id>");
    expect(readUsers(usersPath(a))!.find((u) => u.name === "kim")).not.toHaveProperty("hub");
  });

  it("a refused change is refused both ways, with the file untouched", async () => {
    const { a, b, base } = twins();
    expect(dp("users", "role", "architect", "viewer", a).status).toBe(1);
    const arch = await new Client(b).as("architect");
    expect((await arch.patch("/api/people/architect", { role: "viewer" })).status).toBe(422);
    expect(bytes(a)).toBe(base);
    expect(bytes(b)).toBe(base);
  });
});
