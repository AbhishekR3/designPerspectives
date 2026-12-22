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
