/**
 * Read the model as it is in a git commit, so it can be shown or compared (Stage C2).
 *
 * Uses the `git` command line (no library, started only through gitRun.ts): `rev-parse` to find the repository and resolve
 * a ref to a commit, `for-each-ref` to list branches and tags, `ls-tree` and `cat-file` to read a commit's files. Refs are
 * checked before use, so a ref cannot become an option or a path. A commit never changes, so its model is cached by hash.
 */

import path from "node:path";
import { codeFolderNow, GitCode, MAX_BYTES, NO_CODE, noCode, type CodeAt, type CodePlace, type CodeSource } from "./codeFiles.js";
import { ATTACHMENTS_DIR, storedFileName } from "./attachments.js";
import { COMMENTS_DIR, threadsFromFiles } from "./comments.js";
import { DECISIONS_DIR, parseDecision } from "./decisions.js";
import { BUILT_IN_DOTS, type DotRule } from "./dotPaths.js";
import { emptySidecar, parseSidecar, type Sidecar } from "./designPerspectivesFile.js";
import { blobBytes, blobSizes, blobsNamed, checkPaused, GitError, gitText as git, GitTimeout, isPlainFile, lsTree } from "./gitRun.js";
import { NotFound, SIDECAR_FILE, WORKSPACE_FILE, type ModelSource } from "./project.js";
import { errors } from "./validate.js";
import { parseRolesText } from "./roles.js";
import type { RoleDef } from "../shared/permissions.js";
import { emptyWorkspace, parseWorkspace, type Workspace } from "./workspace.js";
import type { CommentThread, Decision } from "../shared/types.js";

