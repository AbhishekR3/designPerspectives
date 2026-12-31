/**
 * What "also delete the files" may delete when a project is removed from a hub (Wave 24, HUB-05).
 *
 * The folder is exactly the one `hub.json` names for the project (resolved against the hub folder): it is never searched
 * for or guessed. What goes depends on who made it:
 *
 * - **Made by dp** (`"madeByDp": true` in `hub.json`) and its real folder strictly inside the hub's real folder: the
 *   whole folder goes. Not when `hub.json` names it, or a folder in it, as the project's code folder, and not when a git repository
 *   that is not the project's own is in it: code is never deleted that way, so the folder stays, and what goes is the same as below.
 * - **Anything else** (an adopted folder, a hand-written entry, a folder outside the hub, a code repository that holds
 *   `architecture/`): only `architecture/` and `.dp/` go, those of them that exist, and the folder itself stays. So does a
 *   `.git`, unless dp made it for this project (`"gitByDp"` in `hub.json`) and nothing but the project's model is in it
 *   (ownRepository.ts `removalHistory`). A `.gitignore` always stays.
 *
 * The plan says what becomes of the history (`history`): how many commits, and its state, which the person who deletes it sends back.
 * A whole folder whose `.git` git cannot read is not deleted, because nobody could be told what would be lost with it.
 *
 * The delete step is refused (the project can still be unlisted) when the folder is missing or not a folder, when the
 * folder itself is a link (its own name, by lstat or because its real path differs from its parent's real path plus its
 * name; links higher up, such as `/var` on macOS, are fine), when it has no `architecture/` that is a real folder, when
 * its `.dp` is a link, when the project's code folder is in one of the two, or when it is the hub folder or holds the hub folder, the
 * catalog, another listed project or the code folder of another one. A refused plan lists no paths: it deletes nothing.
 *
 * Deleting never follows a link: `fs.rmSync` looks at each entry with lstat, so a link inside the folder is removed as a
 * link and what it points to is left alone.
 *
 * No server imports here.
 */

import fs from "node:fs";
import path from "node:path";
import type { ProjectHistoryRemoval } from "../shared/types.js";
import { removalHistory } from "./ownRepository.js";
import { caseInsensitiveDisk, realLoose } from "./util.js";

/** What the delete step of a removal would take. */
export interface RemovalPlan {
  /** The project folder (absolute), exactly as `hub.json` names it. */
  folder: string;
  /** `hub.json` says dp made the folder. */
  madeByDp: boolean;
  /** The whole folder goes (made by dp and inside the hub, without code or another repository in it); otherwise only `architecture/` and `.dp/`. */
  whole: boolean;
  /** The project's code folder, when `hub.json` names this folder or one in it, which is what keeps it; null otherwise. */
  codeInside: string | null;
  /** The git repository in this folder that is not the project's own and keeps it, or where dp stopped looking for one; null otherwise. */
  repositoryInside: { folder: string; found: boolean } | null;
  /** Absolute paths that would be deleted, in a fixed order (the folder, or `architecture/`, `.dp/`, `.git`); empty when refused. */
  paths: string[];
  /** What becomes of the `.git` in the folder; null: there is none, or the plan is refused. */
  history: ProjectHistoryRemoval | null;
  /** Why the delete step is refused (a plain sentence), or null. Unlisting works either way. */
  refused: string | null;
}

/** Folders compared as written by the disk: `ci` (a disk that ignores letter case) compares ignoring case. */
const fold = (p: string, ci: boolean) => (ci ? p.toLowerCase() : p);

/** True when `child` is `parent` or inside it (both resolved). */
export function insideFolder(parent: string, child: string, ci = false): boolean {
  const rel = path.relative(fold(parent, ci), fold(child, ci));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** `p` written relative to the folder `dir`, with slashes; null when it is not in it (both resolved). */
export function nameInside(dir: string, p: string): string | null {
  const rel = path.relative(dir, p);
  return rel && insideFolder(dir, p) ? rel.split(path.sep).join("/") : null;
}

/** How many files and folders dp looks at to find a repository in a folder that would go whole. */
const LOOK_AT_MOST = 200_000;

/**
 * The first git repository below `folder` (its own `.git` does not count), or the place where dp stopped looking, as absolute paths; null:
 * there is none. A folder that holds `.git` counts, whatever that is, and so does a bare repository. No link is followed. A folder dp
 * cannot read counts as not looked through.
 */
function repositoryBelow(folder: string, most = LOOK_AT_MOST): { folder: string; found: boolean } | null {
  const todo = [folder];
  let seen = 0;
  for (let i = 0; i < todo.length; i++) {
    const dir = todo[i]!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return { folder: dir, found: false };
    }
    seen += entries.length;
    if (dir !== folder) {
      const names = new Set(entries.map((e) => e.name));
      if (names.has(".git") || ["HEAD", "objects", "refs"].every((n) => names.has(n))) return { folder: dir, found: true };
    }
    if (seen > most) return { folder: dir, found: false };
    for (const e of entries) if (e.isDirectory() && !(dir === folder && e.name === ".git")) todo.push(path.join(dir, e.name));
  }
  return null;
}

