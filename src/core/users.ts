/**
 * Users for the optional sign-in (Stage P4) and who holds which role where (SEC-04, SEC-05).
 *
 *   <project or hub>/.dp/users.json   { "users": [ { "name", "role", "password", "id"?, "projects"?, "hub"? } ] }   (mode 0600, never committed)
 *
 * - `role`: the person's role id everywhere (a slug: the presets "architect", "engineer" and "viewer", or a role a project
 *   defines in its `architecture/roles.json`, src/core/roles.ts). A role a project does not define counts as no access there.
 * - `projects`: in a hub, another role id per project ID, or "none": no access at all (the project is hidden and refused, SEC-05).
 *   In a project made with "Only people I add" (`"onlyPeopleIAdd": true` on its hub.json entry, `RoleScope.onlyPeopleIAdd`),
 *   a person with no entry here for it has no access there, instead of their `role`.
 * - `hub`: the hub permissions the person holds directly (hub.admin, credentials, bmo.settings). An entry without the field
 *   (every entry dp 0.6.0 wrote) derives them: a hub-wide "architect" holds all three, any other role none. dp writes `hub`
 *   only once a person's hub permissions are changed (`setHubPermissions`), so a 0.6.0 file is written back byte for byte.
 * - `id`: 16 random bytes as hex, given to each account when it is made (Wave 33) and never changed, so what is kept for a person
 *   (their BMO conversations) is not reached by someone added later under the same name. It is no secret, but no route or command
 *   shows it. An account made before has none and gets none on a later write, so an old file is written back byte for byte.
 *
 * Sign-in is on only when this file exists. `password` is a scrypt hash in one string:
 * `scrypt$<N>$<r>$<p>$<salt>$<hash>` (salt and hash in base64url). The cost parameters are part
 * of the string, so they can be raised later without breaking stored passwords.
 * The file lives in a dot folder, so the code routes never read or write it (SEC-02).
 * The `dp users` commands read, change and rewrite the whole file without a lock: do not run two at once.
 *
 * This module knows no project folder. Which roles each project defines is the caller's `RoleScope` list (src/core/roles.ts
 * reads the folders); without one, every project uses the presets. The last-manager guard (`guardChange`) refuses a change
 * that would leave a project with nobody holding `people.manage`, or the hub with nobody holding `hub.admin`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { effectivePermissions, HUB_PERMISSIONS, isHubPermission, isRoleId, PRESET_IDS, PRESETS, withheld, type HubPermission, type RoleDef } from "../shared/permissions.js";
import { NO_ACCESS, roleIn } from "../shared/roleWords.js";
import type { Role } from "../shared/types.js";
import { gitText } from "./gitRun.js";
import { atomicWrite } from "./util.js";

export const USERS_DIR = ".dp";
export const USERS_FILE = "users.json";
/** The starter role ids (`dp users init` makes one user of each): the presets. */
export const ROLES: readonly Role[] = PRESET_IDS;
export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 1024;
const NAME_RE = /^[A-Za-z0-9._-]{1,40}$/;

/** A problem with the users file or a users command; the message is shown as it is. */
export class UsersError extends Error {}

export interface UserEntry {
  name: string;
  /** The role id everywhere, unless `projects` says otherwise. */
  role: Role;
  /** The scrypt hash string (see the file header). */
  password: string;
  /** What tells this account from a later one of the same name (`newAccountId`); absent for an account made before Wave 33. Never shown. */
  id?: string;
  /** In a hub: a different role id in some projects, by project ID (HUB-07); "none": no access at all (SEC-05). */
  projects?: Record<string, ProjectRole>;
  /** The hub permissions held directly, in the order of HUB_PERMISSIONS; absent: derived from `role` (`hubPermissionsOf`). */
  hub?: HubPermission[];
}

/** A role in one hub project: a role id, or "none" (the project is hidden and refused). */
export type ProjectRole = Role | "none";
/** "none" and `roleIn` are shared with the People and permissions page (src/shared/roleWords.ts). */
export { NO_ACCESS, roleIn };

const PROJECT_ID_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;

/** A valid hub project ID: lower-case letters, digits and dashes, and not a name every JavaScript object
 *  already has (such as "constructor"), so a lookup by project ID can never find an inherited value. */
export const isProjectId = (id: string): boolean => PROJECT_ID_RE.test(id) && !(id in Object.prototype);

/** True for a role in one hub project: a role id, or "none". */
const isProjectRole = (r: unknown): r is ProjectRole => r === NO_ACCESS || isRoleId(r);

/** The hub permissions a person holds: their `hub` list, or for an entry without one (written before Wave 26) all three
 *  for a hub-wide "architect" and none for any other role. */
