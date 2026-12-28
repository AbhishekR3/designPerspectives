/**
 * People and roles (SEC-04, SEC-05, Wave 26): who holds which role where, the accounts, and each project's role definitions.
 *
 * Two groups, mounted in two places:
 * - **People** (`registerPeople`): the accounts in the users file, which is the hub's (one sign-in for every project), so
 *   these are hub-level routes: the hub app answers them itself (before it passes requests to a project), and a single
 *   project answers them as a hub of one. The project a change is about is named in the body (`project`), never by the
 *   X-DP-Project header, so one page can show every project the caller may manage.
 *   - GET    /api/people                   people.manage in some project (those columns), or hub.admin (every project)
 *   - POST   /api/people                   hub.admin: a new account; the one-time password is in this answer only
 *   - PATCH  /api/people/:name             a role in a project: people.manage there; the role everywhere (hub): hub.admin
 *   - PUT    /api/people/:name/hub         hub.admin: the person's hub permissions (a route of its own, so its rule is
 *                                          hub.admin and a hub.admin holder without people.manage can use it)
 *   - DELETE /api/people/:name             hub.admin; also deletes the person's stored BMO conversations in every project here,
 *                                          and a prompt of theirs that waits there for their own agent
 *   - POST   /api/people/:name/password    hub.admin: a new one-time password, in this answer only; signs the person out
 * - **Roles** (`registerRoles`): one project's definitions, so they live in the project's app (X-DP-Project in a hub).
 *   - GET    /api/roles                    anyone who can open the project: the roles used, the permissions in groups and
 *                                          the lenses a role may start in
 *   - PUT    /api/roles                    people.manage: save (architecture/roles.json and the accepted copy)
 *   - GET    /api/roles/pending            people.manage: what a changed roles.json on disk would change
 *   - POST   /api/roles/accept             people.manage: accept it (the `hash` shown with the pending change)
 *
 * The CLI (`dp users`, `dp roles`) calls the same functions (src/core/users.ts, src/core/roles.ts). No answer carries a
 * stored password, a hash or a session; a generated password is answered once with `Cache-Control: no-store` and kept
 * only as its hash. A name from the path is checked (`checkName`) and only compared with the names in the file: no path
 * is ever built from it. With sign-in off there are no accounts: GET says so, changes are refused with 409; the roles
 * routes work (roles can be prepared before sign-in is turned on).
 */

import type { Context, Hono } from "hono";
import { pendingRoles, presetRoles, projectScopes, RolesStale, saveRoles, acceptRoles, usedRoles, permissionGroups, type RolesGuard } from "../../core/roles.js";
import {
  addUser,
  changeUser,
  checkName,
  hubPermissionsOf,
  needUsers,
  NO_ACCESS,
  readUsers,
  removeUser,
  roleIn,
  setPassword,
  UsersError,
  type RoleScope,
  type UserChange,
  type UserEntry,
} from "../../core/users.js";
import { isObj, type Obj } from "../../core/util.js";
import { lensesOf } from "../../core/designPerspectivesFile.js";
import { tagsIn } from "../../core/visibility.js";
import { logError, logLine } from "../../core/logContext.js";
import { removeConversationsOfPerson } from "../../assistant/conversations.js";
import type { OneTimePasswordAnswer, PeopleList, PeopleProject, Person, RolesAnswer, RolesInfo, RolesPending } from "../../shared/types.js";
import { effectivePermissions, withheld } from "../../shared/permissions.js";
import { decide, heldHub, heldProject } from "../auth.js";
import { HttpError, objBody, type Ctx } from "../routeContext.js";
import { whoIn, whoOf, type HubCtx } from "./hub.js";

export const SIGN_IN_OFF = "Sign-in is off on this server, so there are no accounts to change. Turn it on with `dp users init` on the server (the roles can be prepared before).";

/** One project as the people routes see it: `id` is its ID in the users file (null in a single project). */
interface Place {
  id: string | null;
  name: string;
  root: string;
  /** Made with "Only people I add" (hub.json): no access without a role of one's own there. */
  onlyPeopleIAdd: boolean;
}

function places(hub: HubCtx): Place[] {
  return hub.entries().map((e) => ({
    id: hub.mode === "single" ? null : e.id,
    name: hub.mode === "single" ? hub.name() : e.name || e.id,
    root: e.root,
    onlyPeopleIAdd: hub.mode === "hub" && e.onlyPeopleIAdd === true,
  }));
}

