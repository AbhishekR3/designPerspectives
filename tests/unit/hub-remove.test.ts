/** Removing and copying projects over HTTP in a hub (Wave 24, HUB-05): who may do it, the read-only and single-project servers, re-adding a removed project, the testing session, and what a copy leaves out. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHubApp, HUB_FILE, initHub, readHubFile } from "../../src/server/hub.js";
import { ACKS_KEY } from "../../src/core/ackData.js";
import { acceptRoles, presetRoles, rolesFor, rolesPath, serializeRoles } from "../../src/core/roles.js";
import { readUsers, setHubPermissions, setRole, usersPath } from "../../src/core/users.js";
import { withoutPerson } from "../../src/shared/characteristics.js";
import type { ElementSummary } from "../../src/shared/types.js";
import { Client, demoDir, ok, ROLE_USERS, tmpDir, writeTestUsers } from "./helpers.js";
import { startStandIn } from "./standInService.js";

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of cleanup.splice(0).reverse()) await f();
});
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

/** A new hub (`dp init --hub`): the demo project made by dp, an empty catalog. */
function newHub(): string {
  const dir = path.join(tmpDir(), "hub");
  initHub(dir, { name: "Test hub" });
  return dir;
}
function hubApp(dir: string, opts = {}) {
  const built = createHubApp(dir, opts);
  cleanup.push(() => built.hub.close());
  return { ...built, c: new Client("", {}, built.app) };
}
const on = (c: Client, project: string) => new Client("", {}, c.app, { ...c.headers, "X-DP-Project": project });
const listed = (dir: string) => readHubFile(dir).projects.map((p) => p.id);

/** Roles of the demo project with a role "limited" that cannot see "secret" and a role "reviewer" that may only open and comment, accepted. */
function customRoles(root: string): void {
  const r = presetRoles();
  r.push({ id: "limited", name: "Limited", permissions: ["open", "comment"], defaultLens: "architect", cannotSee: ["secret"] });
  r.push({ id: "reviewer", name: "Reviewer", permissions: ["open", "comment"], defaultLens: "architect", cannotSee: [] });
  fs.writeFileSync(rolesPath(root), serializeRoles(r));
  acceptRoles(root, null);
}

/** The role scope of the demo project (its accepted roles), for the users file's checks. */
const scopesOf = (root: string) => [{ id: "demo", roles: rolesFor(root) }];

describe("who may remove and copy", () => {
  it("a person without hub.admin gets 403 on the removal preview, DELETE and a copy, and nothing changes", async () => {
    const dir = newHub();
    writeTestUsers(dir, ROLE_USERS);
    const { c } = hubApp(dir);
    const eng = await c.as("engineer");
    expect((await eng.get("/api/hub/projects/demo/removal")).status).toBe(403);
    expect((await eng.req("DELETE", "/api/hub/projects/demo", { deleteFiles: true, paths: ["demo"] })).status).toBe(403);
    expect((await eng.req("DELETE", "/api/hub/projects/demo")).status).toBe(403);
    expect((await eng.post("/api/hub/projects", { id: "copy", template: "copy", from: "demo" })).status).toBe(403);
    // Not signed in at all: refused too.
    expect((await c.get("/api/hub/projects/demo/removal")).status).toBe(401);
    expect(listed(dir)).toEqual(["demo"]);
    expect(fs.existsSync(path.join(dir, "demo", "architecture"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "copy"))).toBe(false);
    // A person with hub.admin can.
    const arch = await c.as("architect");
    expect((await arch.get("/api/hub/projects/demo/removal")).status).toBe(200);
  });

  it("a read-only hub refuses DELETE and keeps the project and its files", async () => {
    const dir = newHub();
    const { c } = hubApp(dir, { readOnly: true });
    const r = await c.req("DELETE", "/api/hub/projects/demo", { deleteFiles: true, paths: ["demo"] });
    expect(r.status, r.text).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect((await c.req("DELETE", "/api/hub/projects/demo")).status).toBeGreaterThanOrEqual(400);
    expect(listed(dir)).toEqual(["demo"]);
    expect(fs.existsSync(path.join(dir, "demo", "architecture"))).toBe(true);
  });

  it("a single-project server has no route that removes anything", async () => {
    const dir = demoDir();
    const c = new Client(dir);
    for (const body of [undefined, { deleteFiles: true, paths: [dir] }]) {
      const r = await c.req("DELETE", "/api/hub/projects/x", body);
      expect(r.status, r.text).not.toBe(200);
    }
    expect((await c.get("/api/hub/projects/x/removal")).status).not.toBe(200);
    expect(fs.existsSync(path.join(dir, "architecture", "workspace.json"))).toBe(true);
  });

  it("deleting files needs the list that was shown: no paths is 422 and nothing is deleted or unlisted", async () => {
    const dir = newHub();
    const { c } = hubApp(dir);
    const r = await c.req("DELETE", "/api/hub/projects/demo", { deleteFiles: true });
    expect(r.status).toBe(422);
    expect(listed(dir)).toEqual(["demo"]);
    expect(fs.existsSync(path.join(dir, "demo", "architecture"))).toBe(true);
  });
});

