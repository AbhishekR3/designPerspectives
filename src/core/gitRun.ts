/**
 * The one place dp starts `git` to read a repository (SEC-02, DRF-05).
 *
 * A repository's own settings (`.git/config`) can name programs: a file monitor, hooks, a signature checker, a filter, an
 * external diff, a remote helper. `git clone` never brings such settings along, but a folder that came as an archive can,
 * and looking at a diagram must not start them. So:
 *
 * - what a setting could start in a command dp uses is turned off here, for every command;
 * - commands that compare the working folder with a commit (`git status`, `git diff`) are not used: they run the filters and
 *   the diff programs the settings name, and no option turns all of them off. dp reads both texts and compares them itself
 *   (`changedLines.ts`);
 * - nothing is downloaded: an object a partial clone does not hold reads as missing.
 *
 * Commands run without a shell. A path is taken as it is written, never as a pattern.
 */

import { execFileSync } from "node:child_process";

/** Before the command: each turns off one program a repository's settings could start, or a special reading of a path. */
const SAFE_ARGS = ["--no-pager", "--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "log.showSignature=false"];

/** `none` is no protocol's name, so git refuses every connection, a remote helper (`ext::`) and a local one included. */
const SAFE_ENV = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };

export interface GitRunOptions {
  /** Text for the command's standard input. */
  input?: string;
  /** Most bytes of output (default 128 MB); more is a failure. */
  maxBuffer?: number;
}

/** The output of one git command as bytes. Throws when git is not installed, fails, or takes over 20 seconds. */
export function gitBytes(cwd: string, args: readonly string[], opts: GitRunOptions = {}): Buffer {
  return execFileSync("git", [...SAFE_ARGS, ...args], {
    cwd,
    env: { ...process.env, ...SAFE_ENV },
    ...(opts.input === undefined ? {} : { input: opts.input }),
    stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    maxBuffer: opts.maxBuffer ?? 128 * 1024 * 1024,
    timeout: 20_000,
  });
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

/** The sizes of files by ID, from one git process; one that is not in the repository is left out. Throws when git fails. */
export function blobSizes(cwd: string, ids: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!ids.length) return out;
  for (const line of catFile(cwd, "--batch-check", ids).toString("utf-8").split("\n")) {
    const [id, type, size] = line.split(" "); // "<id> blob <size>", or "<id> missing"
    const n = Number(size);
    if (id && type === "blob" && Number.isSafeInteger(n) && n >= 0) out.set(id, n);
  }
  return out;
}

/**
 * The contents of files by ID, from one git process; one that is not in the repository is left out. Each answer is
 * `<id> blob <size>\n<bytes>\n`, or `<id> missing\n`, in the order asked; an answer out of step with the question ends the
 * reading, and nothing after it is trusted. Throws when git fails or gives more than 128 MB.
 */
export function blobBytes(cwd: string, ids: readonly string[]): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  if (!ids.length) return out;
  const asked = [...new Set(ids)];
  const bytes = catFile(cwd, "--batch", asked);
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
