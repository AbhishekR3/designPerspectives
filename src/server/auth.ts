/**
 * Optional sign-in and permissions (Stage P4, SEC-04, SEC-05, Wave 26).
 *
 * Sign-in is on when the users file (`<project>/.dp/users.json`, or `dp serve --users <file>`)
 * exists; without it every request holds every permission, as before.
 * Sessions are random cookies kept in memory: a restart signs everyone out.
 *
 * A permission is a server action (src/shared/permissions.ts). Project permissions come from the person's role in the
 * project (src/core/roles.ts: the accepted definitions, or the presets); the hub permissions (`hub.admin`,
 * `credentials`, `bmo.settings`) are held by the person directly (`hub` in the users file, src/core/users.ts).
 *
 * Every change is decided in one place, `decide()`, which asks one question: does the person hold the route's permission
 * (ROUTE_RULES)? Around it, fixed rules:
 * - Sign-in off: every permission.
 * - `--read-only`: `open` and `bmo.run` only (of those the person holds); `credentials.check` (list and test credentials,
 *   which write nothing) for a signed-in holder of `credentials`.
 * - A git version (`ref:`) is read-only: `edit` and `code` are refused there.
 * - Drafts: `edit` and `code` inside a draft need the draft right for that draft: `draft.edit` for one's own (the draft's
 *   author is the signed-in name, set by the server), `draft.edit.any` for anyone's (`code` needs `code` as well). The same
 *   for `draft.discard` / `draft.discard.any`. On main, `edit`. Code files are never changed on main (Wave 16b): `code` there
 *   still asks for `code` and `edit`, and the code routes then refuse everyone (routes/code.ts); planned edits reach the code
 *   folder when their draft is applied (`draft.apply`).
 * - Undo and redo are an edit of the version shown; when the step on main is the apply of a draft, they also need `draft.apply`
 *   (routes/readModel.ts asks `decide()` again): undoing one writes code files, drafts and comments (DRF-01).
 * - Opening a file on this computer (Wave 16b, SEC-03: POST /api/open-local, POST /api/code/open-local) is `open`, on a
 *   read-only server too: it changes nothing here. The route allows it only where dp runs on this computer (openLocal.ts).
 *   The project's added open types are `people.manage` (PUT /api/attachments/open-types), and so are the dot paths it adds to
 *   what dp may read here (PUT /api/code/dot-paths, SEC-02).
 * - Making an export and downloading it (Wave 38b, PRO-18: POST /api/export, POST /api/export/file) is `open` for the same reason, for a person
 *   who sees the whole project. The routes answer only where dp serves one project to this computer alone (routes/export.ts).
 * - Comments: change or delete one's own with `comment`, anyone's with `comment.moderate` (routes/comments.ts).
 * - Attachments (Wave 16a): uploading needs `attach`, on any version (the store is the project's, not a version's);
 *   attaching a stored file to something also needs the right to change that thing (`needAttach` in the route).
 *   Removing a stored file is decided on main whatever version the request shows (STORE_ROUTES): it needs `edit` there. So are accepting
 *   and discarding the summary of a digest (Wave 22, routes/digests.ts), which every version shares too.
 * - `bmo.run`: a task that makes or changes a draft also needs that right (routes/bmo.ts asks `decide()` again); one whose answer goes
 *   onto the cards of the guided import (`into: "cards"`, Wave 15b) needs `import` instead. Who asks for the summary of a digest without
 *   `import` sees the answer, and dp does not keep it (Wave 22).
 * - `import`: a draft made from the interview's answers (Wave 15a) accepts what people answered, so its route also needs
 *   `draft.create` and `draft.edit`; an answer that loosens what may be opened needs `import.final` (routes/import.ts asks again).
 * - `commit` (DRF-07) commits main's model folder. Accepting the programs that the repository names is `hub.admin`, and only in a browser
 *   on the computer that runs dp (routes/commit.ts). With "commit when a draft is applied" on, an apply commits for everyone who holds
 *   `draft.apply`: the setting is the project's.
 * - `push` (DRF-07) sends the project's commits to the address of its remote that somebody accepted, and proposes one. Accepting an address
 *   (`push.accept`) takes a hub permission, `credentials` or `hub.admin`: a saved token of the hub can go there. In a hub, pushing also asks
 *   for `push` in every other project that the same repository holds, and `hub.admin` when it holds the hub itself (routes/push.ts asks
 *   `decide()` again): a push sends all of it.
 * - A route with no ROUTE_RULES entry is refused to everyone but holders of every project permission (and a test fails).
 * A refusal names the missing permission ("You need `draft.apply` here: ...").
 *
 * The presets reproduce the three fixed roles of 0.6.0, plus `attach` wherever `comment` is (Wave 16; src/shared/permissions.ts, PRESETS). A person with no
 * access to a project (`none`, a role the project does not define, or a role without `open`) is refused everything there,
 * reading included (`projectAccess`). Lenses stay a default view (MOD-11); what a role does not see at all is its "Cannot see" list:
 * - `projectAccess` puts the list into the request (`Who.cannotSee`, read with `ruleOf`); the version the request shows is then built without
 *   those parts (routeContext.ts `selectVersion`), whatever the lens.
 * - Such a role does not hold the permissions that show or need the whole project (`WITHHELD`, src/shared/permissions.ts), whatever its
 *   definition says; a refusal says that it needs someone who sees the whole project.
 * - Every route declares how it is filtered (readFilters.ts). One that is not, or has no entry, is refused to a person with a list
 *   (`authorize`, reading included), and a test fails.
 *
 * A person's coding agent (Wave 36) is asked for by its own kind of `Auth` (agentAuth.ts): it acts with a role through the same `decide()`
 * and the same lists, holds no hub permission, and gets the routes of a short list only (`closedRoute`).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { matchedRoutes } from "hono/route";
import { readableAsCode } from "../core/codeFiles.js";
import { logError } from "../core/logContext.js";
import type { AgentIdentity } from "../core/mcpAccept.js";
import { rolesFor, usedRoles } from "../core/roles.js";
import { isObj } from "../core/util.js";
import { dummyHash, hubPermissionsOf, MAX_PASSWORD, NO_ACCESS, readUsers, roleIn, usersPath, UsersError, verifyPassword, type ProjectRole, type UserEntry } from "../core/users.js";
import type { ProjectRule } from "../shared/roleWords.js";
import { ruleFor, type HideRule } from "../core/visibility.js";
import { NEEDS_WHOLE } from "../shared/hidingWords.js";
import {
  effectivePermissions,
  HUB_PERMISSIONS,
  isHubPermission,
  PERMISSION_INFO,
  presetById,
  PROJECT_PERMISSIONS,
  WITHHELD,
  type HubPermission,
  type Permission,
  type ProjectPermission,
  type RoleDef,
} from "../shared/permissions.js";
import type { MeResponse, Permissions, Role, SessionUser } from "../shared/types.js";
import { needsWhole } from "./readFilters.js";
import type { Ctx } from "./routeContext.js";

/** Cookie name stem; the name used is `dp_session_<port>`, see sessionCookie(). */
export const SESSION_COOKIE = "dp_session";
/** A session ends after this long without a request. */
export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
/** Failed sign-ins per name within FAIL_WINDOW_MS before that name is locked for LOCK_MS. */
export const MAX_FAILURES = 5;
export const FAIL_WINDOW_MS = 5 * 60 * 1000;
export const LOCK_MS = 30 * 1000;
/** Defaults for AuthOptions.limits. */
export const AUTH_LIMITS = { sessions: 10_000, sessionsPerUser: 10, names: 1_000 };

