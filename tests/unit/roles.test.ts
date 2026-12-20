/** Wave 26a role files: roles.json parse and byte-stable writer, the accept step, the last-manager guard, diffRoles, roleAccess, drafts, hub access and catalog sync. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import {
  acceptRoles,
  acceptedPath,
  diffRoles,
  parseRoles,
  parseRolesText,
  pendingRoles,
  presetRoles,
  readRolesFile,
  removePermission,
  roleAccess,
  RolesError,
  RolesStale,
  rolesPath,
  saveRoles,
  serializeRoles,
  usedRoles,
  type RolesGuard,
} from "../../src/core/roles.js";
import { changeUser, readUsers, removeUser, setHubPermissions, setRole, usersPath, type UserEntry } from "../../src/core/users.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { client, Client, demoDir, ok, tmpDir, writeTestUsers } from "./helpers.js";

const role = (id: string, name: string, permissions: RoleDef["permissions"], defaultLens = "architect", cannotSee: string[] = []): RoleDef => ({ id, name, permissions, defaultLens, cannotSee });
const doc = (...roles: object[]) => ({ roles });
const good = { id: "reviewer", name: "Reviewer", permissions: ["open", "comment"], defaultLens: "architect", cannotSee: [] };
const guardOf = (dir: string, projectId: string | null = null): RolesGuard => ({ users: readUsers(usersPath(dir)), projectId });
/** The presets with Engineer holding `extra` as well, as a roles.json text. */
const engineerWith = (...extra: string[]): string => {
  const r = presetRoles();
  r[1]!.permissions.push(...(extra as never[]));
  return serializeRoles(r);
};

describe("roles.json parse", () => {
  it("accepts a valid file", () => {
    expect(parseRoles(doc(good))).toEqual([good]);
  });

  const bad: [string, object, RegExp][] = [
    ["an unknown permission", { ...good, permissions: ["open", "fly"] }, /unknown permission "fly"/],
    ["a reserved permission", { ...good, permissions: ["open", "commit"] }, /"commit".*later version/],
    ["a bad id slug (capitals)", { ...good, id: "Reviewer" }, /no valid "id"/],
    ["a bad id slug (starts with a digit)", { ...good, id: "1st" }, /no valid "id"/],
    ["the id none", { ...good, id: "none" }, /no valid "id"/],
    ["the id default", { ...good, id: "default" }, /no valid "id"/],
    ["an inherited id", { ...good, id: "constructor" }, /no valid "id"/],
    ["an unknown key on a role", { ...good, colour: "red" }, /unknown field "colour"/],
    ["a permission listed twice", { ...good, permissions: ["open", "open"] }, /twice/],
    ["an empty name", { ...good, name: "" }, /no valid "name"/],
    ["a missing permissions list", { id: "x", name: "X", defaultLens: "architect", cannotSee: [] }, /"permissions" list/],
  ];
  for (const [what, role_, msg] of bad) {
    it(`refuses ${what}`, () => {
      expect(() => parseRoles(doc(role_))).toThrow(RolesError);
      expect(() => parseRoles(doc(role_))).toThrow(msg);
    });
  }

  it("refuses a duplicate id, a duplicate name without regard to case, and an unknown top-level key", () => {
    expect(() => parseRoles(doc(good, { ...good, name: "Other" }))).toThrow(/id "reviewer" is used twice/);
    expect(() => parseRoles(doc(good, { ...good, id: "other", name: "REVIEWER" }))).toThrow(/name "REVIEWER" is used twice/);
    expect(() => parseRoles({ roles: [], extra: 1 })).toThrow(/unknown field "extra"/);
    expect(() => parseRoles([])).toThrow(/"roles" list/);
    expect(() => parseRolesText("{")).toThrow(/not JSON/);
  });

  it("names the file in the message", () => {
    expect(() => parseRoles(doc({ ...good, id: "BAD" }), "architecture/roles.json")).toThrow(/^architecture\/roles\.json is not valid/);
  });
});

