/**
 * Roles and access in plain words (SEC-04, SEC-05, Wave 26): who gains and loses what when role definitions change
 * (`diffRoles`, written by the server on save and accept, shown by History and `dp diff`), a person's role change in one
 * project (`accessChange`), a change of hub permissions (`hubChangeLines`), and what a person can do in a project
 * (`whatCanDo`, `heldGroups`).
 *
 * Pure functions with no Node or DOM imports, so the server (src/core/roles.ts re-exports them) and the People and
 * permissions page compute the same words from the same data: the page shows, before saving, exactly the diff the
 * server writes back.
 */

import {
  effectivePermissions,
  isHubPermission,
  isRoleId,
  PERMISSION_INFO,
  PROJECT_PERMISSIONS,
  type HubPermission,
  type Permission,
  type PermissionInfo,
  type ProjectPermission,
  type RoleChange,
  type RoleDef,
  type RoleDiff,
} from "./permissions.js";
import { OPEN_PARTLY } from "./hidingWords.js";
import type { PeopleList } from "./types.js";

/** A person's role in one hub project when they have no access there (the project is hidden and refused, SEC-05). */
export const NO_ACCESS = "none";

/** A person as the role words need them: a users-file entry (src/core/users.ts `UserEntry`) or a row of the People page. */
export interface RoleHolder {
  name: string;
  /** Their role id everywhere. */
  role: string;
  /** In a hub: another role id per project ID, or "none". */
  projects?: Readonly<Record<string, string>>;
}

/** True for a role in one hub project: a role id, or "none". */
const isProjectRole = (r: unknown): r is string => r === NO_ACCESS || isRoleId(r);

/**
 * How a hub project treats a person the users file gives no role of its own there. `onlyPeopleIAdd` (the project's entry in
 * hub.json says `"onlyPeopleIAdd": true`, set by "Only people I add" when it was created, SEC-05): no access, instead of
 * their role everywhere; only the people given a role there (in the users file's `projects`) can open it.
 */
export interface ProjectRule {
  onlyPeopleIAdd?: boolean;
}

/** The person's role in a hub project (`project` null: a single project): the users file's role for that project, else
 *  their role everywhere, or "none" in a project with `onlyPeopleIAdd`. Only the map's own entries count, so a project ID
 *  such as "constructor" never finds an inherited value. */
export const roleIn = (u: Pick<RoleHolder, "role" | "projects">, project: string | null, rule: ProjectRule = {}): string => {
  const own = project && u.projects && Object.hasOwn(u.projects, project) ? u.projects[project] : undefined;
  if (isProjectRole(own)) return own;
  return project !== null && rule.onlyPeopleIAdd === true ? NO_ACCESS : u.role;
};

/** The longest role id (`isRoleId`). */
const ROLE_ID_MAX = 40;

/**
 * A role id for a new role named `name` (the Roles tab's New role): a lower-case slug of the name that is a valid role id
 * (`isRoleId`: starts with a letter, at most 40 characters, not "none", "default" or an inherited object name) and not in
 * `taken`; "role-" goes first when the name does not start with a Latin letter (or has none). A taken id gets "-2", "-3",
 * ...; the slug is shortened for each try so the id always fits. Null when no id is free after `tries` (the caller says so).
 */
export function roleIdFor(name: string, taken: readonly string[], tries = 1000): string | null {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const prefix = /^[a-z]/.test(slug) ? "" : "role-";
  for (let n = 1; n <= tries; n++) {
    const suffix = n === 1 ? "" : `-${n}`;
    const room = ROLE_ID_MAX - prefix.length - suffix.length;
    const id = `${prefix}${slug.slice(0, Math.max(0, room))}`.replace(/-+$/, "") + suffix;
    if (isRoleId(id) && !taken.includes(id)) return id;
  }
  return null;
}

/** `list` in the canonical order of PROJECT_PERMISSIONS. */
const order = (list: readonly ProjectPermission[]): ProjectPermission[] => PROJECT_PERMISSIONS.filter((p) => list.includes(p));
const minus = <T>(x: readonly T[], y: readonly T[]): T[] => x.filter((v) => !y.includes(v));
const ticks = (list: readonly string[]) => list.map((p) => `\`${p}\``).join(", ");

/** The permissions a role gives in effect: none without `open` (such a role cannot open the project), and with a "Cannot see" list not the withheld ones. */
const effective = (r: { permissions: readonly ProjectPermission[]; cannotSee?: readonly string[] } | undefined): readonly ProjectPermission[] =>
  r && r.permissions.includes("open") ? effectivePermissions(r) : [];

