/**
 * A git repository of a project's own (DRF-07): `dp init --own-history`, and "Give this project its own history" for a new project of a
 * hub. dp makes the repository and no commit: the first one is made from History, by a person who saw what goes in.
 *
 * dp makes one only where nothing is: not where there is a `.git` of any kind, and not inside another repository, which would then take the
 * project for one of its submodules and stop keeping its files. It is a plain repository: no template, no hooks, no settings besides git's
 * own, and the branches in files, the one form that dp's checks look through whole (gitPlace.ts). What was made is looked at with the same
 * check that every commit from dp asks, and is taken away again when that says no.
 *
 * `.git/dp-made` holds a random ID, which `hub.json` keeps as `gitByDp`. Removing a project with its files deletes a `.git` that dp made
 * only while both say the same (`removalHistory`), and only when nothing but the project's model is in it: history that anyone put into
 * it from elsewhere is theirs. What decides that is asked of git with nothing of dp's own environment (`thisRepositoryAlone`).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ProjectHistoryRemoval } from "../shared/types.js";
import { sha256 } from "./acceptedHere.js";
import { gitPlace, isRefused } from "./gitPlace.js";
import { forgetPrograms } from "./gitPrograms.js";
import { forgetRemote } from "./gitRemote.js";
import { gitBytes, gitText, GitTimeout, thisRepositoryAlone } from "./gitRun.js";
import { runGitInit } from "./gitWriteRun.js";
import { ModelError } from "./modelEdits.js";
import { ARCH_DIR } from "./project.js";
import { ensureGitignored } from "./users.js";
import { atomicWrite, entryAt, present, readPlainFile, realFolder, realLoose } from "./util.js";

/** The file in `.git` with the ID that says dp made the repository. Git takes no notice of it. */
const MARK = "dp-made";
const ID_RE = /^[0-9a-f]{32}$/;
/** Whether a value is such an ID (`gitByDp` in hub.json). */
export const isMadeId = (v: unknown): v is string => typeof v === "string" && ID_RE.test(v);

/** The name of the folder whose repository holds `dir`, itself included; null: none does. `dir` need not be there yet. Starts no program. */
export function repositoryName(dir: string): string | null {
  for (let at = realLoose(dir); ; at = path.dirname(at)) {
    if (present(path.join(at, ".git"))) return path.basename(at) || at;
    if (at === path.dirname(at)) return null;
  }
}

const HAS_GIT = "This folder has a .git already, so dp makes no history of its own there.";

/** Why dp cannot make a repository in `root` (which need not be there yet), or null. Changes nothing. */
export function ownRepositoryProblem(root: string): string | null {
  const real = realLoose(root);
  if (present(path.join(real, ".git"))) return HAS_GIT;
  const holder = repositoryName(real);
  if (holder !== null) return `This folder is already inside the repository "${holder}"; its history is kept there.`;
  let there = real;
  while (!realFolder(there) && there !== path.dirname(there)) there = path.dirname(there);
  try {
    gitText(there, ["--version"]);
    return null;
  } catch {
    return "Git is not installed on the computer that runs dp, or dp cannot find it, so the project cannot have its own history.";
  }
}

/** What `makeOwnRepository` made. */
export interface OwnRepository {
  /** The ID in `.git/dp-made`. */
  id: string;
  /** Take back exactly what was made: the `.git`, and what was done to `.gitignore`. What could not be taken back is thrown. */
  takeBack(): void;
}

/** What the disk calls the thing at this path (itself, not what a link leads to); null: nothing is there. */
const diskId = (p: string): string | null => {
  const s = entryAt(p);
  return s ? `${s.dev}:${s.ino}` : null;
};

/** Make a repository in `root`, which holds the model already. A ModelError says why not, and leaves nothing behind. */
export function makeOwnRepository(root: string): OwnRepository {
  const why = ownRepositoryProblem(root);
  if (why !== null) throw new ModelError(why);
  const top = fs.realpathSync.native(root);
  const [dotGit, ignore] = [path.join(top, ".git"), path.join(top, ".gitignore")];
  const ignored = readPlainFile(ignore);
  /** `git`: what the disk calls the folder that was made here. A .git that came from somebody else since is theirs. */
  const made: { git: string | null; ignore: boolean } = { git: null, ignore: false };
  const takeBack = (): void => {
    if (made.git !== null && diskId(dotGit) === made.git) fs.rmSync(dotGit, { recursive: true, force: true });
    if (!made.ignore) return;
    if (ignored === null) fs.rmSync(ignore, { force: true });
    else fs.writeFileSync(ignore, ignored);
  };
  // What somebody accepted for a repository that was here before is not accepted for this one.
  forgetPrograms(dotGit);
  forgetRemote(dotGit);
  try {
    // Git would go on in a .git that somebody made since dp looked, and it would then count as dp's: so dp makes the folder, or nothing.
    try {
      fs.mkdirSync(dotGit);
    } catch (e) {
      throw present(dotGit) ? new ModelError(HAS_GIT) : e;
    }
    made.git = diskId(dotGit);
    // Settings of the person's own can ask for another template and another form; an older git takes no notice of a name it does not know.
    runGitInit(top, ["--quiet", "--template="], "init.defaultBranch=main", "init.defaultRefFormat=files");
    const id = crypto.randomBytes(16).toString("hex");
    atomicWrite(path.join(dotGit, MARK), `${id}\n`);
    made.ignore = ["added", "created"].includes(ensureGitignored(top));
    const place = gitPlace(top);
    if (isRefused(place)) throw new ModelError(`dp made a git repository here and took it away again, because it could not commit to it. ${place.reason}`);
    if (place.top !== top) throw new ModelError("Git does not take this folder for a repository of its own, so dp made none.");
    return { id, takeBack };
  } catch (e) {
    takeBack();
    if (e instanceof ModelError) throw e;
    const said = String((e as { stderr?: unknown }).stderr ?? "").split("\n", 1)[0];
    throw new ModelError(`Git could not make a repository in this folder${said ? `: ${said}` : "."}`);
  }
}