export const WRONG_LOGIN = "Wrong name or password.";
export const USERS_UNAVAILABLE = "Sign-in is not available: the users file on the server is missing or not valid. See the server log.";
export const SIGN_IN = "Sign in to continue.";
export const READ_ONLY_SERVER = "This server is read-only: you can look at everything and ask BMO, but not change anything.";
export const NO_ACCESS_HERE = "You have no access to this project. Ask someone who manages it for access.";
/** A broken accepted copy of the role definitions grants nobody anything (fail closed); the repair is on the server. */
export const ROLES_BROKEN =
  "Nobody has access to this project: its accepted role definitions (.dp/roles-accepted.json) cannot be read. Someone with access to the server repairs them with `dp roles accept` (see the server log).";
export const READ_ONLY_VERSION = "This version of the model is read-only.";

/** Routes that answer without a session: they say nothing about the model, and nobody's role in the project is looked up for them. */
export const OPEN_PATHS: ReadonlySet<string> = new Set(["/api/login", "/api/logout", "/api/me", "/api/health"]);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * The permission each route needs: a project permission, a hub permission, "credentials.check" (list and test
 * credentials: held with `credentials`; writes nothing, so a read-only server allows it to a signed-in holder), or "push.accept"
 * (accept the address of a remote: held with `credentials` or `hub.admin`).
 */
export type Action = ProjectPermission | HubPermission | "credentials.check" | "push.accept";

/** `list`, which must name every Action: a missing one is a type error here. */
const everyAction = <T extends readonly Action[]>(list: T & ([Action] extends [T[number]] ? unknown : "ACTIONS is missing an Action")): T => list;

/** Every Action, for the public surface snapshot (scripts/surface.ts). */
export const ACTIONS = everyAction([
  "open",
  "comment",
  "comment.moderate",
  "attach",
  "edit",
  "decision.propose",
  "draft.create",
  "draft.edit",
  "draft.edit.any",
  "draft.discard",
  "draft.discard.any",
  "draft.apply",
  "commit",
  "push",
  "code",
  "import",
  "import.final",
  "bmo.run",
  "testing",
  "checklist",
  "reference",
  "people.manage",
  "hub.admin",
  "credentials",
  "bmo.settings",
  "credentials.check",
  "push.accept",
] as const);

/**
 * What every non-GET API route does, by "METHOD path" as registered ("ALL" for app.all). A route
 * that is not listed is refused for everyone but holders of every project permission (and a test fails until it is listed here).
 */
