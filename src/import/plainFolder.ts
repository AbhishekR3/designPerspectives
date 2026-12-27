/**
 * The folders of `architecture/import/` that dp keeps files of its own in: BMO's hand-off (`assistant/handoffBackend.ts`) and the digests
 * (`digestStore.ts`). A repository can hold a link in the place of one that leads into another project or to any folder of this computer, so
 * each level is looked at before each use and must be a plain folder, for reading as for writing.
 */

import fs from "node:fs";
import path from "node:path";
import { ARCH_DIR } from "../core/project.js";
import { ensureImportGitignore, importDir } from "./intake.js";

/** What is thrown for a folder that is a link or a file. `folder`: its path from the project, with "/". */
export type Refused = (folder: string) => Error;

/**
 * Check each of `dirs` (from the top down): one that exists must be a real folder (not a link, not a file), else what `refused` makes of it is
 * thrown. `make`: create the missing ones (one level at a time, never through a link) and make sure `architecture/import/.gitignore` has dp's
 * lines, before anything is written in a folder. Returns the last one, or null when one does not exist (and `make` is false).
 */
function openPlainDir(root: string, dirs: readonly string[], make: boolean, refused: Refused): string | null {
  for (const d of dirs) {
    let st: fs.Stats | null = null;
    try {
      st = fs.lstatSync(d);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    if (st && (st.isSymbolicLink() || !st.isDirectory())) throw refused(path.relative(root, d).split(path.sep).join("/"));
    if (!st) {
      if (!make) return null;
      fs.mkdirSync(d);
    }
    if (make && d === importDir(root)) ensureImportGitignore(d);
  }
  return dirs.at(-1)!;
}

/**
 * `architecture/`, above every folder of dp's. One that is itself a link is the project's own choice, and dp follows it; what it leads to must
 * be a folder. Returns false when there is none (and `make` is false).
 */
function openArchitecture(root: string, make: boolean, refused: Refused): boolean {
  const dir = path.join(root, ARCH_DIR);
  if (fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return true;
  // A file, or a link to nothing: `mkdir` would only say that something is there.
  if (fs.lstatSync(dir, { throwIfNoEntry: false })) throw refused(ARCH_DIR);
  if (make) fs.mkdirSync(dir, { recursive: true });
  return make;
}

/** The folder `below` names inside `architecture/import/` of a project, or null when it is not there (and `make` is false). */
export function openImportFolder(projectDir: string, below: readonly string[], make: boolean, refused: Refused): string | null {
  const root = path.resolve(projectDir);
  if (!openArchitecture(root, make, refused)) return null;
  const dirs = [importDir(root)];
  for (const name of below) dirs.push(path.join(dirs.at(-1)!, name));
  return openPlainDir(root, dirs, make, refused);
}