// ------------------------------------------------------------------ removing the project

/** What of a repository dp may delete with the project: the folder of its model, and the file that `ensureGitignored` writes. `mode`: as git keeps it. */
const isOurs = (name: string, mode: string): boolean => (name === ARCH_DIR ? mode === "40000" : name === ".gitignore" && (mode === "100644" || mode === "100755"));

/** The lines that git reads from its input. */
const input = (lines: readonly string[]): { input: string } => ({ input: lines.map((l) => `${l}\n`).join("") });

/** What leads to anything in a repository, as git has it now. */
interface Leads {
  /** The commits that the current branch, a ref (a branch, a tag, the stash) or a file beside them (FETCH_HEAD, MERGE_HEAD) names. */
  commits: string[];
  /** One of them names something else: a file or a folder. */
  others: boolean;
  /** A hash of all of it; null: nothing leads to anything, so nothing was ever committed. */
  state: string | null;
}

/** The answer of a git command that ends with an error when there is none, or "". */
function askedFor(top: string, args: readonly string[]): string {
  try {
    return gitText(top, args).replace(/\n$/, "");
  } catch (e) {
    if (e instanceof GitTimeout) throw e;
    return "";
  }
}

function leadsIn(top: string): Leads {
  const dotGit = path.join(top, ".git");
  const branch = askedFor(top, ["symbolic-ref", "--quiet", "HEAD"]);
  const head = askedFor(top, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  const refs = gitText(top, ["for-each-ref", "--format=%(objectname) %(refname)"]).split("\n").filter(Boolean);
  // What was only fetched, or is being merged, has no ref. Each line of such a file starts with an ID.
  const beside = fs
    .readdirSync(dotGit)
    .filter((name) => /^[A-Z_]+_HEAD$/.test(name))
    .flatMap((name) => (readPlainFile(path.join(dotGit, name))?.toString("latin1") ?? "").split("\n"))
    .flatMap((line) => /^[0-9a-f]{40}(?:[0-9a-f]{24})?(?![^\s])/.exec(line)?.[0] ?? []);
  const named = new Set([...(head ? [head] : []), ...refs.map((line) => line.split(" ", 1)[0] ?? "")]);
  const ids = [...new Set([...named, ...beside])];
  const commits: string[] = [];
  let others = false;
  if (ids.length) {
    // "^{}": what a tag is of, however many tags lead there.
    const lines = gitText(top, ["cat-file", "--batch-check=%(objecttype) %(objectname)"], input(ids.map((id) => `${id}^{}`))).split("\n");
    for (const [i, id] of ids.entries()) {
      const [type, peeled] = (lines[i] ?? "").split(" ");
      if (type === "commit" && peeled) commits.push(peeled);
      else if (type === "tree" || type === "blob") others = true;
      else if (named.has(id)) throw new Error("something that a branch or a tag leads to is not there");
    }
  }
  const state = ids.length ? sha256(JSON.stringify([branch, head, refs, [...beside].sort()])) : null;
  return { commits: [...new Set(commits)], others, state };
}

/** What is at the top of every commit that something in the repository still leads to: `from`, and the logs of where each branch was. */
function* topsInHistory(top: string, from: readonly string[]): Generator<{ mode: string; name: string }> {
  const lines = gitText(top, ["rev-list", "--all", "--reflog", "--stdin", "--format=%T"], input(from)).split("\n");
  const trees = [...new Set(lines.filter((l) => l && !l.startsWith("commit ")))];
  if (!trees.length) return;
  // Each answer is "<id> tree <size>\n<bytes>\n". An entry of a tree is "<mode> <name>\0" and the bytes of an ID.
  const bytes = gitBytes(top, ["cat-file", "--batch"], input(trees));
  let at = 0;
  for (const tree of trees) {
    const nl = bytes.indexOf(10, at);
    const [id, type, size] = bytes.subarray(at, Math.max(at, nl)).toString("latin1").split(" ");
    const end = nl + 1 + Number(size);
    if (nl < 0 || id !== tree || type !== "tree" || !(end < bytes.length)) throw new Error("git did not answer as asked");
    for (let e = nl + 1; e < end;) {
      const [space, zero] = [bytes.indexOf(32, e), bytes.indexOf(0, e)];
      if (space < 0 || zero < space || zero >= end) throw new Error("a tree that cannot be read");
      yield { mode: bytes.subarray(e, space).toString("latin1"), name: bytes.subarray(space + 1, zero).toString("utf-8") };
      e = zero + 1 + tree.length / 2;
    }
    at = end + 1;
  }
}

/** Something in a folder of `.git`, or a folder that cannot be looked into. */
const holdsSome = (dir: string): boolean => {
  if (!present(dir)) return false;
  try {
    return fs.readdirSync(dir).length > 0;
  } catch {
    return true;
  }
};

/** Why the `.git` in `top` is not deleted with a project whose folder stays, or null. */
function whyItStays(top: string, gitByDp: string | undefined, leads: Leads): string | null {
  const dotGit = path.join(top, ".git");
  const mark = readPlainFile(path.join(dotGit, MARK))?.toString("utf-8").replace(/\n$/, "");
  if (gitByDp === undefined || mark !== gitByDp) return isMadeId(mark) ? "The hub has no record that dp made it." : "dp did not make it.";
  if (holdsSome(path.join(dotGit, "worktrees"))) return "Another folder works with it (git worktree).";
  if (holdsSome(path.join(dotGit, "modules"))) return "It holds the history of other repositories too (submodules).";
  if (["shallow", "info/grafts"].some((file) => present(path.join(dotGit, file)))) return "Only a part of its history is there, so dp cannot see all of it.";
  if (leads.others) return "It has a tag, or something like one, that leads to no commit.";
  // What is staged: "<mode> <id> <stage>\t<path>".
  const staged = gitText(top, ["ls-files", "-z", "--stage"])
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const [mode, name] = [line.split(" ", 1)[0] ?? "", line.slice(line.indexOf("\t") + 1)];
      const slash = name.indexOf("/");
      return slash < 0 ? { mode, name } : { mode: "40000", name: name.slice(0, slash) };
    });
  const all = [...topsInHistory(top, leads.commits), ...staged];
  return all.every((t) => isOurs(t.name, t.mode)) ? null : "It holds other files than the project's model, in a commit, a stash or what is staged.";
}

