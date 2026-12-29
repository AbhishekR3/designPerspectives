/** Fixtures of the tests of what a coding agent changes in a draft (Wave 36): the shop with roles, an app for people and one for each agent, and every file that a change can touch. */

import fs from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { LOCK_FOLDER } from "../../src/core/modelLock.js";
import type { Project } from "../../src/core/project.js";
import { createApp } from "../../src/server/app.js";
import type { AgentIdentity } from "../../src/server/agentAuth.js";
import { PROJECT_PERMISSIONS, type ProjectPermission, type RoleDef } from "../../src/shared/permissions.js";
import type { BatchAnswer } from "../../src/shared/types.js";
import { Client, ok, writeTestUsers } from "./helpers.js";
import { shop } from "./visibleFixture.js";

const role = (id: string, permissions: readonly ProjectPermission[], ...cannotSee: string[]): RoleDef => ({
  id,
  name: `The ${id}`,
  permissions: [...permissions],
  defaultLens: "architect",
  cannotSee,
});
/** Everything, their own drafts, looking only, and everything but the vault of the shop (visibleFixture.ts). */
export const ROLES = [
  ...presetRoles(),
  role("every", PROJECT_PERMISSIONS),
  role("writer", ["open", "draft.create", "draft.edit"]),
  role("looker", ["open"]),
  role("guest", PROJECT_PERMISSIONS, "Access: Secret"),
];

/** The files of a folder that a change can touch, by their path: the model, the drafts and the copies. Not the lock, which each save takes. */
export function filesOf(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const top of ["architecture", ".dp/trash"]) {
    const at = path.join(dir, top);
    if (!fs.existsSync(at)) continue;
    for (const e of fs.readdirSync(at, { withFileTypes: true, recursive: true })) {
      const file = path.join(e.parentPath, e.name);
      out[path.relative(dir, file)] = e.isFile() ? fs.readFileSync(file, "latin1") : e.isSymbolicLink() ? `link to ${fs.readlinkSync(file)}` : "folder";
    }
  }
  return out;
}
/** The main model alone. */
export const mainOf = (dir: string): Record<string, string> => Object.fromEntries(Object.entries(filesOf(dir)).filter(([f]) => f.startsWith("architecture/") && !f.startsWith("architecture/drafts")));

export type Ops = Record<string, unknown>[];

/** The shop with the roles above, an app for people (sign-in off, or on with `users`) and one for each agent. The apps share nothing but the files. */
export function place(change?: Parameters<typeof shop>[0], users: { name: string; role: string }[] = [], roles = ROLES) {
  const project: Project = shop(change);
  const dir = project.root;
  saveRoles(dir, roles, null);
  if (users.length) writeTestUsers(dir, users);
  const person = new Client(dir);
  const agent = (who: AgentIdentity = users.length ? { user: users[0]!.name } : { as: "every" }): Client => new Client("", {}, createApp(dir, { agent: who }));
  return { dir, person, agent, folder: (id: string) => path.join(dir, "architecture", "drafts", id), copies: (id: string) => path.join(dir, ".dp", "trash", "drafts", id) };
}

/** A draft with nothing in it yet. */
export const newDraft = async (who: Client, title = "Payments"): Promise<string> => (await ok(who.post("/api/drafts", { title }))).id;
export const versionOf = async (who: Client, id: string): Promise<string> => (await ok(who.get(`/api/drafts/${id}/plan`))).version;
/** An agent (or a person) reads a draft and sends a list for it. */
export const send = async (who: Client, id: string, operations: Ops): Promise<BatchAnswer> => ok(who.at(`draft:${id}`).post("/api/edits", { operations, version: await versionOf(who, id) }));

export const change = (id: string, set: Record<string, unknown>) => ({ op: "change", id, set });
export const remove = (id: string) => ({ op: "remove", id });
export const element = (kind: string, name: string, parent?: string, more: Record<string, unknown> = {}) => ({ op: "add_element", kind, name, ...(parent ? { parent } : {}), ...more });
export const line = (from: string, to: string, description: string, more: Record<string, unknown> = {}) => ({ op: "add_relationship", from, to, description, ...more });

const CALLS = ["renameSync", "rmSync", "rmdirSync", "mkdirSync", "writeFileSync"] as const;

/** Let the n-th call that changes something in `dir` fail, once (0: none); the lock's own calls do not count. `calls` are all of them in words. `vi.restoreAllMocks` ends it. */
export function failAt(dir: string, n: number): { calls: string[] } {
  const calls: string[] = [];
  for (const name of CALLS) {
    const real = fs[name] as (...args: unknown[]) => unknown;
    vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      const at = args.filter((a) => typeof a === "string" && a.startsWith(dir)).join(" ");
      if (!at || at.includes(LOCK_FOLDER)) return real.apply(fs, args);
      calls.push(`${name} ${at.replaceAll(dir, "")}`);
      if (calls.length !== n) return real.apply(fs, args);
      throw Object.assign(new Error(`no space left: ${name}`), { code: "ENOSPC" });
    }) as never);
  }
  return { calls };
}
