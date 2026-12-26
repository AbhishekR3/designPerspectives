/**
 * Where a project's git repository is, for writing to it (DRF-07). Reading asks git alone (`findRepo` in git.ts); a commit goes
 * where the repository says, and a repository that came with a folder from somewhere else can say anything: a `.git` that leads into
 * another project's, a work tree in another place, a log that is a link to a file of the person's. So dp finds the repository
 * itself, from the real project folder upwards, asks git too, and writes only when both name the same folders and everything that
 * git would write to is really in them.
 *
 * Accepted: a repository with its own `.git` folder; a linked work tree (`git worktree add`) that its repository knows; a submodule
 * whose settings lead back here. Nothing here starts a program that the repository names.
 */

import fs from "node:fs";
import path from "node:path";
import type { CommitRefusal } from "../shared/types.js";
import { gitText, GitTimeout } from "./gitRun.js";
import { ARCH_DIR } from "./project.js";
import { entryAt, present, readPlainFile, realFolder } from "./util.js";

/** Why dp does not commit: the code for programs, the sentence for people. It never holds an absolute path. */
export interface Refused {
  code: CommitRefusal;
  reason: string;
}
export const refuse = (code: CommitRefusal, reason: string): Refused => ({ code, reason });
export const isRefused = (v: object): v is Refused => "code" in v && "reason" in v;

/** One of git's settings, as `git config --list` gives it. */
export interface GitSetting {
  /** "system", "global", "local", "worktree" or "command". */
  scope: string;
  /** The file it is in, absolute; null: it is in no file. */
  file: string | null;
  /** The section and the name in lower case, what is between them as it is written. */
  key: string;
  /** Null: the name stands alone, which means true. */
  value: string | null;
}

export interface GitPlace {
  /** The top folder of the work tree. This and every path here is a real path. */
  top: string;
  /** The project's folder. */
  project: string;
  /** The model folder as git names it: from the top folder, with "/", and one at the end. */
  prefix: string;
  /** The folder of this work tree's HEAD and index, and the one of the settings, the hooks and the history (another one for a linked work tree). */
  gitDir: string;
  common: string;
  /** The branch the work tree is on, which may have no commit yet; null: it is on none. */
  branch: string | null;
  settings: GitSetting[];
}

const NO_REPOSITORY = "This project is not in a git repository. Run git init in the project folder to start one.";
const NOT_HERE = "dp commits only to a repository whose files are all in its own folder.";

/** The settings of the repository itself, not the person's or the computer's. */
export const ofRepository = (s: GitSetting): boolean => s.scope === "local" || s.scope === "worktree";

/** The value of a setting that counts: the last one in git's order. Undefined: it is not set. `from`: only of these. */
export const settingOf = (settings: readonly GitSetting[], key: string, from: (s: GitSetting) => boolean = () => true): string | null | undefined =>
  settings.findLast((s) => s.key === key && from(s))?.value;

/** How git reads a yes or no. */
export const isTrue = (value: string | null | undefined): boolean => value === null || (value !== undefined && /^(?:true|yes|on|[1-9]\d*)$/i.test(value));

/** What a repository may say of its own form without dp stopping: it changes neither where files are nor how a commit is made. */
const KNOWN_EXTENSIONS: ReadonlySet<string> = new Set(["noop", "objectformat", "refstorage", "worktreeconfig", "partialclone", "relativeworktrees", "preciousobjects"]);

/** What git writes to, or reads its settings and hooks from, in the folder of a repository. */
const GIT_FILES = [
  "HEAD",
  "config",
  "config.worktree",
  "index",
  "packed-refs",
  "COMMIT_EDITMSG",
  "logs",
  "logs/HEAD",
  "logs/refs",
  "logs/refs/heads",
  "refs",
  "refs/heads",
  "reftable",
  "objects",
  "info",
  "hooks",
];

const real = (p: string): string | null => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
};

const isLink = (p: string): boolean => entryAt(p)?.isSymbolicLink() ?? false;

/** The path a one-line file of git's holds, from the folder `from`; null when there is no such file. */
function pathIn(file: string, from: string, label = ""): string | null {
  const text = readPlainFile(file)?.toString("utf-8");
  if (text === undefined || text.length > 8192 || !text.startsWith(label)) return null;
  const p = text.slice(label.length).replace(/[\r\n]+$/, "");
  return p ? real(path.resolve(from, p)) : null;
}

/** Git's settings as they count in the folder `top`. The ones dp's own commands bring are left out. */
function readSettings(top: string): GitSetting[] {
  const parts = gitText(top, ["config", "--list", "--show-scope", "--show-origin", "-z"]).split("\0");
  const out: GitSetting[] = [];
  for (let i = 0; i + 2 < parts.length; i += 3) {
    const [scope, origin, entry] = [parts[i]!, parts[i + 1]!, parts[i + 2]!]; // in the bounds of the loop
    if (scope === "command") continue;
    const nl = entry.indexOf("\n");
    const file = origin.startsWith("file:") ? path.resolve(top, origin.slice("file:".length)) : null;
    out.push({ scope, file: file && (real(file) ?? file), key: nl < 0 ? entry : entry.slice(0, nl), value: nl < 0 ? null : entry.slice(nl + 1) });
  }
  return out;
}