export const ROUTE_RULES: Record<string, Action> = {
  // auth.ts: open to everyone (sign-in works on a read-only server too)
  "POST /api/login": "open",
  "POST /api/logout": "open",
  // app.ts: the 404 answer for unknown API paths
  "ALL /api/*": "open",
  // routes/model.ts
  "PUT /api/diagrams/:key/positions": "edit",
  "POST /api/diagrams/:key/stickies": "edit",
  "PATCH /api/diagrams/:key/stickies/:id": "edit",
  "DELETE /api/diagrams/:key/stickies/:id": "edit",
  "PATCH /api/workspace": "edit",
  // routes/edits.ts: a list of such changes in one step, on main or in a draft
  "POST /api/edits": "edit",
  "POST /api/elements": "edit",
  "POST /api/notes": "edit",
  "PATCH /api/elements/:id": "edit",
  "POST /api/elements/:id/move": "edit",
  "POST /api/elements/delete": "edit",
  "POST /api/elements/update": "edit",
  "DELETE /api/elements/:id": "edit",
  "POST /api/elements/:id/duplicate": "edit",
  "POST /api/relationships": "edit",
  "PATCH /api/relationships/:id": "edit",
  "DELETE /api/relationships/:id": "edit",
  // routes/findings.ts: an acknowledgement is model data (dp.acks), so it takes the right to change the version shown
  "POST /api/findings/acknowledge": "edit",
  "POST /api/findings/clear": "edit",
  // routes/contracts.ts: a mark is model data (dp.contract.seen), as an acknowledgement is
  "POST /api/contracts/checked": "edit",
  // routes/sidecar.ts
  "POST /api/tag-groups": "edit",
  "PUT /api/tag-groups/:name": "edit",
  "DELETE /api/tag-groups/:name": "edit",
  "PUT /api/characteristics": "edit",
  "PUT /api/cost-settings": "edit",
  "PATCH /api/rules-settings": "edit",
  "POST /api/lenses": "edit",
  "PUT /api/lenses/:id": "edit",
  "DELETE /api/lenses/:id": "edit",
  "PUT /api/diagrams/:key/layout": "edit",
  "PUT /api/diagrams/:key/pin": "edit",
  "PUT /api/styles/:target{.+}": "edit",
  "POST /api/styles": "edit",
  // routes/model.ts (flows)
  "POST /api/flows": "edit",
  "PUT /api/flows/:key": "edit",
  "DELETE /api/flows/:key": "edit",
  "POST /api/flows/:key/variants": "edit",
  // routes/model.ts (catalog): linked copies of shared catalog elements (HUB-06)
  "POST /api/elements/from-catalog": "edit",
  "POST /api/elements/:id/catalog": "edit",
  "POST /api/elements/:id/catalog/sync": "edit",
  "DELETE /api/elements/:id/catalog": "edit",
  // routes/hub.ts (credentials): integration credentials, the hub permission `credentials` (SEC-06)
  "POST /api/credentials": "credentials",
  "PUT /api/credentials/:name": "credentials",
  "PATCH /api/credentials/:name": "credentials",
  "DELETE /api/credentials/:name": "credentials",
  "POST /api/credentials/backup": "credentials",
  "POST /api/credentials/restore": "credentials",
  "POST /api/credentials/:name/test": "credentials.check",
  // routes/decisions.ts: decision records are part of the model (REC-04). On main, a holder of `decision.propose` without
  // `edit` may use the three routes in PROPOSE_ROUTES for their own proposed decisions (`authorize`, `decide`).
  "POST /api/decisions": "edit",
  "PUT /api/decisions/:id": "edit",
  "PATCH /api/decisions/:id/status": "edit",
  "DELETE /api/decisions/:id": "edit",
  // routes/readModel.ts (undo/redo of the selected version; a step that is the apply of a draft needs `draft.apply` too, which the route asks)
  "POST /api/undo": "edit",
  "POST /api/redo": "edit",
  // routes/code.ts: a draft's planned code edits (on main the routes refuse: code files change when a draft is applied)
  "PUT /api/code/file": "code",
  "POST /api/code/file": "code",
  "DELETE /api/code/file": "code",
  "POST /api/code/revert": "code",
  // ... and opening a code folder's file in the text editor of the computer that runs dp (Wave 16b): changes nothing here
  "POST /api/code/open-local": "open",
  // ... and the dot paths the project adds to what dp may read as code on this computer (SEC-02), changed by someone who manages the project
  "PUT /api/code/dot-paths": "people.manage",
  // routes/comments.ts: a conversation about the model, kept in its own file, not part of it (REC-01)
  "POST /api/comments": "comment",
  "POST /api/comments/:id/replies": "comment",
  "PATCH /api/comments/:id": "comment",
  "DELETE /api/comments/:id": "comment",
  "DELETE /api/comments/:id/replies/:rid": "comment",
  // routes/attachments.ts: the project's attachment store, beside the model (Wave 16a). Uploading writes a file to disk, so
  // it has a permission of its own; removing a file is decided on main whatever version the request shows (STORE_ROUTES)
  "POST /api/attachments": "attach",
  "DELETE /api/attachments/:hash": "edit",
  "POST /api/attachments/remove-unused": "edit",
  // Wave 16b (SEC-03): open a file a local reference names in its default app, on the computer that runs dp; it changes
  // nothing here, so it is `open` (openLocal.ts decides whether it is possible at all). The types a project adds to what
  // opens are kept on this machine and changed by someone who manages the project.
  "POST /api/open-local": "open",
  "PUT /api/attachments/open-types": "people.manage",
  // routes/export.ts (Wave 38b): makes a file for the person who asks and gives it to them. It changes nothing here, so it is `open`; the
  // routes ask themselves where the request came from
  "POST /api/export": "open",
  "POST /api/export/file": "open",
  // ... and the files attached to an element, a relationship or a diagram: a change of the model (a draft: `draft.edit`);
  // attaching a stored file needs `attach` too (the route calls ctx.needAttach)
  "POST /api/elements/:id/attachments": "edit",
  "POST /api/relationships/:id/attachments": "edit",
  "POST /api/diagrams/:key/attachments": "edit",
  // routes/checklist.ts: kept next to the model, not part of it (REC-05)
  "POST /api/checklist": "checklist",
  "POST /api/checklist/starters/:id": "checklist",
  "PATCH /api/checklist/:id": "checklist",
  "DELETE /api/checklist/:id": "checklist",
  "POST /api/checklist/clear": "checklist",
  // routes/reviews.ts: design reviews are rows of the checklist (Wave 31). Turning a row into a comment adds a thread and writes
  // its ID on the row, nothing else of it, so it is `comment`
  "POST /api/reviews": "checklist",
  "DELETE /api/reviews/:id": "checklist",
  "POST /api/checklist/:id/follow-up": "checklist",
  "POST /api/checklist/:id/comment": "comment",
  // routes/reference.ts: reference notes, kept beside the model, not part of it (Wave 3)
  "POST /api/reference": "reference",
  "POST /api/reference/starters": "reference",
  "POST /api/reference/:slug/copy-from-hub": "reference",
  "PUT /api/reference/:slug": "reference",
  "DELETE /api/reference/:slug": "reference",
  // routes/testing.ts: intercept points and live calls (RUN-06); the model is not changed
  "POST /api/testing/points": "testing",
  "DELETE /api/testing/points/:id": "testing",
  "PUT /api/testing/breakpoints": "testing",
  "PUT /api/testing/watches": "testing",
  "PUT /api/testing/options": "testing",
  "POST /api/testing/step": "testing",
  "POST /api/testing/calls/:id/release": "testing",
  "POST /api/testing/release-all": "testing",
  "POST /api/testing/calls/:id/resend": "testing",
  "DELETE /api/testing/calls": "testing",
  // routes/import.ts: scan, intake, import file, handoff (import); review acts on the selected draft (edit); ignore list and levels (import.final)
  "POST /api/import/scan": "import",
  "PUT /api/import/intake": "import",
  "POST /api/import/check": "import",
  "POST /api/import/file": "import",
  "POST /api/import/handoff": "import",
  "POST /api/import/handoff/result": "import",
  "POST /api/import/review/items/:key{.+}": "edit",
  "POST /api/import/review/verify": "edit",
  "POST /api/import/review/accept-all": "edit",
  "POST /api/import/review/feedback": "edit",
  "POST /api/import/ignore": "import.final",
  "POST /api/import/levels/:level": "import.final",
  // Wave 15a: the guided interview. An answer that loosens what may be opened needs `import.final` too, and a build makes a draft
  // and accepts what people answered, so its handler also asks for `draft.create` and `draft.edit` (routes/import.ts)
  "PUT /api/import/interview/answers": "import",
  "POST /api/import/interview/build": "import",
  // routes/digests.ts: building the digests of the main model from the code (the GETs change nothing)
  "POST /api/digests/build": "import",
  // and accepting or discarding the summary that BMO wrote of one: it goes into the project's files (STORE_ROUTES: `edit` on main)
  "POST /api/digests/:id/summary": "edit",
  // routes/bmo.ts: the settings are the hub permission `bmo.settings`; a run is `bmo.run` (a task that writes needs its draft right too)
  "PUT /api/bmo/settings": "bmo.settings",
  // Wave 25a: the project's "not a secret" list and the Test per route are BMO settings too
  "PUT /api/bmo/not-secret": "bmo.settings",
  "POST /api/bmo/test": "bmo.settings",
  // Wave 14a: what the local runtime says of the settings' model (its context window, the GPU share)
  "POST /api/bmo/runtime": "bmo.settings",
  "POST /api/bmo/claude": "bmo.settings",
  // Wave 25b (security review): accept the settings' command on this machine
  "POST /api/bmo/command/accept": "bmo.settings",
  "POST /api/bmo/preview": "bmo.run",
  "POST /api/bmo/run": "bmo.run",
  "POST /api/bmo/handoff": "bmo.run",
  "POST /api/bmo/handoff/result": "bmo.run",
  // routes/bmoConversations.ts (Wave 33): the person's own stored conversations. The routes only ever look in the caller's own
  // folder; like a run they change nothing of the project, so a read-only server allows them. Reading them is a GET (project access)
  "POST /api/bmo/conversations": "bmo.run",
  "POST /api/bmo/conversations/:id/plan": "bmo.run",
  // Makes a draft of the answers an import in parts has; the handler asks for `bmo.run` too.
  "POST /api/bmo/conversations/:id/draft": "draft.create",
  // The same answers onto the cards of the guided import, for everyone in the project (Wave 15b); the handler asks for `bmo.run` too.
  "POST /api/bmo/conversations/:id/cards": "import",
  "DELETE /api/bmo/conversations/:id": "bmo.run",
  // routes/bmoTalk.ts (Wave 20): a change to the person's own talk, in the same folder. It sends nothing and changes nothing of the project
  "PATCH /api/bmo/talk": "bmo.run",
  // routes/people.ts: accounts, passwords and hub permissions are the hub permission `hub.admin`; a person's role in this
  // project is `people.manage` (the handler also asks for `hub.admin` when the change touches a role everywhere in a hub
  // or the hub permissions); the role definitions of this project are `people.manage`
  "POST /api/people": "hub.admin",
  "PATCH /api/people/:name": "people.manage",
  "PUT /api/people/:name/hub": "hub.admin",
  "DELETE /api/people/:name": "hub.admin",
  "POST /api/people/:name/password": "hub.admin",
  "PUT /api/roles": "people.manage",
  "POST /api/roles/accept": "people.manage",
  // routes/drafts.ts (by draft id in the path, whatever version is selected)
  "POST /api/drafts": "draft.create",
  "PATCH /api/drafts/:id": "draft.edit",
  "DELETE /api/drafts/:id": "draft.discard",
  "POST /api/drafts/:id/apply": "draft.apply",
  // Update from main changes the draft only. The preview writes nothing, but it is the first step of that change.
  "POST /api/drafts/:id/rebase-preview": "draft.edit",
  "POST /api/drafts/:id/rebase": "draft.edit",
  // What a coding agent changed in a draft is taken out, or put back to before it, by people only (AGENT_ROUTES has neither).
  "POST /api/drafts/:id/take-out": "draft.edit",
  "POST /api/drafts/:id/put-back": "draft.edit",
  // routes/commit.ts (Wave 17a): main's model folder is committed, whatever version the request shows (the route refuses a git version).
  // Accepting the programs a repository names lets them run on this computer, so the handler also asks where the request came from
  "POST /api/commit": "commit",
  "PUT /api/commit/on-apply": "commit",
  "POST /api/commit/programs": "hub.admin",
  // routes/push.ts (Wave 17c): the commits of main's branch, whatever version the request shows (the route refuses a git version).
  // `look` changes nothing here, but it connects to the remote, and starts what the repository names for that.
  "POST /api/push": "push",
  "POST /api/push/look": "push",
  "PUT /api/push/remote": "push",
  "POST /api/push/accept": "push.accept",
  // routes/hubSettings.ts, a hub's own route: the hub's app asks for it in the handler (`needAdmin`), as for every route of its own
  "PATCH /api/hub/projects/:id": "hub.admin",
};

