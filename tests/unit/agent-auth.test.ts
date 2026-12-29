/** A person's coding agent as the one who asks (Wave 36, PRO-12): whom it acts as in one project and in a hub, the short list of routes it gets, that its app writes nothing of main and changes nothing by itself, what stays hidden, and that it is never taken for a person. */

import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sha1 } from "../../src/core/util.js";
import { Drafts } from "../../src/core/drafts.js";
import { ModelError, updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { acceptedPath, presetRoles, rolesPath, saveRoles, serializeRoles } from "../../src/core/roles.js";
import { isReservedUserName, removeUser, setHubPermissions, setRole, usersPath } from "../../src/core/users.js";
import {
  AGENT_DRAFTS_ONLY,
  AGENT_KEEPS_MAIN,
  AGENT_NAME,
  AGENT_NEEDS_ROLE,
  AGENT_NEEDS_USER,
  AGENT_NO_SIGN_IN,
  AGENT_NOT_LISTED,
  AGENT_READS,
  AGENT_ROLES_BROKEN,
  AGENT_ROLES_PENDING,
  AGENT_ROUTES,
  AgentAuth,
  agentNoAccess,
  agentNoPerson,
  agentNoRole,
  type AgentIdentity,
} from "../../src/server/agentAuth.js";
import { buildApp, createApp, type ServerOptions } from "../../src/server/app.js";
import { agentBy, loggedName, personOf, ROLES_BROKEN, ROUTE_RULES, USERS_UNAVAILABLE } from "../../src/server/auth.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { HUB_PERMISSIONS, PROJECT_PERMISSIONS, type ProjectPermission, type RoleDef } from "../../src/shared/permissions.js";
import { Client, demoDir, ok, tmpDir, writeTestUsers, type Res } from "./helpers.js";
import { stubOpener } from "./openerFixture.js";
import { shop } from "./visibleFixture.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});

const role = (id: string, permissions: readonly ProjectPermission[], ...cannotSee: string[]): RoleDef => ({
  id,
  name: `The ${id}`,
  permissions: [...permissions],
  defaultLens: "architect",
  cannotSee,
});
/** Roles by what they hold: everything, their own drafts, looking only, and nothing that opens a project. */
const EVERY = role("every", PROJECT_PERMISSIONS);
const WRITER = role("writer", ["open", "draft.create", "draft.edit"]);
const LOOKER = role("looker", ["open"]);
const SHUT = role("shut", ["comment"]);
/** The same as EVERY, without the vault of the shop (visibleFixture.ts). */
const GUEST = role("guest", PROJECT_PERMISSIONS, "Access: Secret");
const ROLES = [...presetRoles(), EVERY, WRITER, LOOKER, SHUT];

const ann = (r: string) => ({ name: "Ann", role: r });
/** Give Ann the role `r`, in one project of a hub when `project` is given. */
const giveAnn = (dir: string, r: string, project: string | null = null): void => void setRole(usersPath(dir), "Ann", r, project, [{ id: project, roles: ROLES }]);
const BOSS = { name: "boss", role: "every" };

/** The demo project with the roles above, and sign-in on when `users` are given. */
function place(users?: { name: string; role: string }[], roles = ROLES): string {
  const dir = demoDir();
  saveRoles(dir, roles, null);
  if (users) writeTestUsers(dir, users);
  return dir;
}
const agentOf = (dir: string, agent: AgentIdentity, opts: ServerOptions = {}): Client => new Client("", {}, createApp(dir, { ...opts, agent }));
const refusal = (r: Res): [number, string] => [r.status, r.json().detail as string];
const state = (c: Client): Promise<Res> => c.get("/api/state");
const status = async (c: Client): Promise<number> => (await state(c)).status;

/** Every file below `dir`, with what it holds and when it was written. */
function files(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const file = path.join(e.parentPath, e.name);
    out[path.relative(dir, file)] = e.isFile() ? `${sha1(fs.readFileSync(file, "latin1"))} ${fs.statSync(file).mtimeMs}` : "folder";
  }
  return out;
}

/** What an agent may read, asked of a project: `draft` is one of its drafts, `about` an element of it. What changed is asked of a draft beside its base. */
const reads = (draft: string, about: string): string[] => [
  "/api/state",
  `/api/find?q=${about}`,
  `/api/context?target=${about}`,
  `/api/context?target=${about}&for=code&code=1&format=json`,
  "/api/findings",
  "/api/contracts",
  "/api/decisions",
  "/api/decisions/0001",
  `/api/drafts/${draft}/plan`,
];
/** The same, as [client, address], for main and for the draft. */
function asked(c: Client, draft: string, about: string): [Client, string][] {
  const inDraft = c.header("X-DP-Model", `draft:${draft}`);
  return [...[c, inDraft].flatMap((from) => reads(draft, about).map((url): [Client, string] => [from, url])), [inDraft.header("X-DP-Compare", "base"), "/api/changes"]];
}