export const hubPermissionsOf = (u: Pick<UserEntry, "role" | "hub">): HubPermission[] => (u.hub ? [...u.hub] : u.role === "architect" ? [...HUB_PERMISSIONS] : []);

const ACCOUNT_ID_RE = /^[0-9a-f]{32}$/;
/** A new account's ID: 16 random bytes as hex. */
const newAccountId = (): string => crypto.randomBytes(16).toString("hex");

/** Hub permissions in the canonical order, without repeats. */
const canonicalHub = (list: readonly HubPermission[]): HubPermission[] => HUB_PERMISSIONS.filter((p) => list.includes(p));

/** `<project>/.dp/users.json`. */
export function usersPath(root: string): string {
  return path.join(path.resolve(root), USERS_DIR, USERS_FILE);
}

// ---------------------------------------------------------------- hashing

/** Default cost: N=2^15, r=8 (32 MB of memory, tens of milliseconds per check). */
export const SCRYPT_DEFAULTS = { N: 1 << 15, r: 8, p: 1 };
const SALT_BYTES = 16;
const KEY_BYTES = 32;

interface Parsed {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  hash: Buffer;
}

const B64URL = /^[A-Za-z0-9_-]+$/;
/** Largest scrypt memory a stored hash may ask for (128·N·r bytes), and the most parallel lanes:
 *  a users file cannot make one sign-in check take gigabytes or minutes. */
export const MAX_SCRYPT_MEM = 128 * 1024 * 1024;
export const MAX_SCRYPT_P = 4;

function parseHash(s: string): Parsed | null {
  const parts = s.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [N, r, p] = parts.slice(1, 4).map((x) => (/^\d{1,8}$/.test(x!) ? Number(x) : NaN)) as [number, number, number];
  if (!(N >= 2 && (N & (N - 1)) === 0) || !(r >= 1) || !(p >= 1 && p <= MAX_SCRYPT_P) || 128 * N * r > MAX_SCRYPT_MEM) return null;
  if (!B64URL.test(parts[4]!) || !B64URL.test(parts[5]!)) return null;
  const salt = Buffer.from(parts[4]!, "base64url");
  const hash = Buffer.from(parts[5]!, "base64url");
  if (salt.length < 8 || hash.length < 16 || hash.length > 64) return null;
  return { N, r, p, salt, hash };
}

/** `maxmem` covers the largest accepted cost plus scrypt's small overhead. */
const scryptOpts = (q: { N: number; r: number; p: number }) => ({ N: q.N, r: q.r, p: q.p, maxmem: MAX_SCRYPT_MEM + 1024 * 1024 });