export { GitError };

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
  } catch (e) {
    if (e instanceof GitTimeout) throw e; // not known, so not said to be missing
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

/** A commit's hash as messages show it. */
const short = (sha: string): string => sha.slice(0, 7);

/** Names with a control character (git allows them in a tree) are never files dp wrote. */
// eslint-disable-next-line no-control-regex -- control characters are exactly what this looks for
const ODD_NAME = /[\x00-\x1f\x7f]/;

/** What a person is told when a commit's files are not all here. Not which file: a person who sees a part of the project may read it. */
const notWhole = (sha: string): GitError =>
  new GitError(
    `The model folder in commit ${short(sha)} cannot be read: the repository was cloned without all its content, and dp downloads nothing. ` +
      "To see this version, clone the repository again in full from its original address.",
  );

/** What `ask` gives; when git fails, `notWhole`, or the time limit as it is. */
function fromCommit<T>(sha: string, ask: () => T): T {
  try {
    return ask();
  } catch (e) {
    throw e instanceof GitTimeout ? e : notWhole(sha);
  }
}

/** The IDs of the plain files that `modelFolderFiles` gives, by their path in the model folder, sorted. Nothing of a file is read. */
function modelFolderIds(repo: Repo, sha: string, paths: readonly string[], keep: (rel: string) => boolean): Map<string, string> {
  const entries = fromCommit(sha, () => lsTree(repo.cwd, ["--full-tree", checkRef(sha), "--", ...paths.map((p) => `${repo.prefix}${p}` || ".")]));
  const wanted: [string, string][] = [];
  for (const e of entries) {
    const rel = e.path.slice(repo.prefix.length);
    if (e.path.startsWith(repo.prefix) && isPlainFile(e) && !ODD_NAME.test(rel) && keep(rel)) wanted.push([rel, e.id]);
  }
  return new Map(wanted.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Files under the model folder in a commit, by their path in it, sorted, with their bytes as committed. `paths`: what git is
 * asked to list, relative to the model folder (a folder ends in "/" and gives what is directly in it; "" is the model folder
 * itself); `keep` picks from that. Links, sub-folders and submodules are left out. One `ls-tree`, one `cat-file`.
 *
 * A GitError when git cannot list them, or lists a file whose content it does not have (a partial clone: dp downloads
 * nothing), so a version is never shown, compared or exported with a part missing. It names no command to run there: the
 * settings of a repository dp did not make can start programs from the command line too.
 */
function modelFolderFiles(repo: Repo, sha: string, paths: readonly string[], keep: (rel: string) => boolean): Map<string, Buffer> {
  const wanted = modelFolderIds(repo, sha, paths, keep);
  const bytes = fromCommit(sha, () => blobBytes(repo.cwd, [...wanted.values()]));
  const out = new Map<string, Buffer>();
  for (const [rel, id] of wanted) {
    const data = bytes.get(id);
    if (!data) throw notWhole(sha);
    out.set(rel, data);
  }
  return out;
}

const DECISION_PATH = new RegExp(`^${DECISIONS_DIR}/\\d{4}-[^/]*\\.md$`);

/**
 * The plain files directly in a folder of the model folder in a commit (`relDir` "" for the model folder itself, else
 * e.g. "comments"), sorted by name, with their bytes as committed. Links, sub-folders, submodules and names starting with "."
 * are left out. Empty when the folder is not in that commit; a GitError when it is and cannot be read whole.
 */
export function recordFilesAt(repo: Repo, sha: string, relDir: string): { name: string; data: Buffer }[] {
  const dir = relDir ? `${relDir.replace(/\/+$/, "")}/` : "";
  const direct = (rel: string): boolean => rel.startsWith(dir) && !rel.slice(dir.length).includes("/") && !rel.slice(dir.length).startsWith(".");
  return [...modelFolderFiles(repo, sha, [dir], direct)].map(([rel, data]) => ({ name: rel.slice(dir.length), data }));
}

/** A stored file (attachments.ts) in a commit. */
export interface StoredFileAt {
  /** `<hash>.<ext>`. */
  name: string;
  /** Bytes. */
  size: number;
  /** The ID of its content in git. */
  id: string;
}

/**
 * The stored files of `hashes` in a commit, one for each hash as in the store (the first by name), sorted by name, with their sizes. A
 * hash the commit holds no plain file for is left out. Only their names and sizes are asked for; `storedBytesAt` reads them. A GitError as
 * for `recordFilesAt`.
 */
export function storedFilesAt(repo: Repo, sha: string, hashes: ReadonlySet<string>): StoredFileAt[] {
  if (!hashes.size) return [];
  const dir = `${ATTACHMENTS_DIR}/`;
  const found = new Map<string, { name: string; id: string }>();
  for (const [rel, id] of modelFolderIds(repo, sha, [dir], (rel) => hashes.has(storedFileName(rel.slice(dir.length))?.hash ?? ""))) {
    const name = rel.slice(dir.length);
    const hash = storedFileName(name)?.hash;
    if (hash && !found.has(hash)) found.set(hash, { name, id });
  }
  const files = [...found.values()];
  const sizes = fromCommit(sha, () =>
    blobSizes(
      repo.cwd,
      files.map((f) => f.id),
    ),
  );
  return files.map((f) => {
    const size = sizes.get(f.id);
    if (size === undefined) throw notWhole(sha);
    return { ...f, size };
  });
}

/** The most bytes of stored files read from git at once: well under what one command may give (gitRun.ts, 128 MB). */
const STORED_BATCH_BYTES = 48 * 1024 * 1024;

/** The bytes of these files, read in batches: use each before the next is asked for, and only a batch is in memory. A GitError as for `recordFilesAt`. */
export function* storedBytesAt(repo: Repo, sha: string, files: readonly StoredFileAt[]): Generator<{ name: string; data: Buffer }> {
  for (let at = 0; at < files.length;) {
    const batch: StoredFileAt[] = [];
    let bytes = 0;
    for (let f = files[at]; f && (!batch.length || bytes + f.size <= STORED_BATCH_BYTES); f = files[++at]) {
      batch.push(f);
      bytes += f.size;
    }
    const read = fromCommit(sha, () =>
      blobBytes(
        repo.cwd,
        batch.map((f) => f.id),
      ),
    );
    for (const { name, id } of batch) {
      const data = read.get(id);
      if (!data) throw notWhole(sha);
      yield { name, data };
    }
  }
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

/** Whether a file of the model folder holds part of the model as a version shows it: the workspace, the sidecar, a decision, or the roles. */
export const isModelFile = (rel: string): boolean => rel === WORKSPACE_FILE || rel === SIDECAR_FILE || rel === ROLES_FILE_NAME || DECISION_PATH.test(rel);

/** Those files in a commit, by their path in the model folder, with their bytes as committed. */
export const modelFilesAt = (repo: Repo, sha: string): Map<string, Buffer> => modelFolderFiles(repo, sha, ["", `${DECISIONS_DIR}/`], isModelFile);

/** A version of the model, read from its files. */
export interface ModelVersion {
  workspace: Workspace;
  sidecar: Sidecar;
  decisions: Decision[];
  /** Null: no roles file, the presets apply. Undefined: the file is not valid, and roles are left out of a comparison. */
  roles: RoleDef[] | null | undefined;
  /** False when there is no `workspace.json`: the version then has no model. */
  present: boolean;
}

/** A version whose files are not a model. The message says what is wrong with them, so it can name anything in them. */
export class UnreadableModel extends GitError {}

/** The model that these files hold (`isModelFile`, by their path in the model folder). `where` ends a message: "in commit 1234567". Throws an UnreadableModel when a file cannot be read. */
export function modelFrom(files: ReadonlyMap<string, Buffer>, where: string): ModelVersion {
  const text = (rel: string): string | null => files.get(rel)?.toString("utf-8") ?? null;
  const ws = text(WORKSPACE_FILE);
  const sc = text(SIDECAR_FILE);
  const present = ws !== null;
  let workspace: Workspace;
  let sidecar: Sidecar;
  try {
    workspace = ws === null ? emptyWorkspace("(no model in this commit)") : parseWorkspace(ws);
    sidecar = sc === null ? emptySidecar() : parseSidecar(sc);
  } catch (e) {
    throw new UnreadableModel(`The model ${where} cannot be read: ${(e as Error).message}`);
  }
  const decisions = present ? [...files].filter(([rel]) => DECISION_PATH.test(rel)).map(([rel, data]) => parseDecision(path.posix.basename(rel), data.toString("utf-8"))) : [];
  const rolesText = text(ROLES_FILE_NAME);
  let roles: RoleDef[] | null | undefined;
  try {
    roles = rolesText === null ? null : parseRolesText(rolesText, `roles.json ${where}`);
  } catch {
    roles = undefined;
  }
  return { workspace, sidecar, decisions, roles, present };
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
    const m = modelFrom(modelFilesAt(repo, sha), `in commit ${short(sha)}`);
    this.workspace = m.workspace;
    this.sidecar = m.sidecar;
    this.decisions = m.decisions;
    this.roles = m.roles;
    this.present = m.present;
    this.revision = `git:${sha}`;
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
    if (!r) checkPaused(this.modelDir); // not found, or not asked for
    if (!r) throw new GitError(`${path.basename(this.modelDir)}/ is not in a git repository (or git is not installed).`);
    return r;
  }

  at(ref: string): GitSnapshot {
    const repo = this.need();
    // The whole hash of a commit names that commit and nothing else: one that was read already needs no git.
    const sha = this.cache.has(ref) ? ref : resolveRef(repo, ref);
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
  const legacy = `${COMMENTS_DIR}.json`;
  let files: Map<string, Buffer>;
  try {
    // The old single file is asked for by its path alone (not every file at the top of the model folder).
    files = modelFolderFiles(repo, sha, [`${COMMENTS_DIR}/`, legacy], (rel) => rel === legacy || /^[^/]+\/[^/.][^/]*$/.test(rel));
  } catch {
    return null;
  }
  const single = files.get(legacy) ?? null;
  const threads = [...files].filter(([rel]) => rel !== legacy).map(([rel, data]) => ({ name: path.posix.basename(rel), data }));
  return threadsFromFiles(threads, single).threads;
}

/** The code folder as it is at a ref (the code folder may be in another repository than the model). Git is asked in the folder itself, so not while that is gone or leads to another place. */
export class GitCodes {
  private cache = new Map<string, GitCode>();
  private repo: Repo | null = null;
  private readonly place: CodePlace;

  constructor(code: CodeAt) {
    this.place = code === null || typeof code === "string" ? { codeRoot: code } : code;
  }

  /** The code folder's repository, looked for until there is one (see `GitModels.get`). */
  private get(): Repo | null {
    const { codeRoot } = this.place;
    if (codeRoot === null || codeFolderNow(this.place) !== null) return null;
    this.repo ??= findRepo(codeRoot);
    return this.repo;
  }

  /** The commit `ref` names in the code folder's repository, or null: no code folder, no repository, or no such ref there. A `GitTimeout` when git did not say in time. */
  commitOf(ref: string): string | null {
    const repo = this.get();
    if (!repo) return null;
    try {
      return resolveRef(repo, ref);
    } catch (e) {
      if (e instanceof GitTimeout) throw e;
      return null;
    }
  }

  /**
   * The code of the version `ref` of the model, for whatever shows or compares it. A code folder in another repository, where nothing has
   * that name, has no code to show for it, and says so.
   */
  of(ref: string, dots: DotRule = BUILT_IN_DOTS): CodeSource {
    try {
      return this.at(ref, dots);
    } catch (e) {
      if (e instanceof GitTimeout) throw e; // not known, so not shown as a version without code
      return noCode(
        e instanceof NotFound
          ? `The repository of the code folder has no "${ref}", so this version has no code to show.`
          : `Git cannot read the code folder at "${ref}", so this version has no code to show.`,
      );
    }
  }

  /** No code in any version, and why. A `GitTimeout` when git did not say in time whether there is a repository. */
  private none(): CodeSource {
    const { codeRoot, codeOff } = this.place;
    if (codeRoot === null) return codeOff ? noCode(codeOff) : NO_CODE;
    const off = codeFolderNow(this.place);
    if (off === null) checkPaused(codeRoot);
    return noCode(off ?? "The code folder is not in a git repository, so this version has no code to show.");
  }

  /** The code at `ref`; throws when the code folder's repository does not have it. `dots`: which dot paths it reads and lists; the sources of one commit share what git was asked (`GitCode.withDots`). */
  at(ref: string, dots: DotRule = BUILT_IN_DOTS): CodeSource {
    const repo = this.get();
    if (!repo) return this.none();
    const sha = resolveRef(repo, ref);
    let c = this.cache.get(sha);
    if (!c) {
      c = new GitCode(repo.cwd, repo.prefix, sha, `git ${ref} (${sha.slice(0, 7)})`);
      this.cache.set(sha, c);
      if (this.cache.size > 20) this.cache.delete(this.cache.keys().next().value!);
    }
    return c.withDots(dots);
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

/** The commit the working folder is on, or null: no repository, or no commit made yet. */
export function headCommit(cwd: string): string | null {
  try {
    return git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).trim() || null;
  } catch {
    return null;
  }
}

/**
 * The newest commits (at most `limit`) that touch any of `paths` (relative to `cwd`), newest first; `from`: only that commit and
 * the ones before it (default: the commit the working folder is on). Empty when `cwd` is not in a repository or the paths have
 * no history.
 */
export function logFor(cwd: string, paths: string[], limit = 20, from: string | null = null): LogEntry[] {
  return logWithParents(cwd, paths, limit, from).map(({ entry }) => entry);
}

/** The same, each with its first parent (null: it has none), for who compares each commit with the one before: `parentOf` starts git once for each. */
export function logWithParents(cwd: string, paths: string[], limit = 20, from: string | null = null): { entry: LogEntry; parent: string | null }[] {
  if (!paths.length) return [];
  let out: string;
  try {
    out = git(cwd, ["log", `-n${limit}`, "--format=%H%x1f%P%x1f%aI%x1f%an%x1f%s", ...(from === null ? [] : [checkRef(from)]), "--", ...paths]);
  } catch {
    return [];
  }
  return out
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha, parents, date, author, subject] = l.split("\x1f");
      return { entry: { sha: sha!, date: date!, author: author ?? "", subject: subject ?? "" }, parent: parents?.split(" ")[0] || null };
    });
}

/** A commit that changed one file of the model folder. */
export interface FileCommit extends Omit<LogEntry, "subject"> {
  /** Its first parent, or null. */
  parent: string | null;
}

/** The newest commits (at most `limit`) that changed the file `rel` of the model folder, newest first, from the commit `from` on back. The file under this name alone: git does not follow a rename. Throws when git fails. */
export function fileCommits(repo: Repo, rel: string, limit: number, from: string): FileCommit[] {
  return git(repo.cwd, ["log", `-n${limit}`, "--format=%H%x1f%P%x1f%aI%x1f%an", checkRef(from), "--", rel])
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha, parents, date, author] = l.split("\x1f");
      return { sha: sha!, parent: parents?.split(" ")[0] || null, date: date!, author: author ?? "" };
    });
}