/** The roles of every project the server serves, for the last-manager guard and the role checks. */
const scopesOf = (hub: HubCtx): RoleScope[] => projectScopes(places(hub));

const managesIn = (hub: HubCtx, c: Context, p: Place): boolean => heldProject(whoIn(hub, c, p)).includes("people.manage");
const holdsHubAdmin = (hub: HubCtx, c: Context): boolean => heldHub(whoOf(hub, c)).includes("hub.admin");

/** 403 with the reason unless the caller may do `action` (in `p` for a project permission); the read-only rule applies. */
function need(hub: HubCtx, c: Context, action: "people.manage" | "hub.admin", p?: Place): void {
  const who = p ? whoIn(hub, c, p) : whoOf(hub, c);
  const why = decide(action, who, "main");
  if (!why) return;
  if (!p || p.id === null || hub.readOnly) throw new HttpError(403, why);
  if (who.user && who.role === NO_ACCESS) throw new HttpError(403, `You need \`people.manage\` in the project "${p.id}": you have no access to it.`);
  throw new HttpError(403, why.replace(" here", ` in the project "${p.id}"`));
}

function needSignIn(hub: HubCtx): void {
  if (!hub.auth.loginRequired) throw new HttpError(409, SIGN_IN_OFF);
}

/** A users-file error as an answer: 404 for an unknown name, 422 for anything else (a bad value, the guard's refusal). */
function usersCall<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof UsersError) throw new HttpError(/^No user named /.test(e.message) ? 404 : 422, e.message);
    throw e;
  }
}

function nameParam(c: Context): string {
  return usersCall(() => checkName(c.req.param("name") ?? ""));
}

/** The columns the caller may see: the projects where they hold `people.manage`, or every project for a hub.admin holder. */
function columns(hub: HubCtx, c: Context): { cols: (PeopleProject & { root: string })[]; hubAdmin: boolean } {
  const hubAdmin = holdsHubAdmin(hub, c);
  const cols = places(hub)
    .map((p) => ({ ...p, canManage: managesIn(hub, c, p), inPart: whoIn(hub, c, p).cannotSee.length > 0 }))
    .filter((p) => hubAdmin || p.canManage)
    .map((p) => ({
      id: p.id,
      name: p.name,
      root: p.root,
      canManage: p.canManage,
      roles: usedRoles(p.root).roles.map((r) => {
        const kept = p.inPart ? [] : withheld(r); // it would tell a person with a list of their own that this role has one
        return { id: r.id, name: r.name, ...(kept.length ? { withheld: kept } : {}) };
      }),
      onlyPeopleIAdd: p.onlyPeopleIAdd,
    }));
  return { cols, hubAdmin };
}

/** A person as the caller may see them: their role in each column; their role everywhere and hub permissions for hub.admin only. */
function personView(u: UserEntry, cols: readonly PeopleProject[], hubAdmin: boolean): Person {
  return {
    name: u.name,
    role: hubAdmin ? u.role : null,
    hub: hubAdmin ? hubPermissionsOf(u) : null,
    access: cols.map((col) => {
      const role = roleIn(u, col.id, col);
      return {
        project: col.id,
        role,
        roleName: role === NO_ACCESS ? null : (col.roles.find((r) => r.id === role)?.name ?? null),
        own: col.id !== null && !!u.projects && Object.hasOwn(u.projects, col.id),
      };
    }),
  };
}

const findEntry = (users: readonly UserEntry[], name: string) => users.find((u) => u.name.toLowerCase() === name.toLowerCase());

/** A generated password goes out once: never cached by the browser or a proxy. */
function oneTime(c: Context, body: OneTimePasswordAnswer): Response {
  c.header("Cache-Control", "no-store");
  c.header("Pragma", "no-cache");
  return c.json(body);
}

function strList(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new HttpError(422, `"${what}" must be a list of text.`);
  return v as string[];
}

function roleMap(v: unknown): Record<string, string> {
  if (!isObj(v) || Object.values(v).some((x) => typeof x !== "string")) throw new HttpError(422, '"projects" must be an object of project ID → role id (or "none").');
  return v as Record<string, string>;
}

function onlyKeys(b: Obj, keys: readonly string[]): void {
  const extra = Object.keys(b).filter((k) => !keys.includes(k));
  if (extra.length) throw new HttpError(422, `Unknown field${extra.length === 1 ? "" : "s"}: ${extra.join(", ")}. Fields: ${keys.join(", ")}.`);
}