/** The routes of an app under /api, with those of the sign-in: every handler, and no middleware (those are registered for all methods, before `after`). */
function routesOf(app: Hono, after: string): string[] {
  const start = app.routes.findIndex((r) => r.handler.name === after);
  expect(start, after).toBeGreaterThan(0);
  return [...new Set(app.routes.filter((r, i) => r.path.startsWith("/api") && (r.method !== "ALL" || i > start)).map((r) => `${r.method} ${r.path}`))];
}
/** Ask for a route as a well-formed request would, with "x" for what is variable. */
function ask(c: Client, key: string): Promise<Res> {
  const [method, route] = key.split(" ") as [string, string];
  const url = route.replace(/:[A-Za-z]+(\{[^}]*\})?/g, "x").replace(/\*$/, "x");
  const verb = method === "ALL" ? "GET" : method;
  if (key === "POST /api/attachments") return c.upload("a file", "a.txt"); // the only one that takes no JSON
  return c.req(verb, url, verb === "GET" ? undefined : {});
}

// ------------------------------------------------------------------ one project

describe("an agent that acts as a role", () => {
  it("has what the role holds, by its ID or its name whatever the case, and is nobody", async () => {
    const dir = place();
    for (const as of ["writer", "WRITER", " the Writer "]) {
      const { me, can } = await ok(state(agentOf(dir, { as })));
      expect(me).toMatchObject({ name: AGENT_NAME, role: "writer", roleName: "The writer" });
      expect(can).toMatchObject({ createDraft: true, applyDraft: false, comment: false });
    }
    expect((await agentOf(dir, { as: "looker" }).post("/api/drafts", { title: "Plan" })).status).toBe(403);
    expect((await agentOf(dir, { as: "writer" }).post("/api/drafts", { title: "Plan" })).status).toBe(200);
  });

  it("gets nothing for a role that the project does not have, or that does not open it", async () => {
    const dir = place();
    for (const as of ["boss", "shut", "", "constructor"]) expect(refusal(await state(agentOf(dir, { as }))), as).toEqual([403, agentNoRole(as)]);
  });

  it("has the role as it was accepted, from the next request on", async () => {
    const dir = place();
    const c = agentOf(dir, { as: "writer" });
    await ok(c.post("/api/drafts", { title: "One" }));
    saveRoles(dir, [...presetRoles(), { ...WRITER, permissions: ["open"] }], null);
    expect((await c.post("/api/drafts", { title: "Two" })).status).toBe(403);
    // What a pull brings counts for nothing until it is accepted.
    fs.writeFileSync(rolesPath(dir), serializeRoles([...presetRoles(), WRITER]));
    expect((await c.post("/api/drafts", { title: "Two" })).status).toBe(403);
    saveRoles(dir, presetRoles(), null);
    expect(refusal(await state(c))).toEqual([403, agentNoRole("writer")]);
  });

  it("gets nothing while a role hides something and the roles are not the accepted ones, or while they cannot be read", async () => {
    const dir = place(undefined, [...ROLES, GUEST]);
    const c = agentOf(dir, { as: "writer" });
    expect(await status(c)).toBe(200);
    fs.writeFileSync(rolesPath(dir), serializeRoles([...ROLES, { ...GUEST, cannotSee: [] }]));
    expect(refusal(await state(c))).toEqual([403, AGENT_ROLES_PENDING]);
    // The list is in the file alone: a clone that nobody accepted.
    saveRoles(dir, ROLES, null);
    fs.writeFileSync(rolesPath(dir), serializeRoles([...ROLES, GUEST]));
    expect(refusal(await state(c))).toEqual([403, AGENT_ROLES_PENDING]);
    saveRoles(dir, ROLES, null);
    expect(await status(c)).toBe(200);
    for (const file of [rolesPath(dir), acceptedPath(dir)]) {
      const text = fs.readFileSync(file, "utf-8");
      fs.writeFileSync(file, "{ not json");
      expect(refusal(await state(c)), file).toEqual([403, AGENT_ROLES_BROKEN]);
      fs.writeFileSync(file, text);
    }
    expect(await status(c)).toBe(200);
  });
});