const lstat = (p: string): fs.Stats | undefined => fs.lstatSync(p, { throwIfNoEntry: false });

/**
 * The delete step for the project `entry` of the hub `hubDir`. `otherRoots`: the folders of the other listed projects
 * and of the catalog, and the code folders of the other projects (any form; compared by their real paths). `code`: the code folder that
 * `hub.json` names for this project.
 */
export function removalPlan(
  hubDir: string,
  entry: { path: string; madeByDp?: boolean; gitByDp?: string },
  otherRoots: readonly string[],
  code: string | null = null,
  lookAtMost?: number,
): RemovalPlan {
  const folder = path.resolve(hubDir, entry.path);
  const madeByDp = entry.madeByDp === true;
  const refuse = (why: string, whole = false): RemovalPlan => ({ folder, madeByDp, whole, codeInside: null, repositoryInside: null, paths: [], history: null, refused: why });

  const st = lstat(folder);
  if (!st) return refuse(`The folder ${folder} does not exist.`);
  if (st.isSymbolicLink()) return refuse(`The folder ${folder} is a link; dP does not delete through links.`);
  if (!st.isDirectory()) return refuse(`${folder} is not a folder.`);

  const ci = caseInsensitiveDisk(hubDir);
  let real: string;
  let expected: string;
  try {
    real = fs.realpathSync.native(folder);
    expected = path.join(fs.realpathSync.native(path.dirname(folder)), path.basename(folder));
  } catch (e) {
    return refuse(`The folder ${folder} cannot be read: ${(e as Error).message}`);
  }
  // Its own name leads somewhere else (a link that lstat did not see, such as a path with ".." through a link).
  if (fold(real, ci) !== fold(expected, ci)) return refuse(`The folder ${folder} leads to ${real} through a link; dP does not delete through links.`);

  const hub = realLoose(hubDir);
  if (insideFolder(real, hub, ci)) return refuse(`The folder ${folder} is or holds the hub folder.`);
  // The hub's reference notes (reference.ts `hubReferencePath`; hub.json refuses a project there, checked again here).
  // Only when it holds notes: a project listed at "reference" before this rule is removed as before.
  const refDir = path.join(hub, "reference");
  const holdsNotes = (): boolean => {
    try {
      return fs.readdirSync(refDir).some((n) => n.endsWith(".md"));
    } catch {
      return false;
    }
  };
  if (insideFolder(refDir, real, ci) && holdsNotes()) return refuse(`The folder ${folder} is in the folder "reference", which holds the hub's reference notes.`);
  const mine = madeByDp && insideFolder(hub, real, ci);
  const codeReal = code === null ? real : realLoose(code);
  const codeInside = mine && insideFolder(real, codeReal, ci) ? code : null;
  const repositoryInside = mine && codeInside === null ? repositoryBelow(folder, lookAtMost) : null;
  const whole = mine && codeInside === null && repositoryInside === null;

  // A folder that holds the catalog or another project (hub.json refuses such a layout; checked again here).
  for (const other of otherRoots) {
    if (insideFolder(real, realLoose(other), ci)) return refuse(`The folder ${folder} holds ${other}, which belongs to another project or the catalog.`, whole);
  }

  const arch = path.join(folder, "architecture");
  const a = lstat(arch);
  if (!a) return refuse(`The folder ${folder} has no architecture/ folder, so dP does not take it for a project folder.`, whole);
  if (a.isSymbolicLink()) return refuse(`${arch} is a link; dP does not delete through links.`, whole);
  if (!a.isDirectory()) return refuse(`${arch} is not a folder.`, whole);
  const dp = path.join(folder, ".dp");
  const d = lstat(dp);
  if (d?.isSymbolicLink()) return refuse(`${dp} is a link; dP does not delete through links.`, whole);

  if (code !== null && [arch, dp].some((taken) => insideFolder(realLoose(taken), codeReal, ci)))
    return refuse(`The project's code folder ${code} is in ${insideFolder(realLoose(arch), codeReal, ci) ? arch : dp}, and dP does not delete code.`);

  const history = removalHistory(folder, { whole, inHub: insideFolder(hub, real, ci), gitByDp: entry.gitByDp });
  if (history && "unknown" in history) return refuse(`dP cannot tell what would be lost with the git history in ${folder}. ${history.unknown}`, whole);
  const paths = whole ? [folder] : [arch, ...(d ? [dp] : []), ...(history?.goes ? [path.join(folder, ".git")] : [])];
  return { folder, madeByDp, whole, codeInside, repositoryInside, paths, history, refused: null };
}

/** Delete each path (a folder with all it holds; links inside are removed as links, never followed). A failure is reported, not thrown. */
export function deletePaths(paths: readonly string[]): { deleted: string[]; failed: { path: string; error: string }[] } {
  const deleted: string[] = [];
  const failed: { path: string; error: string }[] = [];
  for (const p of paths) {
    try {
      fs.rmSync(p, { recursive: true, force: false });
      deleted.push(p);
    } catch (e) {
      failed.push({ path: p, error: (e as Error).message });
    }
  }
  return { deleted, failed };
}