describe("roles.json writer", () => {
  it("is byte-stable: fixed key order, permissions in canonical order, cannotSee sorted, trailing newline", () => {
    const messy = [role("a-role", "A role", ["checklist", "open", "code", "comment"], "engineer", ["zeta", "alpha", "alpha"])];
    const text = serializeRoles(messy);
    expect(text.endsWith("}\n")).toBe(true);
    expect(text.endsWith("\n\n")).toBe(false);
    const parsed = JSON.parse(text).roles[0];
    expect(Object.keys(parsed)).toEqual(["id", "name", "permissions", "defaultLens", "cannotSee"]);
    expect(parsed.permissions).toEqual(PROJECT_PERMISSIONS.filter((p) => ["checklist", "open", "code", "comment"].includes(p)));
    expect(parsed.cannotSee).toEqual(["alpha", "zeta"]);
    expect(text).toContain('\n  "roles": [\n    {\n      "id"');
    expect(serializeRoles(parseRolesText(text))).toBe(text);
    expect(serializeRoles(presetRoles())).toBe(serializeRoles(parseRolesText(serializeRoles(presetRoles()))));
  });

  it("write, read, write gives the same bytes", () => {
    const dir = demoDir();
    saveRoles(dir, [...presetRoles(), role("zed", "Zed", ["comment", "open"], "engineer", ["b", "a"])], null);
    const first = fs.readFileSync(rolesPath(dir), "utf-8");
    saveRoles(dir, readRolesFile(dir)!, null);
    expect(fs.readFileSync(rolesPath(dir), "utf-8")).toBe(first);
    expect(fs.readFileSync(acceptedPath(dir), "utf-8")).toBe(first);
  });
});

describe("the accept step", () => {
  it("with no accepted copy the presets apply", () => {
    const dir = demoDir();
    const used = usedRoles(dir);
    expect(used).toMatchObject({ source: "presets", problem: null });
    expect(used.roles).toEqual(presetRoles());
    expect(pendingRoles(dir)).toBeNull();
  });

  it("a roles.json changed on disk grants nothing until accepted; the pending diff and hash are shown; a stale hash is refused", async () => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    const eng = await c.as("engineer");
    expect((await eng.patch("/api/elements/database", { owner: "x" })).status).toBe(403);
    fs.writeFileSync(rolesPath(dir), engineerWith("edit"));
    expect((await eng.patch("/api/elements/database", { owner: "x" })).status).toBe(403); // pending: grants nothing

    const guard = guardOf(dir);
    const p = pendingRoles(dir, guard)!;
    expect(p.problem).toBeNull();
    expect(p.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(p.diff!.roles).toEqual([expect.objectContaining({ id: "engineer", change: "changed", gained: ["edit"], lost: [] })]);
    expect(p.diff!.people).toEqual([{ name: "engineer", gained: ["edit"], lost: [] }]);
    expect(p.diff!.lines).toContain("Engineer gains `edit`.");
    expect(p.diff!.lines).toContain("engineer gains `edit`.");

    expect(() => acceptRoles(dir, guard, "deadbeefdeadbeef")).toThrow(RolesStale);
    expect((await eng.patch("/api/elements/database", { owner: "x" })).status).toBe(403);
    expect(acceptRoles(dir, guard, p.hash)).not.toBeNull();
    expect((await eng.patch("/api/elements/database", { owner: "x" })).status).toBe(200); // the new right applies
    expect(pendingRoles(dir, guard)).toBeNull();
    expect(acceptRoles(dir, guard)).toBeNull(); // nothing left to accept
  });

  it("a roles.json that changed again after the diff was shown makes the hash stale", () => {
    const dir = demoDir();
    fs.writeFileSync(rolesPath(dir), engineerWith("edit"));
    const hash = pendingRoles(dir)!.hash!;
    fs.writeFileSync(rolesPath(dir), engineerWith("edit", "draft.apply"));
    expect(() => acceptRoles(dir, null, hash)).toThrow(RolesStale);
    expect(usedRoles(dir).source).toBe("presets");
  });

  it("a pending file that is not valid is reported and cannot be accepted", () => {
    const dir = demoDir();
    fs.writeFileSync(rolesPath(dir), "{");
    const p = pendingRoles(dir)!;
    expect(p.problem).toMatch(/not JSON/);
    expect(p.hash).toBeNull();
    expect(() => acceptRoles(dir, null)).toThrow(RolesError);
    expect(usedRoles(dir).source).toBe("presets");
  });

  it("a deleted roles.json with a custom accepted copy is pending back to the presets", () => {
    const dir = demoDir();
    saveRoles(dir, [...presetRoles(), role("extra", "Extra", ["open"])], null);
    fs.rmSync(rolesPath(dir));
    expect(usedRoles(dir).roles.map((r) => r.id)).toContain("extra"); // still used
    const p = pendingRoles(dir)!;
    expect(p.roles).toEqual(presetRoles());
    expect(p.diff!.lines).toContain("The role Extra is removed.");
    acceptRoles(dir, null, p.hash);
    expect(usedRoles(dir).roles).toEqual(presetRoles());
  });

  it("a corrupt accepted copy fails closed: nobody holds a role, the problem says how to repair; accepting restores the presets", async () => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    const arch = await c.as("architect");
    expect((await arch.get("/api/state")).status).toBe(200);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      fs.mkdirSync(path.dirname(acceptedPath(dir)), { recursive: true });
      fs.writeFileSync(acceptedPath(dir), "{ nope");
      const used = usedRoles(dir);
      expect(used.roles).toEqual([]);
      expect(used.problem).toMatch(/not valid/);
      expect(used.problem).toContain("dp roles accept");
      const refused = await arch.get("/api/state");
      expect(refused.status).toBe(403); // nobody can open the project
      expect(refused.text).toContain("dp roles accept"); // and the refusal says why and how it is repaired
      // With no roles.json the accept restores the presets.
      const p = pendingRoles(dir)!;
      expect(p.roles).toEqual(presetRoles());
      acceptRoles(dir, guardOf(dir), p.hash);
    } finally {
      log.mockRestore();
    }
    expect(usedRoles(dir)).toMatchObject({ problem: null });
    expect((await arch.get("/api/state")).status).toBe(200);
  });

  it("a corrupt accepted copy is also repaired by accepting a valid roles.json", () => {
    const dir = demoDir();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      writeTestUsers(dir);
      saveRoles(dir, presetRoles(), null);
      fs.writeFileSync(acceptedPath(dir), "[]");
      expect(usedRoles(dir).problem).not.toBeNull();
      fs.writeFileSync(rolesPath(dir), engineerWith("edit"));
      acceptRoles(dir, guardOf(dir));
      expect(usedRoles(dir).roles[1]!.permissions).toContain("edit");
    } finally {
      log.mockRestore();
    }
  });
});