/** Throws when git cannot read the repository in `top`, or reads another one. */
function sureOf(top: string): void {
  const dotGit = path.join(top, ".git");
  // Git passes over a .git it cannot use, and takes the repository of a folder above.
  const [dir, common] = gitText(top, ["rev-parse", "--absolute-git-dir", "--git-common-dir"]).split("\n");
  if (realLoose(dir ?? "") !== dotGit || realLoose(path.resolve(top, common ?? "")) !== dotGit) throw new Error("another repository");
}

/**
 * What a removal with files does to the `.git` in the project folder `folder` (null: there is none), or a sentence that says why it cannot
 * be told. `whole`: the folder goes with all that is in it. Otherwise it goes only when dp made it (`gitByDp`), the folder is inside the
 * hub, and nothing in it is anyone else's.
 */
export function removalHistory(folder: string, o: { whole: boolean; inHub: boolean; gitByDp?: string }): ProjectHistoryRemoval | null | { unknown: string } {
  const dotGit = path.join(folder, ".git");
  if (!present(dotGit)) return null;
  // A file or a link leads to a repository in another place (a work tree, a submodule): that one is not deleted.
  if (!realFolder(dotGit)) return { commits: 0, notPushed: 0, goes: false, why: "It is in another folder, which stays.", state: null };
  try {
    return thisRepositoryAlone(() => {
      const top = fs.realpathSync.native(folder);
      sureOf(top);
      const leads = leadsIn(top);
      // Every commit that goes, not only those of the current branch.
      const count = (from: readonly string[]): number => (leads.commits.length ? Number(gitText(top, ["rev-list", "--count", "--stdin"], input(from))) : 0);
      // What git last heard of any remote: a push, a pull or a fetch.
      const remotes = gitText(top, ["for-each-ref", "--format=%(objecttype) %(objectname)", "refs/remotes"])
        .split("\n")
        .flatMap((line) => (line.startsWith("commit ") ? [`^${line.slice("commit ".length)}`] : []));
      const commits = count(leads.commits);
      const found = { commits, notPushed: remotes.length ? count([...leads.commits, ...new Set(remotes)]) : commits, state: leads.state };
      if (o.whole) return { ...found, goes: true };
      const why = o.inHub ? whyItStays(top, o.gitByDp, leads) : "The project's folder is outside the hub.";
      return { ...found, goes: why === null, ...(why === null ? {} : { why }) };
    });
  } catch (e) {
    const why = e instanceof GitTimeout ? e.message : "Git cannot read it.";
    return o.whole ? { unknown: why } : { commits: 0, notPushed: 0, goes: false, why, state: null };
  }
}
