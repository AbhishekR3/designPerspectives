/**
 * Which files git ignores (Wave 14b, COD-19): a search for a prompt never sends a piece of one. A file in the index is not ignored, whatever a
 * pattern says, as git has it.
 *
 * Each file is asked of the repository it lies in, by its real path: a submodule and a repository inside the folder have rules of their own, and
 * a link can lead into an ignored folder. For a repository inside the folder the one around it is asked too, whether it ignores all of that one. A
 * file in no repository is ignored by none.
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
  /** For each repository what is asked of it, by the name it has there, and the files that go with the answer. */
  const asked = new Map<string, Map<string, Set<string>>>();
  const ask = (repo: string, at: string, p: string): void => {
    const name = path.relative(repo, at).split(path.sep).join("/");
    const mine = asked.get(repo) ?? new Map<string, Set<string>>();
    asked.set(repo, mine.set(name, (mine.get(name) ?? new Set()).add(p)));
  };
  withRealpathMemo(() => {
    for (const p of paths) {
      let at = realLoose(path.join(root, p));
      let repo = repoOf(path.dirname(at));
      while (repo !== null) {
        ask(repo, at, p);
        // A repository inside the folder can lie in what the one around it ignores.
        if (!repo.startsWith(top + path.sep)) break;
        at = repo;
        repo = repoOf(path.dirname(at));
      }
    }
  });
  const out = new Set<string>();
  for (const [repo, files] of asked) for (const name of ignoredIn(repo, [...files.keys()])) for (const p of files.get(name) ?? []) out.add(p);
  return out;
}

const namesIn = (said: Buffer): string[] => said.toString("utf-8").split("\0").filter(Boolean);

/** This command refuses literal paths. One that starts with "./" is not read as an option or as a special kind of path. */
const HERE = "./";

function ignoredIn(repo: string, files: readonly string[]): string[] {
  // Which files are in the index is compared here: `check-ignore` would take a name for a pattern there, so that `[id].ts` is not ignored
  // because of an `i.ts`, and would go through the whole index for each file.
  const tracked = new Set(namesIn(gitBytes(repo, ["ls-files", "-z"])));
  // A name can have its accents apart on the disk, and joined in the pattern that is meant for it. On macOS git joins them in the index too.
  const known = (f: string): boolean => tracked.has(f) || (process.platform === "darwin" && tracked.has(f.normalize("NFC")));
  const rest = files.filter((f) => !known(f));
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
