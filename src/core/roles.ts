/**
 * Roles per project (SEC-04, Wave 26): the role definitions, the accept step, the diff of who gains and loses what,
 * and the one function the static export (Wave 21a) uses to act as a role.
 *
 * The model:
 * - A permission is a server action (src/shared/permissions.ts lists them with one sentence each). Project permissions
 *   are held through a role; the three hub permissions are held by a person directly (`hub` in the users file).
 * - A role is `{id, name, permissions, defaultLens, cannotSee}`. `id` is a stable slug: the users file stores it, so
 *   renaming a role changes only `name`, and the ids of 0.6.0 ("architect", "engineer", "viewer") are the presets'.
 * - Each project keeps its definitions in `architecture/roles.json` (in git, diffed and shown by History):
 *
 *     { "roles": [ { "id", "name", "permissions": [...], "defaultLens", "cannotSee": [...] } ] }
 *
 *   written with a fixed key order, permissions in the order of PROJECT_PERMISSIONS, `cannotSee` sorted, 2-space JSON
 *   and a final newline, so the same roles always give the same bytes.
 * - The accept step: dp acts only on the accepted copy, `.dp/roles-accepted.json` in the project folder (outside git;
 *   same format). Without one, the presets apply. A `roles.json` that differs from what is used (a pull, a checkout, a
 *   hand edit) grants nothing: it is "pending" until a person with `people.manage` accepts it (`acceptRoles`). Saving
 *   on the People and permissions page writes both files (`saveRoles`). Drafts never carry roles.
 * - The guard (src/core/users.ts `guardChange`, `managerProblems`): accepting or saving roles that would leave the project
 *   with nobody who holds `people.manage` is refused. With sign-in off (no users file) there is nobody to lock out.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ModelError } from "./modelEdits.js";
import { ensureGitignored, managerProblems, NO_ACCESS, roleIn, USERS_DIR, type RoleScope, type UserEntry } from "./users.js";
import { atomicWrite, isObj } from "./util.js";
import {
  isRoleId,
  PERMISSION_INFO,
  PRESETS,
  PROJECT_PERMISSIONS,
  RESERVED_PERMISSIONS,
  type PermissionInfo,
  type ProjectPermission,
  type RoleChange,
  type RoleDef,
  type RoleDiff,
} from "../shared/permissions.js";

export {
  HUB_PERMISSIONS,
  PERMISSION_INFO,
  PRESETS,
  PROJECT_PERMISSIONS,
  RESERVED_PERMISSIONS,
  isHubPermission,
  isProjectPermission,
  isRoleId,
  presetById,
  type HubPermission,
  type Permission,
  type ProjectPermission,
  type RoleDef,
  type RoleDiff,
} from "../shared/permissions.js";

/** `architecture/roles.json`, relative to the project folder. */
export const ROLES_FILE = path.join("architecture", "roles.json");
/** `.dp/roles-accepted.json`, relative to the project folder: the definitions dp acts on. */
export const ACCEPTED_FILE = path.join(USERS_DIR, "roles-accepted.json");

/** The keys of one role in a role file, in the order they are written. */
export const ROLE_KEYS = ["id", "name", "permissions", "defaultLens", "cannotSee"] as const;

const NAME_MAX = 60;
const LENS_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const TAG_MAX = 200;

/** A role file that cannot be used, or a role change that is refused; the message is shown as it is (HTTP 422). */
export class RolesError extends ModelError {}
/** An accept of a pending change that is no longer the one shown (HTTP 409 on the routes). */
export class RolesStale extends RolesError {}

export const rolesPath = (root: string): string => path.join(path.resolve(root), ROLES_FILE);
export const acceptedPath = (root: string): string => path.join(path.resolve(root), ACCEPTED_FILE);

/** A fresh copy of the presets. */
export const presetRoles = (): RoleDef[] => PRESETS.map((r) => ({ ...r, permissions: [...r.permissions], cannotSee: [...r.cannotSee] }));

// ---------------------------------------------------------------- the file format