export function registerPeople(app: Hono, hub: HubCtx): void {
  app.get("/api/people", (c) => {
    if (!hub.auth.loginRequired) return c.json({ signIn: false, hubAdmin: false, projects: [], people: [] } satisfies PeopleList);
    const { cols, hubAdmin } = columns(hub, c);
    if (!cols.length && !hubAdmin) {
      throw new HttpError(403, "You need `people.manage` in a project, or the hub permission `hub.admin`, to see who has access.");
    }
    const users = usersCall(() => needUsers(hub.auth.file));
    const projects: PeopleProject[] = cols.map(({ root: _root, ...p }) => p);
    return c.json({ signIn: true, hubAdmin, projects, people: users.map((u) => personView(u, projects, hubAdmin)) } satisfies PeopleList);
  });

  app.post("/api/people", async (c) => {
    needSignIn(hub);
    need(hub, c, "hub.admin");
    const b = await objBody(c);
    onlyKeys(b, hub.mode === "single" ? ["name", "role", "hub"] : ["name", "role", "projects", "hub"]);
    if (typeof b.name !== "string" || typeof b.role !== "string") throw new HttpError(422, '"name" and "role" are required and must be text.');
    const more: Pick<UserChange, "projects" | "hub"> = {};
    if (b.projects !== undefined) more.projects = roleMap(b.projects);
    if (b.hub !== undefined) more.hub = strList(b.hub, "hub");
    const made = usersCall(() => addUser(hub.auth.file, b.name as string, b.role as string, null, undefined, scopesOf(hub), more));
    const { cols, hubAdmin } = columns(hub, c);
    const u = findEntry(
      usersCall(() => needUsers(hub.auth.file)),
      made.name,
    )!;
    return oneTime(c, { person: personView(u, cols, hubAdmin), password: made.password });
  });

  app.patch("/api/people/:name", async (c) => {
    needSignIn(hub);
    const name = nameParam(c);
    const b = await objBody(c);
    const single = hub.mode === "single";
    onlyKeys(b, single ? ["role"] : ["project", "role", "everywhere"]);
    if (b.role === undefined && b.everywhere === undefined)
      throw new HttpError(422, `Say what to change: ${single ? '"role"' : '"role" with "project", or "everywhere"'} (hub permissions: PUT /api/people/:name/hub).`);
    const change: UserChange = {};
    if (b.role !== undefined) {
      if (typeof b.role !== "string") throw new HttpError(422, '"role" must be a role id.');
      if (single) {
        need(hub, c, "people.manage", places(hub)[0]);
        change.role = b.role;
      } else {
        if (typeof b.project !== "string") throw new HttpError(422, '"project" is required with "role": the ID of the project the role is for.');
        const p = places(hub).find((x) => x.id === b.project);
        if (!p) throw new HttpError(404, `No project "${b.project}".`);
        need(hub, c, "people.manage", p);
        change.projects = { [p.id!]: b.role };
      }
    } else if (b.project !== undefined) throw new HttpError(422, '"project" goes with "role".');
    if (b.everywhere !== undefined) {
      if (typeof b.everywhere !== "string") throw new HttpError(422, '"everywhere" must be a role id.');
      need(hub, c, "hub.admin");
      change.role = b.everywhere;
    }
    // A person without hub.admin never grants or takes a hub permission through a role change (single project: the role
    // is also the one an entry without a `hub` list derives its hub permissions from).
    change.keepHub = !holdsHubAdmin(hub, c);
    const u = usersCall(() => changeUser(hub.auth.file, name, change, scopesOf(hub)));
    const { cols, hubAdmin } = columns(hub, c);
    return c.json({ person: personView(u, cols, hubAdmin) });
  });

  app.put("/api/people/:name/hub", async (c) => {
    needSignIn(hub);
    need(hub, c, "hub.admin");
    const name = nameParam(c);
    const b = await objBody(c);
    onlyKeys(b, ["hub"]);
    if (b.hub === undefined) throw new HttpError(422, '"hub" is required: the list of hub permissions the person holds.');
    const u = usersCall(() => changeUser(hub.auth.file, name, { hub: strList(b.hub, "hub") }, scopesOf(hub)));
    const { cols, hubAdmin } = columns(hub, c);
    return c.json({ person: personView(u, cols, hubAdmin) });
  });

  app.delete("/api/people/:name", (c) => {
    needSignIn(hub);
    need(hub, c, "hub.admin");
    const name = nameParam(c);
    const gone = usersCall(() => removeUser(hub.auth.file, name, scopesOf(hub)));
    // The account is gone whatever happens to its conversations (Wave 33): what could not be deleted is logged, and nobody can open it.
    const { failed, elsewhere } = removeConversationsOfPerson(
      places(hub).map((p) => ({ ...p, name: `"${p.name}"` })),
      gone,
      hub.auth.file,
      hub.mode === "hub",
    );
    for (const why of failed) logError(`designPerspectives: ${why}`);
    if (elsewhere) logLine(`designPerspectives: ${gone.name} was removed. ${elsewhere}`);
    return c.json({ ok: true });
  });

  app.post("/api/people/:name/password", (c) => {
    needSignIn(hub);
    need(hub, c, "hub.admin");
    const name = nameParam(c);
    // A new hash changes the person's entry, which ends their sessions on their next request (auth.ts, the fingerprint).
    const made = usersCall(() => setPassword(hub.auth.file, name, null));
    const { cols, hubAdmin } = columns(hub, c);
    const u = findEntry(
      usersCall(() => needUsers(hub.auth.file)),
      made.name,
    )!;
    return oneTime(c, { person: personView(u, cols, hubAdmin), password: made.password });
  });
}