describe("an agent that works for a person", () => {
  it("has the person's role as the users file has it, from the next request on, until they are gone", async () => {
    const dir = place([BOSS, ann("looker")]);
    const c = agentOf(dir, { user: "ann" });
    const { me } = await ok(state(c));
    expect(me).toMatchObject({ name: "Ann", role: "looker" });
    expect((await c.post("/api/drafts", { title: "One" })).status).toBe(403);
    giveAnn(dir, "writer");
    await ok(c.post("/api/drafts", { title: "One" }));
    giveAnn(dir, "shut");
    expect(refusal(await state(c))).toEqual([403, agentNoAccess("ann")]);
    removeUser(usersPath(dir), "Ann");
    expect(refusal(await state(c))).toEqual([403, agentNoPerson("ann")]);
  });

  it("gets nothing for somebody who is in no users file, or while that file or the accepted roles cannot be read", async () => {
    const dir = place([BOSS, ann("writer")]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const user of ["ben", AGENT_NAME, "", "constructor"]) expect(refusal(await state(agentOf(dir, { user }))), user).toEqual([403, agentNoPerson(user)]);
    const c = agentOf(dir, { user: "Ann" });
    const roles = fs.readFileSync(acceptedPath(dir), "utf-8");
    fs.writeFileSync(acceptedPath(dir), "{ not json");
    expect(refusal(await state(c))).toEqual([403, ROLES_BROKEN]);
    fs.writeFileSync(acceptedPath(dir), roles);
    expect(await status(c)).toBe(200);
    fs.writeFileSync(usersPath(dir), "{ not json");
    expect(refusal(await state(c))).toEqual([503, USERS_UNAVAILABLE]);
  });

  it("needs no session, and gets nothing by one", async () => {
    const dir = place([BOSS, ann("looker")]);
    const signedIn = await new Client(dir).as("boss");
    const c = new Client("", {}, agentOf(dir, { user: "ann" }).app, signedIn.headers);
    expect((await ok(state(c))).me).toMatchObject({ name: "Ann", role: "looker" });
    expect(refusal(await c.post("/api/login", { name: "boss", password: "boss-password" }))).toEqual([403, AGENT_NOT_LISTED]);
  });
});

describe("an agent that was started without a role", () => {
  it("reads and changes nothing", async () => {
    const dir = place();
    const c = agentOf(dir, { reader: true });
    const { me, can } = await ok(state(c));
    expect(me).toMatchObject({ name: AGENT_NAME, role: "reader" });
    expect(can).toMatchObject({ createDraft: false, editThis: false, comment: false });
    expect(refusal(await c.post("/api/drafts", { title: "Plan" }))).toEqual([403, expect.stringMatching(/read-only|only reads/)]);
    expect(fs.existsSync(path.join(dir, "architecture", "drafts"))).toBe(false);
  });

  it("gets nothing as soon as a role of the project has a list of what it cannot see, accepted or not, and is not told what that is", async () => {
    const dir = place();
    const c = agentOf(dir, { reader: true });
    expect(await status(c)).toBe(200);
    fs.writeFileSync(rolesPath(dir), serializeRoles([...ROLES, GUEST]));
    expect(refusal(await state(c))).toEqual([403, AGENT_NEEDS_ROLE]);
    saveRoles(dir, [...ROLES, GUEST], null);
    expect(refusal(await state(c))).toEqual([403, AGENT_NEEDS_ROLE]);
    expect(AGENT_NEEDS_ROLE).not.toMatch(/guest|secret/i);
    fs.writeFileSync(rolesPath(dir), "{ not json");
    expect(refusal(await state(c))).toEqual([403, AGENT_ROLES_BROKEN]);
  });
});

it("sign-in switched on while the app runs: from then on only an agent of a person gets an answer, and before that none does", async () => {
  const dir = place();
  const [byRole, byPerson, reader] = [agentOf(dir, { as: "every" }), agentOf(dir, { user: "ann" }), agentOf(dir, { reader: true })];
  expect([await status(byRole), await status(reader)]).toEqual([200, 200]);
  expect(refusal(await state(byPerson))).toEqual([403, AGENT_NO_SIGN_IN]);
  writeTestUsers(dir, [BOSS, ann("writer")]);
  for (const c of [byRole, reader]) expect(refusal(await state(c))).toEqual([403, AGENT_NEEDS_USER]);
  expect(await status(byPerson)).toBe(200);
  // A users file that dp cannot read does not mean that nobody signs in.
  vi.spyOn(console, "error").mockImplementation(() => {});
  fs.writeFileSync(usersPath(dir), "{ not json");
  for (const c of [byRole, reader]) expect(refusal(await state(c))).toEqual([403, AGENT_NEEDS_USER]);
});

// ------------------------------------------------------------------ a hub