/** Who is asking, as the request's middleware found it. */
export interface Who {
  /** The signed-in user (null when sign-in is off, or on a route answered without a session); `role` is their role here. */
  user: SessionUser | null;
  /** The role id the request acts with in this project ("architect" when sign-in is off). */
  role: Role;
  /** That role's name as the project defines it (what people see; set by `projectAccess`). Absent: refusals name the id. */
  roleName?: string;
  /** The project permissions the role holds here (set by `projectAccess`), without those its "Cannot see" list keeps from it.
   *  Absent (a `Who` made by hand): the preset of `role`, or every permission when sign-in is off. */
  permissions?: readonly ProjectPermission[];
  /** The role's "Cannot see" list in this project; empty: it sees everything. Read it with `ruleOf`, which does not take a list that was
   *  not looked up yet for an empty one. */
  cannotSee: readonly string[];
  /** The hub permissions the person holds. Absent: derived from `role` as for a users-file entry without a `hub` list. */
  hub?: readonly HubPermission[];
  /** The lens the role starts in (absent: the preset's). */
  defaultLens?: string;
  loginRequired: boolean;
  readOnlyServer: boolean;
  /**
   * Set: a person's coding agent asks (agentAuth.ts). For an agent that acts as a role, or only reads, the name in `user` is a stand-in for
   * nobody: what dp writes down or shows comes from `personOf` and `agentBy`, never from `user`.
   */
  agent?: AgentIdentity;
}

/** The signed-in person a request is from, or whose agent it is from: the name that dp writes down. Null: nobody is signed in. */
export const personOf = (who: Who): string | null => (who.agent && !("user" in who.agent) ? null : (who.user?.name ?? null));

/** Who an agent's change is by, for what dp writes down beside it: the person it works for, or the name of the role it acts as in the project. Null: no agent asks, or one that only reads. */
export function agentBy(who: Who): string | null {
  if (!who.agent || "reader" in who.agent) return null;
  return "user" in who.agent ? who.agent.user : roleWords(who);
}

/** Who a line of the server's log names. An agent is never named as if it were a person. */
export function loggedName(who: Who | undefined): string | null {
  const agent = who?.agent;
  if (!agent) return who?.user?.name ?? null;
  return "user" in agent ? `agent for ${agent.user}` : "as" in agent ? `agent as ${agent.as}` : "agent";
}

declare module "hono" {
  interface ContextVariableMap {
    dpWho: Who;
    /** Set by `authorize` when the request is allowed only through `decision.propose` (PROPOSE_ROUTES): the person's name. */
    dpProposeOnly: string;
  }
}

/** The request when sign-in is off: every permission (one person on a local server); `--read-only` still applies. */
export const signedOutWho = (readOnlyServer: boolean): Who => ({
  user: null,
  role: "architect",
  permissions: [...PROJECT_PERMISSIONS],
  cannotSee: [],
  hub: [...HUB_PERMISSIONS],
  loginRequired: false,
  readOnlyServer,
});

/** The list of a signed-in person whose project is not known yet: only `Auth` puts it there, and `ruleOf` refuses it. */
const NOT_LOOKED_UP: readonly string[] = Object.freeze([]);

/**
 * What `who` cannot see in the project they act in, or null when they see everything. Throws for a signed-in person whose role in a project
 * was not looked up (a hub-level route has to ask `Auth.roleAndRule`, or `whoIn` in routes/hub.ts): not knowing is never "no rule".
 */
export function ruleOf(who: Who): HideRule | null {
  if (!who.user && !who.loginRequired) return null;
  if (!Array.isArray(who.cannotSee) || who.cannotSee === NOT_LOOKED_UP) throw new Error("It is not known what this person cannot see: their role in the project was not looked up.");
  return ruleFor({ id: who.role, name: roleWords(who), cannotSee: who.cannotSee });
}

/** `who` as they act in a project with `role` (null: no access to it). The one place that puts a role into a `Who`. */
export const actingAs = (who: Who, role: RoleDef | null): Who =>
  role
    ? { ...who, role: role.id, roleName: role.name, permissions: effectivePermissions(role), cannotSee: [...role.cannotSee] }
    : { ...who, role: NO_ACCESS, roleName: undefined, permissions: [], cannotSee: NOT_LOOKED_UP };

/** The project permissions `who` holds (before the read-only and version rules). */
export function heldProject(who: Who): readonly ProjectPermission[] {
  if (who.permissions) return who.permissions;
  if (!who.loginRequired) return PROJECT_PERMISSIONS;
  return presetById(who.role)?.permissions ?? [];
}

/** The hub permissions `who` holds (before the read-only rule). */
export function heldHub(who: Who): readonly HubPermission[] {
  if (who.hub) return who.hub;
  if (!who.loginRequired) return HUB_PERMISSIONS;
  return hubPermissionsOf({ role: who.role });
}

/** What a refusal adds after naming the permission. */
const HINTS: Partial<Record<Permission, string>> = {
  "draft.apply": "You can keep working on the draft; someone who holds it applies it.",
  commit: "Your changes are saved in the project's folder; someone who holds it commits them.",
  push: "The commits are safe in the project's repository; someone who holds it pushes them.",
  "import.final": "You can import and review drafts; someone who holds it finalizes the level.",
  credentials: "Saved credentials are shared by the whole hub.",
  "bmo.settings": "The BMO settings are shared by the whole hub.",
};

/** The role as a refusal names it: its name in this project (what the People page shows), else its id. */
const roleWords = (who: Who): string => who.roleName ?? who.role;