describe("a project removed with its files kept", () => {
  it("added again with adopt: its role definitions come back, a person's assignment works again, and it is not made by dp", async () => {
    const dir = newHub();
    const root = path.join(dir, "demo");
    customRoles(root);
    writeTestUsers(dir, ROLE_USERS);
    setRole(usersPath(dir), "viewer", "reviewer", "demo", scopesOf(root));
    const { c } = hubApp(dir);
    const arch = await c.as("architect");
    const viewer = await c.as("viewer");
    const roleOf = async (who: Client) => (await ok(who.get("/api/hub"))).projects.find((p: any) => p.id === "demo")?.role;
    expect(await roleOf(viewer)).toBe("reviewer");

    quiet();
    await ok(arch.req("DELETE", "/api/hub/projects/demo"));
    expect(listed(dir)).toEqual([]);
    expect(fs.existsSync(path.join(root, "architecture", "workspace.json"))).toBe(true);
    // The assignment stays in the users file.
    expect(readUsers(usersPath(dir))!.find((u) => u.name === "viewer")!.projects).toEqual({ demo: "reviewer" });

    const again = await arch.post("/api/hub/projects", { id: "demo", name: "Demo bank", path: "demo" });
    expect(again.status, again.text).toBe(409);
    expect(again.json().existing).toBe(true);
    // Its own accepted roles are shown and confirmed first (Wave 15a): a folder's .dp/ can come from anywhere.
    const brings = await arch.post("/api/hub/projects", { id: "demo", name: "Demo bank", path: "demo", adopt: true });
    expect(brings.status, brings.text).toBe(409);
    expect(brings.json()).toMatchObject({
      brought: true,
      folder: "demo",
      roles: ["New role Limited with `open`, `comment`.", "Limited cannot see secret.", "New role Reviewer with `open`, `comment`."],
      notSecret: [],
    });
    expect(listed(dir)).toEqual([]);
    await ok(arch.post("/api/hub/projects", { id: "demo", name: "Demo bank", path: "demo", adopt: true, brought: brings.json().hash }));
    expect(readHubFile(dir).projects).toEqual([{ id: "demo", path: "demo", name: "Demo bank" }]);
    expect(rolesFor(root).map((r) => r.id)).toEqual(expect.arrayContaining(["limited", "reviewer"]));
    expect(await roleOf(viewer)).toBe("reviewer");
    expect((await on(viewer, "demo").get("/api/state")).status).toBe(200);
    // The role is the custom one: it may not edit.
    expect((await on(viewer, "demo").patch("/api/elements/database", { owner: "x" })).status).toBe(403);
  });

  it("after the demo of a new hub is removed with its files, adding the demo template again works and is made by dp again", async () => {
    const dir = newHub();
    const { c } = hubApp(dir);
    quiet();
    const shown = await ok(c.get("/api/hub/projects/demo/removal"));
    expect(shown.paths).toEqual(["demo"]);
    await ok(c.req("DELETE", "/api/hub/projects/demo", { deleteFiles: true, paths: shown.paths, historyState: shown.history.state }));
    expect(fs.existsSync(path.join(dir, "demo"))).toBe(false);
    expect(listed(dir)).toEqual([]);
    await ok(c.post("/api/hub/projects", { id: "demo", template: "demo" }));
    expect(readHubFile(dir).projects.find((p) => p.id === "demo")).toMatchObject({ id: "demo", madeByDp: true });
    expect(fs.existsSync(path.join(dir, "demo", "architecture", "workspace.json"))).toBe(true);
  });
});

