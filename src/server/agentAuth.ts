/**
 * A person's coding agent as the one who asks (Wave 36, PRO-12). `dp mcp` runs dp's app in its own process and calls its routes for the
 * agent, so the routes and their permission check are what keeps it inside its role. `AppOptions.agent` says whom it acts as. Only dp's own
 * code sets that, never a request and never `dp serve`; the app then gets this kind of `Auth`, and knows that every request is the agent's.
 *
 * - It acts as a person with a name of its own. A request that names nobody counts in many places as one of somebody who sees and may do
 *   everything, which is right with sign-in off and wrong here. With `user` that person is the one of the users file, looked up for each
 *   request: their role in each project, "Only people I add", a role that changed, an account that is gone. With `as` it is a stand-in
 *   (`AGENT_NAME`) that has the accepted role of that ID or name in each project. The stand-in is nobody: what dp writes down or shows comes
 *   from `personOf` and `agentBy` (auth.ts).
 * - With neither it only reads: the app is read-only then. As soon as a role of a project has a "Cannot see" list, dp cannot tell what such an
 *   agent may see, so it is refused there, as `dp context` is without `--as`.
 * - With sign-in on, only `user` counts: whoever could choose a role could choose any. The users file can appear while the server runs, so
 *   this is asked for each request too.
 * - The role decides through the same `decide()` and the same "Cannot see" rules as for a person. The agent holds no hub permission, and gets
 *   the routes of `AGENT_ROUTES` only, whatever its role holds: none that applies, discards, commits, pushes, runs BMO, tests calls, or
 *   touches credentials, roles or settings, and none of the hub's own.
 * - Its app changes nothing by itself (`keepsHouse`): no clearing up at the start, no copying from the catalog, no System Testing, and its
 *   main model takes no edit at all (`Project.writesOff`).
 */

import type { MiddlewareHandler } from "hono";
import type { AgentIdentity } from "../core/mcpAccept.js";
import { hidingState, roleNamed, rolesFor, usedRoles } from "../core/roles.js";
import type { HideRule } from "../core/visibility.js";
import { effectivePermissions, type RoleDef } from "../shared/permissions.js";
import { actingAs, Auth, ROLES_BROKEN, USERS_UNAVAILABLE, type AuthOptions, type Who } from "./auth.js";
import type { AppOptions } from "./routeContext.js";

export type { AgentIdentity } from "../core/mcpAccept.js";

/** What stands in the place of a name for an agent that acts as a role, or only reads. No account can have it: a user name has no brackets (users.ts). */
export const AGENT_NAME = "(agent)";

/**
 * The only routes that an agent's app answers, reading ones too, under the keys of ROUTE_RULES ("METHOD /path"). "draft": only with
 * X-DP-Model naming a draft, so never on main or a git version, whatever the role may do there.
 */
export const AGENT_ROUTES: Readonly<Record<string, "any" | "draft">> = {
  "GET /api/state": "any",
  "GET /api/find": "any",
  "GET /api/context": "any",
  "GET /api/findings": "any",
  "GET /api/contracts": "any",
  "GET /api/decisions": "any",
  "GET /api/decisions/:id": "any",
  "GET /api/drafts/:id/plan": "any",
  "GET /api/changes": "any",
  "POST /api/drafts": "any",
  // What it changed is looked at, taken out and put back by people: "/api/drafts/:id/agent-changes", "take-out" and "put-back" are not here.
  "POST /api/edits": "draft",
};

// ------------------------------------------------------------------ what an agent is told (it passes it on to the person)

export const AGENT_NOT_LISTED = "An agent cannot do this. It can read the model and propose changes in a draft, which a person looks at and applies.";
export const AGENT_DRAFTS_ONLY = "An agent changes drafts only, never the main model or an earlier version of it.";
export const AGENT_READS = "This agent only reads, because it was started without a role. To let it propose changes, start it with `dp mcp --as ROLE`.";
export const AGENT_NEEDS_USER = "Sign-in is on here, so an agent has to say whose agent it is: start it with `dp mcp --user NAME`. Without a role, or with `--as`, it gets nothing here.";
export const AGENT_NO_SIGN_IN = "Sign-in is off here, so there are no people an agent could work for: start it with `dp mcp --as ROLE`, or without a role to let it read only.";
export const AGENT_NEEDS_ROLE = "Some role of this project cannot see everything, so an agent has to say which role it acts as: start it with `dp mcp --as ROLE`.";
export const AGENT_ROLES_PENDING =
  "Some role of this project cannot see everything, and architecture/roles.json is not what was accepted on this computer, so it is not settled what the agent may see. `dp roles list` shows the difference, and `dp roles accept` accepts it.";
export const AGENT_ROLES_BROKEN = "The roles of this project cannot be read, so dP cannot tell what the agent may see. `dp roles list` says what is wrong.";
export const agentNoRole = (as: string): string => `This project has no role "${as}" that can open it, so the agent has no access. \`dp roles list\` shows its roles.`;
export const agentNoPerson = (name: string): string => `There is no "${name}" in the users file, so the agent has no access.`;
export const agentNoAccess = (name: string): string => `${name} has no access to this project, so the agent has none either.`;
const NO_TESTING = "An agent does not use System Testing.";
/** Why nothing changes the main model in an agent's app (`Project.writesOff`). */
export const AGENT_KEEPS_MAIN = "An agent never changes the main model: it proposes changes in a draft, which a person applies.";