/** A new hash string for `password` (a fresh random salt each time). */
export function hashPassword(password: string, params: { N: number; r: number; p: number } = SCRYPT_DEFAULTS): string {
  if (!parseHash(["scrypt", params.N, params.r, params.p, "AAAAAAAAAAA", "AAAAAAAAAAAAAAAAAAAAAA"].join("$"))) throw new UsersError("These scrypt parameters are outside the accepted range.");
  const salt = crypto.randomBytes(SALT_BYTES);
  const hash = crypto.scryptSync(password.normalize("NFC"), salt, KEY_BYTES, scryptOpts(params));
  return `scrypt$${params.N}$${params.r}$${params.p}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

const scryptAsync = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number, opts: crypto.ScryptOptions) => Promise<Buffer>;

/** True if `password` matches `stored`. Never throws: a malformed hash is a mismatch. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const q = parseHash(stored);
  if (!q) return false;
  try {
    const got = await scryptAsync(password.normalize("NFC"), q.salt, q.hash.length, scryptOpts(q));
    return crypto.timingSafeEqual(got, q.hash);
  } catch {
    return false;
  }
}

let dummy: string | null = null;
/** A hash to check against when the name is unknown, so the answer takes as long as for a known name. */
export function dummyHash(): string {
  return (dummy ??= hashPassword(crypto.randomBytes(12).toString("base64url")));
}

// ---------------------------------------------------------------- generated passwords

/** No 0/o, 1/l/i: easy to read out and type. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** Four groups of four (about 79 bits), e.g. `k7mp-x3qa-...`. */
export function generatePassword(): string {
  const groups: string[] = [];
  for (let g = 0; g < 4; g++) {
    let s = "";
    for (let i = 0; i < 4; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
    groups.push(s);
  }
  return groups.join("-");
}

// ---------------------------------------------------------------- the file

/** Names dp writes as `proposed-by` for no account (BMO's proposals; filings with no signed-in person). No new account may take one, so nobody can claim those proposals. Compared without case. */
export const RESERVED_USER_NAMES = ["anonymous", "bmo"] as const;
export const isReservedUserName = (name: string): boolean => (RESERVED_USER_NAMES as readonly string[]).includes(name.trim().toLowerCase());

export function checkName(name: string): string {
  // Names of dots only ("." and "..") are refused for new names: no path is built from a name, but they read as folders.
  if (!NAME_RE.test(name) || /^\.+$/.test(name)) throw new UsersError(`"${name}" is not a valid user name: use 1 to 40 letters, digits, dots, dashes or underscores (not dots alone).`);
  return name;
}

/** A role id as the users file keeps it (a slug); whether a project defines it is checked against a `RoleScope`. */
export function checkRole(role: string): Role {
  if (!isRoleId(role)) throw new UsersError(`"${role}" is not a role: a role id is lower-case letters, digits and dashes, such as ${ROLES.join(", ")}.`);
  return role;
}

export function checkPassword(password: string): string {
  if (password.length < MIN_PASSWORD) throw new UsersError(`A password needs at least ${MIN_PASSWORD} characters.`);
  if (password.length > MAX_PASSWORD) throw new UsersError(`A password can have at most ${MAX_PASSWORD} characters.`);
  return password;
}

/** The users in a users file's text; UsersError (saying what is wrong and where) if it is not valid. */
export function parseUsers(text: string, file = USERS_FILE): UserEntry[] {
  const bad = (why: string) => new UsersError(`${file} is not valid: ${why}`);
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    throw bad(`it is not JSON (${(e as Error).message}).`);
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || !Array.isArray((doc as { users?: unknown }).users)) {
    throw bad('expected an object with a "users" list.');
  }
  const seen = new Set<string>();
  const ids = new Set<string>();
  return (doc as { users: unknown[] }).users.map((u, i) => {
    const at = `user ${i + 1}`;
    if (!u || typeof u !== "object" || Array.isArray(u)) throw bad(`${at} is not an object.`);
    const { name, role, password, id, projects, hub } = u as Record<string, unknown>;
    if (typeof name !== "string" || !NAME_RE.test(name)) throw bad(`${at} has no valid "name" (1 to 40 letters, digits, dots, dashes or underscores).`);
    if (!isRoleId(role)) throw bad(`"${name}" has no valid "role" (a role id such as ${ROLES.join(", ")}).`);
    if (typeof password !== "string" || !parseHash(password)) throw bad(`"${name}" has no valid "password" hash (create users with \`dp users\`).`);
    if (seen.has(name.toLowerCase())) throw bad(`the name "${name}" is used twice (names are compared without case).`);
    seen.add(name.toLowerCase());
    const entry: UserEntry = { name, role, password };
    if (id !== undefined) {
      if (typeof id !== "string" || !ACCOUNT_ID_RE.test(id)) throw bad(`"${name}" has an "id" that dp did not write (32 digits 0 to 9 and a to f); remove it if you copied the entry by hand.`);
      if (ids.has(id)) throw bad(`"${name}" has the "id" of another user; remove it if you copied the entry by hand.`);
      ids.add(id);
      entry.id = id;
    }
    if (projects !== undefined) {
      if (!projects || typeof projects !== "object" || Array.isArray(projects)) throw bad(`"${name}" has "projects" that is not an object of project ID → role.`);
      const map: Record<string, ProjectRole> = {};
      for (const [id, r] of Object.entries(projects as Record<string, unknown>)) {
        if (!isProjectId(id)) throw bad(`"${name}" has a role for "${id}", which is not a project ID.`);
        if (!isProjectRole(r)) throw bad(`"${name}" has no valid role for project "${id}" (a role id such as ${ROLES.join(", ")}, or ${NO_ACCESS}).`);
        map[id] = r;
      }
      if (Object.keys(map).length) entry.projects = map;
    }
    if (hub !== undefined) {
      if (!Array.isArray(hub) || !hub.every(isHubPermission) || new Set(hub).size !== hub.length) {
        throw bad(`"${name}" has "hub" that is not a list of hub permissions (${HUB_PERMISSIONS.join(", ")}), each once.`);
      }
      entry.hub = canonicalHub(hub);
    }
    return entry;
  });
}

/** The users in `file`, or null when it does not exist. */
export function readUsers(file: string): UserEntry[] | null {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new UsersError(`${file} cannot be read: ${(e as Error).message}`);
  }
  return parseUsers(text, file);
}

/** Write the file atomically, readable by its owner only. Keys in a fixed order; `id` only when the entry has one, `projects`
 *  only when there are some, `hub` only when the entry holds its own list (an entry without them keeps the 0.6.0 shape). */
