/** Wave 26b server pieces: "only people I add" for a new hub project (hub.json's onlyPeopleIAdd, people added later, the guard, a new project that cannot be listed leaves nothing), role ids from names, the shared role and access words the People and permissions page computes (same as the server's), "What can Sam do here?", the lens list of GET /api/roles and canManagePeople. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { initProject } from "../../src/core/project.js";
import { acceptedPath, diffRoles as coreDiffRoles, presetRoles, roleChangeText as coreRoleChangeText, serializeRoles } from "../../src/core/roles.js";
import { hashPassword, onlyPeopleIAdd, readUsers, usersPath, UsersError, writeUsers, roleIn as coreRoleIn, type UserEntry } from "../../src/core/users.js";
import { checkHub, copyDemoHub, createHubApp, HUB_FILE, ONLY_PEOPLE_I_ADD_OFF, readHubFile, writeHubFile } from "../../src/server/hub.js";
import { HUB_PERMISSIONS, isRoleId, PRESETS, type RoleDef } from "../../src/shared/permissions.js";
import { OPEN_PARTLY, ROLE_HIDES, roleCannotSee } from "../../src/shared/hidingWords.js";
import { accessChange, diffRoles, heldGroups, holdersIn, hubChangeLines, NO_ACCESS, roleChangeText, roleIdFor, roleIn, whatCanDo } from "../../src/shared/roleWords.js";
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
  it("hub.json marks the project; the creator gets a role there of their own; everyone else has no access; the users file is otherwise unchanged", async () => {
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
    // The restriction is the project's own, in hub.json (only on this project).
    const hubFile = JSON.parse(fs.readFileSync(path.join(dir, HUB_FILE), "utf-8"));
    expect(hubFile.projects.map((p: any) => [p.id, p.onlyPeopleIAdd])).toEqual([
      ["onboarding", undefined],
      ["payments", undefined],
      ["cards", true],
    ]);
    const after = readUsers(usersPath(dir))!;
    const rule = { onlyPeopleIAdd: true };
    expect(after.map((u) => [u.name, roleIn(u, "cards", rule)])).toEqual([
      ["architect", "architect"],
      ["engineer", NO_ACCESS],
      ["viewer", NO_ACCESS],
    ]);
    // Only the creator's entry changed: they are the one person added so far. Nobody else gets "none" written.
    expect(after.find((u) => u.name === "architect")!.projects).toEqual({ cards: "architect" });
    expect(after.find((u) => u.name === "engineer")!.projects).toEqual({ payments: "viewer" });
    expect(after.find((u) => u.name === "viewer")!.projects).toBeUndefined();
    expect(without(dir, "cards")).toBe(before);

    // The others do not see it and cannot open it; the creator manages it.
    const eng = await hubClient(dir).as("engineer");
    expect((await ok(eng.get("/api/hub"))).projects.map((p: any) => p.id)).not.toContain("cards");
    expect((await on(eng, "cards").get("/api/state")).status).toBe(403);
    expect((await ok(on(arch, "cards").get("/api/roles"))).canManage).toBe(true);
    // The People page's column says so, and the engineer's cell there is no access (not their own).
    const people = await ok(arch.get("/api/people"));
    const col = people.projects.findIndex((p: any) => p.id === "cards");
    expect(people.projects[col].onlyPeopleIAdd).toBe(true);
    expect(people.projects.filter((p: any) => p.id !== "cards").every((p: any) => p.onlyPeopleIAdd === false)).toBe(true);
    expect(people.people.find((p: any) => p.name === "engineer").access[col]).toEqual({ project: "cards", role: NO_ACCESS, roleName: null, own: false });
    // Giving someone a role there is the ordinary PATCH; "default" takes it away again.
    await ok(arch.patch("/api/people/engineer", { project: "cards", role: "engineer" }));
    await ok(on(eng, "cards").get("/api/state"));
    await ok(arch.patch("/api/people/engineer", { project: "cards", role: "default" }));
    expect((await on(eng, "cards").get("/api/state")).status).toBe(403);
  });

  it("a person added later has no access to the project and keeps their role elsewhere (POST /api/people)", async () => {
    const dir = demoHub();
    writeTestUsers(dir);
    const arch = await hubClient(dir).as("architect");
    await ok(arch.post("/api/hub/projects", { id: "cards", onlyPeopleIAdd: true }));
    // Their role everywhere (Architect, even), and "default" said for the project: neither opens it.
    const sam = await ok(arch.post("/api/people", { name: "sam", role: "architect" }));
    const kim = await ok(arch.post("/api/people", { name: "kim", role: "engineer", projects: { cards: "default", payments: "viewer" } }));
    // One given a role there when added gets in.
    const lee = await ok(arch.post("/api/people", { name: "lee", role: "viewer", projects: { cards: "engineer" } }));
    const people = await ok(arch.get("/api/people"));
    const col = people.projects.findIndex((p: any) => p.id === "cards");
    expect(people.people.filter((p: any) => ["sam", "kim", "lee"].includes(p.name)).map((p: any) => [p.name, p.access[col].role])).toEqual([
      ["sam", NO_ACCESS],
      ["kim", NO_ACCESS],
      ["lee", "engineer"],
    ]);
    const as = (name: string, password: string) => hubClient(dir).as(name, password);
    const samC = await as("sam", sam.password);
    const kimC = await as("kim", kim.password);
    const leeC = await as("lee", lee.password);
    expect((await on(samC, "cards").get("/api/state")).status).toBe(403);
    expect((await on(kimC, "cards").get("/api/state")).status).toBe(403);
    expect((await ok(samC.get("/api/hub"))).projects.map((p: any) => p.id)).not.toContain("cards");
    expect((await ok(on(leeC, "cards").get("/api/state"))).permissions).toContain("draft.create");
    // Elsewhere: their role everywhere, or their own.
    expect((await ok(on(samC, "onboarding").get("/api/state"))).permissions).toContain("people.manage");
    expect((await ok(on(kimC, "payments").get("/api/state"))).permissions).not.toContain("draft.create");
    expect((await ok(on(kimC, "onboarding").get("/api/state"))).permissions).toContain("draft.create");
  });

  it("the last-manager guard counts only the people with a role there", async () => {
    const dir = demoHub();
    writeTestUsers(dir);
    const arch = await hubClient(dir).as("architect");
    await ok(arch.post("/api/hub/projects", { id: "cards", onlyPeopleIAdd: true }));
    // A second hub-wide Architect, added later: a manager everywhere else, but not in cards.
    await ok(arch.post("/api/people", { name: "ann", role: "architect" }));
    // So the creator is still the only manager of cards: their role there cannot go, nor can they.
    const back = await arch.patch("/api/people/architect", { project: "cards", role: "default" });
    expect(back.status).toBe(422);
    expect(back.json().detail).toContain('the project "cards"');
    expect((await arch.patch("/api/people/architect", { project: "cards", role: "viewer" })).status).toBe(422);
    expect((await arch.delete("/api/people/architect")).status).toBe(422);
    // Once ann holds a role there that manages it, either can go.
    await ok(arch.patch("/api/people/ann", { project: "cards", role: "architect" }));
    await ok(arch.patch("/api/people/architect", { project: "cards", role: "default" }));
    expect(readUsers(usersPath(dir))!.find((u) => u.name === "architect")!.projects).toBeUndefined();
    // The roles guard sees the same: ann is the one manager there now.
    const roles = presetRoles().map((r) => (r.id === "architect" ? { ...r, permissions: r.permissions.filter((p) => p !== "people.manage") } : r));
    const annC = await hubClient(dir).as("ann", (await ok(arch.post("/api/people/ann/password", {}))).password);
    const put = await on(annC, "cards").put("/api/roles", { roles });
    expect(put.status).toBe(422);
    expect(put.json().detail).toContain("people.manage");
  });

  it("a refused new project: nothing is written and the project is not listed", async () => {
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
    // The folder's own accepted roles have to be confirmed first (Wave 15a).
    const brings = await arch.post("/api/hub/projects", { id: "legacy", adopt: true, onlyPeopleIAdd: true });
    expect(brings.status).toBe(409);
    expect(brings.json()).toMatchObject({ brought: true, roles: ["Architect loses `people.manage`."] });
    const r = await arch.post("/api/hub/projects", { id: "legacy", adopt: true, onlyPeopleIAdd: true, brought: brings.json().hash });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("people.manage");
    expect(usersText(dir)).toBe(before);
    expect(fs.readFileSync(path.join(dir, HUB_FILE), "utf-8")).toBe(hubBefore);
    // The adopted folder is left as it was.
    expect(fs.existsSync(path.join(root, "architecture", "workspace.json"))).toBe(true);
    // The folder that already holds a model is still asked about first (409), before anything is written.
    const asked = await arch.post("/api/hub/projects", { id: "legacy", onlyPeopleIAdd: true });
    expect(asked.status).toBe(409);
    expect(usersText(dir)).toBe(before);
  });

  it("the function: one guarded write only when needed, unknown creator or project refused, an old entry for the ID taken out", () => {
    const dir = tmpDir();
    const file = usersPath(dir);
    writeUsers(
      file,
      ["ann", "bo", "cy"].map((name, i) => ({ name, role: i ? "engineer" : "architect", password: hashPassword(testPassword(name), TEST_HASH) })),
    );
    // bo has a role in "pay" from before (a removed project of the same ID); cy a role elsewhere.
    const users = readUsers(file)!;
    users[1]!.projects = { pay: "architect", other: "viewer" };
    users[2]!.projects = { other: "viewer" };
    writeUsers(file, users);
    const before = fs.readFileSync(file, "utf-8");
    const scopes = [{ id: "pay", roles: PRESETS }];
    expect(() => onlyPeopleIAdd(file, "new", "ann", scopes)).toThrow(/not known/);
    expect(() => onlyPeopleIAdd(file, "pay", "zed", scopes)).toThrow(UsersError);
    expect(() => onlyPeopleIAdd(file, "Not An Id", "ann", scopes)).toThrow(/not a project ID/);
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
    // The creator's name is matched without case, as at sign-in.
    expect(onlyPeopleIAdd(file, "pay", "ANN", scopes)).toMatchObject({ role: { id: "architect" }, roleSet: true, noAccess: ["bo", "cy"] });
    const after = readUsers(file)!;
    expect(after.map((u) => coreRoleIn(u, "pay", { onlyPeopleIAdd: true }))).toEqual(["architect", NO_ACCESS, NO_ACCESS]);
    expect(after.map((u) => u.projects)).toEqual([{ pay: "architect" }, { other: "viewer" }, { other: "viewer" }]);
    // Again: the creator already has their role there and nobody else has one: the file is not written.
    const again = fs.readFileSync(file, "utf-8");
    expect(onlyPeopleIAdd(file, "pay", "ann", scopes)).toMatchObject({ roleSet: false });
    expect(fs.readFileSync(file, "utf-8")).toBe(again);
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
    expect(fs.readFileSync(path.join(dir, HUB_FILE), "utf-8")).not.toContain("onlyPeopleIAdd");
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

describe("hub.json and the onlyPeopleIAdd field", () => {
  it("a hub.json without the field is written back byte for byte; the field is written only for such projects; unknown fields are kept", async () => {
    const dir = demoHub();
    const file = path.join(dir, HUB_FILE);
    const original = fs.readFileSync(file, "utf-8");
    writeHubFile(dir, readHubFile(dir));
    expect(fs.readFileSync(file, "utf-8")).toBe(original);
    // A new project without the option: only its entry is added, and no project carries the field.
    const { hub } = createHubApp(dir);
    hub.addProject("loans", "Loans", null, "empty");
    const text = fs.readFileSync(file, "utf-8");
    expect(text).not.toContain("onlyPeopleIAdd");
    expect(JSON.parse(text)).toEqual({ ...JSON.parse(original), projects: [...JSON.parse(original).projects, { id: "loans", path: "loans", name: "Loans", madeByDp: true }] });

    // Fields dp does not know stay, at the top and on a project; false is read as no restriction and not written back.
    const raw = JSON.parse(original);
    raw.owner = { team: "platform" };
    raw.projects[0].note = "kept";
    raw.projects[1].onlyPeopleIAdd = false;
    fs.writeFileSync(file, JSON.stringify(raw, null, 2) + "\n");
    const read = readHubFile(dir);
    expect(read.projects.map((p) => p.onlyPeopleIAdd)).toEqual([undefined, undefined]);
    writeHubFile(dir, read);
    const back = JSON.parse(fs.readFileSync(file, "utf-8"));
    expect(back.owner).toEqual({ team: "platform" });
    expect(back.projects[0]).toEqual({ id: "onboarding", path: "onboarding", name: "Customer onboarding", madeByDp: true, note: "kept" });
    expect(back.projects[1]).toEqual({ id: "payments", path: "payments", name: "Payments", madeByDp: true });
  });

  it("a value that is not true or false is refused (never read as no restriction)", () => {
    const dir = demoHub();
    expect(() => checkHub(dir, { projects: [{ id: "a", path: "a", onlyPeopleIAdd: "yes" }] })).toThrow(/"onlyPeopleIAdd" must be true or false/);
    expect(checkHub(dir, { projects: [{ id: "a", path: "a", onlyPeopleIAdd: true }] }).projects[0]).toEqual({ id: "a", path: "a", onlyPeopleIAdd: true });
  });

  it("set in hub.json by hand, it takes effect on the next request: people without a role of their own there lose access", async () => {
    const dir = demoHub();
    writeTestUsers(dir);
    const eng = await hubClient(dir).as("engineer");
    await ok(on(eng, "payments").get("/api/state"));
    const file = path.join(dir, HUB_FILE);
    const raw = JSON.parse(fs.readFileSync(file, "utf-8"));
    raw.projects[1].onlyPeopleIAdd = true;
    fs.writeFileSync(file, JSON.stringify(raw, null, 2) + "\n");
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000)); // a new stamp even within the same millisecond
    expect((await on(eng, "payments").get("/api/state")).status).toBe(403);
    await ok(on(eng, "onboarding").get("/api/state"));
  });
});

describe("a new project that cannot be listed leaves nothing behind", () => {
  const users = (dir: string) => {
    writeTestUsers(dir);
    return usersPath(dir);
  };

  it("when the step before listing fails: the folder it made is removed, and the same request works again", () => {
    const dir = demoHub();
    const { hub } = createHubApp(dir);
    const hubBefore = fs.readFileSync(path.join(dir, HUB_FILE), "utf-8");
    const boom = () => {
      throw new Error("boom");
    };
    // A new folder (and a new parent): the first new folder goes.
    expect(() => hub.addProject("cards", "Cards", "teams/cards", "demo", false, boom)).toThrow("boom");
    expect(fs.existsSync(path.join(dir, "teams"))).toBe(false);
    expect(fs.readFileSync(path.join(dir, HUB_FILE), "utf-8")).toBe(hubBefore);
    // A parent that was there stays, with what it held.
    fs.mkdirSync(path.join(dir, "teams"));
    fs.writeFileSync(path.join(dir, "teams", "keep.txt"), "mine");
    expect(() => hub.addProject("cards", "Cards", "teams/cards", "empty", false, boom)).toThrow("boom");
    expect(fs.readdirSync(path.join(dir, "teams"))).toEqual(["keep.txt"]);
    // A folder that was there without a model (code, say): only what the model added goes.
    const code = path.join(dir, "code");
    fs.mkdirSync(path.join(code, "src"), { recursive: true });
    fs.writeFileSync(path.join(code, "src", "main.ts"), "export {};\n");
    expect(() => hub.addProject("code", "Code", "code", "demo", false, boom)).toThrow("boom");
    expect(fs.readdirSync(code)).toEqual(["src"]);
    expect(fs.readdirSync(path.join(code, "src"))).toEqual(["main.ts"]);
    // An adopted folder is never touched.
    const legacy = path.join(dir, "legacy");
    initProject(legacy, { name: "Legacy" });
    const listing = (d: string) => fs.readdirSync(d, { recursive: true }).map(String).sort();
    const legacyBefore = listing(legacy);
    expect(() => hub.addProject("legacy", "Legacy", "legacy", "empty", true, boom)).toThrow("boom");
    expect(listing(legacy)).toEqual(legacyBefore);
    expect(fs.readFileSync(path.join(dir, HUB_FILE), "utf-8")).toBe(hubBefore);
    // Sent again, it works (no "the folder already holds a model").
    hub.addProject("cards", "Cards", "teams/cards", "empty");
    hub.addProject("code", "Code", "code", "empty");
    expect(readHubFile(dir).projects.map((p) => p.id)).toEqual(["onboarding", "payments", "cards", "code"]);
  });

  it("when hub.json cannot be written: the users file gets its bytes back and the new folder is removed", () => {
    const dir = demoHub();
    const file = users(dir);
    const { hub } = createHubApp(dir);
    const usersBefore = fs.readFileSync(file);
    const hubFile = path.join(dir, HUB_FILE);
    const hubBefore = fs.readFileSync(hubFile, "utf-8");
    // The step before listing writes the users file, then hub.json is made impossible to replace (a folder in its place).
    const restrict = (root: string) => {
      onlyPeopleIAdd(file, "cards", "architect", [{ id: "cards", roles: PRESETS }]);
      expect(fs.readFileSync(file).equals(usersBefore)).toBe(false);
      fs.renameSync(hubFile, `${hubFile}.aside`);
      fs.mkdirSync(path.join(hubFile, "x"), { recursive: true });
      expect(fs.existsSync(root)).toBe(true);
    };
    expect(() => hub.addProject("cards", "Cards", null, "empty", false, restrict, { onlyPeopleIAdd: true, keepFiles: [file] })).toThrow();
    expect(fs.readFileSync(file).equals(usersBefore)).toBe(true);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.existsSync(path.join(dir, "cards"))).toBe(false);
    fs.rmSync(hubFile, { recursive: true });
    fs.renameSync(`${hubFile}.aside`, hubFile);
    expect(fs.readFileSync(hubFile, "utf-8")).toBe(hubBefore);
  });
});

describe("a role id from a name (New role)", () => {
  it("long names, names starting with a digit, names with no Latin letters and taken ids all give a valid, free id", () => {
    const long = "1".repeat(60);
    const id = roleIdFor(long, []);
    expect(id).not.toBeNull();
    expect(isRoleId(id)).toBe(true);
    expect(id!.length).toBeLessThanOrEqual(40);
    // Taken: the next one still fits (this loop never ended before).
    const taken = [id!];
    for (let i = 0; i < 12; i++) {
      const next = roleIdFor(long, taken)!;
      expect(isRoleId(next), next).toBe(true);
      expect(taken).not.toContain(next);
      taken.push(next);
    }
    expect(taken[1]).toMatch(/-2$/);
    expect(taken[12]).toMatch(/-13$/);
    expect(roleIdFor("9 Lives Reviewer", [])).toBe("role-9-lives-reviewer");
    expect(roleIdFor("Lead Reviewer", [])).toBe("lead-reviewer");
    expect(roleIdFor("Lead Reviewer", ["lead-reviewer"])).toBe("lead-reviewer-2");
    const longWords = "Very long role name that goes on and on past the limit";
    expect(roleIdFor(longWords, [])!.length).toBeLessThanOrEqual(40);
    expect(roleIdFor(longWords, [roleIdFor(longWords, [])!])).toMatch(/^very-long-role-name-that-goes-on-and-[a-z-]*-2$/);
    // No Latin letters or digits at all.
    expect(roleIdFor("Prüfer", [])).toBe("pr-fer");
    expect(roleIdFor("审核员", [])).toBe("role");
    expect(roleIdFor("审核员", ["role"])).toBe("role-2");
    // Words that are not role ids.
    expect(roleIdFor("None", [])).toBe("none-2");
    expect(roleIdFor("Default", [])).toBe("default-2");
    expect(roleIdFor("Constructor", [])).toBe("constructor-2");
    // Nothing free within the tries: null (the page says so) rather than a loop that never ends.
    expect(roleIdFor("x", ["x", "x-2", "x-3"], 3)).toBeNull();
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
      lost: ["decision.propose", "draft.create", "draft.edit", "draft.discard", "code", "import", "testing", "checklist"],
      lines: ["Sam: Engineer to Viewer in Payments.", "Sam loses `decision.propose`, `draft.create`, `draft.edit`, `draft.discard`, `code`, `import`, `testing`, `checklist`."],
    });
    expect(accessChange("Sam", "engineer", NO_ACCESS, roles, "Payments")!.line).toBe("Sam: no access in Payments (was Engineer).");
    expect(accessChange("Sam", NO_ACCESS, "viewer", roles, "Payments")!.lines).toEqual(["Sam: Viewer in Payments (had no access).", "Sam gains `open`, `comment`, `attach`, `bmo.run`."]);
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
    expect(hubChangeLines("Sam", [], ["credentials", "hub.admin"])).toEqual(["Sam gains the hub permissions Runs the hub (`hub.admin`), Credentials (`credentials`)."]);
    expect(hubChangeLines("Sam", ["hub.admin", "bmo.settings"], ["bmo.settings", "credentials"])).toEqual([
      "Sam gains the hub permission Credentials (`credentials`).",
      "Sam loses the hub permission Runs the hub (`hub.admin`).",
    ]);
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
      ["Comment", ["comment", "attach"]],
      ["BMO", ["bmo.run"]],
    ]);
    expect(w.groups[0]!.permissions[0]!.text).toBe("Open the project and read everything in it.");
    expect(w.hub).toEqual([]);
    expect(whatCanDo("viewer", PRESETS, null).hub).toBeNull();
    expect(whatCanDo("architect", PRESETS, ["credentials"]).hub!.map((p) => p.name)).toEqual(["credentials"]);
    expect(whatCanDo("architect", PRESETS, [...HUB_PERMISSIONS], { readOnlyServer: true }).groups.flatMap((g) => g.permissions.map((p) => p.name))).toEqual(["open", "bmo.run"]);
  });

  it('a role with a "Cannot see" list is not said to read everything, and a manager is told the tags', () => {
    const list = [...PRESETS, { ...PRESETS[2]!, id: "partner", name: "Partner", cannotSee: ["Data: PII", "internal"] }];
    const open = (w: { groups: { permissions: { name: string; text: string }[] }[] }) => w.groups[0]!.permissions.find((p) => p.name === "open")!.text;
    const w = whatCanDo("partner", list, []);
    expect(w.role).toEqual({ id: "partner", name: "Partner", defaultLens: "architect", cannotSee: ["Data: PII", "internal"] });
    expect(open(w)).toBe(OPEN_PARTLY);
    expect(open(heldGroups(["open"], true, true))).toBe(OPEN_PARTLY);
    expect(OPEN_PARTLY).not.toContain("everything");
    expect(roleCannotSee(w.role!.cannotSee!)).toBe("This role cannot see what has one of these tags: Data: PII, internal.");
    // The person's own dialog names no tag.
    expect(ROLE_HIDES).not.toMatch(/:/);
    expect(whatCanDo("viewer", list, []).role).not.toHaveProperty("cannotSee");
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
