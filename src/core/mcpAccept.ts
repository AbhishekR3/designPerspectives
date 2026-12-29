/**
 * The OK that a project needs on this computer before `dp mcp` answers about it (Wave 36, PRO-12): `mcp-accepted.json` next to dp's key file
 * (acceptRecord.ts), outside every project.
 *
 *   {"version": 1, "accepted": {"<real path of the project>": [
 *     {"who": "reader", "code": "<real path>", "at": "<ISO time>"},
 *     {"who": "role", "name": "<ID of the role>", "role": "<sha256>", "code": "<real path>", "at": "<ISO time>"},
 *     {"who": "user", "name": "<name>", "role": "<sha256>", "users": "<real path>", "code": null, "at": "<ISO time>"}]}}
 *
 * What an agent is told goes to whatever model its app uses, with no preview, and settings that say what it may see and do can come with a
 * clone. So the OK is for one way of asking (`AgentIdentity`), and holds what a person looked at then: what the role may do and see (`role`,
 * the hash of its accepted definition), the folder of the users file that says which role a person has (`users`), and the code folder that is
 * read (`code`, null: none). When one of them is another now, it needs a new OK (`"changed"`). An OK for one role serves no other role, and
 * that of an agent that only reads serves no role.
 *
 * A record that cannot be used accepts nothing. What dp says of it names neither its folder nor any project: an agent can be told it.
 */

import path from "node:path";
import { sha256 } from "./acceptedHere.js";
import { readEntries, recordFile, writeEntries, type AcceptRecord, type EntryForm } from "./acceptRecord.js";
import { canonicalRoles } from "./roles.js";
import { isObj, realLoose } from "./util.js";
import type { RoleDef } from "../shared/permissions.js";

/** Whom a person's coding agent acts as: a role of the project (its ID or its name; sign-in is off), a person of the users file, or nobody: then it only reads. */
export type AgentIdentity = { readonly as: string } | { readonly user: string } | { readonly reader: true };

/** What an OK is asked for now (`mcpWanted`). */
export type McpWanted =
  | { who: "reader"; code: string | null }
  | { who: "role"; /** The role's ID. */ name: string; role: string; code: string | null }
  | { who: "user"; name: string; role: string; users: string; code: string | null };
/** An OK that a person gave. */
export type McpAccepted = McpWanted & { at: string };

const RECORD: AcceptRecord = { file: "mcp-accepted.json", again: "run `dp mcp accept` again for each project", showPath: false };

/** Each identity has one entry in a project. People are kept apart without looking at the case (users.ts), and the ID of a role is in lower case. */
const identityOf = (e: McpWanted): string => (e.who === "reader" ? e.who : `${e.who} ${e.name.toLowerCase()}`);
const byIdentity = (a: McpWanted, b: McpWanted): number => (identityOf(a) < identityOf(b) ? -1 : 1);

/** What an OK rests on, beside whose it is. */
const restsOn = (e: McpWanted): string => JSON.stringify([e.code, ...(e.who === "reader" ? [] : [e.role]), ...(e.who === "user" ? [e.users] : [])]);

/** An entry with its keys in the order they are written. */
function inOrder(e: McpAccepted): McpAccepted {
  if (e.who === "reader") return { who: e.who, code: e.code, at: e.at };
  if (e.who === "role") return { who: e.who, name: e.name, role: e.role, code: e.code, at: e.at };
  return { who: e.who, name: e.name, role: e.role, users: e.users, code: e.code, at: e.at };
}

const isPath = (v: unknown): v is string => typeof v === "string" && path.isAbsolute(v);

function readOne(v: unknown): McpAccepted | null {
  if (!isObj(v)) return null;
  const { who, name, role, users, code, at } = v;
  if (typeof at !== "string" || Number.isNaN(Date.parse(at)) || !(code === null || isPath(code))) return null;
  const exactly = (n: number): boolean => Object.keys(v).length === n;
  if (who === "reader") return exactly(3) ? { who, code, at } : null;
  if (typeof name !== "string" || !name || typeof role !== "string" || !/^[0-9a-f]{64}$/.test(role)) return null;
  if (who === "role") return exactly(5) ? { who, name, role, code, at } : null;
  return who === "user" && isPath(users) && exactly(6) ? { who, name, role, users, code, at } : null;
}

