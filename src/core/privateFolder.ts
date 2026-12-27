/**
 * A folder below a project's `.dp/` that only this account may open: the stored BMO conversations, what an apply took away, the word index.
 *
 * Each level from the project down is looked at before each use and must be a real folder: nothing is read or written through a link. From
 * the level `own` on the folders are closed to other accounts (0700), and the first of them holds a `.gitignore` with `*`, written before
 * anything else, so git leaves it alone whatever the project's own `.gitignore` says.
 */

import fs from "node:fs";
import path from "node:path";
import { ignoreAll } from "./util.js";

/** Why a folder cannot be used: something else is at `rel` ("plain"), or it could not be looked at ("read") or made ("write"). The callers say it in their own words. */
export class FolderProblem extends Error {
  constructor(
    /** The level, from the project: ".dp/index". */
    readonly rel: string,
    readonly kind: "plain" | "read" | "write",
    /** The system's code of what went wrong ("EACCES"); "" for "plain". */
    readonly code: string,
  ) {
    super(`${rel}: ${kind}${code ? ` (${code})` : ""}`);
  }
}

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? "error";

/** The folder `levels` name below `root`, or null when it is not there. `make`: make what is missing, one level at a time. Throws `FolderProblem`. */
export function privateFolder(root: string, levels: readonly string[], own: number, make: boolean): string | null {
  let dir = path.resolve(root);
  for (const [i, name] of levels.entries()) {
    dir = path.join(dir, name);
    const rel = levels.slice(0, i + 1).join("/");
    let st: fs.Stats | undefined;
    try {
      st = fs.lstatSync(dir, { throwIfNoEntry: false });
    } catch (e) {
      throw new FolderProblem(rel, "read", codeOf(e));
    }
    if (st && !st.isDirectory()) throw new FolderProblem(rel, "plain", "");
    if (!st && !make) return null;
    if (!make) continue;
    try {
      if (!st) fs.mkdirSync(dir, { mode: 0o700 });
      else if (i >= own && st.mode & 0o077) fs.chmodSync(dir, 0o700);
      if (i === own) ignoreAll(dir);
    } catch (e) {
      throw new FolderProblem(rel, "write", codeOf(e));
    }
  }
  return dir;
}