/** The demo hub: two projects and a catalog, with the roles above in the projects. */
function demoHub(users?: { name: string; role: string }[]): string {
  const dir = path.join(tmpDir(), "hub");
  copyDemoHub(dir);
  for (const id of ["onboarding", "payments", "catalog"]) saveRoles(path.join(dir, id), ROLES, null);
  if (users) writeTestUsers(dir, users);
  return dir;
}
const inHub = (dir: string, agent: AgentIdentity, opts: ServerOptions = {}): Client => new Client("", {}, createHubApp(dir, { ...opts, agent }).app);
const on = (c: Client, project: string): Client => c.header("X-DP-Project", project);

describe("an agent in a hub", () => {
  it("has in each project the role of that name there, and no access where there is none", async () => {
    const dir = demoHub();
    saveRoles(path.join(dir, "payments"), presetRoles(), null);
    saveRoles(path.join(dir, "catalog"), [...presetRoles(), { ...LOOKER, id: "writer" }], null);
    const c = inHub(dir, { as: "writer" });
    await ok(on(c, "onboarding").post("/api/drafts", { title: "Plan" }));
    expect(refusal(await state(on(c, "payments")))).toEqual([403, agentNoRole("writer")]);
    expect(await status(on(c, "catalog"))).toBe(200);
    expect((await on(c, "catalog").post("/api/drafts", { title: "Plan" })).status).toBe(403);
    expect((await state(on(c, "nothing"))).status).toBe(404);
  });

  it("has the person's role of each project, and none where they have no access or only added people do", async () => {
    const dir = demoHub([BOSS, ann("writer")]);
    const c = inHub(dir, { user: "ann" });
    const all = async (): Promise<number[]> => [await status(on(c, "onboarding")), await status(on(c, "payments"))];
    expect(await all()).toEqual([200, 200]);
    giveAnn(dir, "none", "payments");
    expect(await all()).toEqual([200, 403]);
    giveAnn(dir, "looker", "payments");
    expect(await all()).toEqual([200, 200]);
    expect([(await on(c, "onboarding").post("/api/drafts", { title: "Plan" })).status, (await on(c, "payments").post("/api/drafts", { title: "Plan" })).status]).toEqual([200, 403]);
    const file = path.join(dir, "hub.json");
    const hub = JSON.parse(fs.readFileSync(file, "utf-8"));
    for (const p of hub.projects) p.onlyPeopleIAdd = true;
    fs.writeFileSync(file, JSON.stringify(hub));
    expect(await all()).toEqual([403, 200]);
    expect(refusal(await state(on(c, "onboarding")))).toEqual([403, agentNoAccess("ann")]);
  });

  it("only reads without a role, and not where a role cannot see everything", async () => {
    const dir = demoHub();
    saveRoles(path.join(dir, "payments"), [...ROLES, GUEST], null);
    const c = inHub(dir, { reader: true });
    expect(await status(on(c, "onboarding"))).toBe(200);
    expect(refusal(await state(on(c, "payments")))).toEqual([403, AGENT_NEEDS_ROLE]);
    expect((await on(c, "onboarding").post("/api/drafts", { title: "Plan" })).status).toBe(403);
    writeTestUsers(dir, [BOSS]);
    expect(refusal(await state(on(c, "onboarding")))).toEqual([403, AGENT_NEEDS_USER]);
  });
});

// ------------------------------------------------------------------ the routes

/** Each kind of agent, with every permission there is where it has a role. */
const KINDS: [string, AgentIdentity, boolean][] = [
  ["as a role", { as: "every" }, false],
  ["for a person", { user: "boss" }, true],
  ["without a role", { reader: true }, false],
];