// ---------------------------------------------------------------- role definitions

/**
 * Who gains and loses which permission when `after` replaces `before`: per role (permissions, name, default lens, "cannot
 * see"), and per person when `users` are given (their role in `projectId` under `rule`; a role the project does not
 * define, or "none", gives nothing). `lines` says the same in plain words. The server writes this on save and accept; the page computes it
 * before saving (with the people of GET /api/people, `holdersIn`) and gets the same lines.
 */
export function diffRoles(before: readonly RoleDef[], after: readonly RoleDef[], users?: readonly RoleHolder[], projectId: string | null = null, rule: ProjectRule = {}): RoleDiff {
  const b = new Map(before.map((r) => [r.id, r]));
  const a = new Map(after.map((r) => [r.id, r]));
  const roles: RoleChange[] = [];
  const lines: string[] = [];
  for (const id of [...b.keys(), ...[...a.keys()].filter((k) => !b.has(k))]) {
    const was = b.get(id);
    const now = a.get(id);
    if (was && !now) {
      roles.push({ id, name: was.name, change: "removed", gained: [], lost: order(was.permissions) });
      lines.push(`The role ${was.name} is removed.`);
      continue;
    }
    if (!was && now) {
      const hides = now.cannotSee.length > 0;
      roles.push({ id, name: now.name, change: "added", gained: order(now.permissions), lost: [], ...(hides ? { cannotSee: { added: [...now.cannotSee], removed: [] } } : {}) });
      lines.push(`New role ${now.name}${now.permissions.length ? ` with ${ticks(order(now.permissions))}` : " with no permissions"}.`);
      if (hides) lines.push(`${now.name} cannot see ${now.cannotSee.join(", ")}.`);
      continue;
    }
    const x = was!;
    const y = now!;
    const ch: RoleChange = { id, name: y.name, change: "changed", gained: order(minus(y.permissions, x.permissions)), lost: order(minus(x.permissions, y.permissions)) };
    if (x.name !== y.name) {
      ch.renamed = { from: x.name, to: y.name };
      lines.push(`${x.name} is renamed ${y.name}.`);
    }
    if (ch.gained.length) lines.push(`${y.name} gains ${ticks(ch.gained)}.`);
    if (ch.lost.length) lines.push(`${y.name} loses ${ticks(ch.lost)}.`);
    if (x.defaultLens !== y.defaultLens) {
      ch.defaultLens = { from: x.defaultLens, to: y.defaultLens };
      lines.push(`${y.name} starts in the ${y.defaultLens} lens instead of ${x.defaultLens}.`);
    }
    const hidden = minus(y.cannotSee, x.cannotSee);
    const shown = minus(x.cannotSee, y.cannotSee);
    if (hidden.length || shown.length) {
      ch.cannotSee = { added: hidden, removed: shown };
      if (hidden.length) lines.push(`${y.name} can no longer see ${hidden.join(", ")}.`);
      if (shown.length) lines.push(`${y.name} can see ${shown.join(", ")} again.`);
    }
    if (ch.gained.length || ch.lost.length || ch.renamed || ch.defaultLens || ch.cannotSee) roles.push(ch);
  }
  const people: RoleDiff["people"] = [];
  for (const u of users ?? []) {
    const r = roleIn(u, projectId, rule);
    const from = effective(r === NO_ACCESS ? undefined : b.get(r));
    const to = effective(r === NO_ACCESS ? undefined : a.get(r));
    const gained = order(minus(to, from));
    const lost = order(minus(from, to));
    if (!gained.length && !lost.length) continue;
    people.push({ name: u.name, gained, lost });
    if (gained.length) lines.push(`${u.name} gains ${ticks(gained)}.`);
    if (lost.length) lines.push(`${u.name} loses ${ticks(lost)}.`);
  }
  return { roles, people, lines };
}