describe("removePermission (the one-time move of BMO's allowedRoles)", () => {
  const CONFLICT = '<<<<<<< HEAD\n{ "roles": [] }\n=======\n{ "roles": [1] }\n>>>>>>> theirs\n';

  it("never writes a roles.json that is not valid: only the accepted copy loses the permission, the file stays as the person left it", () => {
    const dir = demoDir();
    saveRoles(dir, presetRoles(), null);
    fs.writeFileSync(rolesPath(dir), CONFLICT);
    expect(removePermission(dir, ["viewer"], "bmo.run")).toBe(true);
    expect(fs.readFileSync(rolesPath(dir), "utf-8")).toBe(CONFLICT);
    expect(usedRoles(dir).roles.find((r) => r.id === "viewer")!.permissions).toEqual(["open", "comment", "attach"]);
    expect(pendingRoles(dir)!.problem).toMatch(/not JSON/); // still pending and not valid, as it was
    // Again: nothing left to take, nothing written.
    const accepted = fs.readFileSync(acceptedPath(dir), "utf-8");
    expect(removePermission(dir, ["viewer"], "bmo.run")).toBe(false);
    expect(fs.readFileSync(acceptedPath(dir), "utf-8")).toBe(accepted);
    expect(fs.readFileSync(rolesPath(dir), "utf-8")).toBe(CONFLICT);
  });

  it("an accepted copy that cannot be used is refused (RolesError), and nothing is written", () => {
    const dir = demoDir();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      fs.mkdirSync(path.dirname(acceptedPath(dir)), { recursive: true });
      fs.writeFileSync(acceptedPath(dir), "{ nope");
      expect(() => removePermission(dir, ["viewer"], "bmo.run")).toThrow(RolesError);
      expect(fs.readFileSync(acceptedPath(dir), "utf-8")).toBe("{ nope");
      expect(fs.existsSync(rolesPath(dir))).toBe(false);
    } finally {
      log.mockRestore();
    }
  });
});

