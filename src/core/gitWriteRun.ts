/**
 * The one place dp starts `git` to change a repository, or to connect to another one (DRF-07). Reading one is gitRun.ts, and starts nothing the repository
 * names; a commit runs the repository's hooks, so who calls this has checked first that a person accepted them (gitPrograms.ts).
 *
 * - No shell, and always from the repository's top folder: a folder inside the work tree that looks like a repository is not used.
 * - The environment is dp's own without what git, or a hook, must not get: dp's settings (`DP_*`), names that look like a secret,
 *   and every `GIT_*` that is not on the short list below, so nothing dp was started with points git at another repository,
 *   index or setting. Nobody is asked anything: no editor, no password prompt.
 * - No connection of any kind (`GIT_ALLOW_PROTOCOL`), unless the caller names the protocols it needs.
 * - One git job at a time in a repository, and at most four on the server. A second one is refused, never queued: what the
 *   person was shown would be another state by its turn.
 * - A job over its time gets SIGTERM, with the hooks it started, so that git takes its lock files away.
 */

import { execFileSync } from "node:child_process";
import { runChild, SECRET_NAME, type ChildOutcome } from "./childRun.js";

/** The `GIT_*` variables git gets from dp's environment: who commits, where the person's own settings and git's programs are, and how to connect. */
const GIT_KEPT: ReadonlySet<string> = new Set([
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_SYSTEM",
  "GIT_CONFIG_NOSYSTEM",
  "GIT_EXEC_PATH",
  "GIT_SSH",
  "GIT_SSH_COMMAND",
  "GIT_SSL_CAINFO",
  "GIT_SSL_CAPATH",
]);

/** What git always gets. An empty GIT_ASKPASS also stops it from looking for another program that asks. */
const GIT_SET = {
  GIT_TERMINAL_PROMPT: "0",
  GIT_ASKPASS: "",
  SSH_ASKPASS_REQUIRE: "never",
  GIT_EDITOR: ":",
  GIT_NO_LAZY_FETCH: "1",
  GIT_NO_REPLACE_OBJECTS: "1",
  LC_ALL: "C",
};

/** The environment of a git command that writes. `protocols`: the ones git may connect with, as GIT_ALLOW_PROTOCOL takes them ("none" is no protocol's name). */
export function gitWriteEnv(env: NodeJS.ProcessEnv, protocols = "none"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || SECRET_NAME.test(k) || k.startsWith("DP_") || (k.startsWith("GIT_") && !GIT_KEPT.has(k))) continue;
    if (v === "" && /^GIT_(?:AUTHOR|COMMITTER)_/.test(k)) continue; // git would take it as the name; without it the settings count
    out[k] = v;
  }
  return { ...out, ...GIT_SET, GIT_ALLOW_PROTOCOL: protocols };
}

const settings = (...list: string[]): string[] => list.flatMap((s) => ["-c", s]);

/**
 * Before every command: nothing watches the folder, nothing cleans up in the background, and only a real repository counts. Recorded
 * conflict solutions (rerere) stay out of it: after a commit git writes them to the files that `.git/MERGE_RR` names, which can be any
 * file. Nor does git look into submodules for a status: that starts programs of theirs that nobody was shown (gitSubmodules.ts).
 */
const WRITE_ARGS = [
  "--no-pager",
  ...settings(
    "core.fsmonitor=false",
    "maintenance.auto=false",
    "gc.auto=0",
    "rerere.enabled=false",
    "diff.ignoreSubmodules=all",
    "status.submoduleSummary=false",
    "log.showSignature=false",
    "safe.bareRepository=explicit",
  ),
];

/** What is kept of what git and the hooks print: more than is ever shown, so that masking sees whole lines. */
const KEPT_BYTES = 64 * 1024;

export interface GitWriteCall {
  /** The repository's top folder. */
  top: string;
  args: readonly string[];
  /** Text for the command's standard input. */
  input?: string;
  timeoutMs: number;
  /**
   * Whether the repository's hooks run. Without them git also takes every path as it is written (`--literal-pathspecs`). With them it
   * must not: git hands that on to the git commands in a hook, whose own patterns ("*.env") would then match nothing. The caller marks
   * each path instead (`literalPath`).
   */
  hooks: boolean;
  /** Settings for this command alone, over all others: "name=value". */
  settings?: readonly string[];
  /** What git's own log of where HEAD was (`git reflog`) says of this command, in place of "commit". The hooks get it too, and with it the git commands in them. */
  reflog?: string;
  protocols?: string;
  /** Variables for this command alone, over all others. */
  env?: Readonly<Record<string, string>>;
  /** One more pipe to talk to it (`ChildCall.line`). */
  line?: (line: string) => string | null;
  signal?: AbortSignal;
}

/** A path as git must take it: as it is written, never as a pattern. */
export const literalPath = (p: string): string => `:(literal)${p}`;

/** Run one git command that writes, inside a `gitJob`. It is started before this returns, so what the caller checked just before still holds. */
export function runGitWrite(call: GitWriteCall): Promise<ChildOutcome> {
  return runChild({
    argv: ["git", ...WRITE_ARGS, ...settings(...(call.settings ?? [])), ...(call.hooks ? [] : ["--literal-pathspecs", ...settings("core.hooksPath=/dev/null")]), ...call.args],
    cwd: call.top,
    env: { ...gitWriteEnv(process.env, call.protocols), ...(call.reflog === undefined ? {} : { GIT_REFLOG_ACTION: call.reflog }), ...call.env },
    stdin: call.input ?? "",
    timeoutMs: call.timeoutMs,
    maxStdoutBytes: 16 * 1024 * 1024,
    stderr: { bytes: KEPT_BYTES, keep: "end" },
    ending: "gentle",
    ...(call.line ? { line: call.line } : {}),
    ...(call.signal ? { signal: call.signal } : {}),
  });
}

/**
 * The same for `git init`, which starts nothing else and ends at once: dp does nothing else until it is done, so nobody can come between
 * the checks before it and the writes after it. Throws as `execFileSync` does. No hooks.
 */
export function runGitInit(folder: string, args: readonly string[], ...own: string[]): void {
  const argv = [...WRITE_ARGS, ...settings("core.hooksPath=/dev/null", ...own), "init", ...args];
  execFileSync("git", argv, { cwd: folder, env: gitWriteEnv(process.env), stdio: ["ignore", "ignore", "pipe"], timeout: 20_000 });
}

// ------------------------------------------------------------------ one job at a time

export const GIT_JOBS_MAX = 4;

/** dp is running git there already; the message is shown as it is. */
export class GitBusy extends Error {}

/** The repositories where a job goes on, by the real path of the folder their work trees share (`GitPlace.common`). */
const jobs = new Set<string>();

/** Whether dp runs git to change this repository now. Null: there is none. */
export const gitRunsIn = (common: string | null): boolean => common !== null && jobs.has(common);

/** Why a job cannot start in this repository now, or null. */
export function gitBusy(common: string): string | null {
  if (jobs.has(common)) return "dp is already running git in this repository. Wait until that has ended, then try again.";
  if (jobs.size >= GIT_JOBS_MAX) return "dp is running git in several other repositories. Try again in a moment.";
  return null;
}

/** Do `work` as the repository's only git job. Throws a `GitBusy` when it cannot start now. */
export async function gitJob<T>(common: string, work: () => Promise<T>): Promise<T> {
  const busy = gitBusy(common);
  if (busy) throw new GitBusy(busy);
  jobs.add(common);
  try {
    return await work();
  } finally {
    jobs.delete(common);
  }
}