/** The role of an agent that only reads. The app is read-only as well. */
const READER: RoleDef = { id: "reader", name: "Reader", permissions: ["open"], defaultLens: "architect", cannotSee: [] };

// ------------------------------------------------------------------ the sign-in of an agent's app

export class AgentAuth extends Auth {
  constructor(
    root: string,
    opts: AuthOptions,
    readonly agent: AgentIdentity,
  ) {
    super(root, opts);
  }

  /** Why the agent gets nothing here, whatever the project, as of now; null: it can ask. */
  refusal(): { status: 403 | 503; detail: string } | null {
    const signIn = this.signInNow();
    if (!("user" in this.agent)) return signIn === "off" ? null : { status: 403, detail: AGENT_NEEDS_USER };
    if (signIn === "off") return { status: 403, detail: AGENT_NO_SIGN_IN };
    if (signIn === "broken") return { status: 503, detail: USERS_UNAVAILABLE };
    return this.entryOf(this.agent.user) ? null : { status: 403, detail: agentNoPerson(this.agent.user) };
  }

  /**
   * The role that the agent acts with in the project at `root` (`project`: its ID in a hub, null for a single project), as the project's
   * accepted definitions have it (what it really gives: `effectivePermissions`), or why it has no access, as a sentence for the person.
   */
  here(project: string | null, root: string): { role: RoleDef } | { no: string } {
    const refused = this.refusal();
    if (refused) return { no: refused.detail };
    if ("user" in this.agent) {
      const id = super.access(this.agent.user, project, root)?.id;
      const role = id === undefined ? undefined : rolesFor(root).find((r) => r.id === id);
      return role ? { role } : { no: usedRoles(root).problem === null ? agentNoAccess(this.agent.user) : ROLES_BROKEN };
    }
    const lists = hidingState(root);
    if (lists.problem !== null) return { no: AGENT_ROLES_BROKEN };
    if ("reader" in this.agent) return lists.hiding ? { no: AGENT_NEEDS_ROLE } : { role: READER };
    if (!lists.settled) return { no: AGENT_ROLES_PENDING };
    const role = roleNamed(rolesFor(root), this.agent.as);
    return role?.permissions.includes("open") ? { role } : { no: agentNoRole(this.agent.as) };
  }

  /** The agent as its requests carry it; its role in a project follows in `projectAccess`. */
  private asker(): Who {
    const agent: AgentIdentity = "user" in this.agent ? { user: this.entryOf(this.agent.user)?.name ?? this.agent.user } : this.agent;
    const name = "user" in agent ? agent.user : AGENT_NAME;
    // `loginRequired`: like a signed-in person's request, so whatever is not known of it counts as not allowed.
    const who: Who = { user: { name, role: "none" }, role: "none", cannotSee: [], hub: [], loginRequired: true, readOnlyServer: this.readOnly, agent };
    return actingAs(who, null);
  }

  /** Every request is the agent's: no session, no cookie, and none of the paths that answer without a sign-in. */
  override authenticate: MiddlewareHandler = async (c, next) => {
    const no = this.refusal();
    if (no) return c.json({ detail: no.detail }, no.status);
    c.set("dpWho", this.asker());
    await next();
  };

  /** Other names are asked for as well (the author of a comment): they get the answer they always do. */
  override access(name: string, project: string | null, root: string): RoleDef | null {
    const mine = "user" in this.agent ? this.agent.user : AGENT_NAME;
    if (name.toLowerCase() !== mine.toLowerCase()) return super.access(name, project, root);
    const at = this.here(project, root);
    return "role" in at ? { ...at.role, permissions: effectivePermissions(at.role) } : null;
  }

  /** A request that names nobody is none of an agent's. */
  override roleAndRule(name: string | null | undefined, project: string | null, root: string): { role: RoleDef; rule: HideRule | null } | null {
    return name ? super.roleAndRule(name, project, root) : null;
  }

  override canSee(name: string | null | undefined, project: string | null, root: string): boolean {
    return !!name && super.canSee(name, project, root);
  }

  protected override whyNoAccess(project: string | null, root: string): string {
    const at = this.here(project, root);
    return "no" in at ? at.no : super.whyNoAccess(project, root);
  }

  override closedRoute(key: string | null, ref: string): string | null {
    const on = key !== null && Object.hasOwn(AGENT_ROUTES, key) ? AGENT_ROUTES[key] : undefined;
    if (on === undefined) return AGENT_NOT_LISTED;
    if ("reader" in this.agent && !key?.startsWith("GET ")) return AGENT_READS;
    return on === "draft" && !ref.startsWith("draft:") ? AGENT_DRAFTS_ONLY : null;
  }
}

/** The sign-in of a server, or that of an agent's app. */
export const authFor = (root: string, opts: AuthOptions, agent: AgentIdentity | undefined): Auth => (agent ? new AgentAuth(root, opts, agent) : new Auth(root, opts));

// ------------------------------------------------------------------ the options of an agent's app

/** A server's options, for an agent without what its app never has, whatever the caller passed. */
export function agentOptions<T extends AppOptions>(opts: T): T {
  if (!opts.agent) return opts;
  return { ...opts, readOnly: opts.readOnly === true || "reader" in opts.agent, opener: null, localAdmin: false, testingOff: NO_TESTING };
}

/** Whether an app changes files by itself: what it clears up at the start, and the catalog's fields that it copies into projects. A read-only server does not, and an agent's neither. */
export const keepsHouse = (opts: Pick<AppOptions, "readOnly" | "agent">): boolean => !opts.readOnly && !opts.agent;