/** One role's change in plain words, without Markdown (History and the change list): "Role Engineer gains draft.apply". */
export function roleChangeText(ch: RoleChange): string {
  if (ch.change === "added") {
    const hides = ch.cannotSee?.added.length ? `; cannot see ${ch.cannotSee.added.join(", ")}` : "";
    return `New role ${ch.name}${ch.gained.length ? ` with ${ch.gained.join(", ")}` : " with no permissions"}${hides}`;
  }
  if (ch.change === "removed") return `Role ${ch.name} removed`;
  const parts: string[] = [];
  if (ch.renamed) parts.push(`renamed from ${ch.renamed.from}`);
  if (ch.gained.length) parts.push(`gains ${ch.gained.join(", ")}`);
  if (ch.lost.length) parts.push(`loses ${ch.lost.join(", ")}`);
  if (ch.defaultLens) parts.push(`starts in the ${ch.defaultLens.to} lens`);
  if (ch.cannotSee?.added.length) parts.push(`can no longer see ${ch.cannotSee.added.join(", ")}`);
  if (ch.cannotSee?.removed.length) parts.push(`can see ${ch.cannotSee.removed.join(", ")} again`);
  return `Role ${ch.name} ${parts.join("; ")}`;
}

/**
 * The people of GET /api/people as `diffRoles` takes them, for the project column `project` (its ID; null in a single
 * project): each person with the role they act with there. Empty when the list has no such column (the caller does not
 * manage the project) or sign-in is off, as the server's own diff then names nobody.
 */
export function holdersIn(list: Pick<PeopleList, "projects" | "people">, project: string | null): RoleHolder[] {
  const col = list.projects.findIndex((p) => p.id === project);
  if (col < 0) return [];
  return list.people.flatMap((p) => {
    const a = p.access[col];
    return a ? [{ name: p.name, role: a.role }] : [];
  });
}

// ---------------------------------------------------------------- one person's access

/** A role of one project as the access words need it: its name, and its permissions with its "Cannot see" list when known (for the gains and losses). */
export type RoleLabel = Pick<RoleDef, "id" | "name"> & { permissions?: readonly ProjectPermission[]; cannotSee?: readonly string[] };

/** One person's role change in one project, in words. */
export interface AccessChange {
  /** "Sam: Engineer to Viewer in Payments." */
  line: string;
  /** What the person gains and loses there (empty when the roles came without permissions). */
  gained: ProjectPermission[];
  lost: ProjectPermission[];
  /** `line`, then "Sam gains `edit`." and "Sam loses `draft.apply`." as `diffRoles` writes them for people. */
  lines: string[];
}

/**
 * A person's role change in one project in words, for the People tab's "before saving" list. `from` and `to`: the role
 * ids the person acts with there before and after ("none": no access; resolve "default" to their role everywhere first).
 * `roles`: the project's roles (`PeopleProject.roles`, or the definitions of GET /api/roles for the gains and losses).
 * `where`: the project's name in a hub (" in Payments"), "everywhere" for their role everywhere, null in a single project.
 * Null when nothing changes.
 *
 *   Sam: Engineer to Viewer in Payments.        Sam: no access in Payments (was Engineer).
 *   Sam: Viewer in Payments (had no access).    Sam: "old" (not a role here) to Viewer.
 */
export function accessChange(person: string, from: string, to: string, roles: readonly RoleLabel[], where: string | null = null): AccessChange | null {
  if (from === to) return null;
  const def = (id: string) => (id === NO_ACCESS ? undefined : roles.find((r) => r.id === id));
  const label = (id: string) => def(id)?.name ?? `"${id}" (not a role here)`;
  const at = where === null ? "" : where === "everywhere" ? " everywhere" : ` in ${where}`;
  const line =
    to === NO_ACCESS ? `${person}: no access${at} (was ${label(from)}).` : from === NO_ACCESS ? `${person}: ${label(to)}${at} (had no access).` : `${person}: ${label(from)} to ${label(to)}${at}.`;
  const held = (id: string): readonly ProjectPermission[] => {
    const r = def(id);
    return r?.permissions ? effective({ permissions: r.permissions, cannotSee: r.cannotSee }) : [];
  };
  const gained = order(minus(held(to), held(from)));
  const lost = order(minus(held(from), held(to)));
  const lines = [line];
  if (gained.length) lines.push(`${person} gains ${ticks(gained)}.`);
  if (lost.length) lines.push(`${person} loses ${ticks(lost)}.`);
  return { line, gained, lost, lines };
}

/** What a hub permission is called on the People page. */
export const HUB_LABEL: Readonly<Record<HubPermission, string>> = { "hub.admin": "Runs the hub", credentials: "Credentials", "bmo.settings": "BMO settings" };