/** The roles in canonical form: permissions in the order of PROJECT_PERMISSIONS, `cannotSee` sorted and without repeats. */
export function canonicalRoles(roles: readonly RoleDef[]): RoleDef[] {
  return roles.map((r) => ({
    id: r.id,
    name: r.name,
    permissions: PROJECT_PERMISSIONS.filter((p) => r.permissions.includes(p)),
    defaultLens: r.defaultLens,
    cannotSee: [...new Set(r.cannotSee)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  }));
}

/** The file text for `roles`: fixed key order, canonical lists, 2-space JSON and a final newline. */
export function serializeRoles(roles: readonly RoleDef[]): string {
  return JSON.stringify({ roles: canonicalRoles(roles) }, null, 2) + "\n";
}

/**
 * Strict reading of a roles document (`{"roles": [...]}`); RolesError saying what is wrong and where. Refused: unknown
 * keys, a bad or repeated id, an empty or repeated name (compared without case), an unknown or reserved permission, a
 * permission listed twice, a default lens that is not a lens id, a "cannot see" entry that is not text.
 */
export function parseRoles(value: unknown, file: string = ROLES_FILE): RoleDef[] {
  const bad = (why: string) => new RolesError(`${file} is not valid: ${why}`);
  if (!isObj(value) || !Array.isArray(value.roles)) throw bad('expected an object with a "roles" list.');
  for (const k of Object.keys(value)) if (k !== "roles") throw bad(`unknown field "${k}".`);
  const ids = new Set<string>();
  const names = new Set<string>();
  return value.roles.map((r, i) => {
    const at = `role ${i + 1}`;
    if (!isObj(r)) throw bad(`${at} is not an object.`);
    for (const k of Object.keys(r)) if (!(ROLE_KEYS as readonly string[]).includes(k)) throw bad(`${at} has an unknown field "${k}".`);
    const { id, name, permissions, defaultLens, cannotSee } = r;
    if (!isRoleId(id)) throw bad(`${at} has no valid "id" (lower-case letters, digits and dashes, starting with a letter, up to 40; not "none" or "default").`);
    if (ids.has(id)) throw bad(`the role id "${id}" is used twice.`);
    ids.add(id);
    if (typeof name !== "string" || !name.trim() || name !== name.trim() || name.length > NAME_MAX) throw bad(`"${id}" has no valid "name" (1 to ${NAME_MAX} characters, no space at either end).`);
    if (names.has(name.toLowerCase())) throw bad(`the role name "${name}" is used twice (names are compared without case).`);
    names.add(name.toLowerCase());
    if (!Array.isArray(permissions)) throw bad(`"${id}" has no "permissions" list.`);
    const seen = new Set<string>();
    for (const p of permissions) {
      if (typeof p !== "string") throw bad(`"${id}" has a permission that is not text.`);
      if ((RESERVED_PERMISSIONS as readonly string[]).includes(p)) throw bad(`"${id}" has the permission "${p}", which a later version of dp adds; this version cannot grant it.`);
      if (!(PROJECT_PERMISSIONS as readonly string[]).includes(p)) throw bad(`"${id}" has the unknown permission "${p}". Permissions: ${PROJECT_PERMISSIONS.join(", ")}.`);
      if (seen.has(p)) throw bad(`"${id}" lists the permission "${p}" twice.`);
      seen.add(p);
    }
    if (typeof defaultLens !== "string" || !LENS_RE.test(defaultLens)) throw bad(`"${id}" has no valid "defaultLens" (a lens id such as architect or engineer).`);
    if (!Array.isArray(cannotSee) || cannotSee.some((t) => typeof t !== "string" || !t.trim() || t.length > TAG_MAX)) throw bad(`"${id}" has "cannotSee" that is not a list of tags.`);
    return { id, name, permissions: permissions as ProjectPermission[], defaultLens, cannotSee: cannotSee as string[] };
  });
}

/** The roles in a file's text (RolesError when it is not valid JSON or not a valid roles document). */
export function parseRolesText(text: string, file: string = ROLES_FILE): RoleDef[] {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    throw new RolesError(`${file} is not valid: it is not JSON (${(e as Error).message}).`);
  }
  return parseRoles(doc, file);
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf-8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new RolesError(`${file} cannot be read: ${(e as Error).message}`);
  }
}

