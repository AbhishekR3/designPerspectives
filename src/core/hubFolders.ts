/**
 * Folders of a hub a new project can start from (HUB-01), and what a folder brings with it. Reads folder names only, never a
 * file besides a model's name and dp's own files.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { BmoNotSecretEntry, HubFoldersAnswer } from "../shared/types.js";
import { SKIP_DIRS } from "./codeFiles.js";
import { saysOnApply } from "./commitSetting.js";
import { proposedRemote } from "./gitRemote.js";
import { ARCH_DIR, WORKSPACE_FILE } from "./project.js";
import { repositoryName } from "./ownRepository.js";
import { insideFolder } from "./projectRemoval.js";
import { ACCEPTED_FILE, diffRoles, presetRoles, serializeRoles, usedRoles } from "./roles.js";
import { isHidden, isObj, ONE_LINE_BAD, realLoose, terminalLine, withRealpathMemo } from "./util.js";

/** How many folders are listed (the rest is counted). */
export const HUB_FOLDERS_MAX = 200;
/** A model file larger than this is not read for its name. */
const MODEL_BYTES_MAX = 32 * 1024 * 1024;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** What is in a folder, by name, or null when it cannot be read. */
function entriesOf(abs: string): fs.Dirent[] | null {
  try {
    return fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name));
  } catch {
    return null;
  }
}

/** A name `POST /api/hub/projects` takes as it stands: it trims the path, and reads a backslash as a slash. */
const plainName = (name: string): boolean => name === name.trim() && !name.includes("\\") && !ONE_LINE_BAD.test(name);

/** The folders in `entries` a person may see: no links (dp removes no project through one), nothing hidden. */
const foldersIn = (entries: readonly fs.Dirent[]): string[] => entries.filter((e) => e.isDirectory() && !isHidden(e.name) && plainName(e.name)).map((e) => e.name);

/** The model file of a folder: a plain file inside the hub with links followed, or null. */
function modelFile(hubReal: string, folder: string): { file: string; size: number } | null {
  const file = realLoose(path.join(folder, ARCH_DIR, WORKSPACE_FILE));
  if (!insideFolder(hubReal, file)) return null;
  try {
    const st = fs.statSync(file);
    return st.isFile() ? { file, size: st.size } : null;
  } catch {
    return null;
  }
}

/** The name in a model file that may come from anywhere, as it may be shown: on one line and cut. "" when it has none. */
export function shownModelName(data: unknown): string {
  if (!isObj(data) || typeof data.name !== "string") return "";
  const name = terminalLine(data.name.slice(0, 2_000)).replace(/\s+/g, " ").trim();
  return name.length > 200 ? `${name.slice(0, 200)}…` : name;
}

/** The model's name; the folder's own name for a model that has none or cannot be read, which is a model all the same. */
function modelName(m: { file: string; size: number }, folderName: string): string {
  if (m.size > MODEL_BYTES_MAX) return folderName;
  try {
    return shownModelName(JSON.parse(fs.readFileSync(m.file, "utf-8"))) || folderName;
  } catch {
    return folderName;
  }
}

/**
 * The folders of `dir`, and one level deeper in a folder that holds no files of its own (a folder of repositories; one with a
 * `.git` or a model is a project itself), sorted, at most 200. `refused`: why a path cannot be a project (server/hub.ts), asked
 * before the folder is read; such a folder is left out. `listed`: the paths of the hub's projects, their code folders and its catalog,
 * left out too, and so is a folder that holds one (projects need separate folders), though not what lies beside the project in it.
 * With it, what decides whether dp can give a new project a git history of its own: a `.git` in the folder, and a repository around the hub.
 */
