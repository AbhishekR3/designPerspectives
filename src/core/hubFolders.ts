/**
 * Folders of a hub a new project can start from (HUB-01), and what a folder brings with it. Reads folder names only, never a
 * file besides a model's name and dp's own files.
 */

import type { HubFoldersAnswer } from "../shared/types.js";

/**
 * The folders of `dir`, and one level deeper in a folder that holds no files of its own, sorted, at most 200. `refused`: why a
 * path cannot be a project (`folderProblem(dir, p, true)`), such a folder is left out; `listed`: the paths of the hub's projects
 * and its catalog, left out too.
 */
export function hubFolders(_dir: string, _refused: (p: string) => string | null, _listed: readonly string[]): HubFoldersAnswer {
  throw new Error("not built yet");
}

/** What `.dp/` of a folder would make dp act on: accepted roles that are not the presets, and the "not a secret" list. null: nothing. */
export function broughtSettings(_folder: string): { hash: string; roles: string[]; notSecret: string[] } | null {
  throw new Error("not built yet");
}