describe("the routes an agent gets", () => {
  it("are routes that dp has, under the keys that the permissions go by", () => {
    const real = routesOf(createApp(place()), "dpAuthorize");
    // The one that a later step of the wave adds may be missing.
    expect(Object.keys(AGENT_ROUTES).filter((key) => !real.includes(key) && key !== "POST /api/edits")).toEqual([]);
    for (const key of Object.keys(AGENT_ROUTES)) if (real.includes(key) && !key.startsWith("GET ")) expect(ROUTE_RULES, key).toHaveProperty([key]);
  });

  it.each(KINDS)("%s: every other route of a project is refused, in the project and in a hub", async (_kind, agent, signIn) => {
    const users = signIn ? [BOSS] : undefined;
    const single = agentOf(place(users), agent);
    const hub = on(inHub(demoHub(users), agent), "payments");
    const closed = routesOf(single.app, "dpAuthorize").filter((key) => !Object.hasOwn(AGENT_ROUTES, key));
    expect(closed.length).toBeGreaterThan(200);
    for (const key of ["POST /api/drafts/:id/apply", "DELETE /api/drafts/:id", "PATCH /api/drafts/:id", "POST /api/undo", "POST /api/commit", "POST /api/push", "POST /api/bmo/run", "GET /api/roles"])
      expect(closed, key).toContain(key);
    const open: string[] = [];
    for (const c of [single, hub])
      for (const key of closed) {
        const r = await ask(c, key);
        if (r.status !== 403 || r.json().detail !== AGENT_NOT_LISTED) open.push(`${key}: ${r.status} ${r.text.slice(0, 200)}`);
      }
    expect(open).toEqual([]);
  });

  it.each(KINDS)("%s: a hub answers none of its own, whatever the person holds there", async (_kind, agent, signIn) => {
    const dir = demoHub(signIn ? [BOSS] : undefined);
    if (signIn) setHubPermissions(usersPath(dir), "boss", ["hub.admin", "credentials", "bmo.settings"]);
    const c = inHub(dir, agent, { localAdmin: true }).from("127.0.0.1");
    const own = routesOf(c.app, "hubReadGuard").filter((key) => key !== "ALL /api/*");
    expect(own.length).toBeGreaterThan(30);
    for (const key of ["GET /api/hub", "GET /api/home", "GET /api/catalog", "POST /api/hub/projects"]) expect(own, key).toContain(key);
    const open: string[] = [];
    for (const from of [c, on(c, "payments")])
      for (const key of own) {
        const r = await ask(from, key);
        if (r.status !== 403 || r.json().detail !== AGENT_NOT_LISTED) open.push(`${key}: ${r.status} ${r.text.slice(0, 200)}`);
      }
    expect(open).toEqual([]);
  });

  it("no page, no stored file and no other way of asking: a HEAD is the GET, a made-up path is none", async () => {
    const dir = place();
    for (const c of [agentOf(dir, { as: "every" }), on(inHub(demoHub(), { as: "every" }), "payments")]) {
      for (const url of ["/", "/assets/app.js", "/index.html"]) expect((await c.get(url)).status, url).toBe(404);
      expect([(await c.req("HEAD", "/api/state")).status, (await c.req("HEAD", "/api/roles")).status]).toEqual([200, 403]);
      for (const url of ["/api/nothing", "/api/state/", "/api//state", "/api/State"]) expect((await c.get(url)).status, url).not.toBe(200);
      expect((await c.header("X-HTTP-Method-Override", "DELETE").post("/api/drafts/x")).status).toBe(403);
    }
  });

  it("an edit is for a draft only, on top of the route's own permission; one that only reads makes none", () => {
    const dir = place();
    const closed = (agent: AgentIdentity, key: string | null, ref = "main") => new AgentAuth(dir, { codeRoot: dir }, agent).closedRoute(key, ref);
    for (const agent of [{ as: "every" }, { user: "boss" }]) {
      expect(["main", "ref:HEAD", "", "drafts", "base"].map((ref) => closed(agent, "POST /api/edits", ref))).toEqual(Array(5).fill(AGENT_DRAFTS_ONLY));
      expect(closed(agent, "POST /api/edits", "draft:plan")).toBeNull();
      expect(["main", "ref:HEAD", "draft:plan"].map((ref) => closed(agent, "GET /api/state", ref))).toEqual([null, null, null]);
      expect([null, "GET toString", "toString", "GET /api/roles", "DELETE /api/edits"].map((key) => closed(agent, key))).toEqual(Array(5).fill(AGENT_NOT_LISTED));
    }
    expect(["POST /api/edits", "POST /api/drafts"].map((key) => closed({ reader: true }, key, "draft:plan"))).toEqual([AGENT_READS, AGENT_READS]);
  });

  it("an edit sent to main or an earlier version is refused by the app too", async () => {
    const c = agentOf(place(), { as: "every" });
    for (const model of [null, "main"]) {
      const r = await c.header("X-DP-Model", model).post("/api/edits", { ops: [] });
      expect(r.status).toBe(403);
      expect([AGENT_DRAFTS_ONLY, AGENT_NOT_LISTED]).toContain(r.json().detail); // the second one until the route is there
    }
  });
});

// ------------------------------------------------------------------ nothing changes by itself