/** The refusal for a missing permission: names it, and the role (or the person, for a hub permission) that lacks it. */
export function needPermission(p: Permission, who: Who, hint: string = HINTS[p] ?? ""): string {
  // The definition may well have it: what stands against it is what the role cannot see.
  if (who.cannotSee?.length && (WITHHELD as readonly Permission[]).includes(p)) return NEEDS_WHOLE;
  const hub = isHubPermission(p);
  const whose = !who.user ? "" : hub ? ": you do not hold it" : `: the ${roleWords(who)} role does not hold it`;
  return `You need ${hub ? "the hub permission " : ""}\`${p}\` here${whose}.${hint ? ` ${hint}` : ""}`;
}

const sameName = (a: string | null | undefined, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

/**
 * Null if `who` may use the draft right `base` ("draft.edit" or "draft.discard") on the draft whose author is `author`:
 * with `<base>.any` on any draft, with `base` on their own. With sign-in on, a draft's author is always the signed-in
 * user's name (routes/drafts.ts), and names are unique without regard to case, so the author is the owner. A draft with
 * another author, or none (made before sign-in was on), needs `<base>.any`. For an agent that acts as a role every draft is its own:
 * sign-in is off then, so each draft on the computer is the person's whose agent it is (PRO-12).
 */
function draftRight(who: Who, has: (p: ProjectPermission) => boolean, base: "draft.edit" | "draft.discard", author: string | null | undefined): string | null {
  const any = `${base}.any` as const;
  if (has(any)) return null;
  if (!has(base)) return needPermission(base, who);
  if (who.agent && "as" in who.agent) return null;
  if (who.user && sameName(author, who.user.name)) return null;
  const verb = base === "draft.edit" ? "change" : "discard";
  // What an agent reads goes to an LLM, which has no use for the name of an account.
  return author
    ? `This draft belongs to ${who.agent ? "somebody else" : author}: to ${verb} another person's draft you need \`${any}\`. Start your own draft, or ask someone who holds it.`
    : `This draft has no recorded author, so to ${verb} it you need \`${any}\`. Start your own draft, or ask someone who holds it.`;
}

/**
 * Null if `who` may do `action` on the version `ref`; otherwise the reason, which names the missing permission. `author`:
 * the author of the draft concerned (the one `ref` names for edit and code, the one in the path for draft.edit and
 * draft.discard). `hint`: what the refusal of a permission adds, in place of its own hint (`HINTS`).
 */
export function decide(action: Action | undefined, who: Who, ref: string, author?: string | null, hint?: string): string | null {
  if (action === "open") return null;
  const project = heldProject(who);
  const has = (p: ProjectPermission) => project.includes(p);
  // A text answer changes nothing, so every server allows it; the route adds the draft rights a task needs.
  if (action === "bmo.run") return has("bmo.run") ? null : needPermission("bmo.run", who);
  // Listing and testing credentials write nothing, so a read-only server allows them to a signed-in holder of `credentials`.
  if (action === "credentials.check") {
    if (who.readOnlyServer && !who.user) return READ_ONLY_SERVER;
    return heldHub(who).includes("credentials") ? null : needPermission("credentials", who);
  }
  if (who.readOnlyServer) return READ_ONLY_SERVER;
  if (action === "push.accept") {
    const holds = heldHub(who);
    return holds.includes("credentials") || holds.includes("hub.admin") ? null : needPermission("credentials", who, "Or `hub.admin`. You can propose the address with `push`.");
  }
  if (action === undefined) {
    return PROJECT_PERMISSIONS.every(has)
      ? null
      : `No permission rule covers this request, so it needs every project permission${who.user ? `: the ${roleWords(who)} role does not hold them all` : ""}.`;
  }
  if (isHubPermission(action)) return heldHub(who).includes(action) ? null : needPermission(action, who);
  if (action === "edit" || action === "code") {
    if (ref.startsWith("ref:")) return READ_ONLY_VERSION;
    if (action === "code" && !has("code")) return needPermission("code", who);
    if (ref.startsWith("draft:")) return draftRight(who, has, "draft.edit", author);
    if (has("edit")) return null;
    const instead = !has("draft.create") ? "" : action === "code" ? "Open a draft to plan code edits." : "Start a draft to propose the change.";
    return needPermission("edit", who, instead);
  }
  if (action === "draft.edit" || action === "draft.discard") return draftRight(who, has, action, author);
  if (action === "decision.propose") {
    // Main only: a draft has its own rights, a git ref is read-only (the read-only server is refused above).
    if (ref.startsWith("ref:")) return READ_ONLY_VERSION;
    if (ref !== "main") return "Proposals without a draft are filed on main. Inside a draft you need the draft's rights.";
    return has("decision.propose") ? null : needPermission("decision.propose", who);
  }
  return has(action) ? null : needPermission(action, who, hint);
}

/**
 * The decision routes a holder of `decision.propose` may use without `edit` (on main only). Their rule stays `edit`; when
 * `edit` is refused and `decide("decision.propose", ...)` allows, `authorize` lets the request through marked
 * propose-only (`dpProposeOnly`), and the route (routes/decisions.ts) allows only a proposed decision of that person's own.
 * The status route is not here: changing a status needs `edit` (or a draft).
 */
export const PROPOSE_ROUTES: ReadonlySet<string> = new Set(["POST /api/decisions", "PUT /api/decisions/:id", "DELETE /api/decisions/:id"]);

/**
 * Routes that change what every version shares, the project's attachment store and the summaries of its digests: `authorize` decides them
 * on main whatever version the request shows (a draft, a git version), so their `edit` means `edit` on main, never a draft right.
 */
export const STORE_ROUTES: ReadonlySet<string> = new Set(["DELETE /api/attachments/:hash", "POST /api/attachments/remove-unused", "POST /api/digests/:id/summary"]);

/**
 * How `who` may use the decision route `route` ("METHOD path") on `ref`: "full" (the route's own rule allows it), "propose"
 * (only through `decision.propose`: the route then allows only that person's own proposed decisions), or the refusal of the
 * route's own rule. Any other route: "full" or its refusal, as `decide` answers.
 */
export function decideRoute(route: string, who: Who, ref: string, author?: string | null): "full" | "propose" | string {
  const why = decide(ROUTE_RULES[route], who, ref, author);
  if (why === null) return "full";
  // Only a signed-in person can be propose-only: the record guard compares with their name.
  if (who.user && PROPOSE_ROUTES.has(route) && decide("decision.propose", who, ref) === null) return "propose";
  return why;
}

/**
 * What `who` may do on the version `ref`; `openDraftAuthor`: the author of the draft `ref` names. `here`: what this request may do on this
 * computer (openLocal.ts `canOpenHere` and `canExportHere`: dp runs here and the request came from here).
 */
export function permissions(who: Who, ref: string, openDraftAuthor: string | null = null, here: Partial<Pick<Permissions, "openLocal" | "exportHere">> = {}): Permissions {
  const yes = (a: Action, r = ref, author?: string | null) => decide(a, who, r, author) === null;
  return {
    editThis: yes("edit", ref, openDraftAuthor),
    createDraft: yes("draft.create"),
    applyDraft: yes("draft.apply"),
    discardDraft: ref.startsWith("draft:") && yes("draft.discard", ref, openDraftAuthor),
    comment: yes("comment"),
    attach: yes("attach"),
    import: yes("import"),
    test: yes("testing"),
    checklist: yes("checklist"),
    reference: yes("reference"),
    propose: yes("decision.propose"),
    openLocal: here.openLocal ?? false,
    exportHere: here.exportHere ?? false,
  };
}

/** The permissions `who` holds here, in the order of PERMISSION_INFO: a read-only server leaves `open` and `bmo.run`. */
export function heldPermissions(who: Who): Permission[] {
  const project = heldProject(who);
  const hub = heldHub(who);
  return PERMISSION_INFO.map((i) => i.name).filter((p) =>
    isHubPermission(p) ? !who.readOnlyServer && hub.includes(p) : project.includes(p) && (!who.readOnlyServer || p === "open" || p === "bmo.run"),
  );
}

/** The lens a signed-in user starts in: their role's default lens (null: sign-in is off, use the model-based default). */
export const defaultLensFor = (who: Who): string | null => (who.user ? (who.defaultLens ?? presetById(who.role)?.defaultLens ?? "architect") : null);

// ---------------------------------------------------------------- users file, sessions, lockout

interface Session {
  /** The user's name, lower case. */
  key: string;
  /** The user's entry when the session started; any change to it ends the session. */
  fp: string;
  /** Name and role when the session started (shown by /api/me while the users file is unreadable). */
  user: SessionUser;
  seen: number;
}

/**
 * Sign-in attempts for one name. Each attempt is recorded before its password check (so parallel
 * guesses count at once); a correct one clears the record. The 5th attempt in the window locks the
 * name for LOCK_MS. When the lock ends the count starts afresh, so a name cannot be kept locked for
 * good by one wrong guess every 30 seconds. Trade-off: a guesser gets 5 tries per lock period
 * (about 10 a minute) instead of fewer; with generated 16-character passwords that is harmless.
 * The count is per name, not per client address: behind a proxy, and in this local tool, every
 * request comes from the same address, so an address would not tell guessers apart.
 */
interface Failures {
  times: number[];
  until: number;
}

const fingerprint = (u: UserEntry) => `${u.name}\0${u.role}\0${u.password}`;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function stampOf(file: string): string {
  try {
    const s = fs.statSync(file, { bigint: true });
    return `${s.mtimeNs}:${s.size}:${s.ino}`;
  } catch {
    return "-";
  }
}

// The rule is in core, where the code folder of a hub project is checked with it too (codeFolder.ts); kept here for its importers.
export { readableAsCode };

export interface AuthOptions {
  /** Users file (default `<root>/.dp/users.json`). A given file must exist. */
  usersFile?: string | null;
  readOnly?: boolean;
  /** The code folder: a users file inside it must be in a hidden folder dp does not read, or the code routes could show it. Null: there is none. */
  codeRoot: string | null;
  /** Clock in milliseconds (tests). */
  now?: () => number;
  /** Caps on sessions and on names with recorded failures (tests). */
  limits?: Partial<typeof AUTH_LIMITS>;
}

/** Why a person with no role in a project is refused there (SEC-05). */
const noAccessText = (root: string): string => (usedRoles(root).problem ? ROLES_BROKEN : NO_ACCESS_HERE);

export class Auth {
  readonly file: string;
  readonly readOnly: boolean;
  private on: boolean;
  private users = new Map<string, UserEntry>();
  private stamp: string;
  /** Why sign-in is unavailable right now (the users file is missing or not valid), or null. */
  private broken: string | null = null;
  private sessions = new Map<string, Session>();
  private failures = new Map<string, Failures>();
  private readonly now: () => number;
  private readonly limits: typeof AUTH_LIMITS;

  /** Throws UsersError for a users file that is not valid (the server must not start without its login). */
  constructor(root: string, opts: AuthOptions) {
    this.file = path.resolve(opts.usersFile ?? usersPath(root));
    this.readOnly = opts.readOnly ?? false;
    this.now = opts.now ?? Date.now;
    this.limits = { ...AUTH_LIMITS, ...opts.limits };
    if (opts.usersFile && !fs.existsSync(this.file)) throw new UsersError(`There is no users file at ${this.file}.`);
    if (opts.codeRoot !== null && readableAsCode(opts.codeRoot, this.file)) {
      throw new UsersError(`The users file ${this.file} is inside the code folder, where the app could read it. Keep it in .dp/ or outside the code folder.`);
    }
    this.stamp = stampOf(this.file);
    const users = readUsers(this.file);
    this.on = users !== null;
    if (users) this.setUsers(users);
    if (this.on) dummyHash(); // made now, so the first sign-in with an unknown name is not slower than the rest
  }

  /** Which hub projects were made with "Only people I add" (set by the hub, read live from hub.json; none in a single project). */
  private rules: (project: string) => ProjectRule = () => ({});

  /** The hub says how each project resolves a person without a role of their own there (hub.json's `onlyPeopleIAdd`). */
  setProjectRules(rules: (project: string) => ProjectRule): void {
    this.rules = rules;
  }

  /** The rule of a project (`project` null: a single project, which has none). */
  projectRule(project: string | null): ProjectRule {
    return project === null ? {} : this.rules(project);
  }

  /** A signed-in user's role id in a hub project (HUB-07): read live, so a change applies on the next request. */
  roleIn(name: string, project: string): ProjectRole | null {
    this.refresh();
    const u = this.users.get(name.toLowerCase());
    return u ? roleIn(u, project, this.projectRule(project)) : null;
  }

  /**
   * The role a signed-in user acts with in the project at `root` (`project`: its ID in a hub, null for a single project),
   * or null for no access: "none" (also no role of their own in a project made with "Only people I add"), a role the
   * project's accepted definitions do not have, or a role without `open`. Its permissions are those it really gives: with a
   * "Cannot see" list not the withheld ones.
   */
  access(name: string, project: string | null, root: string): RoleDef | null {
    this.refresh();
    const u = this.users.get(name.toLowerCase());
    if (!u) return null;
    const id = roleIn(u, project, this.projectRule(project));
    if (id === NO_ACCESS) return null;
    const def = rolesFor(root).find((r) => r.id === id);
    return def && def.permissions.includes("open") ? { ...def, permissions: effectivePermissions(def) } : null;
  }

  /**
   * The same with what the role cannot see there: for everything that answers a person about a project outside its own app, where no
   * middleware put their role into the request (the routes of the hub, the home page). Null: no access. `name` null: sign-in is off.
   */
  roleAndRule(name: string | null | undefined, project: string | null, root: string): { role: RoleDef; rule: HideRule | null } | null {
    const role = name ? this.access(name, project, root) : !this.loginRequired ? (presetById("architect") ?? null) : null;
    return role && { role, rule: ruleFor(role) };
  }

  /**
   * The users-file entry of a signed-in name, read live: the session keeps only the name and the role, not the account's ID
   * (whose BMO conversations are whose, assistant/conversations.ts). Null for no such account, and while the users file cannot
   * be read. It holds the password hash: for the server's own use, never for an answer.
   */
  entryOf(name: string): UserEntry | null {
    this.refresh();
    return this.broken ? null : (this.users.get(name.toLowerCase()) ?? null);
  }

  /** What a person without access to the project at `root` is told. */
  protected whyNoAccess(_project: string | null, root: string): string {
    return noAccessText(root);
  }

  /**
   * Why the route `key` (`answeringRoute`) is closed on the version `ref` to everyone who asks through this sign-in, whatever they hold, or
   * null. Only an agent's sign-in closes any (agentAuth.ts).
   */
  closedRoute(_key: string | null, _ref: string): string | null {
    return null;
  }

  /** Middleware for a project's app (after `authenticate`): the request acts with the user's role in that project and
   *  its permissions; a user with no access to it (SEC-05) is refused everything there, reading included. */
  projectAccess(project: string | null, root: string): MiddlewareHandler {
    return async (c, next) => {
      const w = c.get("dpWho");
      if (w?.user && !OPEN_PATHS.has(c.req.path)) {
        const role = this.access(w.user.name, project, root);
        if (!role) return c.json({ detail: this.whyNoAccess(project, root) }, 403);
        c.set("dpWho", { ...actingAs(w, role), defaultLens: role.defaultLens, user: { ...w.user, role: role.id, roleName: role.name } });
      }
      await next();
    };
  }

  /** What `projectAccess` says to a person who may not open the project, for a request that never gets to it; null for everybody else. */
  refusedThere(c: Context, project: string | null, root: string): string | null {
    return OPEN_PATHS.has(c.req.path) || this.canSee(c.get("dpWho")?.user?.name, project, root) ? null : this.whyNoAccess(project, root);
  }

  /** Whether a signed-in user may open a project at all (always true when sign-in is off). */
  canSee(name: string | null | undefined, project: string | null, root: string): boolean {
    return !name || this.access(name, project, root) !== null;
  }

  /** True when sign-in is required (the users file exists, or existed since the server started). */
  get loginRequired(): boolean {
    this.refresh();
    return this.on;
  }

  /** Whether people sign in here, as of now. "broken": they do, and the users file cannot be used at the moment. */
  protected signInNow(): "off" | "on" | "broken" {
    this.refresh();
    return !this.on ? "off" : this.broken === null ? "on" : "broken";
  }

  get userCount(): number {
    return this.users.size;
  }

  private setUsers(users: UserEntry[]): void {
    this.users = new Map(users.map((u) => [u.name.toLowerCase(), u]));
  }

  /**
   * Re-read the users file when it changed on disk. A file that exists always turns sign-in on,
   * valid or not, and sign-in never turns off while the server runs. While the file is missing or
   * not valid nobody can sign in or use a session, but sessions are kept: a half-written save must
   * not sign everyone out. They are checked again against the next valid file.
   */
  private refresh(): void {
    const st = stampOf(this.file);
    if (st === this.stamp) return;
    this.stamp = st;
    try {
      const users = readUsers(this.file);
      if (users === null) {
        if (this.on) {
          this.broken = `${this.file} is missing.`;
          logError(`designPerspectives: ${this.broken} Nobody can sign in until it is back.`);
        }
        return;
      }
      this.on = true;
      this.broken = null;
      this.setUsers(users);
    } catch (e) {
      this.on = true;
      this.broken = (e as Error).message;
      logError(`designPerspectives: ${this.broken} Nobody can sign in until it is fixed.`);
    }
  }

  /** The request's session, or null; ends sessions that are idle, or whose user a valid users file
   *  no longer has (or has with another role or password). */
  private session(c: Context): { token: string; s: Session } | null {
    const token = getCookie(c, sessionCookie(c));
    if (!token || !TOKEN_RE.test(token)) return null;
    const s = this.sessions.get(token);
    if (!s) return null;
    const now = this.now();
    if (now - s.seen > SESSION_IDLE_MS) {
      this.sessions.delete(token);
      return null;
    }
    if (!this.broken) {
      const u = this.users.get(s.key);
      if (!u || fingerprint(u) !== s.fp) {
        this.sessions.delete(token);
        return null;
      }
      s.seen = now;
    }
    return { token, s };
  }

  /** The request's person before the project is known: their own role and hub permissions; the project permissions
   *  follow in `projectAccess` (none until then). */
  private who(user: SessionUser | null): Who {
    if (!this.on) return signedOutWho(this.readOnly);
    const u = user ? this.users.get(user.name.toLowerCase()) : undefined;
    return { user, role: user?.role ?? NO_ACCESS, permissions: [], cannotSee: NOT_LOOKED_UP, hub: u ? hubPermissionsOf(u) : [], loginRequired: true, readOnlyServer: this.readOnly };
  }

  /** Middleware (before the version is selected): finds the session; 401 without one when sign-in is
   *  on, 503 while the users file is missing or not valid. */
  authenticate: MiddlewareHandler = async (c, next) => {
    this.refresh();
    const found = this.on ? this.session(c) : null;
    if (this.on && !OPEN_PATHS.has(c.req.path)) {
      if (this.broken) return c.json({ detail: USERS_UNAVAILABLE }, 503);
      if (!found) return c.json({ detail: SIGN_IN }, 401);
    }
    c.set("dpWho", this.who(found ? { ...found.s.user } : null));
    await next();
  };

  /** Why the request's sign-in does not hold any more, or null (also with sign-in off): for asking again after a wait, beside `actingNow`. */
  signedOut(c: Context): { status: 401 | 503; detail: string } | null {
    this.refresh();
    if (!this.on) return null;
    if (this.broken) return { status: 503, detail: USERS_UNAVAILABLE };
    return this.session(c) ? null : { status: 401, detail: SIGN_IN };
  }

  me(c: Context): MeResponse {
    const who = c.get("dpWho");
    return { loginRequired: who.loginRequired, user: who.user };
  }

  // ------------------------------------------------------------ lockout

  /** The failure record for `key`, made room for if needed; null when every tracked name is locked. */
  private failuresOf(key: string): Failures | null {
    const now = this.now();
    let f = this.failures.get(key);
    if (f) return f;
    if (this.failures.size >= this.limits.names) {
      const unlocked = [...this.failures].filter(([, v]) => v.until <= now);
      // Names with no recent failure first, then the other unlocked ones, oldest first; never a locked one.
      const stale = unlocked.filter(([, v]) => v.times.every((t) => now - t > FAIL_WINDOW_MS));
      for (const [k] of [...stale, ...unlocked.filter((e) => !stale.includes(e))]) {
        if (this.failures.size < this.limits.names) break;
        this.failures.delete(k);
      }
      if (this.failures.size >= this.limits.names) return null;
    }
    f = { times: [], until: 0 };
    this.failures.set(key, f);
    return f;
  }

  /** Record an attempt before its password check. Returns the milliseconds to wait (the name is locked) or 0. */
  private startAttempt(f: Failures): number {
    const now = this.now();
    if (f.until > now) return f.until - now;
    if (f.until) f.times = []; // the lock has ended: a fresh count
    f.until = 0;
    f.times = [...f.times.filter((t) => now - t <= FAIL_WINDOW_MS), now];
    if (f.times.length >= MAX_FAILURES) f.until = now + LOCK_MS; // this attempt still runs; the next ones wait
    return 0;
  }

  // ------------------------------------------------------------ sessions

  private addSession(key: string, user: UserEntry): string {
    const mine = [...this.sessions].filter(([, s]) => s.key === key).sort((a, b) => a[1].seen - b[1].seen);
    for (const [t] of mine.slice(0, Math.max(0, mine.length - this.limits.sessionsPerUser + 1))) this.sessions.delete(t);
    if (this.sessions.size >= this.limits.sessions) {
      const now = this.now();
      for (const [t, s] of this.sessions) if (now - s.seen > SESSION_IDLE_MS) this.sessions.delete(t);
      const idlest = [...this.sessions].sort((a, b) => a[1].seen - b[1].seen);
      for (const [t] of idlest.slice(0, Math.max(0, this.sessions.size - this.limits.sessions + 1))) this.sessions.delete(t);
    }
    const token = crypto.randomBytes(32).toString("base64url");
    this.sessions.set(token, { key, fp: fingerprint(user), user: { name: user.name, role: user.role }, seen: this.now() });
    return token;
  }

  // ------------------------------------------------------------ routes

  private async login(c: Context): Promise<Response> {
    this.refresh();
    if (!this.on) return c.json({ detail: "Sign-in is off on this server." }, 400);
    let b: unknown;
    try {
      b = JSON.parse((await c.req.text()) || "null");
    } catch {
      return c.json({ detail: "The request body is not valid JSON." }, 422);
    }
    if (!isObj(b) || typeof b.name !== "string" || typeof b.password !== "string") return c.json({ detail: '"name" and "password" are required.' }, 422);
    if (this.broken) return c.json({ detail: USERS_UNAVAILABLE }, 503);
    const name = b.name.trim();
    const key = name.toLowerCase().slice(0, 64);
    const f = this.failuresOf(key);
    if (!f) return c.json({ detail: "Too many failed sign-ins right now. Try again in a minute." }, 429);
    // Counted (and the lock set) before the check, with nothing awaited in between, so parallel
    // guesses cannot get past the limit; a correct password clears the count.
    const wait = this.startAttempt(f);
    if (wait > 0) {
      const s = Math.ceil(wait / 1000);
      return c.json({ detail: `Too many failed sign-ins for this name. Try again in ${s} second${s === 1 ? "" : "s"}.` }, 429);
    }
    const user = this.users.get(key);
    const tooLong = b.password.length > MAX_PASSWORD;
    // An unknown name is checked against a dummy hash, so the time taken does not tell which names exist.
    const match = await verifyPassword(tooLong ? "" : b.password, user?.password ?? dummyHash());
    const current = this.users.get(key);
    if (!user || !match || tooLong || this.broken || !current || fingerprint(current) !== fingerprint(user)) {
      return c.json({ detail: this.broken ? USERS_UNAVAILABLE : WRONG_LOGIN }, this.broken ? 503 : 401);
    }
    this.failures.delete(key);
    const token = this.addSession(key, user);
    setCookie(c, sessionCookie(c), token, { httpOnly: true, sameSite: "Strict", path: "/", secure: isHttps(c) });
    return c.json({ user: { name: user.name, role: user.role } satisfies SessionUser });
  }

  private logout(c: Context): Response {
    const token = getCookie(c, sessionCookie(c));
    if (token) this.sessions.delete(token);
    deleteCookie(c, sessionCookie(c), { httpOnly: true, sameSite: "Strict", path: "/", secure: isHttps(c) });
    return c.json({ ok: true });
  }

  register(app: Hono): void {
    app.post("/api/login", (c) => this.login(c));
    app.post("/api/logout", (c) => this.logout(c));
    app.get("/api/me", (c) => c.json(this.me(c)));
  }
}

/**
 * The session cookie's name for the server this request was addressed to. Browsers do not keep
 * cookies apart by port, so two servers on localhost would sign each other out with one shared
 * name; the port from the Host header makes the name differ (no port: the plain name).
 */
export function sessionCookie(c: Context): string {
  const host = c.req.header("host") ?? "";
  const port = /:(\d{1,5})$/.exec(host)?.[1];
  return port ? `${SESSION_COOKIE}_${port}` : SESSION_COOKIE;
}

/** The request came over https (directly, or through a proxy that says so). */
function isHttps(c: Context): boolean {
  const fwd = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  return fwd === "https" || new URL(c.req.url).protocol === "https:";
}

/**
 * The key (ROUTE_RULES, READ_FILTERS) of the route that will answer the request, asked in the last middleware before the routes: the first
 * one registered after it that matches the method (so an "ALL" route here is a handler). Keyed on that route's own method, so an "ALL"
 * route (the 404 answer) finds its rule. Null when nothing answers: Hono's own 404. A HEAD is answered by the GET route.
 */
export function answeringRoute(c: Context): string | null {
  const method = c.req.method === "HEAD" ? "GET" : c.req.method;
  const route = matchedRoutes(c)
    .slice(c.req.routeIndex + 1)
    .find((r) => r.method === method || r.method === "ALL");
  return route ? `${route.method} ${route.path}` : null;
}

/**
 * Middleware (after the version is selected), the last before the routes: refuses changes the request's person may not make, and to a
 * person whose role has a "Cannot see" list also every route, reading included, that does not leave those parts out (readFilters.ts). An
 * agent gets the routes of its list only, for reading too: that is asked first.
 */
export function authorize(ctx: Ctx): MiddlewareHandler {
  return async function dpAuthorize(c, next) {
    const safe = SAFE_METHODS.has(c.req.method);
    const partial = ctx.sel().sight !== null;
    const key = answeringRoute(c);
    const closed = ctx.auth.closedRoute(key, ctx.sel().ref);
    if (closed !== null) return c.json({ detail: closed }, 403);
    if (safe && !partial) return next();
    if (key === null) return next(); // nothing answers
    if (partial && needsWhole(key)) return c.json({ detail: NEEDS_WHOLE }, 403);
    if (safe) return next();
    const action = ROUTE_RULES[key];
    const who = c.get("dpWho");
    // The attachment store is the project's: its changes are decided on main, whatever version the request shows.
    const ref = STORE_ROUTES.has(key) ? "main" : ctx.sel().ref;
    let author: string | null = null;
    // The draft's author matters only to someone who may change (or discard) their own drafts but not anyone's.
    const right = action === "draft.discard" ? "draft.discard" : action === "draft.edit" || ((action === "edit" || action === "code") && ref.startsWith("draft:")) ? "draft.edit" : null;
    if (right && !who.readOnlyServer && !heldProject(who).includes(`${right}.any`)) {
      if (action === "draft.discard" || action === "draft.edit") {
        // The draft named in the path, whatever version the request shows.
        const m = /^\/api\/drafts\/([^/]+)(?:\/.*)?$/.exec(c.req.path);
        let id = "";
        try {
          id = decodeURIComponent(m?.[1] ?? "");
        } catch {
          /* not a draft id: drafts.info says there is no such draft */
        }
        author = ctx.drafts.info(ctx.draftIn(id)).author ?? null;
      } else if ((action === "edit" || action === "code") && ref.startsWith("draft:")) {
        author = ctx.drafts.info(ctx.draftId(ref)).author ?? null; // the version selected was found, so the draft exists
      }
    }
    const how = decideRoute(key, who, ref, author);
    if (how === "propose") c.set("dpProposeOnly", who.user!.name);
    else if (how !== "full") return c.json({ detail: how }, 403);
    await next();
  };
}