describe("the last-manager guard", () => {
  const setup = () => {
    const dir = demoDir();
    writeTestUsers(dir);
    return { dir, file: usersPath(dir) };
  };

  it("(a) refuses removing the last holder of people.manage", () => {
    const { file } = setup();
    expect(() => removeUser(file, "architect")).toThrow(/Removing "architect".*`people\.manage`/);
    expect(readUsers(file)!.map((u) => u.name)).toContain("architect");
  });

  it("(a) removing a manager is fine while another remains", () => {
    const { file } = setup();
    changeUser(file, "engineer", { role: "architect" });
    expect(removeUser(file, "architect").name).toBe("architect");
  });

  it("(b) refuses setting the last manager of a hub project to none", () => {
    const { file } = setup();
    const scopes = [
      { id: "payments", roles: presetRoles() },
      { id: null, roles: presetRoles() },
    ];
    expect(() => changeUser(file, "architect", { projects: { payments: "none" } }, scopes)).toThrow(/no access to payments.*`people\.manage`/);
    changeUser(file, "engineer", { projects: { payments: "architect" } }, scopes);
    expect(changeUser(file, "architect", { projects: { payments: "none" } }, scopes).projects).toEqual({ payments: "none" });
  });

  it("(c) refuses a role edit that drops people.manage from the only managing role", () => {
    const { dir } = setup();
    const next = presetRoles();
    next[0]!.permissions = next[0]!.permissions.filter((p) => p !== "people.manage");
    expect(() => saveRoles(dir, next, guardOf(dir))).toThrow(/Saving these role definitions.*`people\.manage`/);
    expect(fs.existsSync(rolesPath(dir))).toBe(false);
    expect(usedRoles(dir).roles).toEqual(presetRoles());
  });

  it("(c) a role edit that drops people.manage is fine when another role (with a person) keeps it", () => {
    const { dir, file } = setup();
    const next = presetRoles();
    next[1]!.permissions.push("people.manage");
    saveRoles(dir, next, guardOf(dir));
    changeUser(file, "engineer", { role: "engineer" });
    const last = presetRoles();
    last[0]!.permissions = last[0]!.permissions.filter((p) => p !== "people.manage");
    last[1]!.permissions.push("people.manage");
    expect(() => saveRoles(dir, last, guardOf(dir))).not.toThrow();
  });

  it("(d) refuses deleting the only managing role", () => {
    const { dir } = setup();
    expect(() => saveRoles(dir, presetRoles().slice(1), guardOf(dir))).toThrow(/`people\.manage`/);
  });

  it("(e) refuses accepting a file that does either, and leaves what is used as it was", () => {
    const { dir } = setup();
    const dropped = presetRoles();
    dropped[0]!.permissions = dropped[0]!.permissions.filter((p) => p !== "people.manage");
    fs.writeFileSync(rolesPath(dir), serializeRoles(dropped));
    expect(() => acceptRoles(dir, guardOf(dir))).toThrow(/Accepting these role definitions.*`people\.manage`/);
    fs.writeFileSync(rolesPath(dir), serializeRoles(presetRoles().slice(1)));
    expect(() => acceptRoles(dir, guardOf(dir))).toThrow(/`people\.manage`/);
    expect(fs.existsSync(acceptedPath(dir))).toBe(false);
    expect(usedRoles(dir).roles).toEqual(presetRoles());
  });

  it("(f) refuses taking hub.admin from the last holder", () => {
    const { file } = setup();
    expect(() => setHubPermissions(file, "architect", ["credentials"])).toThrow(/`hub\.admin`/);
    expect(() => setHubPermissions(file, "architect", [])).toThrow(/`hub\.admin`/);
    setHubPermissions(file, "engineer", ["hub.admin"]);
    expect(setHubPermissions(file, "architect", []).hub).toEqual([]);
  });

  it("is not applied when sign-in is off", async () => {
    const dir = demoDir();
    const next = presetRoles();
    next[0]!.permissions = next[0]!.permissions.filter((p) => p !== "people.manage");
    expect(() => saveRoles(dir, next, { users: null, projectId: null })).not.toThrow();
    const dir2 = demoDir();
    const c = client(dir2);
    const r = await c.put("/api/roles", { roles: presetRoles().slice(1) });
    expect(r.status, r.text).toBe(200);
    fs.writeFileSync(rolesPath(dir2), serializeRoles(presetRoles()));
    expect(acceptRoles(dir2, { users: null, projectId: null })).not.toBeNull();
  });

  it("a project that already had no manager does not block unrelated changes", () => {
    const { dir, file } = setup();
    const unmanaged = presetRoles();
    unmanaged[0]!.permissions = unmanaged[0]!.permissions.filter((p) => p !== "people.manage");
    saveRoles(dir, unmanaged, null);
    const next = unmanaged.map((r) => ({ ...r, permissions: [...r.permissions] }));
    next[2]!.permissions.push("checklist");
    expect(() => saveRoles(dir, next, guardOf(dir))).not.toThrow();
    const scopes = [{ id: null, roles: usedRoles(dir).roles }];
    expect(() => setRole(file, "viewer", "engineer", null, scopes)).not.toThrow();
  });

  it("through the API: the refusal is 422 with the reason", async () => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    const arch = await c.as("architect");
    const next = presetRoles();
    next[0]!.permissions = next[0]!.permissions.filter((p) => p !== "people.manage");
    const r = await arch.put("/api/roles", { roles: next });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("people.manage");
    expect((await arch.delete("/api/people/architect")).status).toBe(422);
  });
});