describe("the files of a project", () => {
  it.each(KINDS)("%s: reading everything it may writes nothing, in a hub with a catalog that has something to copy", async (_kind, agent, signIn) => {
    const users = signIn ? [BOSS] : undefined;
    const dir = demoHub(users);
    const draft = new Drafts(new Project(path.join(dir, "payments"))).create("Plan");
    const before = files(dir);
    const c = on(inHub(dir, agent), "payments");
    for (const [from, url] of asked(c, draft, "ledger-worker")) {
      const r = await from.get(url);
      expect(r.status, `${url}: ${r.text.slice(0, 200)}`).toBe(200);
    }
    expect(files(dir)).toEqual(before);
    // The control: an ordinary server brings the copies of the catalog in step on the first read.
    const usual = new Client("", {}, createHubApp(dir).app);
    await ok(state(on(signIn ? await usual.as("boss") : usual, "payments")));
    expect(files(dir)["payments/architecture/workspace.json"]).not.toBe(before["payments/architecture/workspace.json"]);
  });

  /** What an earlier dp, or one that was cut off, leaves for the next start: a credential in plain text, BMO's old list of roles, an old copy of an apply, an applied draft, a part of an upload. */
  function leftovers(dir: string): string[] {
    const long = new Date("2026-01-01T00:00:00.000Z");
    const put = (rel: string, text: string): string => {
      const file = path.join(dir, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text, { mode: 0o600 });
      fs.utimesSync(file, long, long);
      return rel;
    };
    const credential = { name: "claude", provider: "anthropic", scopes: [], note: "", created: long.toISOString(), updated: long.toISOString(), lastUsed: null, value: "a-value-in-plain-text" };
    const left = [
      put(".dp/credentials.json", JSON.stringify({ version: 1, credentials: [credential] })),
      put(".dp/bmo.json", JSON.stringify({ enabled: true, allowedRoles: ["architect"] })),
      put(".dp/trash/apply-1/.mark", "0"),
      put("architecture/drafts/.plan.0123456789ab.gone/draft.json", "{}"),
      put("architecture/attachments/tmp-0123456789abcdef.part", "half a file"),
    ];
    fs.utimesSync(path.join(dir, ".dp/trash/apply-1"), long, long);
    return left;
  }

  it.each(KINDS)("%s: its app clears nothing up at the start, for a project and for a hub, as an ordinary one does", async (_kind, agent, signIn) => {
    const users = signIn ? [BOSS] : undefined;
    const single = place(users);
    const hub = demoHub(users);
    const left = leftovers(single);
    const [inProject, atTop] = [leftovers(path.join(hub, "payments")), leftovers(hub).slice(0, 2)];
    const [before, beforeHub] = [files(single), files(hub)];
    expect(await status(agentOf(single, agent))).toBe(200);
    expect(await status(on(inHub(hub, agent), "payments"))).toBe(200);
    expect([files(single), files(hub)]).toEqual([before, beforeHub]);
    // The control: each of them is something that an ordinary server clears up.
    createApp(single);
    const after = files(single);
    expect(left.filter((rel) => after[rel] === before[rel])).toEqual([]);
    const usual = createHubApp(hub);
    usual.hub.load("payments", path.join(hub, "payments"));
    const afterHub = files(hub);
    const kept = (rels: string[]): string[] => rels.filter((rel) => afterHub[rel] === beforeHub[rel]);
    expect(kept(atTop)).toEqual([]);
    expect(kept(inProject.slice(2).map((rel) => path.join("payments", rel)))).toEqual([]);
  });

  it("main takes no change in an agent's app, whoever makes it, and a draft does", async () => {
    const dir = place();
    const { ctx } = buildApp(dir, { agent: { as: "every" } });
    const before = files(path.join(dir, "architecture"));
    const { project, drafts } = ctx;
    const change = (p: Project): unknown => p.edit((ws, sc) => updateElement(ws, sc, "database", { description: "Changed" }));
    const id = drafts.create("Plan");
    change(drafts.get(id));
    const refused = [() => change(project), () => project.write(project.workspace, project.sidecar), () => project.undo(), () => drafts.apply(id, {})];
    for (const attempt of refused) expect(attempt).toThrow(new ModelError(AGENT_KEEPS_MAIN));
    const after = files(path.join(dir, "architecture"));
    expect(Object.fromEntries(Object.entries(after).filter(([rel]) => !rel.startsWith("drafts")))).toEqual(before);
    expect(drafts.get(id).workspace).not.toEqual(project.workspace);
  });

  it("has no System Testing, no opener, no catalog, no hub permission and no person at the computer, whatever it was given", async () => {
    const dir = place([BOSS]);
    setHubPermissions(usersPath(dir), "boss", ["hub.admin", "credentials", "bmo.settings"], [{ id: null, roles: ROLES }]);
    fs.writeFileSync(path.join(dir, ".dp", "testing.json"), "{ not json");
    const opener = stubOpener();
    const given: ServerOptions = { localAdmin: true, testingOff: null, opener };
    const agent: AgentIdentity = { user: "boss" };
    const hubDir = demoHub([BOSS]);
    const hub = createHubApp(hubDir, { ...given, agent }).hub;
    for (const ctx of [buildApp(dir, { ...given, agent }).ctx, hub.load("payments", path.join(hubDir, "payments")).ctx]) {
      expect(ctx.testing.state()).toMatchObject({ available: false, reason: "An agent does not use System Testing.", points: [] });
      expect([ctx.catalog(), ctx.localAdmin]).toEqual([null, false]);
    }
    const told = async (c: Client): Promise<unknown> => {
      const { can, permissions } = await ok(state(c.from("127.0.0.1")));
      return { openLocal: can.openLocal, hub: HUB_PERMISSIONS.filter((p) => permissions.includes(p)), project: PROJECT_PERMISSIONS.filter((p) => !permissions.includes(p)) };
    };
    expect(await told(new Client("", {}, createApp(dir, { ...given, agent })))).toEqual({ openLocal: false, hub: [], project: [] });
    // The control: the same person in the app itself.
    expect(await told(await new Client("", {}, createApp(dir, given)).as("boss"))).toEqual({ openLocal: true, hub: [...HUB_PERMISSIONS], project: [] });
  });

  it("an app is an agent's in every part or in none", () => {
    const dir = place();
    const auth = new AgentAuth(dir, { codeRoot: dir }, { as: "every" });
    expect(() => createApp(dir, { auth })).toThrow(/go together/);
    const usual = buildApp(dir).ctx.auth;
    expect(() => createApp(dir, { auth: usual, agent: { as: "every" } })).toThrow(/go together/);
  });
});

