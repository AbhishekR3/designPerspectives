/**
 * Where a project's git repository is, for writing to it and pushing from it (DRF-07). Reading asks git alone (`findRepo` in git.ts); a
 * commit goes where the repository says, and a repository that came with a folder from somewhere else can say anything: a `.git` that leads into
 * another project's, a work tree in another place, a log that is a link to a file of the person's. So dp finds the repository
 * itself, from the real project folder upwards, asks git too, and writes only when both name the same folders and everything that
 * git would write to is really in them.
 *
 * Accepted: a repository with its own `.git` folder; a linked work tree (`git worktree add`) that its repository knows; a submodule
 * whose settings lead back here. Nothing here starts a program that the repository names.
 */

import fs from "node:fs";
import path from "node:path";
import type { CommitRefusal, PushRefusal } from "../shared/types.js";
import { gitText, GitTimeout, lsTree } from "./gitRun.js";
import { ARCH_DIR } from "./project.js";
import { entryAt, present, readPlainFile, realFolder } from "./util.js";

/** Why dp does not commit, or push (`Refused<PushRefusal>`): the code for programs, the sentence for people. It never holds an absolute path. */
export interface Refused<C extends string = CommitRefusal> {
  code: C;
  reason: string;
}
export const refuse = <C extends CommitRefusal | PushRefusal>(code: C, reason: string): Refused<C> => ({ code, reason });
export const isRefused = (v: object): v is Refused<CommitRefusal | PushRefusal> => "code" in v && "reason" in v;
/** Why dp does neither: what is wrong with the repository itself. */
export type EitherRefusal = CommitRefusal & PushRefusal;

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
  /** The model folder as git spells it: from the top folder, with "/", and one at the end. */
  prefix: string;
  /** The folder of this work tree's HEAD and index, and the one of the settings, the hooks and the history (another one for a linked work tree). */
  gitDir: string;
  common: string;
  /** The branch the work tree is on, which may have no commit yet; null: it is on none. */
  branch: string | null;
  settings: GitSetting[];
}

const NO_REPOSITORY = "This project is not in a git repository. Run git init in the project folder to start one.";
const NOT_HERE = "dp works only with a repository whose files are all in its own folder.";
const USE_GIT = "Use git itself for this repository.";

/** The settings of the repository itself, not the person's or the computer's. */
export const ofRepository = (s: GitSetting): boolean => s.scope === "local" || s.scope === "worktree";

/** The value of a setting that counts: the last one in git's order. Undefined: it is not set. `from`: only of these. */
export const settingOf = (settings: readonly GitSetting[], key: string, from: (s: GitSetting) => boolean = () => true): string | null | undefined =>
  settings.findLast((s) => s.key === key && from(s))?.value;

/** How git reads a yes or no. */
export const isTrue = (value: string | null | undefined): boolean => value === null || (value !== undefined && /^(?:true|yes|on|[1-9]\d*)$/i.test(value));

/**
 * What a repository may say of its own form without dp stopping: it changes neither where files are nor how a commit is made. A list:
 * only these values. (`refstorage` can also hold an address, and git then keeps the branches and their logs in that place.)
 */
const KNOWN_EXTENSIONS: ReadonlyMap<string, readonly string[] | null> = new Map([
  ["noop", null],
  ["objectformat", ["sha1", "sha256"]],
  ["refstorage", ["files", "reftable"]],
  ["worktreeconfig", null],
  ["partialclone", null],
  ["relativeworktrees", null],
  ["preciousobjects", null],
]);
const knownExtension = (s: GitSetting): boolean => {
  const values = KNOWN_EXTENSIONS.get(s.key.slice("extensions.".length));
  return values === null || (values !== undefined && s.value !== null && values.includes(s.value));
};

