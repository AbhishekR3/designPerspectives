/**
 * Read the model as it is in a git commit, so it can be shown or compared (Stage C2).
 *
 * Uses the `git` command line (no library): `rev-parse` to find the repository and resolve a
 * ref to a commit, `for-each-ref` to list branches and tags, `show <commit>:<path>` to read the
 * two model files. Commands run without a shell, and refs are checked before use, so a ref
 * cannot become an option or a path. A commit never changes, so its model is cached by hash.
 */

import path from "node:path";
import { GitCode, NO_CODE, type CodeSource } from "./codeFiles.js";
import { COMMENTS_DIR, threadsFromFiles } from "./comments.js";
import { DECISIONS_DIR, parseDecision } from "./decisions.js";
import { emptySidecar, parseSidecar, type Sidecar } from "./designPerspectivesFile.js";
import { gitBytes, gitText as git } from "./gitRun.js";
import { NotFound, SIDECAR_FILE, WORKSPACE_FILE, type ModelSource } from "./project.js";
import { errors } from "./validate.js";
import { parseRolesText } from "./roles.js";
import type { RoleDef } from "../shared/permissions.js";
import { emptyWorkspace, parseWorkspace, type Workspace } from "./workspace.js";
import type { CommentThread, Decision } from "../shared/types.js";

export class GitError extends Error {}

export interface Repo {
  /** The model folder relative to the repository root, with "/" and a trailing slash ("" at the root). */
  prefix: string;
  cwd: string;
}

/** The repository holding `modelDir`, or null (not a repository, or git is not installed). */
export function findRepo(modelDir: string): Repo | null {
  try {
    const prefix = git(modelDir, ["rev-parse", "--show-prefix"]).trim();
    return { prefix, cwd: modelDir };
  } catch {
    return null;
  }
}

/** `git config user.name` as seen from `dir`, or null (no git, no name set). */
export function gitUserName(dir: string): string | null {
  try {
    return git(dir, ["config", "--get", "user.name"]).trim().slice(0, 80) || null;
  } catch {
    return null;
  }
}