// ------------------------------------------------------------------ what a role cannot see

describe("what the role cannot see", () => {
  /** The shop with a hidden vault, and a draft that somebody made. */
  function shopWith(users?: { name: string; role: string }[]): { dir: string; draft: string } {
    const project = shop();
    saveRoles(project.root, [...ROLES, GUEST], null);
    if (users) writeTestUsers(project.root, users);
    return { dir: project.root, draft: new Drafts(project).create("Plan", "", "boss") };
  }
  const HIDDEN = /vault|The keys|--keys|keys--|"keys"|lib\/keys|src\/sign|Unlock/i;

  it.each([
    ["as a role", (id: string): AgentIdentity => ({ as: id }), false],
    ["for a person", (id: string): AgentIdentity => ({ user: `the-${id}` }), true],
  ])("%s: it is in no answer, and an ordinary role's agent has it", async (_kind, agent, signIn) => {
    const { dir, draft } = shopWith(signIn ? [BOSS, ...["guest", "every"].map((id) => ({ name: `the-${id}`, role: id }))] : undefined);
    const all = async (id: string, about: string): Promise<string[]> => {
      const said: string[] = [];
      for (const [from, url] of asked(agentOf(dir, agent(id)), draft, about)) {
        const r = await from.get(url);
        expect(r.status, `${id} ${url}: ${r.text}`).toBe(200);
        said.push(r.text);
      }
      return said;
    };
    const guest = await all("guest", "orders");
    expect(guest.filter((text) => HIDDEN.test(text))).toEqual([]);
    expect((await all("every", "orders")).filter((text) => HIDDEN.test(text)).length).toBeGreaterThan(5);
    // Asked for by name, it reads as what was never there.
    const c = agentOf(dir, agent("guest"));
    const [hidden, nothing] = await Promise.all(["vault", "never"].map((id) => c.get(`/api/context?target=${id}`)));
    expect([hidden!.status, hidden!.text.replaceAll("vault", "never")]).toEqual([nothing!.status, nothing!.text]);
    expect((await ok(c.get("/api/find?q=vault"))).hits).toEqual([]);
  });

  it("a role that gets a list keeps nothing it had seen before, from the next request on", async () => {
    const { dir } = shopWith();
    const c = agentOf(dir, { as: "every" });
    expect((await state(c)).text).toMatch(HIDDEN);
    saveRoles(dir, [...presetRoles(), { ...EVERY, cannotSee: ["Access: Secret"] }], null);
    const now = await state(c);
    expect([now.status, HIDDEN.test(now.text)]).toEqual([200, false]);
  });
});

// ------------------------------------------------------------------ drafts and names

