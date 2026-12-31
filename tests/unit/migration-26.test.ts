/** Moving from dp 0.6.0 to Wave 26: the 0.6.0 users file acts as the presets and writes back byte for byte, BMO's allowedRoles moves into bmo.run once (and stays in bmo.json until every project could be moved), and the Overview lens is gone. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { writeSettings } from "../../src/assistant/settings.js";
import { acceptedPath, acceptRoles, presetRoles, rolesPath, saveRoles, usedRoles } from "../../src/core/roles.js";
import { hubPermissionsOf, hashPassword, readUsers, roleIn, usersPath, writeUsers } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { createApp } from "../../src/server/app.js";
import { Client, demoDir, ok, tmpDir, TEST_HASH, testPassword, writeTestUsers } from "./helpers.js";

const FIXTURE = path.resolve("tests", "fixtures", "compat", "0.6.0", "users", "users.json");
const read = (f: string) => fs.readFileSync(f, "utf-8");

/** A copy of the 0.6.0 users file in `dir/.dp/` (the fixture itself is never written). */
function fixtureIn(dir: string, knownPasswords = false): string {
  const file = usersPath(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(FIXTURE, file);
  if (knownPasswords)
    writeUsers(
      file,
      readUsers(file)!.map((u) => ({ ...u, password: hashPassword(testPassword(u.name), TEST_HASH) })),
    );
  return file;
}

function hubWithFixture(knownPasswords = true) {
  const dir = tmpDir();
  copyDemoHub(dir);
  const file = fixtureIn(dir, knownPasswords);
  return { dir, file, c: new Client("", {}, createHubApp(dir).app) };
}
const inProject = (c: Client, id: string): Client => new Client("", {}, c.app, { ...c.headers, "X-DP-Project": id });

describe("the users file of dP 0.6.0", () => {
  it("loads with the same names, roles and project roles", () => {
    const users = readUsers(FIXTURE)!;
    expect(users.map((u) => [u.name, u.role])).toEqual([
      ["architect", "architect"],
      ["engineer", "engineer"],
      ["viewer", "viewer"],
      ["sam", "engineer"],
    ]);
    expect(users.every((u) => !("hub" in u))).toBe(true);
    expect(roleIn(users[3]!, "payments")).toBe("viewer");
    expect(roleIn(users[3]!, "onboarding")).toBe("engineer");
    expect(roleIn(users[2]!, "onboarding")).toBe("none");
    expect(roleIn(users[2]!, "payments")).toBe("viewer");
  });

  it("derives hub permissions: the architect holds all three, everyone else none", () => {
    const by = Object.fromEntries(readUsers(FIXTURE)!.map((u) => [u.name, hubPermissionsOf(u)]));
    expect(by).toEqual({ architect: ["hub.admin", "credentials", "bmo.settings"], engineer: [], viewer: [], sam: [] });
  });

  it("is written back with no change as the same bytes", () => {
    const dir = tmpDir();
    const file = fixtureIn(dir);
    const before = read(file);
    expect(before).toBe(read(FIXTURE));
    writeUsers(file, readUsers(file)!);
    expect(read(file)).toBe(before);
  });

  it("gains a `hub` field only on the entry whose hub permissions change (and not from a role-only change by a manager)", async () => {
    const { file, c } = hubWithFixture();
    const before = JSON.parse(read(file));
    const arch = await c.as("architect");
    await ok(arch.put("/api/people/sam/hub", { hub: ["credentials"] }));
    const after = JSON.parse(read(file));
    expect(after.users.map((u: any) => u.name)).toEqual(before.users.map((u: any) => u.name));
    for (const [i, u] of after.users.entries()) {
      if (u.name === "sam") expect(u).toEqual({ ...before.users[i], hub: ["credentials"] });
      else expect(u).toEqual(before.users[i]);
    }
    // A project role change by a hub.admin holder derives: no `hub` written.
    await ok(arch.patch("/api/people/engineer", { project: "payments", role: "viewer" }));
    expect(JSON.parse(read(file)).users.find((u: any) => u.name === "engineer")).not.toHaveProperty("hub");
  });

  it("the fixture itself is never changed by these tests", () => {
    expect(read(FIXTURE)).toContain('"onboarding": "none"');
    expect(read(FIXTURE)).not.toContain('"hub"');
  });
});

describe("the three roles act as the presets", () => {
  it("architect may; engineer may draft but not manage; viewer may read but not draft; sam follows the project", async () => {
    const { c } = hubWithFixture();
    const arch = await c.as("architect");
    const eng = await c.as("engineer");
    const viewer = await c.as("viewer");
    const sam = await c.as("sam");

    expect((await inProject(arch, "payments").put("/api/roles", { roles: presetRoles() })).status).toBe(200);
    expect((await arch.get("/api/people")).status).toBe(200);

    expect((await inProject(eng, "payments").post("/api/drafts", { title: "d" })).status).toBe(200);
    const e = await inProject(eng, "payments").put("/api/roles", { roles: presetRoles() });
    expect(e.status).toBe(403);
    expect(e.text).toContain("people.manage");
    expect((await eng.get("/api/people")).status).toBe(403);

    expect((await inProject(viewer, "payments").get("/api/state")).status).toBe(200);
    const v = await inProject(viewer, "payments").post("/api/drafts", { title: "d" });
    expect(v.status).toBe(403);
    expect(v.text).toContain("draft.create");

    // sam: engineer everywhere, viewer in payments.
    expect((await inProject(sam, "onboarding").post("/api/drafts", { title: "d" })).status).toBe(200);
    expect((await inProject(sam, "payments").post("/api/drafts", { title: "d" })).status).toBe(403);
    expect((await inProject(sam, "payments").get("/api/state")).status).toBe(200);
  });

  it("`onboarding: none` means no access there, and the project stays open elsewhere", async () => {
    const { c } = hubWithFixture();
    const viewer = await c.as("viewer");
    const r = await inProject(viewer, "onboarding").get("/api/state");
    expect([403, 404]).toContain(r.status);
    const hub = await ok(viewer.get("/api/hub"));
    expect(JSON.stringify(hub)).not.toContain('"id":"onboarding"');
    expect(JSON.stringify(hub)).toContain('"id":"payments"');
    expect((await inProject(viewer, "payments").get("/api/state")).status).toBe(200);
  });

  it("the architect still holds all three hub permissions, the others none (hub permission routes)", async () => {
    const { c } = hubWithFixture();
    const arch = await c.as("architect");
    const list = await ok(arch.get("/api/people"));
    const hubOf = (n: string) => list.people.find((p: any) => p.name === n).hub;
    expect(hubOf("architect")).toEqual(["hub.admin", "credentials", "bmo.settings"]);
    for (const n of ["engineer", "viewer", "sam"]) expect(hubOf(n)).toEqual([]);
    for (const who of ["engineer", "viewer", "sam"]) {
      const p = await (await c.as(who)).put("/api/people/viewer/hub", { hub: ["credentials"] });
      expect(p.status).toBe(403);
      expect(p.text).toContain("hub.admin");
    }
  });
});

// ---------------------------------------------------------------- BMO's allowedRoles

const EXPLAIN = { task: "explain", diagram: "landscape", lens: "architect" };
const backend = () => fakeBackend({ explain: "**Summary**: one\n\n- two" });
const bmoFile = (dir: string) => path.join(dir, ".dp", "bmo.json");
/** The files below say `enabled: true` where a run is tried: a file without it reads as "Use an LLM" off, which is refused
 *  before the role rule, a plugged-in backend included (COD-10). */
const writeBmo = (dir: string, v: unknown) => {
  fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
  fs.writeFileSync(bmoFile(dir), JSON.stringify(v, null, 2) + "\n", { mode: 0o600 });
};
const canRun = (c: Client) => c.post("/api/bmo/preview", EXPLAIN);
const perms = (dir: string, id: string) => usedRoles(dir).roles.find((r) => r.id === id)!.permissions;

describe("BMO's allowedRoles move into bmo.run once", () => {
  it("single project: after start the viewer is refused naming bmo.run; roles.json and the accepted copy lose it from the viewer only; the settings lose allowedRoles", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    writeBmo(dir, { enabled: true, allowedRoles: ["architect", "engineer"] });
    const app = createApp(dir, { bmoBackend: backend() });
    const c = new Client("", {}, app);
    const viewer = await c.as("viewer");
    const r = await canRun(viewer);
    expect(r.status, r.text).toBe(403);
    expect(r.text).toContain("bmo.run");
    expect((await canRun(await c.as("engineer"))).status).toBe(200);
    expect((await canRun(await c.as("architect"))).status).toBe(200);

    expect(perms(dir, "viewer")).toEqual(["open", "comment", "attach"]);
    expect(perms(dir, "engineer")).toContain("bmo.run");
    expect(perms(dir, "architect")).toContain("bmo.run");
    const expected = presetRoles();
    expect(JSON.parse(read(rolesPath(dir))).roles.find((x: any) => x.id === "viewer").permissions).toEqual(["open", "comment", "attach"]);
    expect(JSON.parse(read(acceptedPath(dir))).roles).toEqual(JSON.parse(read(rolesPath(dir))).roles);
    expect(JSON.parse(read(rolesPath(dir))).roles.map((x: any) => x.id)).toEqual(expected.map((x) => x.id));
    const s = JSON.parse(read(bmoFile(dir)));
    expect(s).not.toHaveProperty("allowedRoles");
    expect(s.enabled).toBe(true);
  });

  it("starting again changes nothing (idempotent), even after the roles were edited", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    writeBmo(dir, { enabled: true, allowedRoles: ["architect"] });
    createApp(dir);
    const snap = () => [read(rolesPath(dir)), read(acceptedPath(dir)), read(bmoFile(dir))];
    const first = snap();
    expect(perms(dir, "engineer")).not.toContain("bmo.run");
    createApp(dir);
    expect(snap()).toEqual(first);
    // The owner gives the engineer bmo.run back: a later start must not take it away again.
    const c = new Client("", {}, createApp(dir, { bmoBackend: backend() }));
    const arch = await c.as("architect");
    const roles = usedRoles(dir).roles.map((r) => (r.id === "engineer" ? { ...r, permissions: [...r.permissions, "bmo.run" as const] } : r));
    await ok(arch.put("/api/roles", { roles }));
    createApp(dir);
    expect(perms(dir, "engineer")).toContain("bmo.run");
    expect((await canRun(await c.as("engineer"))).status).toBe(200);
  });

  it("hub: an overall list and a per-project list move into each project's roles", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir);
    writeBmo(dir, { enabled: true, allowedRoles: ["architect", "engineer"], projects: { payments: { allowedRoles: ["architect", "engineer", "viewer"] } } });
    const c = new Client("", {}, createHubApp(dir, { bmoBackend: backend() }).app);
    const viewer = await c.as("viewer");
    const onboarding = await canRun(inProject(viewer, "onboarding"));
    expect(onboarding.status, onboarding.text).toBe(403);
    expect(onboarding.text).toContain("bmo.run");
    expect((await canRun(inProject(viewer, "payments"))).status).toBe(200);
    expect((await canRun(inProject(await c.as("engineer"), "onboarding"))).status).toBe(200);
    const roots = Object.fromEntries((JSON.parse(read(path.join(dir, "hub.json"))).projects as { id: string; path: string }[]).map((p) => [p.id, path.resolve(dir, p.path)]));
    expect(perms(roots.onboarding!, "viewer")).not.toContain("bmo.run");
    expect(perms(roots.payments!, "viewer")).toContain("bmo.run");
    expect(JSON.parse(read(bmoFile(dir)))).not.toHaveProperty("allowedRoles");
    expect(JSON.parse(read(bmoFile(dir)))).not.toHaveProperty("projects");
  });

  it("hub: a per-project list alone leaves the other projects as they were", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir);
    writeBmo(dir, { enabled: true, projects: { payments: { allowedRoles: ["architect"] } } });
    const c = new Client("", {}, createHubApp(dir, { bmoBackend: backend() }).app);
    const eng = await c.as("engineer");
    const pay = await canRun(inProject(eng, "payments"));
    expect(pay.status).toBe(403);
    expect(pay.text).toContain("bmo.run");
    expect((await canRun(inProject(eng, "onboarding"))).status).toBe(200);
    expect((await canRun(inProject(await c.as("viewer"), "onboarding"))).status).toBe(200);
  });

  it("a --read-only server does not migrate but still refuses the roles the old list leaves out (the legacy rule)", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    writeBmo(dir, { enabled: true, allowedRoles: ["architect", "engineer"] });
    const before = read(bmoFile(dir));
    const c = new Client("", {}, createApp(dir, { readOnly: true, bmoBackend: backend() }));
    const r = await canRun(await c.as("architect"));
    expect(r.status, r.text).toBe(403); // a read-only server acts as viewer
    expect(r.text).toContain("viewer");
    expect(read(bmoFile(dir))).toBe(before);
    expect(fs.existsSync(rolesPath(dir))).toBe(false);
    expect(fs.existsSync(acceptedPath(dir))).toBe(false);
    // The same file on a read-only server whose list names the viewer: allowed.
    writeBmo(dir, { enabled: true, allowedRoles: ["architect", "engineer", "viewer"] });
    const open = new Client("", {}, createApp(dir, { readOnly: true, bmoBackend: backend() }));
    expect((await canRun(await open.as("architect"))).status).toBe(200);
    // A writable start later does the move.
    writeBmo(dir, { enabled: true, allowedRoles: ["architect", "engineer"] });
    createApp(dir);
    expect(perms(dir, "viewer")).not.toContain("bmo.run");
  });

  it("a hub --read-only server does not migrate either", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir);
    writeBmo(dir, { enabled: true, allowedRoles: ["architect"] });
    const before = read(bmoFile(dir));
    const c = new Client("", {}, createHubApp(dir, { readOnly: true, bmoBackend: backend() }).app);
    expect((await canRun(inProject(await c.as("architect"), "payments"))).status).toBe(403);
    expect(read(bmoFile(dir))).toBe(before);
    const roots = (JSON.parse(read(path.join(dir, "hub.json"))).projects as { path: string }[]).map((p) => path.resolve(dir, p.path));
    for (const r of roots) expect(fs.existsSync(rolesPath(r))).toBe(false);
  });

  it("a list with all three roles changes no role", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    writeBmo(dir, { enabled: true, allowedRoles: ["architect", "engineer", "viewer"] });
    const c = new Client("", {}, createApp(dir, { bmoBackend: backend() }));
    expect(fs.existsSync(rolesPath(dir))).toBe(false);
    expect(fs.existsSync(acceptedPath(dir))).toBe(false);
    expect(usedRoles(dir).roles).toEqual(presetRoles());
    for (const who of ["architect", "engineer", "viewer"]) expect((await canRun(await c.as(who))).status, who).toBe(200);
  });

  it("a settings file without the old fields changes nothing", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    writeBmo(dir, { enabled: true });
    const before = read(bmoFile(dir));
    createApp(dir);
    expect(read(bmoFile(dir))).toBe(before);
    expect(fs.existsSync(rolesPath(dir))).toBe(false);
  });

  it("with sign-in off BMO runs, before and after the move", async () => {
    const dir = demoDir();
    writeBmo(dir, { enabled: true, allowedRoles: ["architect"] });
    const c = new Client("", {}, createApp(dir, { bmoBackend: backend() }));
    expect((await canRun(c)).status).toBe(200);
    expect(perms(dir, "viewer")).not.toContain("bmo.run"); // the roles are moved all the same
    expect((await canRun(c)).status).toBe(200);
    const ro = new Client("", {}, createApp(demoDir(), { readOnly: true, bmoBackend: backend() }));
    expect((await canRun(ro)).status).toBe(200); // no settings file: nothing refuses
  });
});