/** Reject anything that is not a plain ref name or commit hash (see git-check-ref-format). */
export function checkRef(ref: string): string {
  const r = ref.trim();
  // eslint-disable-next-line no-control-regex -- control characters are exactly what a git ref must not contain
  if (!r || r.startsWith("-") || r.length > 200 || /[\s:\\^?*[\]~]|\.\.|@\{|[\x00-\x1f\x7f]/.test(r.replace(/(\^|~\d*)+$/, ""))) {
    throw new GitError(`"${ref}" is not a valid git ref.`);
  }
  return r;
}

/** The commit hash a ref points to. */
export function resolveRef(repo: Repo, ref: string): string {
  const r = checkRef(ref);
  try {
    return git(repo.cwd, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${r}^{commit}`]).trim();
  } catch {
    throw new NotFound(`No git commit "${ref}".`);
  }
}

/** Branches and tags, most recently changed first (HEAD first). */
export function listRefs(repo: Repo, limit = 60): string[] {
  try {
    const out = git(repo.cwd, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads", "refs/tags", "refs/remotes"]);
    const refs = out
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s && !s.endsWith("/HEAD") && s !== "HEAD");
    return ["HEAD", ...refs].slice(0, limit);
  } catch {
    return [];
  }
}

/** The current branch name, or null when HEAD is detached or there is no commit yet. */
export function currentBranch(repo: Repo): string | null {
  try {
    const b = git(repo.cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]).trim();
    return b || null;
  } catch {
    return null;
  }
}

function readAt(repo: Repo, sha: string, file: string): string | null {
  try {
    return git(repo.cwd, ["show", `${sha}:${repo.prefix}${file}`]);
  } catch {
    return null; // the file is not in that commit
  }
}

/** The decision records in a commit: one `ls-tree` for the names, one `cat-file --batch` for the texts. */
function decisionsAt(repo: Repo, sha: string): Decision[] {
  let names: string[];
  try {
    names = git(repo.cwd, ["ls-tree", "-z", "--full-tree", "--name-only", sha, "--", `${repo.prefix}${DECISIONS_DIR}/`])
      .split("\0")
      .filter((n) => /\/\d{4}-[^/]*\.md$/.test(n))
      .sort();
  } catch {
    return [];
  }
  const decs: Decision[] = [];
  blobsAt(repo, sha, names).forEach((b, i) => {
    if (b) decs.push(parseDecision(path.posix.basename(names[i]!), b.toString("utf-8")));
  });
  return decs;
}

/** The contents of files in a commit (paths from the repository root), in one `cat-file --batch`; null for one
 *  that is not a file there. Empty when git fails. */
function blobsAt(repo: Repo, sha: string, all: string[]): (Buffer | null)[] {
  // One line per name on cat-file's input: a name with a line break or another control character (git allows them in a
  // tree) would ask for a second object (the index, a stash, another branch) and shift every answer after it. Such a
  // name is not asked for at all: its answer is null, as for a file that is not there.
  // eslint-disable-next-line no-control-regex -- control characters are exactly what a name on cat-file's input must not contain
  const asked = all.map((n, i) => ({ n, i })).filter(({ n }) => !/[\x00-\x1f\x7f]/.test(n));
  const res: (Buffer | null)[] = all.map(() => null);
  if (!asked.length) return all.length ? res : [];
  const got = batchBlobs(
    repo,
    sha,
    asked.map((a) => a.n),
  );
  if (!got.length) return [];
  asked.forEach((a, k) => (res[a.i] = got[k] ?? null));
  return res;
}

function batchBlobs(repo: Repo, sha: string, names: string[]): (Buffer | null)[] {
  if (!names.length) return [];
  let out: Buffer;
  try {
    out = gitBytes(repo.cwd, ["cat-file", "--batch"], { input: names.map((n) => `${sha}:${n}\n`).join("") });
  } catch {
    return [];
  }
  // Each object: "<oid> blob <size>\n<content>\n"; a missing one: "<name> missing\n".
  const blobs: (Buffer | null)[] = [];
  let at = 0;
  for (let i = 0; i < names.length; i++) {
    const nl = out.indexOf(10, at);
    if (nl < 0) break;
    const header = out.subarray(at, nl).toString("utf-8").split(" ");
    at = nl + 1;
    if (header[1] !== "blob") {
      blobs.push(null);
      continue;
    }
    const size = Number(header[2]);
    blobs.push(out.subarray(at, at + size));
    at += size + 1;
  }
  return blobs;
}

/**
 * The plain files directly in a folder of the model folder in a commit (`relDir` "" for the model folder itself, else
 * e.g. "comments"), sorted by name, with their bytes as committed. Links (mode 120000), sub-folders, submodules and
 * names starting with "." are left out. Empty when the folder is not in that commit. One `ls-tree`, one `cat-file --batch`.
 */
export function recordFilesAt(repo: Repo, sha: string, relDir: string): { name: string; data: Buffer }[] {
  return folderFilesAt(repo, sha, relDir) ?? [];
}

/** `recordFilesAt`, or null when git could not list the folder or read its files (a missing object, a time-out). */
function folderFilesAt(repo: Repo, sha: string, relDir: string): { name: string; data: Buffer }[] | null {
  const dir = relDir ? `${repo.prefix}${relDir.replace(/\/+$/, "")}/` : repo.prefix;
  let entries: string[];
  try {
    entries = git(repo.cwd, ["ls-tree", "-z", "--full-tree", checkRef(sha), "--", dir || "."]).split("\0");
  } catch {
    return null;
  }
  // "<mode> <type> <oid>\t<path>"
  const names: string[] = [];
  for (const e of entries) {
    const tab = e.indexOf("\t");
    if (tab < 0) continue;
    const [mode, type] = e.slice(0, tab).split(" ");
    const name = e.slice(tab + 1);
    if (type !== "blob" || (mode !== "100644" && mode !== "100755") || path.posix.basename(name).startsWith(".")) continue;
    if (`${path.posix.dirname(name)}/` !== (dir || "./")) continue; // only the folder's own entries
    names.push(name);
  }
  names.sort();
  const blobs = blobsAt(repo, sha, names);
  if (names.length && !blobs.length) return null; // cat-file failed: none could be read
  const out: { name: string; data: Buffer }[] = [];
  names.forEach((n, i) => {
    const b = blobs[i];
    if (b) out.push({ name: path.posix.basename(n), data: b });
  });
  return out;
}

/** The committer date of a commit as YYYY-MM-DD (the committer's own time zone), or null. */
export function commitDay(repo: Repo, sha: string): string | null {
  try {
    const d = git(repo.cwd, ["show", "-s", "--format=%cs", checkRef(sha)]).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  } catch {
    return null;
  }
}

/** The model in one commit (read-only). A commit without the model shows an empty model. */
export class GitSnapshot implements ModelSource {
  readonly readOnly = true;
  readonly workspace: Workspace;
  readonly sidecar: Sidecar;
  readonly decisions: Decision[];
  /** `architecture/roles.json` at this commit (null: none, the presets apply). Undefined when the file there is not
   *  valid: History and `dp diff` then leave roles out of the comparison. Never used to decide who may do what. */
  readonly roles: RoleDef[] | null | undefined;
  readonly loadErrors: string[];
  /** False when the commit has no model files (everything then shows as added). */
  readonly present: boolean;
  /** Commits never change. */
  readonly revision: string;

  constructor(
    repo: Repo,
    readonly sha: string,
  ) {
    const ws = readAt(repo, sha, WORKSPACE_FILE);
    const sc = readAt(repo, sha, SIDECAR_FILE);
    this.present = ws !== null;
    this.revision = `git:${sha}`;
    try {
      this.workspace = ws === null ? emptyWorkspace("(no model in this commit)") : parseWorkspace(ws);
      this.sidecar = sc === null ? emptySidecar() : parseSidecar(sc);
    } catch (e) {
      throw new GitError(`The model in commit ${sha.slice(0, 7)} cannot be read: ${(e as Error).message}`);
    }
    this.decisions = this.present ? decisionsAt(repo, sha) : [];
    const roles = readAt(repo, sha, ROLES_FILE_NAME);
    try {
      this.roles = roles === null ? null : parseRolesText(roles, `roles.json in commit ${sha.slice(0, 7)}`);
    } catch {
      this.roles = undefined;
    }
    this.loadErrors = errors(this.workspace, this.sidecar, this.decisions);
  }

  reloadIfChanged(): boolean {
    return false;
  }
}

/** The role file's name inside the model folder (src/core/roles.ts `ROLES_FILE`, relative to `architecture/`). */
const ROLES_FILE_NAME = "roles.json";

/** Snapshots by commit hash (commits never change). */
export class GitModels {
  private cache = new Map<string, GitSnapshot>();
  private repo: Repo | null = null;

  constructor(readonly modelDir: string) {}

  /** The repository. Found once; while there is none, looked for again on each call (so
   *  `git init` after starting the server works). */
  get(): Repo | null {
    if (!this.repo) this.repo = findRepo(this.modelDir);
    return this.repo;
  }

  need(): Repo {
    const r = this.get();
    if (!r) throw new GitError(`${path.basename(this.modelDir)}/ is not in a git repository (or git is not installed).`);
    return r;
  }

  at(ref: string): GitSnapshot {
    const repo = this.need();
    const sha = resolveRef(repo, ref);
    let s = this.cache.get(sha);
    if (!s) {
      s = new GitSnapshot(repo, sha);
      this.cache.set(sha, s);
      if (this.cache.size > 20) this.cache.delete(this.cache.keys().next().value!);
    }
    return s;
  }

  /**
   * The comment threads in the model folder at a ref (thread files, or an earlier dp's `comments.json` when there are none).
   * Files dp cannot read are left out; null when git could not read the folder at all (a missing object, a time-out).
   */
  commentsAt(ref: string): CommentThread[] | null {
    const repo = this.need();
    const sha = resolveRef(repo, ref);
    return commentsAtSha(repo, sha);
  }
}

/** The comment threads in the model folder of a commit; files dp cannot read are left out; null when git could not read the folder. */
export function commentsAtSha(repo: Repo, sha: string): CommentThread[] | null {
  const files = folderFilesAt(repo, sha, COMMENTS_DIR);
  if (files === null) return null;
  // The old single file is asked for by its path alone (not every file at the top of the model folder).
  const legacy = readAt(repo, checkRef(sha), `${COMMENTS_DIR}.json`);
  return threadsFromFiles(files, legacy === null ? null : Buffer.from(legacy, "utf-8")).threads;
}

/** The code folder as it is at a ref (the code folder may be in another repository than the model). */
export class GitCodes {
  private cache = new Map<string, GitCode>();
  private repo: Repo | null = null;

  constructor(readonly codeRoot: string | null) {}

  /** The code folder's repository, looked for until there is one (see `GitModels.get`). */
  private get(): Repo | null {
    if (!this.repo && this.codeRoot !== null) this.repo = findRepo(this.codeRoot);
    return this.repo;
  }

  /** The commit `ref` names in the code folder's repository, or null: no code folder, no repository, or no such ref there. */
  commitOf(ref: string): string | null {
    const repo = this.get();
    if (!repo) return null;
    try {
      return resolveRef(repo, ref);
    } catch {
      return null;
    }
  }

  at(ref: string): CodeSource {
    const repo = this.get();
    if (!repo) return NO_CODE;
    const sha = resolveRef(repo, ref);
    let c = this.cache.get(sha);
    if (!c) {
      c = new GitCode(repo.cwd, repo.prefix, sha, `git ${ref} (${sha.slice(0, 7)})`);
      this.cache.set(sha, c);
      if (this.cache.size > 20) this.cache.delete(this.cache.keys().next().value!);
    }
    return c;
  }
}

// --------------------------------------------------------------------------- history (backtracking)

/** One commit, as backtracking shows it. */
export interface LogEntry {
  sha: string;
  /** Author date, ISO 8601. */
  date: string;
  author: string;
  subject: string;
}

/**
 * The newest commits (at most `limit`) that touch any of `paths` (relative to `cwd`), newest first.
 * Empty when `cwd` is not in a repository or the paths have no history.
 */
export function logFor(cwd: string, paths: string[], limit = 20): LogEntry[] {
  if (!paths.length) return [];
  let out: string;
  try {
    out = git(cwd, ["log", `-n${limit}`, "--format=%H%x1f%aI%x1f%an%x1f%s", "--", ...paths]);
  } catch {
    return [];
  }
  return out
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha, date, author, subject] = l.split("\x1f");
      return { sha: sha!, date: date!, author: author ?? "", subject: subject ?? "" };
    });
}

/** True when the file differs from the last commit (changed, added or not yet committed). */
export function uncommitted(cwd: string, file: string): boolean {
  try {
    return git(cwd, ["status", "--porcelain", "--", file]).trim() !== "";
  } catch {
    return false;
  }
}

/**
 * Lines of the file as it is now (1-based) that differ from the file at `base`; "all" when `base`
 * is null (the file is new since then). Deleted lines mark the line where they were.
 */
export function changedLinesSince(cwd: string, base: string | null, file: string): number[] | "all" {
  if (base === null) return "all";
  let out: string;
  try {
    out = git(cwd, ["diff", "-U0", "--no-color", base, "--", file]);
  } catch {
    return [];
  }
  const lines: number[] = [];
  for (const m of out.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    if (count === 0) lines.push(Math.max(1, start));
    for (let i = 0; i < count; i++) lines.push(start + i);
  }
  return lines;
}

/** The parent of a commit, or null for a root commit. */
export function parentOf(cwd: string, sha: string): string | null {
  try {
    return git(cwd, ["rev-parse", "--verify", "-q", `${checkRef(sha)}^`]).trim() || null;
  } catch {
    return null;
  }
}