export function writeUsers(file: string, users: UserEntry[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const doc = {
    users: users.map((u) => ({
      name: u.name,
      role: u.role,
      password: u.password,
      ...(u.id ? { id: u.id } : {}),
      ...(u.projects && Object.keys(u.projects).length ? { projects: u.projects } : {}),
      ...(u.hub ? { hub: canonicalHub(u.hub) } : {}),
    })),
  };
  atomicWrite(file, JSON.stringify(doc, null, 2) + "\n", 0o600);
}

const findUser = (users: UserEntry[], name: string) => users.findIndex((u) => u.name.toLowerCase() === name.toLowerCase());

// ---------------------------------------------------------------- roles per project and the last-manager guard

/**
 * The roles one project uses, as the guard and the role checks see them. `id` null: a project whose people act with
 * their `role` (a single project, or "every project of the hub that has no entry of its own" in `defaultScopes`).
 */
export interface RoleScope {
  id: string | null;
  roles: readonly RoleDef[];
  /** The project was made with "Only people I add" (hub.json): a person without a role of their own there has no access. */
  onlyPeopleIAdd?: boolean;
}

/** Without project folders to read: the presets in a project of no ID and in every project the users file names. */
export function defaultScopes(users: readonly UserEntry[]): RoleScope[] {
  const ids = [...new Set(users.flatMap((u) => Object.keys(u.projects ?? {})))].sort();
  return [{ id: null, roles: PRESETS }, ...ids.map((id) => ({ id, roles: PRESETS }))];
}

/** The role `id` as `scope` defines it, or undefined. */
const roleOf = (scope: RoleScope, id: string): RoleDef | undefined => scope.roles.find((r) => r.id === id);

/** Whether a role can manage a project: it opens it and holds `people.manage`, which no role with a "Cannot see" list does (`WITHHELD`). */
const manages = (r: RoleDef | undefined): r is RoleDef => {
  const held = r ? effectivePermissions(r) : [];
  return held.includes("open") && held.includes("people.manage");
};

/** The people whose role in the project `scope` passes `test`. */
const peopleWith = (users: readonly UserEntry[], scope: RoleScope, test: (r: RoleDef) => boolean): UserEntry[] =>
  users.filter((u) => {
    const r = roleIn(u, scope.id, scope);
    const def = r === NO_ACCESS ? undefined : roleOf(scope, r);
    return !!def && test(def);
  });

/** The people who can manage the project `scope`: they can open it and hold `people.manage` there. */
export const managersOf = (users: readonly UserEntry[], scope: RoleScope): UserEntry[] => peopleWith(users, scope, manages);

/** What `users` leave without a manager, by key ("hub", or "project:<id>"), each with the reason in words. */
export function managerProblems(users: readonly UserEntry[], scopes: readonly RoleScope[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of scopes) {
    if (managersOf(users, s).length) continue;
    const what = s.id === null ? "this project" : `the project "${s.id}"`;
    // Somebody's role has the permission and a "Cannot see" list, which takes it away: without a word about it the refusal would look wrong.
    const listed = peopleWith(users, s, (r) => withheld(r).includes("people.manage")).length ? ' A role with a "Cannot see" list does not hold it.' : "";
    out.set(`project:${s.id ?? ""}`, `would leave no one who can manage ${what}: every project keeps at least one person who holds \`people.manage\` there.${listed}`);
  }
  if (!users.some((u) => hubPermissionsOf(u).includes("hub.admin"))) {
    out.set("hub", "would leave no one who holds the hub permission `hub.admin` (add and remove projects and accounts): the hub keeps at least one.");
  }
  return out;
}

/**
 * The last-manager guard: null if the change from `before` to `after` leaves every project in `scopes` someone who holds
 * `people.manage` and the hub someone who holds `hub.admin`, else the reason (to follow "Removing X" or the like).
 * Only what the change itself breaks counts: a project that had no manager before does not block other changes, so a
 * broken file can be repaired one step at a time. `before` null (a new file): everything must hold afterwards.
 */
export function guardChange(before: readonly UserEntry[] | null, after: readonly UserEntry[], scopes: readonly RoleScope[]): string | null {
  const was = before ? managerProblems(before, scopes) : new Map<string, string>();
  for (const [key, why] of managerProblems(after, scopes)) if (!was.has(key)) return why;
  return null;
}

/** The scopes to check a change with: the given ones, or the presets for every project either version names. */
const scopesFor = (scopes: readonly RoleScope[] | undefined, ...lists: (readonly UserEntry[] | null)[]): readonly RoleScope[] => scopes ?? defaultScopes(lists.flatMap((l) => l ?? []));

/** UsersError unless some project of `scopes` defines `role` (with `project`: that project, when it is in `scopes`). */
function needDefined(role: string, scopes: readonly RoleScope[], project: string | null = null): void {
  const where = project === null ? scopes : scopes.filter((s) => s.id === project);
  const list = where.length ? where : scopes.filter((s) => s.id === null);
  if (list.some((s) => roleOf(s, role))) return;
  const ids = [...new Set(list.flatMap((s) => s.roles.map((r) => r.id)))];
  throw new UsersError(`"${role}" is not a role ${project ? `of the project "${project}"` : "here"}. Roles: ${ids.join(", ") || "(none)"}.`);
}

/** One user whose password was set, with the password in clear (to print once). */
export interface NewPassword {
  name: string;
  role: Role;
  password: string;
}

export type HashParams = { N: number; r: number; p: number };

/**
 * Why a first users file (`users`) would lock people out of `scopes`, in words that say what to fix, or null. A new users
 * file turns sign-in on, so every project must keep someone who holds `people.manage` (with `open`) there and the hub
 * someone who holds `hub.admin`. `what`: the step, to start the sentence ("Creating the users file").
 */
function firstFileProblem(what: string, users: readonly UserEntry[], scopes: readonly RoleScope[]): string | null {
  const problems = managerProblems(users, scopes);
  if (!problems.size) return null;
  const where = [...problems.keys()].filter((k) => k !== "hub").map((k) => (k === "project:" ? "this project" : `the project "${k.slice("project:".length)}"`));
  const who = users.map((u) => u.name).join(", ");
  const parts: string[] = [];
  if (where.length) {
    parts.push(
      `${what} would leave no one who can manage ${where.join(" and ")}: none of ${who} holds a role there with both \`open\` and \`people.manage\`, ` +
        "so sign-in would be on with nobody able to give anyone a role. Give a role both permissions in that project's architecture/roles.json, " +
        "run `dp roles accept` there (it also restores the presets when the accepted roles are broken), then try again.",
    );
  }
  if (problems.has("hub")) parts.push(`${what} would leave no one who holds the hub permission \`hub.admin\`: the first users file needs someone with the role architect (it derives \`hub.admin\`).`);
  return parts.join(" ");
}

/** Create the file with the users architect, engineer and viewer (the presets), each with a random password and an account ID.
 *  The user "architect" also holds the three hub permissions (derived from the role, so no `hub` list is written).
 *  `scopes`: the roles each served project uses (default: the presets); refused when the file would leave a project with
 *  nobody who can manage it (roles saved while sign-in was off can take `people.manage` from the architect). */
export function initUsers(file: string, params?: HashParams, scopes?: readonly RoleScope[]): NewPassword[] {
  if (fs.existsSync(file)) throw new UsersError(`${file} already exists. Use \`dp users add\` or \`dp users passwd\`.`);
  const made = ROLES.map((role) => ({ name: role, role, password: generatePassword() }));
  const entries = made.map((m) => ({ name: m.name, role: m.role, password: "" }));
  const why = firstFileProblem("Creating the users file", entries, scopesFor(scopes, entries));
  if (why) throw new UsersError(why);
  writeUsers(
    file,
    made.map((m) => ({ name: m.name, role: m.role, password: hashPassword(m.password, params), id: newAccountId() })),
  );
  return made;
}

/**
 * Add a user. `password`: null generates one. `scopes`: the roles of each project (default: the presets). The first user of a
 * new file must be able to manage the project and the hub (the role "architect", which holds `people.manage` and, by
 * derivation, `hub.admin`).
 */
export function addUser(
  file: string,
  name: string,
  role: string,
  password: string | null,
  params?: HashParams,
  scopes?: readonly RoleScope[],
  more: Pick<UserChange, "projects" | "hub"> = {},
): NewPassword {
  checkName(name);
  if (isReservedUserName(name)) throw new UsersError(`"${name}" is a name dp uses for proposals that no person filed, so it cannot be an account. Choose another name.`);
  const r = checkRole(role);
  const users = readUsers(file);
  const list = users ?? [];
  if (findUser(list, name) >= 0) throw new UsersError(`A user named "${list[findUser(list, name)]!.name}" already exists.`);
  const entry: UserEntry = { name, role: r, password: "", id: newAccountId() };
  if (more.projects && Object.keys(more.projects).length) {
    const map: Record<string, ProjectRole> = {};
    for (const [project, pr] of Object.entries(more.projects)) {
      if (!isProjectId(project)) throw new UsersError(`"${project}" is not a project ID.`);
      if (pr !== "default") map[project] = pr === NO_ACCESS ? NO_ACCESS : checkRole(pr);
    }
    if (Object.keys(map).length) entry.projects = map;
  }
  if (more.hub) {
    const unknown = more.hub.filter((p) => !isHubPermission(p));
    if (unknown.length) throw new UsersError(`Not a hub permission: ${unknown.join(", ")}. Hub permissions: ${HUB_PERMISSIONS.join(", ")}.`);
    entry.hub = canonicalHub(more.hub as HubPermission[]);
  }
  const sc = scopesFor(scopes, list, [entry]);
  needDefined(r, sc);
  for (const [project, pr] of Object.entries(entry.projects ?? {})) if (pr !== NO_ACCESS) needDefined(pr, sc, project);
  const pw = password === null ? generatePassword() : checkPassword(password);
  entry.password = hashPassword(pw, params);
  const next = [...list, entry];
  if (users === null && guardChange(null, next, sc)) {
    const why = firstFileProblem(`Adding "${name}" as the first user`, next, sc);
    throw new UsersError(
      `The first user must be able to manage every project and the hub (\`people.manage\` with \`open\`, and \`hub.admin\`): give them the role architect, or run \`dp users init\`. ${why}`,
    );
  }
  writeUsers(file, next);
  return { name, role: r, password: pw };
}

/** Set a new password. `password`: null generates one. Signs that user out on a running server. */
export function setPassword(file: string, name: string, password: string | null, params?: HashParams): NewPassword {
  const users = needUsers(file);
  const i = findUser(users, name);
  if (i < 0) throw new UsersError(`No user named "${name}".`);
  const pw = password === null ? generatePassword() : checkPassword(password);
  users[i] = { ...users[i]!, password: hashPassword(pw, params) };
  writeUsers(file, users);
  return { name: users[i]!.name, role: users[i]!.role, password: pw };
}

/** Remove a user, unless that leaves a project or the hub without a manager (the guard). */
export function removeUser(file: string, name: string, scopes?: readonly RoleScope[]): UserEntry {
  const users = needUsers(file);
  const i = findUser(users, name);
  if (i < 0) throw new UsersError(`No user named "${name}".`);
  const u = users[i]!;
  const next = users.filter((_, j) => j !== i);
  const why = guardChange(users, next, scopesFor(scopes, users));
  if (why) throw new UsersError(`Removing "${u.name}" ${why}`);
  writeUsers(file, next);
  return u;
}

/**
 * One change to a person's entry, made in one write (the People page's PATCH and the `dp users role` / `dp users hub`
 * commands use it): `role` their role everywhere (signs them out, as the role is part of their session); `projects` a
 * role per hub project ("default" removes that project's own role, "none" gives no access there; takes effect on their
 * next request); `hub` the hub permissions they hold directly (writes the entry's `hub` list from now on).
 * `keepHub`: a change of `role` must not change the hub permissions an entry without a `hub` list derives from it (a
 * person without `hub.admin` changing a role never grants or takes a hub permission): the old ones are written down.
 */
export interface UserChange {
  role?: string;
  projects?: Readonly<Record<string, string>>;
  hub?: readonly string[];
  keepHub?: boolean;
}

/** What `change` says, for the guard's refusal ("Giving "ann" the role viewer ..."). */
function changeWords(name: string, change: UserChange): string {
  const parts: string[] = [];
  if (change.role !== undefined) parts.push(`the role ${change.role}`);
  for (const [p, r] of Object.entries(change.projects ?? {})) parts.push(r === "default" ? `their role everywhere in ${p}` : r === NO_ACCESS ? `no access to ${p}` : `the role ${r} in ${p}`);
  if (parts.length) return `Giving "${name}" ${parts.join(" and ")}`;
  return `Changing the hub permissions of "${name}"`;
}

/**
 * Apply `change` to the user `name` (checked: the roles must be ones the projects define, the hub permissions known) and
 * write the file once, unless the last-manager guard refuses. `scopes`: the roles of each project (default: the presets).
 */
export function changeUser(file: string, name: string, change: UserChange, scopes?: readonly RoleScope[]): UserEntry {
  const users = needUsers(file);
  const i = findUser(users, name);
  if (i < 0) throw new UsersError(`No user named "${name}".`);
  const was = users[i]!;
  const u: UserEntry = { ...was };
  if (change.role !== undefined) {
    u.role = checkRole(change.role);
    if (change.keepHub && !was.hub && hubPermissionsOf(was).join() !== hubPermissionsOf(u).join()) u.hub = hubPermissionsOf(was);
  }
  if (change.projects) {
    const map = { ...(u.projects ?? {}) };
    for (const [project, role] of Object.entries(change.projects)) {
      if (!isProjectId(project)) throw new UsersError(`"${project}" is not a project ID.`);
      if (role === "default") delete map[project];
      else map[project] = role === NO_ACCESS ? NO_ACCESS : checkRole(role);
    }
    if (Object.keys(map).length) u.projects = map;
    else delete u.projects;
  }
  if (change.hub) {
    const unknown = change.hub.filter((p) => !isHubPermission(p));
    if (unknown.length) throw new UsersError(`Not a hub permission: ${unknown.join(", ")}. Hub permissions: ${HUB_PERMISSIONS.join(", ")}.`);
    u.hub = canonicalHub(change.hub as HubPermission[]);
  }
  const next = users.map((x, j) => (j === i ? u : x));
  const sc = scopesFor(scopes, users, next);
  if (change.role !== undefined) needDefined(change.role, sc, null);
  for (const [project, role] of Object.entries(change.projects ?? {})) if (role !== "default" && role !== NO_ACCESS) needDefined(role, sc, project);
  const why = guardChange(users, next, sc);
  if (why) throw new UsersError(`${changeWords(u.name, change)} ${why}`);
  writeUsers(file, next);
  return u;
}

/**
 * Set a user's role everywhere (`project` null; signs them out, as the role is part of their session), or
 * in one hub project (takes effect on their next request). `role` "default" removes a project's own role, "none" gives
 * no access there. `scopes`: the roles of each project (default: the presets); the role must be one the project defines,
 * and the change must pass the last-manager guard.
 */
export function setRole(file: string, name: string, role: string, project: string | null = null, scopes?: readonly RoleScope[]): UserEntry {
  return changeUser(file, name, project === null ? { role } : { projects: { [project]: role } }, scopes);
}

/** Set the hub permissions a user holds directly (writes the entry's `hub` list from now on), unless the guard refuses. */
export function setHubPermissions(file: string, name: string, permissions: readonly string[], scopes?: readonly RoleScope[]): UserEntry {
  return changeUser(file, name, { hub: permissions }, scopes);
}

/** What `onlyPeopleIAdd` did: the creator's role in the new project, and who has no access there. */
export interface OnlyPeopleIAdd {
  role: RoleDef;
  /** True when the users file was written (the creator was given their role there, or an old entry for the ID was removed). */
  roleSet: boolean;
  /** Who has no access there: everyone but the creator, as nobody else has a role there yet; with `keepOthers`, only those without a role of their own there. */
  noAccess: string[];
}

/**
 * The users file's part of "Only people I add" for a new hub project (SEC-05). The restriction itself is the project's
 * `"onlyPeopleIAdd": true` in hub.json (the caller writes it after this): there, a person without a role of their own in
 * the users file has no access, so people added later (`dp users add`, the People page) get none either. This gives the
 * creator the role of their own that lets them in, one that holds `people.manage` (with `open`), so somebody can give the
 * others a role:
 * - the role of their own they already have there, when it manages the project (their entry is not touched);
 * - else the role they act with everywhere, when the project defines it with both (a hub-wide Architect gets
 *   `"<id>": "architect"`);
 * - else Architect, when the project defines it with both (the preset that holds `people.manage`);
 * - else the first role of the project that holds both; none: UsersError, and nothing is written.
 * Any other person's entry for the ID (written ahead) is taken out, so only the people added after creation get in.
 * For a new model the hub has already cleared every entry for the ID (`clearProjectRoles`), so the creator's role comes
 * from the rule above, never from an old entry. `keepOthers` (adopting a folder that already holds a model, the way a
 * removed project is added back): the other people's entries for the ID are kept, as they are that project's people
 * coming back, and `noAccess` lists only those without a role of their own there (or with "none").
 * The users file is written only when something changes there.
 * `scopes` must hold the new project (its roles: the presets for a new folder, the accepted ones for an adopted one).
 * One write of the file, after the last-manager guard (which sees the project with its rule).
 */
export function onlyPeopleIAdd(file: string, projectId: string, creator: string, scopes: readonly RoleScope[], opts: { keepOthers?: boolean } = {}): OnlyPeopleIAdd {
  if (!isProjectId(projectId)) throw new UsersError(`"${projectId}" is not a project ID.`);
  const found = scopes.find((s) => s.id === projectId);
  if (!found) throw new UsersError(`The roles of the project "${projectId}" are not known.`);
  const scope: RoleScope = { ...found, onlyPeopleIAdd: true };
  const sc = scopes.map((s) => (s === found ? scope : s));
  const users = needUsers(file);
  const i = findUser(users, creator);
  if (i < 0) throw new UsersError(`No user named "${creator}".`);
  const me = users[i]!;
  const ownId = me.projects && Object.hasOwn(me.projects, projectId) ? me.projects[projectId] : undefined;
  const own = ownId === undefined || ownId === NO_ACCESS ? undefined : roleOf(scope, ownId);
  const role = [own, roleOf(scope, me.role), roleOf(scope, "architect"), ...scope.roles].find(manages) ?? null;
  if (!role) {
    throw new UsersError(`The project "${projectId}" has no role that holds both \`open\` and \`people.manage\`, so nobody could give anyone access to it. Add such a role first.`);
  }
  let changed = false;
  const noAccess: string[] = [];
  const next = users.map((u, j) => {
    if (j === i) {
      if (role === own) return u;
      changed = true;
      return { ...u, projects: { ...(u.projects ?? {}), [projectId]: role.id } };
    }
    const has = !!u.projects && Object.hasOwn(u.projects, projectId);
    if (opts.keepOthers) {
      if (!has || u.projects?.[projectId] === NO_ACCESS) noAccess.push(u.name);
      return u;
    }
    noAccess.push(u.name);
    if (!u.projects || !has) return u;
    changed = true;
    const { [projectId]: _old, ...rest } = u.projects;
    const out: UserEntry = { ...u, projects: rest };
    if (!Object.keys(rest).length) delete out.projects;
    return out;
  });
  if (!changed) return { role, roleSet: false, noAccess };
  const why = guardChange(users, next, sc);
  if (why) throw new UsersError(`Giving only "${me.name}" access to the project "${projectId}" ${why}`);
  writeUsers(file, next);
  return { role, roleSet: true, noAccess };
}

/**
 * Take every person's own role for the project ID `projectId` out of the users file (HUB-05): a hub project that dp makes
 * a new model for runs this before it is listed, so a role left from a removed project of the same ID (kept so the folder
 * can be added back with its people) is not inherited by an unrelated new project. Returns true when the file was
 * written; no users file, or nobody with an entry for the ID: nothing is written.
 * The last-manager guard runs on `scopes` (default: the presets for every project the file names) without the project
 * `projectId`: it is not listed yet, so its old entries keep no listed project managed, and the guard holds unless the
 * file was already broken in a way this change cannot make worse. One write.
 */
export function clearProjectRoles(file: string, projectId: string, scopes?: readonly RoleScope[]): boolean {
  if (!isProjectId(projectId)) throw new UsersError(`"${projectId}" is not a project ID.`);
  const users = readUsers(file);
  if (!users?.some((u) => u.projects && Object.hasOwn(u.projects, projectId))) return false;
  const next = users.map((u) => {
    if (!u.projects || !Object.hasOwn(u.projects, projectId)) return u;
    const { [projectId]: _old, ...rest } = u.projects;
    const out: UserEntry = { ...u, projects: rest };
    if (!Object.keys(rest).length) delete out.projects;
    return out;
  });
  const sc = scopesFor(scopes, users).filter((s) => s.id !== projectId);
  const why = guardChange(users, next, sc);
  if (why) throw new UsersError(`Clearing the old roles for the project ID "${projectId}" ${why}`);
  writeUsers(file, next);
  return true;
}

export function needUsers(file: string): UserEntry[] {
  const users = readUsers(file);
  if (users === null) throw new UsersError(`There is no users file at ${file}. Run \`dp users init\` to create one.`);
  return users;
}

// ---------------------------------------------------------------- .gitignore

const IGNORES_DP = /^\/?\.dp(\/|\/\*\*?)?$/;

/**
 * Make sure git does not pick up `<root>/.dp/`: append `.dp/` to `<root>/.gitignore` unless a line
 * already ignores it. The file is created only when `root` is in a git work tree. One that is a link (or no
 * plain file) is left alone: it can lead out of the project, and git does not follow it either.
 * Returns what was done: "present", "added", "created" or "none" (no .gitignore and no git work tree, or a link).
 */
export function ensureGitignored(root: string): "present" | "added" | "created" | "none" {
  const gi = path.join(path.resolve(root), ".gitignore");
  const there = fs.lstatSync(gi, { throwIfNoEntry: false });
  if (there && !there.isFile()) return "none";
  if (there) {
    const text = fs.readFileSync(gi, "utf-8");
    if (text.split(/\r?\n/).some((l) => IGNORES_DP.test(l.trim()))) return "present";
    fs.writeFileSync(gi, `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}.dp/\n`, "utf-8");
    return "added";
  }
  if (!inGitWorkTree(root)) return "none";
  fs.writeFileSync(gi, ".dp/\n", "utf-8");
  return "created";
}

/** True if `dir` (an existing folder) is inside a git working tree (false when git is missing). */
export function inGitWorkTree(dir: string): boolean {
  try {
    return gitText(dir, ["rev-parse", "--is-inside-work-tree"]).trim() === "true";
  } catch {
    return false;
  }
}