describe("the testing session of a removed project", () => {
  it("is closed: the intercept point's port no longer answers", async () => {
    const target = await startStandIn();
    cleanup.push(() => target.close());
    const dir = newHub();
    const { c } = hubApp(dir);
    const p = on(c, "demo");
    const st = await ok(p.get("/api/state"));
    const rel = st.relationships.find((r: any) => r.id === "single-page-application--payments-controller") ?? st.relationships[0];
    await ok(p.patch(`/api/elements/${rel.destinationId}`, { runUrl: target.url }));
    const point = await ok(p.post("/api/testing/points", { relationshipId: rel.id }));
    expect(point.state).toBe("open");
    expect((await fetch(point.url + "/ping")).status).toBeLessThan(600);

    quiet();
    await ok(c.req("DELETE", "/api/hub/projects/demo"));
    await expect(fetch(point.url + "/ping")).rejects.toThrow();
  });
});

describe("a copy of a project", () => {
  it("copies the model and the files attached to it: no comments, drafts, checklist, import review, .dp, .git or role definitions", async () => {
    const dir = newHub();
    const src = path.join(dir, "demo");
    customRoles(src);
    expect(fs.existsSync(path.join(src, ".git"))).toBe(true); // the demo project has a git history of its own
    fs.mkdirSync(path.join(src, "architecture", "import"), { recursive: true });
    fs.writeFileSync(path.join(src, "architecture", "import", "evidence.json"), "{}\n");
    fs.mkdirSync(path.join(src, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(src, ".dp", "testing.json"), "{}\n");
    const { c } = hubApp(dir);
    const p = on(c, "demo");
    await ok(p.post("/api/comments", { kind: "question", target: { type: "element", id: "database" }, diagram: "landscape", text: "Why?", author: "Sam" }));
    await ok(p.post("/api/drafts", { title: "Add cache" }));
    await ok(p.post("/api/checklist", { text: "Ask ops", kind: "question" }));
    expect(fs.existsSync(path.join(src, "architecture", "comments"))).toBe(true);
    expect(fs.existsSync(path.join(src, "architecture", "drafts"))).toBe(true);
    expect(fs.existsSync(path.join(src, "architecture", "checklist"))).toBe(true);

    await ok(c.post("/api/hub/projects", { id: "copy", name: "Copy", template: "copy", from: "demo" }));
    const dst = path.join(dir, "copy");
    expect(fs.readdirSync(dst).sort()).toEqual([".dp", "architecture"]);
    expect(fs.readdirSync(path.join(dst, ".dp"))).toEqual(["lock"]); // its own: every save takes the lock
    expect(fs.readdirSync(path.join(dst, "architecture")).sort()).toEqual(["attachments", "decisions", "designperspectives.json", "workspace.json"]);
    // Of the attached files only those the model names; the demo also has one that only a comment has.
    const files = (d: string) => fs.readdirSync(path.join(d, "architecture", "attachments")).sort();
    const model = fs.readFileSync(path.join(src, "architecture", "workspace.json"), "utf-8");
    expect(files(dst)).toEqual(files(src).filter((f) => model.includes(f.slice(0, 64))));
    expect(files(dst).length).toBeGreaterThan(0);
    expect(files(dst).length).toBeLessThan(files(src).length);
    const same = (rel: string) => expect(fs.readFileSync(path.join(dst, rel), "utf-8")).toBe(fs.readFileSync(path.join(src, rel), "utf-8"));
    // The copy is written as any edit writes it: the same model, byte for byte when the source was written that way too.
    const a = await ok(on(c, "copy").get("/api/state"));
    const b = await ok(p.get("/api/state"));
    // Who set the stars of a rating stays behind (MOD-14): the demo names somebody on one row.
    const unnamed = (elements: ElementSummary[]) => elements.map((e) => ({ ...e, characteristics: withoutPerson(e.characteristics) }));
    expect(unnamed(b.elements)).not.toEqual(b.elements);
    expect(a.elements).toEqual(unnamed(b.elements));
    expect(a.relationships).toEqual(b.relationships);
    expect(fs.readdirSync(path.join(dst, "architecture", "decisions")).sort()).toEqual(fs.readdirSync(path.join(src, "architecture", "decisions")).sort());
    for (const f of fs.readdirSync(path.join(src, "architecture", "decisions"))) same(path.join("architecture", "decisions", f));
    expect((await ok(on(c, "copy").get("/api/comments"))).threads).toEqual([]);
    expect((await ok(on(c, "copy").get("/api/checklist"))).items ?? []).toEqual([]);
    expect(rolesFor(dst)).toEqual(presetRoles());
    expect(rolesFor(src).length).toBeGreaterThan(presetRoles().length);
  });

  it("with sign-in: refused when the role in the source cannot see part of the model, or when the person cannot open the source; allowed otherwise", async () => {
    const dir = newHub();
    customRoles(path.join(dir, "demo"));
    const users = [...ROLE_USERS, { name: "limited", role: "viewer" as const }, { name: "outsider", role: "viewer" as const }, { name: "plain", role: "viewer" as const }];
    const file = writeTestUsers(dir, users);
    for (const n of ["limited", "outsider", "plain"]) setHubPermissions(file, n, ["hub.admin"]);
    const scopes = scopesOf(path.join(dir, "demo"));
    setRole(file, "limited", "limited", "demo", scopes);
    setRole(file, "outsider", "none", "demo", scopes);
    setRole(file, "plain", "engineer", "demo", scopes);
    const { c } = hubApp(dir);
    const copy = async (who: string, id: string) => (await c.as(who)).post("/api/hub/projects", { id, template: "copy", from: "demo" });
    expect((await copy("limited", "c1")).status).toBe(403);
    expect((await copy("outsider", "c2")).status).toBe(403);
    expect(listed(dir)).toEqual(["demo"]);
    expect(fs.existsSync(path.join(dir, "c1"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "c2"))).toBe(false);
    const allowed = await copy("plain", "c3");
    expect(allowed.status, allowed.text).toBe(200);
    expect((await copy("architect", "c4")).status).toBe(200);
    expect(listed(dir)).toEqual(["demo", "c3", "c4"]);
  });

  it("with sign-in off, a copy is allowed", async () => {
    const dir = newHub();
    const { c } = hubApp(dir);
    await ok(c.post("/api/hub/projects", { id: "copy", template: "copy", from: "demo" }));
    expect(listed(dir)).toEqual(["demo", "copy"]);
  });
});

describe("dp init --hub", () => {
  it("marks the demo project as made by dp in hub.json", () => {
    const dir = path.join(tmpDir(), "hub");
    const r = spawnSync(path.resolve("node_modules", ".bin", "tsx"), ["src/cli.ts", "init", dir, "--hub", "--name", "CLI hub"], { encoding: "utf-8" });
    expect(r.status, r.stderr).toBe(0);
    const f = JSON.parse(fs.readFileSync(path.join(dir, HUB_FILE), "utf-8"));
    expect(f.projects).toEqual([expect.objectContaining({ id: "demo", madeByDp: true })]);
  });
});

describe("people's own roles when a project ID is used again", () => {
  const roleIn = async (who: Client, id: string) => (await ok(who.get("/api/hub"))).projects.find((p: any) => p.id === id)?.role;
  const ownRoles = (dir: string, name: string) => readUsers(usersPath(dir))!.find((u) => u.name === name)!.projects;

  it("a new project with the ID of a removed one inherits nobody's role there: the old entries are cleared before it is listed", async () => {
    const dir = newHub();
    const file = writeTestUsers(dir, [...ROLE_USERS, { name: "bob", role: "viewer" }]);
    const { c } = hubApp(dir);
    const arch = await c.as("architect");
    await ok(arch.post("/api/hub/projects", { id: "payments", template: "empty" }));
    setRole(file, "bob", "architect", "payments", [{ id: "payments", roles: rolesFor(path.join(dir, "payments")) }]);
    const bob = await c.as("bob");
    expect(await roleIn(bob, "payments")).toBe("architect");

    quiet();
    const shown = await ok(arch.get("/api/hub/projects/payments/removal"));
    expect(shown.onlyPeopleIAdd).toBe(false);
    await ok(arch.req("DELETE", "/api/hub/projects/payments", { deleteFiles: true, paths: shown.paths }));
    expect(fs.existsSync(path.join(dir, "payments"))).toBe(false);
    // Kept after the removal, for a re-add of the same folder.
    expect(ownRoles(dir, "bob")).toEqual({ payments: "architect" });

    // A new, unrelated project with that ID: Bob acts with his role everywhere (viewer), not the old architect.
    await ok(arch.post("/api/hub/projects", { id: "payments", template: "empty" }));
    expect(ownRoles(dir, "bob")).toBeUndefined();
    expect(await roleIn(bob, "payments")).toBe("viewer");
    expect((await on(bob, "payments").post("/api/elements", { type: "softwareSystem", name: "X" })).status).toBe(403);
  });

  it("a failed new project puts the users file back byte for byte; the old entries were cleared before the step before listing", () => {
    const dir = newHub();
    const file = writeTestUsers(dir, [...ROLE_USERS, { name: "bob", role: "viewer" }]);
    setRole(file, "bob", "architect", "cards", [{ id: "cards", roles: presetRoles() }]);
    const { hub } = hubApp(dir);
    const usersBefore = fs.readFileSync(file);
    const hubFile = path.join(dir, HUB_FILE);
    const breakHub = () => {
      expect(readUsers(file)!.find((u) => u.name === "bob")!.projects).toBeUndefined();
      fs.renameSync(hubFile, `${hubFile}.aside`);
      fs.mkdirSync(path.join(hubFile, "x"), { recursive: true });
    };
    quiet();
    expect(() => hub.addProject("cards", "Cards", null, "empty", false, breakHub)).toThrow();
    expect(fs.readFileSync(file).equals(usersBefore)).toBe(true);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.existsSync(path.join(dir, "cards"))).toBe(false);
    fs.rmSync(hubFile, { recursive: true });
    fs.renameSync(`${hubFile}.aside`, hubFile);
  });

  it("a project made with “Only people I add”, removed with its files and added back the same way, keeps its people's roles; others stay out", async () => {
    const dir = newHub();
    const file = writeTestUsers(dir, [...ROLE_USERS, { name: "bob", role: "viewer" }, { name: "carol", role: "viewer" }]);
    const { c } = hubApp(dir);
    const alice = await c.as("architect");
    await ok(alice.post("/api/hub/projects", { id: "secret", template: "empty", onlyPeopleIAdd: true }));
    const root = path.join(dir, "secret");
    setRole(file, "bob", "engineer", "secret", [{ id: "secret", roles: rolesFor(root), onlyPeopleIAdd: true }]);
    const bob = await c.as("bob");
    const carol = await c.as("carol");
    expect((await on(bob, "secret").get("/api/state")).status).toBe(200);
    expect((await on(carol, "secret").get("/api/state")).status).toBe(403);

    quiet();
    const shown = await ok(alice.get("/api/hub/projects/secret/removal"));
    expect(shown.onlyPeopleIAdd).toBe(true);
    await ok(alice.req("DELETE", "/api/hub/projects/secret"));
    expect(listed(dir)).toEqual(["demo"]);

    const back = await ok(alice.post("/api/hub/projects", { id: "secret", template: "empty", adopt: true, onlyPeopleIAdd: true }));
    expect(back.onlyPeopleIAdd.noAccess).toContain("carol");
    expect(back.onlyPeopleIAdd.noAccess).not.toContain("bob");
    expect(readHubFile(dir).projects.find((p) => p.id === "secret")).toMatchObject({ onlyPeopleIAdd: true });
    expect(ownRoles(dir, "bob")).toEqual({ secret: "engineer" });
    expect(ownRoles(dir, "architect")).toEqual({ secret: "architect" });
    expect((await on(bob, "secret").get("/api/state")).status).toBe(200);
    expect(await roleIn(bob, "secret")).toBe("engineer");
    expect((await on(carol, "secret").get("/api/state")).status).toBe(403);
  });
});