describe("diffRoles", () => {
  const before = presetRoles();
  const users = (list: Partial<UserEntry>[]): UserEntry[] => list.map((u) => ({ name: "x", role: "viewer", password: "", ...u }));

  it("says in plain words what a role gains and loses", () => {
    const after = presetRoles();
    after[1]!.permissions.push("draft.apply");
    after[2]!.permissions = after[2]!.permissions.filter((p) => p !== "bmo.run");
    const d = diffRoles(before, after);
    expect(d.lines).toEqual(["Engineer gains `draft.apply`.", "Viewer loses `bmo.run`."]);
    expect(d.roles).toEqual([
      expect.objectContaining({ id: "engineer", change: "changed", gained: ["draft.apply"], lost: [] }),
      expect.objectContaining({ id: "viewer", change: "changed", gained: [], lost: ["bmo.run"] }),
    ]);
    expect(diffRoles(before, presetRoles())).toEqual({ roles: [], people: [], lines: [] });
  });

  it("says added, removed, renamed, default lens and cannot-see changes", () => {
    const after = presetRoles().slice(0, 2);
    after.push(role("rev", "Reviewer", ["open", "comment"]));
    after[1] = { ...after[1]!, name: "Developer", defaultLens: "architect", cannotSee: ["secret"] };
    const d = diffRoles(before, after);
    expect(d.lines).toEqual([
      "Engineer is renamed Developer.",
      "Developer starts in the architect lens instead of engineer.",
      "Developer can no longer see secret.",
      "The role Viewer is removed.",
      "New role Reviewer with `open`, `comment`.",
    ]);
    expect(d.roles.find((r) => r.id === "engineer")).toMatchObject({
      renamed: { from: "Engineer", to: "Developer" },
      defaultLens: { from: "engineer", to: "architect" },
      cannotSee: { added: ["secret"], removed: [] },
    });
    expect(diffRoles([], [role("x", "X", [])]).lines).toEqual(["New role X with no permissions."]);
  });

  it("says per person who gains and loses, with the role they hold; none and undefined roles give nothing", () => {
    const after = presetRoles();
    after[1]!.permissions.push("edit");
    after[2]!.permissions = ["open"];
    const d = diffRoles(
      before,
      after,
      users([
        { name: "eve", role: "engineer" },
        { name: "val", role: "viewer" },
        { name: "nia", role: "engineer", projects: { p: "none" } },
        { name: "ghost", role: "unknown" },
      ]),
      "p",
    );
    expect(d.people).toEqual([
      { name: "eve", gained: ["edit"], lost: [] },
      { name: "val", gained: [], lost: ["comment", "attach", "bmo.run"] },
    ]);
    expect(d.lines).toContain("eve gains `edit`.");
    expect(d.lines).toContain("val loses `comment`, `attach`, `bmo.run`.");
    // In a hub project the person's role there counts.
    const hub = diffRoles(before, after, users([{ name: "nia", role: "engineer", projects: { p: "none", q: "viewer" } }]), "q");
    expect(hub.people).toEqual([{ name: "nia", gained: [], lost: ["comment", "attach", "bmo.run"] }]);
    expect(diffRoles(before, after, users([{ name: "nia", role: "engineer", projects: { p: "none" } }]), "p").people).toEqual([]);
  });

  it("a role that loses `open` takes everything from its holders", () => {
    const after = presetRoles();
    after[2]!.permissions = ["comment", "attach", "bmo.run"];
    expect(diffRoles(before, after, users([{ name: "val", role: "viewer" }])).people).toEqual([{ name: "val", gained: [], lost: ["open", "comment", "attach", "bmo.run"] }]);
  });
});

