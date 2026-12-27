/**
 * Which files git ignores (Wave 14b, COD-19): what a search for a prompt leaves out of a question that names no object. A file in the index is
 * not ignored, whatever a pattern says, as git has it.
 *
 * Each file is asked of the repository it lies in, by its real path: a submodule and a repository inside the folder have rules of their own, and
 * a link can lead into an ignored folder. A file in no repository is ignored by none.
 */

import fs from "node:fs";
import path from "node:path";
import { gitBytes } from "./gitRun.js";
import { realLoose, withRealpathMemo } from "./util.js";

/** The files of `paths` (relative to `root`) that git ignores. Throws when a repository cannot say: then nobody knows which. */
export function gitIgnored(root: string, paths: readonly string[]): ReadonlySet<string> {
  /** The repository of a folder: the nearest folder upward with a `.git`, or null. */
  const repos = new Map<string, string | null>();
  const repoOf = (dir: string): string | null => {
    let repo = repos.get(dir);
    if (repo === undefined) {
      const up = path.dirname(dir);
      repo = fs.existsSync(path.join(dir, ".git")) ? dir : up === dir ? null : repoOf(up);
      repos.set(dir, repo);
    }
    return repo;
  };
  const asked = new Map<string, Map<string, string[]>>();
  withRealpathMemo(() => {
    for (const p of paths) {
      const at = realLoose(path.join(root, p));
      const repo = repoOf(path.dirname(at));
      if (repo === null) continue;
      const inRepo = path.relative(repo, at).split(path.sep).join("/");
      const mine = asked.get(repo) ?? new Map<string, string[]>();
      asked.set(repo, mine.set(inRepo, [...(mine.get(inRepo) ?? []), p]));
    }
  });
  const out = new Set<string>();
  for (const [repo, files] of asked) for (const name of ignoredIn(repo, [...files.keys()])) for (const p of files.get(name) ?? []) out.add(p);
  return out;
}

/** This command refuses literal paths. It takes one that starts with "./" as it is written: no other sign in it means anything. */
const HERE = "./";

function ignoredIn(repo: string, files: readonly string[]): string[] {
  let said: Buffer;
  try {
    said = gitBytes(repo, ["--no-literal-pathspecs", "check-ignore", "-z", "--stdin"], { input: files.map((f) => `${HERE}${f}\0`).join("") });
  } catch (e) {
    // 1: it ignores none of them.
    if (e instanceof Error && "status" in e && e.status === 1) return [];
    throw e;
  }
  return said
    .toString("utf-8")
    .split("\0")
    .filter(Boolean)
    .map((f) => f.slice(HERE.length));
}