export function hubFolders(dir: string, refused: (p: string) => string | null, listed: readonly string[]): HubFoldersAnswer {
  return withRealpathMemo(() => {
    const hub = path.resolve(dir);
    const hubReal = realLoose(hub);
    const taken = listed.map((p) => realLoose(path.resolve(hub, p)));
    const found: { rel: string; code: boolean; git: boolean; model: ReturnType<typeof modelFile> }[] = [];
    const look = (rel: string, deeper: boolean): void => {
      const abs = path.join(hub, rel);
      const real = realLoose(abs);
      // What is listed already is not looked at again.
      if (taken.some((t) => insideFolder(t, real)) || refused(rel) !== null) return;
      const entries = entriesOf(abs);
      if (!entries) return;
      const model = modelFile(hubReal, abs);
      const git = entries.some((e) => e.name === ".git");
      if (!taken.some((t) => insideFolder(real, t))) found.push({ rel, code: entries.some((e) => !isHidden(e.name) && e.name !== ARCH_DIR), git, model });
      if (!deeper || model || git || entries.some((e) => !e.isDirectory() && !isHidden(e.name))) return;
      for (const name of foldersIn(entries)) if (name !== ARCH_DIR && !SKIP_DIRS.has(name)) look(`${rel}/${name}`, false);
    };
    for (const name of foldersIn(entriesOf(hub) ?? [])) look(name, true);
    const shown = found.slice(0, HUB_FOLDERS_MAX);
    return {
      dir: hub,
      folders: shown.map((f) => ({
        path: f.rel,
        model: f.model && modelName(f.model, f.rel.slice(f.rel.lastIndexOf("/") + 1)),
        code: f.code,
        ...(f.git ? { git: true } : {}),
      })),
      repository: repositoryName(hub),
      more: found.length - shown.length,
    };
  });
}

/** The first of `Brought.also`, when the folder says so. */
export const COMMITS_ON_APPLY = "dp would commit each time a draft is applied.";

/** What a folder brings that dp would act on; `hash` names exactly these, so a confirm accepts what was shown. */
export interface Brought {
  hash: string;
  roles: string[];
  notSecret: string[];
  /** What else dp would do by itself, or say in somebody's name, in sentences; not there for nothing. */
  also?: string[];
}

/**
 * What `.dp/` of a folder would make dp act on: accepted roles that are not the presets, the "not a secret" list, commits when a
 * draft is applied (which counts only once it was accepted here, commitSetting.ts: a yes is that), and an address proposed for the remote:
 * the page would ask to accept it as the wish of a person of this hub. null: nothing. A `.dp/` is outside git by
 * dp's own rule, but a clone, a copy or a zip can still hold one, and dp keeps no record of where the first two were accepted: a
 * repository could give every viewer of the hub every right in the project. `notSecret`: the folder's list as it would be applied (`readNotSecret`, src/assistant/notSecret.ts); core never imports from the assistant.
 */
export function broughtSettings(folder: string, notSecret: readonly BmoNotSecretEntry[]): Brought | null {
  const used = usedRoles(folder);
  const roles = used.problem
    ? [`${ACCEPTED_FILE.split(path.sep).join("/")} cannot be read, so nobody could open the project until its roles are accepted again on the server.`]
    : diffRoles(presetRoles(), used.roles).lines;
  const proposed = proposedRemote(folder);
  const also = [
    ...(saysOnApply(folder) ? [COMMITS_ON_APPLY] : []),
    ...(proposed ? [`dp would ask to accept ${proposed.address} for the remote${proposed.by === null ? "" : `, as proposed by ${terminalLine(proposed.by).trim()}`}.`] : []),
  ];
  if (!roles.length && !notSecret.length && !also.length) return null;
  // The definitions themselves too: a sentence about a new role leaves out its lens and what it cannot see.
  const hash = crypto
    .createHash("sha256")
    .update(JSON.stringify([used.problem, serializeRoles(used.roles), notSecret, ...also]))
    .digest("hex")
    .slice(0, 16);
  return { hash, roles, notSecret: notSecret.map((e) => ("pattern" in e ? e.pattern : `${e.key} (${e.path})`)), ...(also.length ? { also } : {}) };
}