describe("a move that cannot finish stays unfinished", () => {
  const breakAccepted = (root: string) => {
    fs.mkdirSync(path.dirname(acceptedPath(root)), { recursive: true });
    fs.writeFileSync(acceptedPath(root), "{ nope");
  };
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
  const hubRoots = (dir: string) => Object.fromEntries((JSON.parse(read(path.join(dir, "hub.json"))).projects as { id: string; path: string }[]).map((p) => [p.id, path.resolve(dir, p.path)]));

  it("single project: a broken accepted copy keeps allowedRoles in bmo.json, so presets restored later still refuse the roles it leaves out, until a start moves it", async () => {
    const dir = demoDir();
    writeTestUsers(dir);
    writeBmo(dir, { enabled: true, allowedRoles: ["architect", "engineer"] });
    breakAccepted(dir);
    const before = read(bmoFile(dir));
    const log = quiet();
    let c: Client;
    try {
      c = new Client("", {}, createApp(dir, { bmoBackend: backend() }));
      expect(read(bmoFile(dir))).toBe(before); // not done: the old fields stay
      expect(log.mock.calls.join("\n")).toContain("could not move BMO's allowedRoles");
    } finally {
      log.mockRestore();
    }
    // `dp roles accept` restores the presets (viewer holds bmo.run there), on the same running server.
    acceptRoles(dir, null);
    expect(perms(dir, "viewer")).toContain("bmo.run");
    const r = await canRun(await c.as("viewer"));
    expect(r.status, r.text).toBe(403); // the old list still refuses the viewer
    expect(r.text).toContain("viewer");
    expect((await canRun(await c.as("engineer"))).status).toBe(200);
    // The next start moves it.
    createApp(dir);
    expect(perms(dir, "viewer")).not.toContain("bmo.run");
    expect(JSON.parse(read(bmoFile(dir)))).not.toHaveProperty("allowedRoles");
  });

  it("hub: the projects that were moved are recorded and never stripped again; the one that could not be moved keeps the old rule until it can", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir);
    writeBmo(dir, { enabled: true, allowedRoles: ["architect", "engineer"] });
    const roots = hubRoots(dir);
    breakAccepted(roots.payments!);
    const log = quiet();
    let c: Client;
    try {
      c = new Client("", {}, createHubApp(dir, { bmoBackend: backend() }).app);
    } finally {
      log.mockRestore();
    }
    expect(perms(roots.onboarding!, "viewer")).not.toContain("bmo.run");
    const s = JSON.parse(read(bmoFile(dir)));
    expect(s.allowedRoles).toEqual(["architect", "engineer"]);
    expect(s.projects.onboarding).toEqual({ allowedRoles: ["architect", "engineer", "viewer"] });
    expect(s.projects).not.toHaveProperty("payments");
    // payments restored to the presets: the old list still refuses its viewer.
    acceptRoles(roots.payments!, null);
    const pay = await canRun(inProject(await c.as("viewer"), "payments"));
    expect(pay.status, pay.text).toBe(403);
    // onboarding: the old list no longer decides; a manager gives the viewer bmo.run back and it holds.
    saveRoles(
      roots.onboarding!,
      usedRoles(roots.onboarding!).roles.map((r) => (r.id === "viewer" ? { ...r, permissions: [...r.permissions, "bmo.run" as const] } : r)),
      null,
    );
    expect((await canRun(inProject(await c.as("viewer"), "onboarding"))).status).toBe(200);
    // The next start finishes the move: payments' viewer loses bmo.run, onboarding's keeps it, the old fields go.
    createHubApp(dir);
    expect(perms(roots.payments!, "viewer")).not.toContain("bmo.run");
    expect(perms(roots.onboarding!, "viewer")).toContain("bmo.run");
    const after = JSON.parse(read(bmoFile(dir)));
    expect(after).not.toHaveProperty("allowedRoles");
    expect(after).not.toHaveProperty("projects");
  });

  it("a settings save (PUT /api/bmo/settings) keeps the old fields exactly as the file has them while the move is unfinished", async () => {
    const dir = demoDir();
    const legacy = { allowedRoles: ["engineer", "architect", "engineer"], projects: { other: { allowedRoles: ["viewer"] } } };
    writeBmo(dir, { enabled: true, ...legacy });
    breakAccepted(dir);
    const log = quiet();
    try {
      const c = new Client("", {}, createApp(dir, { bmoBackend: backend() })); // sign-in off: everyone holds bmo.settings
      await ok(c.put("/api/bmo/settings", { enabled: true, backend: "handoff", passBudgetTokens: 50_000 }));
    } finally {
      log.mockRestore();
    }
    const s = JSON.parse(read(bmoFile(dir)));
    expect(s).toEqual({ enabled: true, ...legacy, passBudgetTokens: 50_000 });
  });

  it("writeSettings keeps the file's old fields, ignores any it is given, and refuses to write over old fields it cannot read", () => {
    const dir = tmpDir();
    writeBmo(dir, { enabled: false, allowedRoles: ["architect"] });
    const s = writeSettings(dir, { enabled: true, allowedRoles: ["architect", "engineer", "viewer"] });
    expect(JSON.parse(read(bmoFile(dir)))).toEqual({ enabled: true, allowedRoles: ["architect"] });
    expect(s.allowedRoles).toEqual(["architect"]);
    writeBmo(dir, { enabled: true, allowedRoles: ["owner"] });
    expect(() => writeSettings(dir, { enabled: true })).toThrow(/allowedRoles/);
    fs.writeFileSync(bmoFile(dir), '{ "allowedRoles": ["architect"], ');
    expect(() => writeSettings(dir, { enabled: true })).toThrow(/not valid JSON/);
    expect(read(bmoFile(dir))).toBe('{ "allowedRoles": ["architect"], ');
  });

  it("dp bmo set keeps the old fields while the move is unfinished", () => {
    const dir = demoDir();
    writeBmo(dir, { enabled: true, allowedRoles: ["architect"] });
    breakAccepted(dir);
    const r = spawnSync(path.resolve("node_modules", ".bin", "tsx"), ["src/cli.ts", "bmo", "set", "--budget", "50000", dir], { encoding: "utf-8" });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(read(bmoFile(dir)))).toEqual({ enabled: true, allowedRoles: ["architect"], passBudgetTokens: 50_000 });
  });
});

