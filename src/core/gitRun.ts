/**
 * The one place dp starts `git` to read a repository (SEC-02, DRF-05). Changing one is gitWriteRun.ts.
 *
 * A repository's own settings (`.git/config`) can name programs: a file monitor, hooks, a signature checker, a filter, an
 * external diff, a remote helper. `git clone` never brings such settings along, but a folder that came as an archive can,
 * and looking at a diagram must not start them. So:
 *
 * - what a setting could start in a command dp uses is turned off here, for every command;
 * - commands that compare the working folder with a commit (`git status`, `git diff`) are not used: they run the filters and
 *   the diff programs the settings name, and no option turns all of them off. dp reads both texts and compares them itself
 *   (`changedLines.ts`);
 * - nothing is downloaded: an object a partial clone does not hold reads as missing;
 * - a folder that is laid out like a repository inside the work tree (HEAD, objects/, refs/ as plain files, which a commit can
 *   bring) is not taken for one: git would find it first when dp runs in the model folder, with its settings.
 *
 * Commands run without a shell. A path is taken as it is written, never as a pattern.
 *
 * Replaced objects (`git replace`) read as their replacement, as in git itself: people join an old history to a new one that way. Only what
 * is worked out for a commit reads what is really there (`withoutReplacements`).
 *
 * One request can need many commands, so a repository that is too slow (or made to be) would hold the server for the sum of
 * their time limits. After a command reaches its limit, every command in that repository fails at once for a while (`GitTimeout`).
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { gitWriteEnv } from "./gitWriteRun.js";
import { realLoose } from "./util.js";

/** Before the command: each turns off one program a repository's settings could start, a special reading of a path, or a repository that only looks like one. */
const SAFE_ARGS = [
  "--no-pager",
  "--literal-pathspecs",
  ...["core.fsmonitor=false", "core.hooksPath=/dev/null", "log.showSignature=false", "safe.bareRepository=explicit"].flatMap((setting) => ["-c", setting]),
];

/** `none` is no protocol's name, so git refuses every connection, a remote helper (`ext::`) and a local one included. */
const SAFE_ENV = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };

/** "stored": every object as it is stored. "alone": that, and git looks at the repository of the folder alone. */
const reading = new AsyncLocalStorage<"stored" | "alone">();
/** Do `work` with every object read as it is stored, whatever `refs/replace/` says. Git writes a commit that way for dp (gitWriteRun.ts), so what a commit would hold must be worked out from the same. */
export const withoutReplacements = <T>(work: () => T): T => reading.run(reading.getStore() ?? "stored", work);
/**
 * The same, and nothing that dp was started with counts: no variable names another repository, index or store of objects for git, or hides
 * a part of this one. For what decides whether a repository may be deleted.
 */
export const thisRepositoryAlone = <T>(work: () => T): T => reading.run("alone", work);

/** The environment of a command. */
function readEnv(): NodeJS.ProcessEnv {
  const how = reading.getStore();
  return { ...(how === "alone" ? gitWriteEnv(process.env) : process.env), ...SAFE_ENV, ...(how ? { GIT_NO_REPLACE_OBJECTS: "1" } : {}) };
}

/** Something a person should know about reading a repository; the message is shown as it is. */
export class GitError extends Error {}

/** The time limit of one command, and how long the commands in a repository fail at once after one reached it. */
const TIME_LIMIT_MS = 20_000;
export const GIT_PAUSE_MS = 60_000;
/** The most repositories remembered. */
const PAUSED_MAX = 50;

/** A command reached its time limit, or one in the same repository did less than GIT_PAUSE_MS ago. */
export class GitTimeout extends GitError {
  constructor() {
    super(`Git took more than ${TIME_LIMIT_MS / 1000} seconds to answer in this repository, so dP does not ask it again for ${GIT_PAUSE_MS / 1000} seconds. Try again after that.`);
  }
}

/** Repositories whose commands fail at once, by root folder, and until when (`performance.now()`: a changed clock does not matter). Oldest first. */
const paused = new Map<string, number>();

/** The folder of the repository `dir` is in: the nearest one with a `.git`, else `dir` itself. */
function repoRoot(dir: string): string {
  const from = realLoose(dir);
  for (let at = from; ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, ".git"))) return at;
    if (at === path.dirname(at)) return from;
  }
}

/** Throws a `GitTimeout` while the repository `cwd` is in is paused. Nothing is asked of the disk while none is. */
export function checkPaused(cwd: string): void {
  const now = performance.now();
  for (const [root, until] of paused) if (until <= now) paused.delete(root);
  if (paused.size && paused.has(repoRoot(cwd))) throw new GitTimeout();
}

function pause(cwd: string): void {
  const root = repoRoot(cwd);
  paused.delete(root); // so it is put last
  paused.set(root, performance.now() + GIT_PAUSE_MS);
  const oldest = paused.keys().next().value;
  if (paused.size > PAUSED_MAX && oldest !== undefined) paused.delete(oldest);
}

export interface GitRunOptions {
  /** Text for the command's standard input. */
  input?: string;
  /** Most bytes of output (default 128 MB); more is a failure. */
  maxBuffer?: number;
}