describe("roleAccess", () => {
  it("returns permissions, cannotSee and default lens, and null for an unknown id", () => {
    const dir = demoDir();
    expect(roleAccess(dir, "viewer")).toEqual({ permissions: ["open", "comment", "attach", "bmo.run"], cannotSee: [], defaultLens: "architect" });
    saveRoles(dir, [...presetRoles(), role("sec", "Sec", ["open", "checklist"], "engineer", ["pii"])], null);
    expect(roleAccess(dir, "sec")).toEqual({ permissions: ["open", "checklist"], cannotSee: ["pii"], defaultLens: "engineer" });
    expect(roleAccess(dir, "nobody")).toBeNull();
    expect(roleAccess(dir, "constructor")).toBeNull();
    const copy = roleAccess(dir, "sec")!;
    copy.permissions.push("edit");
    expect(roleAccess(dir, "sec")!.permissions).toEqual(["open", "checklist"]); // a copy
  });
});

describe("roles never enter a draft", () => {
  it("a draft folder has no roles.json and applying a draft leaves roles.json byte-identical", () => {
    const dir = demoDir();
    saveRoles(dir, [...presetRoles(), role("extra", "Extra", ["open"])], null);
    const before = fs.readFileSync(rolesPath(dir), "utf-8");
    const acceptedBefore = fs.readFileSync(acceptedPath(dir), "utf-8");
    const project = new Project(dir);
    const drafts = new Drafts(project);
    const id = drafts.create("Rename");
    const folder = path.join(dir, "architecture", "drafts", id);
    expect(
      fs
        .readdirSync(folder, { recursive: true })
        .map(String)
        .filter((f) => /roles/.test(f)),
    ).toEqual([]);
    drafts.get(id).edit((ws) => {
      ws.name = "Renamed in a draft";
    });
    drafts.apply(id);
    expect(project.workspace.name).toBe("Renamed in a draft");
    expect(fs.readFileSync(rolesPath(dir), "utf-8")).toBe(before);
    expect(fs.readFileSync(acceptedPath(dir), "utf-8")).toBe(acceptedBefore);
  });
});

describe("hub: access and catalog sync (HUB-07)", () => {
  const hubWith = () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir);
    setRole(path.join(dir, ".dp", "users.json"), "viewer", "none", "payments");
    const c = new Client("", {}, createHubApp(dir).app);
    return { dir, c, on: (who: Client, id: string) => new Client("", {}, who.app, { ...who.headers, "X-DP-Project": id }) };
  };
  const payments = (dir: string) => fs.readFileSync(path.join(dir, "payments", "architecture", "workspace.json"), "utf-8");

  it("a person with no access does not see the project, is refused it, and causes no sync of its linked copies", async () => {
    const { dir, c, on } = hubWith();
    const start = payments(dir);
    const viewer = await c.as("viewer");
    // The demo's payments copy of the identity provider is behind the catalog, so a sync would change the file.
    const r = await on(viewer, "payments").get("/api/state");
    expect(r.status).toBe(403);
    expect((await on(viewer, "payments").patch("/api/elements/identity-provider", { owner: "x" })).status).toBe(403);
    expect((await ok(viewer.get("/api/hub"))).projects.map((p: any) => p.id)).toEqual(["onboarding", "catalog"]);
    await ok(viewer.get("/api/home"));
    await ok(viewer.get("/api/catalog/usage"));
    await ok(on(viewer, "onboarding").get("/api/state"));
    expect(payments(dir)).toBe(start);

    const arch = await c.as("architect");
    await ok(on(arch, "payments").get("/api/state"));
    expect(payments(dir)).not.toBe(start); // a person who may open it brings its copies up to date
  });

  it("/api/home of an allowed person syncs the projects they may open", async () => {
    const { dir, c } = hubWith();
    const start = payments(dir);
    await ok((await c.as("architect")).get("/api/home"));
    expect(payments(dir)).not.toBe(start);
  });
});