describe("a draft that somebody else made", () => {
  const theirs = async (dir: string, agent: AgentIdentity): Promise<Record<string, boolean>> => {
    const { drafts } = await ok(state(agentOf(dir, agent)));
    return Object.fromEntries(drafts.map((d: any) => [d.title, d.canEdit]));
  };
  /** A project with a draft of Ann's, one of somebody else's and one of nobody's. */
  function withDrafts(users?: { name: string; role: string }[]): string {
    const dir = place(users);
    const drafts = new Drafts(new Project(dir));
    for (const [title, author] of [
      ["Mine", "Ann"],
      ["Theirs", "ben"],
      ["Nobody's", null],
    ] as const)
      drafts.create(title, "", author);
    return dir;
  }

  it("is the person's own without sign-in, so a role that may change its own drafts changes it", async () => {
    const dir = withDrafts();
    expect(await theirs(dir, { as: "writer" })).toEqual({ Mine: true, Theirs: true, "Nobody's": true });
    expect(await theirs(dir, { as: "looker" })).toEqual({ Mine: false, Theirs: false, "Nobody's": false });
  });

  it("is theirs with sign-in on, and needs the permission for every draft", async () => {
    const dir = withDrafts([BOSS, ann("writer")]);
    expect(await theirs(dir, { user: "ann" })).toEqual({ Mine: true, Theirs: false, "Nobody's": false });
    expect(await theirs(dir, { user: "boss" })).toEqual({ Mine: true, Theirs: true, "Nobody's": true });
  });
});

it("a draft that a person's agent makes is the person's, whatever author it sends", async () => {
  const dir = place([BOSS, ann("writer")]);
  const { id } = await ok(agentOf(dir, { user: "ann" }).post("/api/drafts", { title: "Plan", author: "boss" }));
  expect(new Drafts(new Project(dir)).info(id).author).toBe("Ann");
});

it("a draft that an agent makes as a role has the author that dp gives a draft nobody signed, not the agent and not one that it sends", async () => {
  const dir = place();
  const { id } = await ok(agentOf(dir, { as: "writer" }).post("/api/drafts", { title: "Plan", author: "boss" }));
  const { id: usual } = await ok(new Client("", {}, createApp(dir)).post("/api/drafts", { title: "Another" }));
  const drafts = new Drafts(new Project(dir));
  expect(drafts.info(id).author).toBe(drafts.info(usual).author);
  expect(["boss", AGENT_NAME, "The writer"]).not.toContain(drafts.info(id).author);
});

describe("the name that dp writes down", () => {
  /** What dp takes from a request of an agent: the person, whose the change is, and what the log says. */
  async function names(dir: string, agent: AgentIdentity): Promise<unknown> {
    const auth = new AgentAuth(dir, { codeRoot: dir }, agent);
    const app = new Hono();
    app.use(auth.authenticate, auth.projectAccess(null, dir));
    app.get("/who", (c) => c.json([personOf(c.get("dpWho")!), agentBy(c.get("dpWho")!), loggedName(c.get("dpWho"))]));
    return (await app.request("/who")).json();
  }

  it("is the person's an agent works for, and none for an agent that acts as a role or only reads", async () => {
    const dir = place();
    expect(await names(dir, { as: "WRITER" })).toEqual([null, "The writer", "agent as WRITER"]);
    expect(await names(dir, { reader: true })).toEqual([null, null, "agent"]);
    writeTestUsers(dir, [BOSS, ann("writer")]);
    expect(await names(dir, { user: "ann" })).toEqual(["Ann", "Ann", "agent for Ann"]);
  });

  it("the stand-in is no name that an account can have", () => {
    expect(() => writeTestUsers(tmpDir(), [{ name: AGENT_NAME, role: "every" }])).not.toThrow(); // written by hand it is refused when it is read
    const dir = place([{ name: AGENT_NAME, role: "every" }]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => createApp(dir)).toThrow(/user 1 has no valid "name"/);
    expect(isReservedUserName(AGENT_NAME)).toBe(false);
  });

  it("the log of requests says that an agent asked, and for whom", async () => {
    const lines: string[] = [];
    const requestLog = (l: string): void => void lines.push(l);
    const dir = place();
    await state(agentOf(dir, { as: "writer" }, { requestLog }));
    await state(agentOf(dir, { reader: true }, { requestLog }));
    writeTestUsers(dir, [BOSS, ann("writer")]);
    await state(agentOf(dir, { user: "ann" }, { requestLog }));
    const hub = demoHub();
    await state(on(inHub(hub, { as: "writer" }, { requestLog }), "payments"));
    expect(lines.map((l) => [JSON.parse(l).person, JSON.parse(l).project])).toEqual([
      ["agent as writer", null],
      ["agent", null],
      ["agent for Ann", null],
      ["agent as writer", "payments"],
    ]);
  });
});