// ---------------------------------------------------------------- Overview

describe("the Overview lens is gone", () => {
  const fixtureModel = (name: "demo" | "small") => {
    const dir = tmpDir();
    fs.cpSync(path.resolve("tests", "fixtures", "compat", "0.6.0", name, "architecture"), path.join(dir, "architecture"), { recursive: true });
    return dir;
  };

  it("a project written by 0.6.0 opens and offers the built-in lenses", async () => {
    for (const name of ["demo", "small"] as const) {
      const dir = fixtureModel(name);
      const st = await ok(new Client("", {}, createApp(dir)).get("/api/state"));
      const ids = st.lenses.filter((l: any) => l.builtin).map((l: any) => l.id);
      expect(ids).toEqual(["engineer", "architect", "devops", "security", "business"]);
      expect(["engineer", "architect"]).toContain(st.defaultLens);
    }
  });

  it("a sidecar that still has a lens with the id overview opens, keeps it as a project lens, and is written back with it", async () => {
    const dir = fixtureModel("demo");
    const file = path.join(dir, "architecture", "designperspectives.json");
    const sc = JSON.parse(read(file));
    sc.lenses = [...sc.lenses, { id: "overview", name: "Overview", visibleLevels: ["landscape", "context"] }];
    fs.writeFileSync(file, JSON.stringify(sc, null, 2) + "\n");
    const c = new Client("", {}, createApp(dir));
    const st = await ok(c.get("/api/state"));
    const o = st.lenses.find((l: any) => l.id === "overview");
    expect(o).toMatchObject({ id: "overview", name: "Overview", builtin: false });
    await ok(c.post("/api/elements", { kind: "container", parentId: "internet-banking-system", name: "Ledger" })); // an edit rewrites the sidecar
    expect(JSON.parse(read(file)).lenses.some((l: any) => l.id === "overview")).toBe(true);
  });

  it("a role whose default lens is overview starts in architect (in the roles of the project, with sign-in on)", async () => {
    const dir = fixtureModel("demo");
    writeTestUsers(dir, [
      { name: "architect", role: "architect" },
      { name: "rev", role: "viewer" },
    ]);
    const roles = presetRoles();
    roles[2]!.defaultLens = "overview";
    roles[1]!.defaultLens = "engineer";
    fs.writeFileSync(rolesPath(dir), JSON.stringify({ roles }, null, 2) + "\n");
    const c = new Client("", {}, createApp(dir));
    const arch = await c.as("architect");
    await ok(arch.post("/api/roles/accept", { hash: (await ok(arch.get("/api/roles/pending"))).pending.hash }));
    const st = await ok((await c.as("rev")).get("/api/state"));
    expect(st.defaultLens).toBe("architect");
    // A role pointing at a lens that exists is honoured.
    const eng = presetRoles();
    eng[2]!.defaultLens = "engineer";
    await ok(arch.put("/api/roles", { roles: eng }));
    expect((await ok((await c.as("rev")).get("/api/state"))).defaultLens).toBe("engineer");
  });
});