/** The first link among what git would write to for a commit on `branch`, by its name in the folder; null: there is none. */
function linkIn(dir: string, branch: string | null): string | null {
  const parts = branch === null ? [] : branch.split("/");
  const ofBranch = parts.flatMap((_, i) => ["refs/heads", "logs/refs/heads"].map((at) => `${at}/${parts.slice(0, i + 1).join("/")}`));
  for (const name of [...GIT_FILES, ...ofBranch]) if (isLink(path.join(dir, name))) return name;
  const objects = path.join(dir, "objects");
  const link = realFolder(objects) ? fs.readdirSync(objects, { withFileTypes: true }).find((e) => e.isSymbolicLink()) : undefined;
  return link ? `objects/${link.name}` : null;
}

/** The project's repository, or why dp does not write to it. */
export function gitPlace(root: string): GitPlace | Refused {
  const project = real(root);
  if (project === null) return refuse("no-repository", "The project folder is not there any more.");
  const model = path.join(project, ARCH_DIR);
  if (!realFolder(model)) return refuse("outside", `The folder ${ARCH_DIR}/ is a link, or not there, so what is in it is not part of a repository here.`);
  let top = project;
  while (!present(path.join(top, ".git"))) {
    if (top === path.dirname(top)) return refuse("no-repository", NO_REPOSITORY);
    top = path.dirname(top);
  }
  if (present(path.join(model, ".git"))) return refuse("outside", `The folder ${ARCH_DIR}/ is a git repository of its own. dp commits to the repository that holds the whole project folder.`);
  try {
    return inRepository(project, top);
  } catch (e) {
    if (e instanceof GitTimeout) return refuse("failed", e.message);
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return refuse("no-git", "Git is not installed on the computer that runs dp, or dp cannot find it.");
    const said = String((e as { stderr?: unknown }).stderr ?? "");
    if (/unknown option|usage: git/.test(said)) return refuse("no-git", "The git on the computer that runs dp is too old for a commit from dp: it needs version 2.26 or later.");
    if (said.includes("dubious ownership")) {
      return refuse("outside", "Git does not trust this repository, because another account owns its folder. Run git status in the project folder: git says there how to allow it.");
    }
    return refuse("outside", "Git cannot open this repository. Run git status in the project folder to see why.");
  }
}

function inRepository(project: string, top: string): GitPlace | Refused {
  const dotGit = path.join(top, ".git");
  const st = fs.lstatSync(dotGit);
  if (st.isSymbolicLink()) return refuse("outside", `The repository's .git is a link to a folder in another place. ${NOT_HERE}`);

  // Where the repository is, as dp reads it.
  const gitDir = st.isDirectory() ? dotGit : pathIn(dotGit, top, "gitdir: ");
  if (gitDir === null) return refuse("outside", "The file .git names a repository that is not there.");
  const linked = !st.isDirectory() && present(path.join(gitDir, "commondir"));
  const common = linked ? pathIn(path.join(gitDir, "commondir"), gitDir) : gitDir;

  // ... and as git does.
  const [toplevel, absolute, shared] = gitText(top, ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"]).split("\n");
  if (common === null || real(toplevel ?? "") !== top || real(absolute ?? "") !== gitDir || real(path.resolve(top, shared ?? "")) !== common) {
    return refuse("outside", `The repository's settings lead to files in another place. ${NOT_HERE}`);
  }

  const settings = readSettings(top);
  const own = settings.filter(ofRepository);
  const extension = own.find((s) => s.key.startsWith("extensions.") && !KNOWN_EXTENSIONS.has(s.key.slice("extensions.".length)));
  if (extension) return refuse("outside", "This repository uses a form of git that dp does not know. Commit with git.");
  // (Git itself does not read these two for a linked work tree: they are those of the repository it belongs to.)
  const worktree = settingOf(own, "core.worktree");
  if (!linked) {
    if (isTrue(settingOf(own, "core.bare"))) return refuse("outside", "This repository is set to have no files of its own (core.bare), so there is nothing to commit from.");
    if (worktree && real(path.resolve(gitDir, worktree)) !== top) return refuse("outside", `The repository's settings lead to files in another place (core.worktree). ${NOT_HERE}`);
  }
  // A .git file can name any repository on this computer. The one it names must know this folder as its own.
  if (!st.isDirectory()) {
    const back = linked ? path.dirname(gitDir) === path.join(common, "worktrees") && pathIn(path.join(gitDir, "gitdir"), gitDir) === dotGit : !!worktree;
    if (!back) return refuse("outside", "The file .git names a repository that does not know this folder as its own. Commit with git.");
  }

  const branch = branchOf(top);
  const link = linkIn(gitDir, branch) ?? (common === gitDir ? null : linkIn(common, branch));
  if (link !== null) return refuse("outside", `In the repository's .git folder, ${link} is a link, and git would write through it to another place. ${NOT_HERE}`);
  return { top, project, prefix: `${[...path.relative(top, project).split(path.sep), ARCH_DIR].filter(Boolean).join("/")}/`, gitDir, common, branch, settings };
}

/** The branch HEAD names, also one without a commit; null when it names a commit, or something that is no branch. */
function branchOf(top: string): string | null {
  try {
    const ref = gitText(top, ["symbolic-ref", "--quiet", "HEAD"]).trim();
    return ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
  } catch (e) {
    if (e instanceof GitTimeout) throw e;
    return null;
  }
}
