/**
 * Which files git ignores (Wave 14b, COD-19): a search for a prompt never sends a piece of one. A file in the index is not ignored, whatever a
 * pattern says, as git has it.
 *
 * Each file is asked of the repository it lies in, by its real path: a submodule and a repository inside the folder have rules of their own, and
 * a link can lead into an ignored folder. For a repository inside the folder the one around it is asked too, unless it is a submodule of that one:
 * its folder is tracked then. A file in no repository is ignored by none.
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
  const top = realLoose(root);
  /** For each repository the files that are asked of it. */
  const asked = new Map<string, Map<string, Asked>>();
  const ask = (repo: string, at: string, inner: string | null, p: string): void => {
    const nameOf = (full: string): string => path.relative(repo, full).split(path.sep).join("/");
    const mine = asked.get(repo) ?? new Map<string, Asked>();
    asked.set(repo, mine);
    const name = nameOf(at);
    const had = mine.get(name);
    if (had) had.paths.push(p);
    else mine.set(name, { inner: inner === null ? null : nameOf(inner), paths: [p] });
  };
  withRealpathMemo(() => {
    for (const p of paths) {
      const at = realLoose(path.join(root, p));
      let inner: string | null = null;
      for (let repo = repoOf(path.dirname(at)); repo !== null; repo = repoOf(path.dirname(repo))) {
        ask(repo, at, inner, p);
        // A repository inside the folder can lie in what the one around it ignores.
        if (!repo.startsWith(top + path.sep)) break;
        inner = repo;
      }
    }
  });
  const out = new Set<string>();
  for (const [repo, files] of asked) for (const name of ignoredIn(repo, files)) for (const p of files.get(name)?.paths ?? []) out.add(p);
  return out;
}

/** A file by its name in a repository. */
interface Asked {
  /** The folder of the repository inside this one that it lies in. */
  inner: string | null;
  /** The names it was given to dp by. */
  paths: string[];
}

const namesIn = (said: Buffer): string[] => said.toString("utf-8").split("\0").filter(Boolean);

/** This command refuses literal paths. One that starts with "./" is not read as an option or as a special kind of path. */
const HERE = "./";

function ignoredIn(repo: string, files: ReadonlyMap<string, Asked>): string[] {
  // Which files are in the index is compared here: `check-ignore` would take a name for a pattern there, so that `[id].ts` is not ignored
  // because of an `i.ts`, and would go through the whole index for each file.
  const tracked = new Set(namesIn(gitBytes(repo, ["ls-files", "-z"])));
  // A name can have its accents apart on the disk, and joined in the pattern that is meant for it. On macOS git joins them in the index too.
  const known = (f: string): boolean => tracked.has(f) || (process.platform === "darwin" && tracked.has(f.normalize("NFC")));
  const rest = [...files].flatMap(([f, { inner }]) => (known(f) || (inner !== null && known(inner)) ? [] : [f]));
  if (!rest.length) return [];
  const asked = new Set(rest.flatMap((f) => [f, f.normalize("NFC")]));
  let said: Buffer;
  try {
    said = gitBytes(repo, ["--no-literal-pathspecs", "check-ignore", "--no-index", "-z", "--stdin"], { input: [...asked].map((f) => `${HERE}${f}\0`).join("") });
  } catch (e) {
    // 1: it ignores none of them.
    if (e instanceof Error && "status" in e && e.status === 1) return [];
    throw e;
  }
  const ignored = new Set(namesIn(said).map((f) => f.slice(HERE.length)));
  return rest.filter((f) => ignored.has(f) || ignored.has(f.normalize("NFC")));
}