/** Whether this clone holds only the newest part of its history: its oldest commits then look as if they had no parent. Throws when git fails. */
export const isShallow = (cwd: string): boolean => git(cwd, ["rev-parse", "--is-shallow-repository"]).trim() === "true";

/** The text of one file of the model folder in each of these commits, read at once: null where it is not there, undefined where it is and its content is not in this clone. A link is read as the path that it holds, never followed. Throws when git fails. */
export function fileTexts(repo: Repo, rel: string, shas: readonly string[]): (string | null | undefined)[] {
  const found = blobsNamed(
    repo.cwd,
    shas.map((sha) => `${checkRef(sha)}:./${rel}`),
  );
  return found.map((b, i) => (b ? b.toString("utf-8") : lsTree(repo.cwd, [shas[i]!, "--", rel]).length ? undefined : null));
}

/** The author date of a commit in milliseconds, or null. A `GitTimeout` when git did not say in time. */
export function commitTime(cwd: string, sha: string): number | null {
  try {
    const t = Date.parse(git(cwd, ["show", "-s", "--format=%aI", checkRef(sha)]).trim());
    return Number.isFinite(t) ? t : null;
  } catch (e) {
    if (e instanceof GitTimeout) throw e;
    return null;
  }
}

/** The parent of a commit, or null for a root commit. A `GitTimeout` when git did not say in time: not known is not "none". */
export function parentOf(cwd: string, sha: string): string | null {
  try {
    return git(cwd, ["rev-parse", "--verify", "-q", `${checkRef(sha)}^`]).trim() || null;
  } catch (e) {
    if (e instanceof GitTimeout) throw e;
    return null;
  }
}