/** What git writes to, or reads its settings and hooks from, in the folder of a repository. */
const GIT_FILES = [
  "HEAD",
  "config",
  "config.worktree",
  "index",
  "packed-refs",
  "COMMIT_EDITMSG",
  "MERGE_RR",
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
  "rr-cache",
];
/** The folders of those in which no link may be at any depth: the logs and the branches, whatever they are called, and what `rerere` keeps. */
const GIT_FOLDERS = ["logs", "refs", "reftable", "rr-cache"];
/** The most dp looks at there. */
const LOOKED_MAX = 50_000;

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

const entriesOf = (dir: string): fs.Dirent[] => (realFolder(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []);

/** The first link among what git would write to for a commit, by its name in the folder, as a Refused; null: there is none. */
function linkIn(dir: string): Refused<EitherRefusal> | null {
  const refused = (name: string): Refused<EitherRefusal> => refuse("outside", `In the repository's .git folder, ${name} is a link, and git would write through it to another place. ${NOT_HERE}`);
  for (const name of GIT_FILES) if (isLink(path.join(dir, name))) return refused(name);
  const object = entriesOf(path.join(dir, "objects")).find((e) => e.isSymbolicLink());
  if (object) return refused(`objects/${object.name}`);
  let looked = 0;
  const open = [...GIT_FOLDERS];
  for (let at = open.pop(); at !== undefined; at = open.pop()) {
    for (const e of entriesOf(path.join(dir, at))) {
      const name = `${at}/${e.name}`;
      if (e.isSymbolicLink()) return refused(name);
      if (++looked > LOOKED_MAX)
        return refuse("too-large", `The repository's .git folder holds more than ${LOOKED_MAX.toLocaleString("en")} branches and logs, too many for dp to look through for links. ${USE_GIT}`);
      if (e.isDirectory()) open.push(name);
    }
  }
  return null;
}

/** The project's repository, or why dp does not write to it. */
export function gitPlace(root: string): GitPlace | Refused<EitherRefusal> {
  const project = real(root);
  if (project === null) return refuse("no-repository", "The project folder is not there any more.");
  const model = path.join(project, ARCH_DIR);
  if (!realFolder(model)) return refuse("outside", `The folder ${ARCH_DIR}/ is a link, or not there, so what is in it is not part of a repository here.`);
  let top = project;
  while (!present(path.join(top, ".git"))) {
    if (top === path.dirname(top)) return refuse("no-repository", NO_REPOSITORY);
    top = path.dirname(top);
  }
  if (present(path.join(model, ".git"))) return refuse("outside", `The folder ${ARCH_DIR}/ is a git repository of its own. dp works with the repository that holds the whole project folder.`);
  try {
    return inRepository(project, top);
  } catch (e) {
    if (e instanceof GitTimeout) return refuse("failed", e.message);
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return refuse("no-git", "Git is not installed on the computer that runs dp, or dp cannot find it.");
    const said = String((e as { stderr?: unknown }).stderr ?? "");
    if (/unknown option|usage: git/.test(said)) return refuse("no-git", "The git on the computer that runs dp is too old for dp: it needs version 2.26 or later.");
    if (said.includes("dubious ownership")) {
      return refuse("outside", "Git does not trust this repository, because another account owns its folder. Run git status in the project folder: git says there how to allow it.");
    }
    return refuse("outside", "Git cannot open this repository. Run git status in the project folder to see why.");
  }
}

/** Where the repository of the work tree `top` is, as dp reads it: this tree's own folder and the shared one. Null: `.git` leads nowhere. `linked`: a work tree made with `git worktree add`. */
function gitFolders(top: string): { gitDir: string; common: string | null; linked: boolean } | null {
  const dotGit = path.join(top, ".git");
  const own = realFolder(dotGit);
  const gitDir = own ? dotGit : pathIn(dotGit, top, "gitdir: ");
  if (gitDir === null) return null;
  const linked = !own && present(path.join(gitDir, "commondir"));
  return { gitDir, common: linked ? pathIn(path.join(gitDir, "commondir"), gitDir) : gitDir, linked };
}

/** The top folder of the work tree that `dir` is in, by the nearest `.git`; null: it is in none. */
function workTreeOf(dir: string): string | null {
  for (let at = real(dir); at !== null; at = at === path.dirname(at) ? null : path.dirname(at)) if (present(path.join(at, ".git"))) return at;
  return null;
}

/** The shared folder of the repository that holds `dir` (`GitPlace.common`, by which git jobs are counted), whether dp would commit there or not; null: none does. Starts no program. */
export function repositoryOf(dir: string): string | null {
  const top = workTreeOf(dir);
  return top === null ? null : (gitFolders(top)?.common ?? null);
}

function inRepository(project: string, top: string): GitPlace | Refused<EitherRefusal> {
  const dotGit = path.join(top, ".git");
  const st = fs.lstatSync(dotGit);
  if (st.isSymbolicLink()) return refuse("outside", `The repository's .git is a link to a folder in another place. ${NOT_HERE}`);

  // Where the repository is, as dp reads it.
  const found = gitFolders(top);
  if (found === null) return refuse("outside", "The file .git names a repository that is not there.");
  const { gitDir, common, linked } = found;

  // ... and as git does.
  const [toplevel, absolute, shared] = gitText(top, ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"]).split("\n");
  if (common === null || real(toplevel ?? "") !== top || real(absolute ?? "") !== gitDir || real(path.resolve(top, shared ?? "")) !== common) {
    return refuse("outside", `The repository's settings lead to files in another place. ${NOT_HERE}`);
  }

  const settings = readSettings(top);
  const own = settings.filter(ofRepository);
  if (own.some((s) => s.key.startsWith("extensions.") && !knownExtension(s))) return refuse("outside", `This repository uses a form of git that dp does not know. ${USE_GIT}`);
  // (Git itself does not read these two for a linked work tree: they are those of the repository it belongs to.)
  const worktree = settingOf(own, "core.worktree");
  if (!linked) {
    if (isTrue(settingOf(own, "core.bare"))) return refuse("outside", "This repository is set to have no files of its own (core.bare), so there is nothing to commit from.");
    if (worktree && real(path.resolve(gitDir, worktree)) !== top) return refuse("outside", `The repository's settings lead to files in another place (core.worktree). ${NOT_HERE}`);
  }
  // A .git file can name any repository on this computer. The one it names must know this folder as its own.
  if (!st.isDirectory()) {
    const back = linked ? path.dirname(gitDir) === path.join(common, "worktrees") && pathIn(path.join(gitDir, "gitdir"), gitDir) === dotGit : !!worktree;
    if (!back) return refuse("outside", `The file .git names a repository that does not know this folder as its own. ${USE_GIT}`);
  }

  const link = linkIn(gitDir) ?? (common === gitDir ? null : linkIn(common));
  if (link !== null) return link;
  const ref = symbolicRef(top);
  const branch = ref?.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
  if (branch?.includes("\uFFFD")) return refuse("outside", `The name of the branch this repository is on holds characters that dp cannot read. ${USE_GIT}`);
  if (branch !== null && ref !== namedByHead(top, gitDir, settingOf(own, "extensions.refstorage") === "reftable")) {
    return refuse("outside", "This repository is on a name that stands for another branch (a symbolic ref). Switch to the branch itself with git, then try again.");
  }
  const prefix = prefixOf(top, project);
  return typeof prefix === "string" ? { top, project, prefix, gitDir, common, branch, settings } : prefix;
}

/** What HEAD names in the end, also a branch without a commit; null when it names a commit. Only the line end of git's is taken off: a name may end in an odd space. */
function symbolicRef(top: string): string | null {
  try {
    return gitText(top, ["symbolic-ref", "--quiet", "HEAD"]).replace(/\n$/, "");
  } catch (e) {
    if (e instanceof GitTimeout) throw e;
    return null;
  }
}

/** What HEAD names itself. Git follows a name that stands for another one, and writes a log for each on the way. */
function namedByHead(top: string, gitDir: string, tables: boolean): string | null {
  // Every git that keeps its branches in tables knows this option; an older one does not.
  if (tables) return gitText(top, ["symbolic-ref", "--no-recurse", "--quiet", "HEAD"]).replace(/\n$/, "");
  // No name is as long as that, and git reads a HEAD with anything behind a NUL: the search takes far too long in a long one.
  const head = readPlainFile(path.join(gitDir, "HEAD"));
  return head === null || head.length > 4096 ? null : (/^ref:[ \t\r\n]*([^\n]*?)[ \t\r\n]*$/.exec(head.toString("utf-8"))?.[1] ?? null);
}

// ------------------------------------------------------------------ how git spells the model folder

/** Names that some disks take for the same one. */
const folded = (name: string): string => name.normalize("NFC").toLowerCase();

function sameFolder(a: string, b: string): boolean {
  const [x, y] = [entryAt(a), entryAt(b)];
  return !!x?.isDirectory() && !!y && x.dev === y.dev && x.ino === y.ino;
}

/** The names of the folders in the last commit that are in `at` ("" for the top folder, else with "/" at its end). None before the first commit. */
function foldersInHead(top: string, at: string): string[] {
  try {
    return lsTree(top, ["-d", "HEAD", ...(at ? ["--", at] : [])]).map((e) => path.posix.basename(e.path));
  } catch (e) {
    if (e instanceof GitTimeout) throw e;
    return [];
  }
}

/**
 * The model folder as git spells it. That is not always as the disk does: on macOS git composes the accents in a name, and it keeps the
 * old name of a folder of which only upper and lower case changed. With another spelling git would take every file for a new one. So:
 * git's own word for the project folder, and for each folder on the way the name in the last commit when that is the same folder.
 */
function prefixOf(top: string, project: string): string | Refused<EitherRefusal> {
  const said = `${project === top ? "" : gitText(project, ["rev-parse", "--show-prefix"]).replace(/\n$/, "")}${ARCH_DIR}/`;
  let at = "";
  let known = true;
  for (const name of said.split("/").slice(0, -1)) {
    const names: string[] = known ? foldersInHead(top, at) : [];
    const inHead: string | undefined = names.includes(name) ? name : names.find((n) => folded(n) === folded(name) && sameFolder(path.join(top, at, n), path.join(top, at, name)));
    known = inHead !== undefined;
    at += `${inHead ?? name}/`;
  }
  if (at !== said && gitText(top, ["ls-files", "-z", "--cached", "--", said])) {
    return refuse("outside", "Git has the model folder under two spellings of its name: a folder was renamed, and that is not committed yet. Commit the rename with git first.");
  }
  return at;
}

/**
 * The model folders of the project and of `others`, the folders of more projects in the same repository, as git spells them. The last commit,
 * which must be there, is asked about all of them at once; only one that it does not have under its name on the disk is looked at closer.
 */
export function modelFolders(place: GitPlace, others: readonly string[]): string[] {
  const found = others.flatMap((root) => {
    const [project, top] = [real(root), workTreeOf(root)];
    if (project === null || top === null || project === place.project) return [];
    return [{ project, top, said: path.join(path.relative(top, project), ARCH_DIR) }];
  });
  if (!found.length) return [place.prefix];
  // A name with a line break would be two questions.
  const asked = found.map(({ said }) => (said.includes("\n") ? "" : said));
  const types = gitText(place.top, ["cat-file", "--batch-check=%(objecttype)"], { input: asked.map((said) => `HEAD:${said}\n`).join("") }).split("\n");
  const spelled = found.map(({ project, top, said }, i) => {
    if (asked[i] && types[i] === "tree") return `${said}/`;
    const prefix = prefixOf(top, project);
    return typeof prefix === "string" ? prefix : `${said}/`;
  });
  return [place.prefix, ...spelled];
}