describe("a copy of a project: its name and a source that cannot be loaded", () => {
  it("a copy made without a name is named for its ID, not after its source", async () => {
    const dir = newHub();
    const { c } = hubApp(dir);
    await ok(c.post("/api/hub/projects", { id: "copy", template: "copy", from: "demo" }));
    const ws = JSON.parse(fs.readFileSync(path.join(dir, "copy", "architecture", "workspace.json"), "utf-8"));
    expect(ws.name).toBe("copy");
    await ok(c.post("/api/hub/projects", { id: "named", name: "  Named copy ", template: "copy", from: "demo" }));
    expect(JSON.parse(fs.readFileSync(path.join(dir, "named", "architecture", "workspace.json"), "utf-8")).name).toBe("Named copy");
  });

  it("starts with no finding acknowledged, and the source keeps its own", async () => {
    const dir = newHub();
    const { c } = hubApp(dir);
    const text = (id: string) => fs.readFileSync(path.join(dir, id, "architecture", "workspace.json"), "utf-8");
    expect(text("demo")).toContain(ACKS_KEY);
    await ok(c.post("/api/hub/projects", { id: "copy", template: "copy", from: "demo" }));
    expect(text("copy")).not.toContain(ACKS_KEY);
    expect(text("demo")).toContain(ACKS_KEY);
  });

  it("a source where two objects share an ID is copied as it is", async () => {
    const dir = newHub();
    const file = (id: string) => path.join(dir, id, "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file("demo"), "utf-8"));
    ws.model.people.push({ ...ws.model.people[0], name: "Twin", relationships: [] });
    fs.writeFileSync(file("demo"), JSON.stringify(ws));
    const { c } = hubApp(dir);
    await ok(c.post("/api/hub/projects", { id: "copy", template: "copy", from: "demo" }));
    const copy = fs.readFileSync(file("copy"), "utf-8");
    expect(copy).toContain("Twin");
    expect(copy).not.toContain(ACKS_KEY);
  });

  it("a source whose workspace.json is broken answers 422 and makes nothing", async () => {
    const dir = newHub();
    fs.writeFileSync(path.join(dir, "demo", "architecture", "workspace.json"), "{ not json");
    const { c } = hubApp(dir);
    quiet();
    const r = await c.post("/api/hub/projects", { id: "copy", template: "copy", from: "demo" });
    expect(r.status, r.text).toBe(422);
    expect(r.json().detail).toMatch(/^Project demo cannot be copied: its model cannot be loaded \(.+\)\.$/);
    expect(fs.existsSync(path.join(dir, "copy"))).toBe(false);
    expect(listed(dir)).toEqual(["demo"]);
  });
});