/** `architecture/roles.json` as it is on disk (null: there is none). Throws RolesError for a file that is not valid. */
export function readRolesFile(root: string): RoleDef[] | null {
  const text = readText(rolesPath(root));
  return text === null ? null : parseRolesText(text, ROLES_FILE);
}

/** `architecture/roles.json` for a diff (History, `dp diff`): its roles, null when there is none, undefined when it is
 *  not valid (left out of the comparison). Never used to decide who may do what. */
export function rolesOnDisk(root: string): RoleDef[] | null | undefined {
  try {
    return readRolesFile(root);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------- what is used: the accepted copy, or the presets

export interface UsedRoles {
  roles: RoleDef[];
  /** "accepted": `.dp/roles-accepted.json`; "presets": there is no accepted copy. */
  source: "accepted" | "presets";
  /** The accepted copy exists but cannot be used: nobody holds any role here until it is accepted again (fail closed). */
  problem: string | null;
}

const cache = new Map<string, { stamp: string; used: UsedRoles }>();

function stampOf(file: string): string {
  try {
    const s = fs.statSync(file, { bigint: true });
    return `${s.mtimeNs}:${s.size}:${s.ino}`;
  } catch {
    return "-";
  }
}

/** What a broken accepted copy needs: said in the problem, the log line, `dp roles list` and `GET /api/roles`. */
export const REPAIR =
  "Nobody holds a role in this project until the roles are accepted again. With sign-in on nobody can open the project, so run `dp roles accept` on the server: it accepts a valid architecture/roles.json, or restores the presets when there is none.";

/** The definitions dp acts on in the project at `root` (read again when the accepted copy changes on disk). */
export function usedRoles(root: string): UsedRoles {
  const file = acceptedPath(root);
  const stamp = stampOf(file);
  const hit = cache.get(file);
  if (hit && hit.stamp === stamp) return hit.used;
  let used: UsedRoles;
  try {
    const text = readText(file);
    used = text === null ? { roles: presetRoles(), source: "presets", problem: null } : { roles: parseRolesText(text, ACCEPTED_FILE), source: "accepted", problem: null };
  } catch (e) {
    used = { roles: [], source: "accepted", problem: `${(e as Error).message} ${REPAIR}` };
    console.error(`designPerspectives: ${used.problem} (Project folder: ${path.resolve(root)}.)`);
  }
  cache.set(file, { stamp, used });
  return used;
}

/** The role definitions dp acts on in the project at `root`: the accepted copy, or the presets when there is none. */
export const rolesFor = (root: string): RoleDef[] => usedRoles(root).roles;

/** What a role allows in a project (null: the project does not define it). The one function the static export (Wave 21a)
 *  uses to act as a role: its permissions, its hiding rules and the lens its holders start in. */
export function roleAccess(root: string, roleId: string): { permissions: ProjectPermission[]; cannotSee: string[]; defaultLens: string } | null {
  const r = rolesFor(root).find((x) => x.id === roleId);
  return r ? { permissions: [...r.permissions], cannotSee: [...r.cannotSee], defaultLens: r.defaultLens } : null;
}

/** The roles of each project, for the last-manager guard and the role checks of src/core/users.ts. */
export const projectScopes = (projects: readonly { id: string | null; root: string }[]): RoleScope[] => projects.map((p) => ({ id: p.id, roles: rolesFor(p.root) }));

// ---------------------------------------------------------------- pending, accept, save

/** Who to check the guard against: the users (null: sign-in is off, nobody to lock out) and this project's ID in a hub. */
export interface RolesGuard {
  users: readonly UserEntry[] | null;
  projectId: string | null;
}

/** `hash`: names the definitions that would be accepted, so an accept made after looking at a diff accepts what was shown. */
export type Pending = { roles: RoleDef[]; diff: RoleDiff; problem: null; hash: string } | { roles: null; diff: null; problem: string; hash: null };

const hashOf = (roles: readonly RoleDef[]): string => crypto.createHash("sha256").update(serializeRoles(roles)).digest("hex").slice(0, 16);

/**
 * What accepting would make the definitions dp acts on, when that differs from what is used, with who would gain and lose
 * what (`users`: people too): `architecture/roles.json`, or the presets when there is no such file (a deleted file means
 * "back to the presets"; with a broken accepted copy it is how the presets are restored). `problem` when the file is not
 * valid (it is not used either way). Null: nothing to accept.
 */
export function pendingRoles(root: string, guard: RolesGuard | null = null): Pending | null {
  let onDisk: RoleDef[] | null;
  try {
    onDisk = readRolesFile(root);
  } catch (e) {
    return { roles: null, diff: null, problem: (e as Error).message, hash: null };
  }
  const target = onDisk ?? presetRoles();
  const used = usedRoles(root);
  if (!used.problem && serializeRoles(target) === serializeRoles(used.roles)) return null;
  return { roles: canonicalRoles(target), diff: diffRoles(used.roles, target, guard?.users ?? undefined, guard?.projectId ?? null), problem: null, hash: hashOf(target) };
}

/** RolesError when `next` would leave the project with no manager where `before` had one (not with sign-in off). */
function guardRoles(before: readonly RoleDef[], next: readonly RoleDef[], guard: RolesGuard | null, what: string): void {
  if (!guard?.users) return;
  const was = managerProblems(guard.users, [{ id: guard.projectId, roles: before }]);
  for (const [key, why] of managerProblems(guard.users, [{ id: guard.projectId, roles: next }])) {
    if (key !== "hub" && !was.has(key)) throw new RolesError(`${what} ${why}`);
  }
}

function writeAccepted(root: string, roles: readonly RoleDef[]): void {
  const file = acceptedPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  atomicWrite(file, serializeRoles(roles), 0o600);
  ensureGitignored(root);
  cache.delete(file);
}

function writeRolesFile(root: string, roles: readonly RoleDef[]): void {
  atomicWrite(rolesPath(root), serializeRoles(roles));
}

/**
 * The accept step: make `architecture/roles.json` the definitions dp acts on (writes `.dp/roles-accepted.json`). Refused by
 * the guard when it would leave nobody with `people.manage` here, and when the file is not valid. `expectHash`: the
 * `hash` of the pending change that was shown (RolesStale when what is pending now differs). Returns the diff that took
 * effect, or null when there was nothing to accept.
 */
export function acceptRoles(root: string, guard: RolesGuard | null, expectHash: string | null = null): RoleDiff | null {
  const pending = pendingRoles(root, guard);
  if (expectHash !== null && pending?.hash !== expectHash) {
    throw new RolesStale("The role definitions on disk changed after you looked at them (or were accepted already): look at the changes again before accepting.");
  }
  if (!pending) return null;
  if (pending.problem !== null) throw new RolesError(`The role definitions cannot be accepted: ${pending.problem}`);
  guardRoles(usedRoles(root).roles, pending.roles, guard, "Accepting these role definitions");
  writeAccepted(root, pending.roles);
  return pending.diff;
}

/** Save role definitions (the People and permissions page): checked, guarded, then written to `roles.json` and the accepted copy. */
export function saveRoles(root: string, roles: unknown, guard: RolesGuard | null): RoleDiff {
  const next = canonicalRoles(parseRoles(isObj(roles) ? roles : { roles }, "The role list"));
  const before = usedRoles(root).roles;
  guardRoles(before, next, guard, "Saving these role definitions");
  writeRolesFile(root, next);
  writeAccepted(root, next);
  return diffRoles(before, next, guard?.users ?? undefined, guard?.projectId ?? null);
}

/**
 * Take `permission` away from the roles `roleIds` of the project at `root`, in what is used and in `roles.json`, without
 * asking anyone (used once, by the move of BMO's `allowedRoles` into `bmo.run`). A pending `roles.json` stays pending (the
 * permission is taken from it too); a `roles.json` that is not valid (a hand edit, git conflict markers) is never written:
 * only the accepted copy changes, and the file stays as the person left it. Returns whether anything changed. Never adds
 * a right, so the guard has nothing to check. RolesError when the accepted copy cannot be used (`usedRoles().problem`):
 * nothing can be taken from it, so the caller must treat the project as not done.
 */
export function removePermission(root: string, roleIds: readonly string[], permission: ProjectPermission): boolean {
  const used = usedRoles(root);
  if (used.problem) throw new RolesError(`\`${permission}\` cannot be taken from the roles of ${path.resolve(root)}: ${used.problem}`);
  const strip = (list: readonly RoleDef[]) => list.map((r) => (roleIds.includes(r.id) ? { ...r, permissions: r.permissions.filter((p) => p !== permission) } : r));
  let onDisk: RoleDef[] | null;
  let invalid = false;
  try {
    onDisk = readRolesFile(root);
  } catch {
    onDisk = null; // a file that is not valid is left as it is: it grants nothing until fixed and accepted
    invalid = true;
  }
  const pending = onDisk !== null && serializeRoles(onDisk) !== serializeRoles(used.roles);
  const nextUsed = strip(used.roles);
  const usedChanged = serializeRoles(nextUsed) !== serializeRoles(used.roles);
  const fileChanged = invalid ? false : onDisk === null ? usedChanged : serializeRoles(strip(onDisk)) !== serializeRoles(onDisk);
  if (!usedChanged && !fileChanged) return false;
  if (fileChanged) writeRolesFile(root, pending && onDisk ? strip(onDisk) : nextUsed);
  if (usedChanged) writeAccepted(root, nextUsed);
  return true;
}

// ---------------------------------------------------------------- the diff

const ticks = (list: readonly string[]) => list.map((p) => `\`${p}\``).join(", ");

/** The permissions a role gives in effect: none without `open` (such a role cannot open the project). */
const effective = (r: RoleDef | undefined): ProjectPermission[] => (r && r.permissions.includes("open") ? r.permissions : []);

/**
 * Who gains and loses which permission when `after` replaces `before`: per role (permissions, name, default lens, "cannot
 * see"), and per person when `users` are given (their role in `projectId`; a role the project does not define, or "none",
 * gives nothing). `lines` says the same in plain words.
 */
export function diffRoles(before: readonly RoleDef[], after: readonly RoleDef[], users?: readonly UserEntry[], projectId: string | null = null): RoleDiff {
  const b = new Map(before.map((r) => [r.id, r]));
  const a = new Map(after.map((r) => [r.id, r]));
  const roles: RoleChange[] = [];
  const lines: string[] = [];
  const minus = <T>(x: readonly T[], y: readonly T[]) => x.filter((v) => !y.includes(v));
  const order = (list: ProjectPermission[]) => PROJECT_PERMISSIONS.filter((p) => list.includes(p));
  for (const id of [...b.keys(), ...[...a.keys()].filter((k) => !b.has(k))]) {
    const was = b.get(id);
    const now = a.get(id);
    if (was && !now) {
      roles.push({ id, name: was.name, change: "removed", gained: [], lost: order([...was.permissions]) });
      lines.push(`The role ${was.name} is removed.`);
      continue;
    }
    if (!was && now) {
      roles.push({ id, name: now.name, change: "added", gained: order([...now.permissions]), lost: [] });
      lines.push(`New role ${now.name}${now.permissions.length ? ` with ${ticks(order([...now.permissions]))}` : " with no permissions"}.`);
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
    const r = roleIn(u, projectId);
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

// ---------------------------------------------------------------- for `dp roles list` and the page

/** The permissions in plain-word groups, in page order (project permissions, then the hub's). */
export function permissionGroups(): { group: string; permissions: PermissionInfo[] }[] {
  const out: { group: string; permissions: PermissionInfo[] }[] = [];
  for (const info of PERMISSION_INFO) {
    const last = out[out.length - 1];
    if (last && last.group === info.group) last.permissions.push(info);
    else out.push({ group: info.group, permissions: [info] });
  }
  return out;
}

/** One role's change in plain words, without Markdown (History and the change list): "Role Engineer gains draft.apply". */
export function roleChangeText(ch: RoleChange): string {
  if (ch.change === "added") return `New role ${ch.name}${ch.gained.length ? ` with ${ch.gained.join(", ")}` : " with no permissions"}`;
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