/** Why git is not asked in the repository `cwd` is in (it took too long a short while ago), in words; null when it is. */
export function slowGit(cwd: string): string | null {
  try {
    checkPaused(cwd);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

// ---- Code files against a commit. dp compares the texts itself (changedLines.ts): `git status` and `git diff` can start the
// programs a repository's settings name (gitRun.ts). Each takes paths relative to `cwd` and asks git once for all of them.

/** The paths in groups whose text fits on one command line. */
function groups(files: readonly string[]): string[][] {
  const out: string[][] = [];
  let room = 0;
  for (const f of files) {
    if (room < f.length) {
      out.push([]);
      room = 100_000;
    }
    out.at(-1)!.push(f);
    room -= f.length + 1;
  }
  return out;
}

/**
 * The texts of code files in a commit: null for a file that is not there; no entry for one that is there and cannot be compared
 * (a link, a file over MAX_BYTES, a content that is not in this clone, or git failed).
 */
export function textsAt(cwd: string, sha: string, files: readonly string[]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  try {
    const entries = new Map(groups(files).flatMap((g) => lsTree(cwd, [checkRef(sha), "--", ...g]).map((e) => [e.path, e] as const)));
    const plain = files.flatMap((f) => {
      const e = entries.get(f);
      return e && isPlainFile(e) ? [[f, e.id] as const] : [];
    });
    const sizes = blobSizes(cwd, [...new Set(plain.map(([, id]) => id))]);
    const bytes = blobBytes(
      cwd,
      [...sizes].filter(([, size]) => size <= MAX_BYTES).map(([id]) => id),
    );
    for (const f of files) if (!entries.has(f)) out.set(f, null);
    for (const [f, id] of plain) {
      const b = bytes.get(id);
      if (b) out.set(f, b.toString("utf-8"));
    }
    return out;
  } catch {
    return new Map();
  }
}

/** Of `files`, those git tracks or would offer as new: not the ignored ones, nor those in a submodule or another repository. Empty when git fails. */
export function trackedOrNew(cwd: string, files: readonly string[]): Set<string> {
  try {
    return new Set(
      groups(files)
        .flatMap((g) => git(cwd, ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...g]).split("\0"))
        .filter(Boolean),
    );
  } catch {
    return new Set();
  }
}

/**
 * Of `files`, those git keeps in another form than the file on disk, as `.gitattributes` says: a filter (Git LFS and others),
 * `ident`, another text encoding. The text of a commit cannot be compared with the file then. All of them when git fails.
 */
export function keptInAnotherForm(cwd: string, files: readonly string[]): Set<string> {
  const out = new Set<string>();
  try {
    for (const g of groups(files)) {
      const said = git(cwd, ["check-attr", "-z", "filter", "ident", "working-tree-encoding", "--", ...g]).split("\0"); // path, attribute, value, ...
      for (let i = 0; i + 2 < said.length; i += 3) if (said[i + 2] !== "unspecified" && said[i + 2] !== "unset") out.add(said[i]!);
    }
    return out;
  } catch {
    return new Set(files);
  }
}