const FORM: EntryForm<readonly McpAccepted[]> = {
  read: (v) => {
    if (!Array.isArray(v) || !v.length) return null;
    const out = v.map(readOne).filter((e) => e !== null);
    return out.length === v.length && new Set(out.map(identityOf)).size === v.length ? out : null;
  },
  write: (list) => [...list].sort(byIdentity).map(inOrder),
};

/** The entries of the whole record, by project. A ModelError when it cannot be used. */
const read = (): Record<string, readonly McpAccepted[]> => readEntries(RECORD, recordFile(RECORD), FORM);
const write = (all: Record<string, readonly McpAccepted[]>): void => writeEntries(RECORD, recordFile(RECORD), FORM, all);

/** Everything of `all` with other entries for the project `key`; it goes when it has none. */
function withEntries(all: Record<string, readonly McpAccepted[]>, key: string, entries: readonly McpAccepted[]): Record<string, readonly McpAccepted[]> {
  const { [key]: _was, ...others } = all;
  return entries.length ? { ...others, [key]: entries } : others;
}

/**
 * What has to be accepted for a project now. `role`: the accepted definition of the role that the agent acts with there, as
 * `AgentAuth.here` gives it. `usersFile`: the file that says so for a person. `code`: the project's code folder, or null when there is none.
 */
export function mcpWanted(agent: AgentIdentity, now: { role: RoleDef; usersFile: string; code: string | null }): McpWanted {
  const code = now.code === null ? null : realLoose(now.code);
  if ("reader" in agent) return { who: "reader", code };
  const role = sha256(JSON.stringify(canonicalRoles([now.role]).map(({ id, name, permissions, cannotSee }) => ({ id, name, permissions, cannotSee }))));
  if ("as" in agent) return { who: "role", name: now.role.id, role, code };
  return { who: "user", name: agent.user, role, users: realLoose(path.dirname(path.resolve(now.usersFile))), code };
}

/** Whether a person accepted exactly this for the project at `root`. "changed": they accepted this identity, and something it rests on is another now. A ModelError when the record cannot be used. */
export function mcpAccepted(root: string, wanted: McpWanted): "ok" | "none" | "changed" {
  const was = read()[realLoose(root)]?.find((e) => identityOf(e) === identityOf(wanted));
  if (!was) return "none";
  return restsOn(was) === restsOn(wanted) ? "ok" : "changed";
}

/** Record the OK of a person for the project at `root`, in place of an earlier one for the same identity. A ModelError when the record cannot be used. */
export function acceptMcp(root: string, wanted: McpWanted, now: () => Date = () => new Date()): void {
  const [all, key] = [read(), realLoose(root)];
  const others = (all[key] ?? []).filter((e) => identityOf(e) !== identityOf(wanted));
  write(withEntries(all, key, [...others, { ...wanted, at: now().toISOString() }]));
}

/** Take every OK for the project at `root` back, also when the folder is gone. How many there were. A ModelError when the record cannot be used. */
export function revokeMcp(root: string): number {
  const [all, key] = [read(), realLoose(root)];
  const n = all[key]?.length ?? 0;
  if (n) write(withEntries(all, key, []));
  return n;
}

/** The same for a folder whose project dp deletes, or where it makes a new one: what was accepted was another project. Never throws: a record that cannot be used accepts nothing either. */
export function forgetMcp(root: string): void {
  try {
    revokeMcp(root);
  } catch {
    // nothing is accepted then
  }
}

/** Every project with an OK on this computer, by its folder, and what was accepted. A ModelError when the record cannot be used. */
export const listMcp = (): { root: string; entries: readonly McpAccepted[] }[] =>
  Object.entries(read())
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([root, entries]) => ({ root, entries }));