/** The output of one git command as bytes. Throws when git is not installed or fails; a `GitTimeout` when it takes over 20 seconds, or one in the same repository did a short while ago. */
export function gitBytes(cwd: string, args: readonly string[], opts: GitRunOptions = {}): Buffer {
  checkPaused(cwd);
  try {
    return execFileSync("git", [...SAFE_ARGS, ...args], {
      cwd,
      env: readEnv(),
      ...(opts.input === undefined ? {} : { input: opts.input }),
      stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      maxBuffer: opts.maxBuffer ?? 128 * 1024 * 1024,
      timeout: TIME_LIMIT_MS,
    });
  } catch (e) {
    if (!(e instanceof Error && "code" in e && e.code === "ETIMEDOUT")) throw e;
    pause(cwd);
    throw new GitTimeout();
  }
}

/** The output of one git command as text (see `gitBytes`). */
export const gitText = (cwd: string, args: readonly string[], opts: GitRunOptions = {}): string => gitBytes(cwd, args, opts).toString("utf-8");

// ------------------------------------------------------------------ reading what a commit holds

/** One entry of `git ls-tree`. */
export interface TreeEntry {
  mode: string;
  type: string;
  id: string;
  /** From the folder the command ran in; from the repository root with `--full-tree`. */
  path: string;
}

/** The entries `git ls-tree -z` gives for `args`. Throws when git cannot list them. */
export function lsTree(cwd: string, args: readonly string[]): TreeEntry[] {
  const out: TreeEntry[] = [];
  for (const entry of gitText(cwd, ["ls-tree", "-z", ...args]).split("\0")) {
    // "<mode> <type> <id>\t<path>"
    const tab = entry.indexOf("\t");
    const [mode, type, id] = entry.slice(0, Math.max(0, tab)).split(" ");
    if (tab >= 0 && mode && type && id) out.push({ mode, type, id, path: entry.slice(tab + 1) });
  }
  return out;
}

/** True for a plain file: not a link (mode 120000), a folder or a submodule. */
export const isPlainFile = (e: TreeEntry): boolean => e.type === "blob" && (e.mode === "100644" || e.mode === "100755");

/** `git cat-file` with one object ID per line on its input. */
const catFile = (cwd: string, mode: "--batch" | "--batch-check", ids: readonly string[], maxBuffer?: number): Buffer =>
  gitBytes(cwd, ["cat-file", mode], { input: ids.map((id) => `${id}\n`).join(""), ...(maxBuffer === undefined ? {} : { maxBuffer }) });

/** The sizes of files by ID, from one git process; one that is not in the repository is left out. Throws when git fails, or gives more than `maxBuffer` bytes. */
export function blobSizes(cwd: string, ids: readonly string[], maxBuffer?: number): Map<string, number> {
  const out = new Map<string, number>();
  if (!ids.length) return out;
  for (const line of catFile(cwd, "--batch-check", ids, maxBuffer).toString("utf-8").split("\n")) {
    const [id, type, size] = line.split(" "); // "<id> blob <size>", or "<id> missing"
    const n = Number(size);
    if (id && type === "blob" && Number.isSafeInteger(n) && n >= 0) out.set(id, n);
  }
  return out;
}

/**
 * The contents of files by ID, from one git process; one that is not in the repository is left out. Each answer is
 * `<id> blob <size>\n<bytes>\n`, or `<id> missing\n`, in the order asked; an answer out of step with the question ends the
 * reading, and nothing after it is trusted. Throws when git fails, or gives more than `maxBuffer` bytes (default 128 MB).
 */
export function blobBytes(cwd: string, ids: readonly string[], maxBuffer?: number): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  if (!ids.length) return out;
  const asked = [...new Set(ids)];
  const bytes = catFile(cwd, "--batch", asked, maxBuffer);
  let at = 0;
  for (const id of asked) {
    const nl = bytes.indexOf(10, at);
    if (nl < 0) break;
    const [got, type, size] = bytes.subarray(at, nl).toString("utf-8").split(" ");
    at = nl + 1;
    if (got !== id) break;
    if (type === "missing") continue;
    const n = Number(size);
    if (type !== "blob" || !Number.isSafeInteger(n) || n < 0 || at + n > bytes.length) break;
    out.set(id, bytes.subarray(at, at + n));
    at += n + 1;
  }
  return out;
}

/**
 * The contents of files by a name of git's (`<commit>:./<path>`, the path from `cwd`), from one git process, in the order asked; null for
 * one that is not there, or whose content is not in this clone. A name with a line feed is not asked for: it would be more than one question.
 * Reading ends at an answer that is no such line: the rest is null. Throws when git fails, or gives more than 128 MB.
 */
export function blobsNamed(cwd: string, names: readonly string[]): (Buffer | null)[] {
  const out: (Buffer | null)[] = names.map(() => null);
  const asked = names.flatMap((name, i) => (name.includes("\n") ? [] : [{ name, i }]));
  if (!asked.length) return out;
  const bytes = catFile(
    cwd,
    "--batch",
    asked.map((a) => a.name),
  );
  let at = 0;
  for (const { i } of asked) {
    const nl = bytes.indexOf(10, at);
    if (nl < 0) break;
    const line = bytes.subarray(at, nl).toString("utf-8");
    at = nl + 1;
    if (line.endsWith(" missing")) continue;
    const found = /^[0-9a-f]+ (\w+) (\d+)$/.exec(line);
    const n = Number(found?.[2]);
    if (!found || !Number.isSafeInteger(n) || at + n > bytes.length) break;
    if (found[1] === "blob") out[i] = bytes.subarray(at, at + n);
    at += n + 1;
  }
  return out;
}