// ---------------------------------------------------------------- roles (per project)

/** Who to guard a roles change for: the users of the server (null with sign-in off) and this project's ID. */
function guardOf(ctx: Ctx): RolesGuard {
  return { users: ctx.auth.loginRequired ? readUsers(ctx.auth.file) : null, projectId: ctx.projectId, ...ctx.auth.projectRule(ctx.projectId) };
}

function needManage(ctx: Ctx, c: Context): void {
  const why = decide("people.manage", ctx.who(c), "main");
  // Reading what is pending writes nothing: a read-only server shows it to a holder of people.manage.
  if (why && !(ctx.readOnly && heldProject(ctx.who(c)).includes("people.manage"))) throw new HttpError(403, why);
}

export function registerRoles(app: Hono, ctx: Ctx): void {
  const root = ctx.project.root;

  app.get("/api/roles", (c) => {
    const used = usedRoles(root);
    const { sight } = ctx.sel(); // of the person, or of the role that an export is made for
    const canManage = !sight && heldProject(ctx.who(c)).includes("people.manage");
    let pending: boolean | null = null;
    if (canManage) pending = pendingRoles(root) !== null;
    ctx.project.reloadIfChanged();
    const lenses = lensesOf(ctx.project.sidecar).map((l) => ({ id: l.id, name: l.name }));
    // Another role's list would tell a person with a list of their own that there is something, and its name: they get that role as it acts.
    const own = sight?.rule.role;
    const roles = own === undefined ? used.roles : used.roles.map((r) => (r.id === own ? r : { ...r, permissions: effectivePermissions(r), cannotSee: [] }));
    const kept = roles.filter((r) => r.cannotSee.length).map((r) => [r.id, withheld(r)] as const);
    const { workspace, sidecar } = ctx.project;
    const extra = {
      ...(kept.length ? { withheld: Object.fromEntries(kept) } : {}),
      ...(sight ? { partial: true as const } : {}),
      ...(canManage ? { tags: tagsIn(workspace, sidecar.tagGroups) } : {}),
    };
    return c.json({ roles, source: used.source, problem: used.problem, presets: presetRoles(), groups: permissionGroups(), canManage, pending, lenses, ...extra } satisfies RolesInfo);
  });

  app.get("/api/roles/pending", (c) => {
    needManage(ctx, c);
    const used = usedRoles(root);
    const p = pendingRoles(root, guardOf(ctx));
    return c.json({ pending: p, source: used.source, problem: used.problem } satisfies RolesPending);
  });

  app.put("/api/roles", async (c) => {
    const b = await objBody(c);
    const p = pendingRoles(root);
    if (p && p.problem === null) {
      throw new HttpError(409, "The role definitions changed on disk (architecture/roles.json) and wait to be accepted: look at the change and accept it first, so it is not written over unseen.");
    }
    return c.json({ diff: saveRoles(root, b, guardOf(ctx)) } satisfies RolesAnswer);
  });

  app.post("/api/roles/accept", async (c) => {
    const b = await objBody(c);
    if (typeof b.hash !== "string") throw new HttpError(422, '"hash" is required: the hash of the pending change you looked at (GET /api/roles/pending).');
    try {
      return c.json({ diff: acceptRoles(root, guardOf(ctx), b.hash) } satisfies RolesAnswer);
    } catch (e) {
      if (e instanceof RolesStale) throw new HttpError(409, e.message);
      throw e;
    }
  });
}