/** A change of the hub permissions a person holds, in words: "Sam gains the hub permission Runs the hub (`hub.admin`)." (empty: no change). */
export function hubChangeLines(person: string, before: readonly HubPermission[], after: readonly HubPermission[]): string[] {
  const out: string[] = [];
  const say = (verb: string, list: readonly HubPermission[]) => {
    if (list.length) out.push(`${person} ${verb} the hub permission${list.length === 1 ? "" : "s"} ${list.map((h) => `${HUB_LABEL[h]} (${ticks([h])})`).join(", ")}.`);
  };
  const inOrder = (list: readonly HubPermission[]) => PERMISSION_INFO.map((i) => i.name).filter((p): p is HubPermission => isHubPermission(p) && list.includes(p));
  say("gains", inOrder(minus(after, before)));
  say("loses", inOrder(minus(before, after)));
  return out;
}

// ---------------------------------------------------------------- what a person can do

/** The permissions in plain-word groups, in page order (by default every permission: the project's, then the hub's). */
export function permissionGroups(list: readonly PermissionInfo[] = PERMISSION_INFO): { group: string; permissions: PermissionInfo[] }[] {
  const out: { group: string; permissions: PermissionInfo[] }[] = [];
  for (const info of list) {
    const last = out[out.length - 1];
    if (last && last.group === info.group) last.permissions.push(info);
    else out.push({ group: info.group, permissions: [info] });
  }
  return out;
}

/** Permissions held, as "What can I do here?" lists them: the project's in their groups, then the hub's. */
export interface HeldGroups {
  /** The project permissions held, in the page's groups and order, each with its sentence. */
  groups: { group: string; permissions: PermissionInfo[] }[];
  /** The hub permissions held, each with its sentence (null: not known, as GET /api/people shows them to hub.admin only). */
  hub: PermissionInfo[] | null;
}

/** `held` (such as `AppState.permissions`, project and hub permissions together) in the page's groups, for "What can I do
 *  here?". `hubKnown` false: the list carries no hub permissions to speak of (`hub` is null). `partly`: the role has a
 *  "Cannot see" list, so `open` does not say that everything can be read. */
export function heldGroups(held: readonly Permission[], hubKnown = true, partly = false): HeldGroups {
  const project = PERMISSION_INFO.filter((i) => !isHubPermission(i.name) && held.includes(i.name)).map((i) => (partly && i.name === "open" ? { ...i, text: OPEN_PARTLY } : i));
  const hub = PERMISSION_INFO.filter((i) => isHubPermission(i.name) && held.includes(i.name));
  return { groups: permissionGroups(project), hub: hubKnown ? hub : null };
}

/** "What can Sam do here?": a person's role in one project and what it lets them do there. */
export interface WhatCanDo extends HeldGroups {
  /** The role the person acts with here, with its "Cannot see" list when it has one; null: no access. */
  role: { id: string; name: string; defaultLens: string; cannotSee?: string[] } | null;
  /** Why the person has no access here, in words (null when they have a role). */
  noAccess: string | null;
}

/**
 * What a person can do in a project: `roleId` their role there (`PersonAccess.role`, or `roleIn` of a users-file entry;
 * "none": no access), `roles` the project's role definitions (GET /api/roles), `hub` the hub permissions they hold (null:
 * not known). `readOnlyServer`: a --read-only server leaves `open` and `bmo.run` and no hub permission, as the server
 * does (`heldPermissions` in src/server/auth.ts). A role the project does not define, or one without `open`, gives no
 * access, as on the server.
 */
export function whatCanDo(roleId: string, roles: readonly RoleDef[], hub: readonly HubPermission[] | null, opts: { readOnlyServer?: boolean } = {}): WhatCanDo {
  const ro = !!opts.readOnlyServer;
  const hubHeld: Permission[] = hub && !ro ? [...hub] : [];
  const def = roleId === NO_ACCESS ? undefined : roles.find((r) => r.id === roleId);
  let noAccess: string | null = null;
  if (roleId === NO_ACCESS) noAccess = "No access to this project: it is hidden and every request to it is refused.";
  else if (!def) noAccess = `The role "${roleId}" is not one this project defines, so it gives no access here.`;
  else if (!def.permissions.includes("open")) noAccess = `The role ${def.name} does not hold \`open\`, so it gives no access here.`;
  const project = noAccess ? [] : effective(def).filter((p) => !ro || p === "open" || p === "bmo.run");
  const cannotSee = def?.cannotSee ?? [];
  return {
    ...heldGroups([...project, ...hubHeld], hub !== null, cannotSee.length > 0),
    role: def && !noAccess ? { id: def.id, name: def.name, defaultLens: def.defaultLens, ...(cannotSee.length ? { cannotSee: [...cannotSee] } : {}) } : null,
    noAccess,
  };
}
