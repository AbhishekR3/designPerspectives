/**
 * The command backend (Wave 25b, COD-08): dp runs the person's own agent program (a command-line agent they already use)
 * and gives it BMO's prompt. Security-sensitive: dp starts a program on the machine it runs on. The rules:
 *
 * - The program and its arguments are the configured list in the BMO settings (`command.argv`, changed with the hub
 *   permission `bmo.settings`, kept in `.dp/bmo.json` outside git) and nothing else: no model, code or request text is
 *   ever added to it. It is started with `shell: false`, so `;`, `$(...)`, `*` and quotes are plain characters.
 * - It runs only when it was accepted on this machine for the folder holding `.dp/bmo.json` (commandAccept.ts): a command a
 *   cloned or copied folder brought along never starts, here or in the Test, whatever the caller checked before.
 * - Its environment is `cleanEnv(process.env)`: an allow-list (COMMAND_ENV_KEYS) with any name that looks like a secret
 *   dropped again (SECRET_NAME), so `DP_SECRET_KEY`, provider keys and tokens never reach it.
 * - It runs in the project's BMO handoff folder (`architecture/import/handoff/bmo/`, `openBmoHandoffDir`), a fixed path
 *   under the project: the prompt's files (`prompt.md`, `schema.json`, `handoff.json`) are written there first, exactly as
 *   the handoff writes them, so an agent that can write files may write `result.json` next to them.
 * - The prompt goes in on standard input: the text of `prompt.md` (`handoffPrompt`), built from the system and user text
 *   whose hash the person confirmed in the preview. The run is refused (`refused`) when the request is not that prompt.
 * - Standard output is capped at MAX_ANSWER_BYTES (over it the process group is killed and the run fails `too-large`),
 *   standard error at 64 KiB, kept only for the first line of a failure, masked (`redactText`) and cut to 200 characters:
 *   it goes apart from the error message (`BmoError.programSaid`), the CLI prints it and an HTTP answer never carries it.
 *   A run past the timeout is killed (the whole process group: the program is started in its own group, and what it
 *   leaves running there is killed when it ends). The run ends when the program exits, even when a helper it left holds
 *   its pipes open. dp kills every live command group when it exits or gets SIGINT, SIGTERM or SIGHUP (the program's own
 *   group never gets the terminal's Ctrl+C), and when the request is aborted.
 * - One command run (or Test) at a time per project (`withCommandLock`): runs share the handoff folder.
 * - A prompt about an observed call (Wave 29) is taken out of the folder, with its answer, before the lock is given back, whatever became of
 *   the run (`CommandPrompt.call`).
 * - The answer: `result.json` when the program wrote one in the folder (the folder's own was removed before it started), else
 *   standard output, read like a pasted reply (`checkPaste`: one JSON answer, fenced or not). The task's validator and the
 *   citation check then run as for every other backend.
 *
 * Nothing here logs or returns the environment. `runCommand` is shared with the route's Test (`testCommand`). How a program is
 * started, limited and ended is core/childRun.ts, which dp's git commands use too.
 */

import fs from "node:fs";
import path from "node:path";
import { runChild, SECRET_NAME, type SpawnFn } from "../core/childRun.js";
import { logError } from "../core/logContext.js";
import type { BmoSettings } from "./settings.js";
import { effectiveCommand } from "./settings.js";
import { isCommandAccepted, NOT_ACCEPTED } from "./commandAccept.js";
import { BmoError, promptHash, type Backend } from "./backend.js";
import { emptyBmoHandoff, handoffPrompt, openBmoHandoffDir, readHandoffResultAt, writeBmoHandoff } from "./handoffBackend.js";
import { checkPaste, pasteExpectedOf } from "./pasteCheck.js";
import { BMO_HANDOFF_FOLDER } from "./prompts.js";
import { redactText } from "./redact.js";
import { MAX_ANSWER_BYTES, type Preview, type Task } from "./tasks.js";

/** The environment variables a command may get, when the server has them; nothing else is passed. */
export const COMMAND_ENV_KEYS = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TERM"] as const;
/** A name that looks like it holds a secret (SECRET_NAME) is never passed, even when it is on the allow-list. */
export { SECRET_NAME, type SpawnFn };
/** Never passed, whatever the lists above say. */
const NEVER_PASSED: ReadonlySet<string> = new Set(["DP_SECRET_KEY"]);
/** What is kept of standard error (only its first line is ever shown, masked). */
export const MAX_STDERR_BYTES = 64 * 1024;

/**
 * Claude Code replaces `@/some/file` in a prompt with that file, also when it may use no tool. A prompt holds code from repositories, so a planted name
 * would bring a private file into it. This switch of Claude Code ends that; another program does not know the name (COD-20).
 */
export const NO_FILE_MENTIONS: Readonly<Record<string, string>> = { CLAUDE_CODE_DISABLE_ATTACHMENTS: "1" };

/** The environment a command gets: the allow-list, without any name that looks like a secret and never `DP_SECRET_KEY`. */
export function cleanEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of COMMAND_ENV_KEYS) {
    const v = env[k];
    if (typeof v !== "string" || SECRET_NAME.test(k) || NEVER_PASSED.has(k)) continue;
    out[k] = v;
  }
  return out;
}

/** What the server (or a test) may change about running commands: never the command itself. */
export interface CommandOptions {
  spawn?: SpawnFn;
  /** Overrides the settings' timeout (tests: under the settings' 5-second minimum). */
  timeoutMs?: number;
  /** Overrides the cap on standard output (tests). */
  maxStdoutBytes?: number;
}

export type CommandOutcome =
  | { ok: true; stdout: string }
  | {
      ok: false;
      why: "not-found" | "start-failed" | "timeout" | "too-large" | "exit" | "cancelled";
      /** In words, with no output of the program: HTTP answers carry only this. */
      message: string;
      /** The first line of standard error, masked and cut to 200 characters (`why` "exit" only): for the CLI, never for an HTTP answer. */
      stderr?: string;
    };

/** The first line of standard error, masked and cut short; empty when there is none (or masking failed). */
export function firstLine(stderr: Buffer): string {
  const line =
    stderr
      .toString("utf-8")
      .split(/\r?\n/)
      .find((l) => l.trim()) ?? "";
  const r = redactText(line.trim().slice(0, 300));
  return r.failed ? "" : r.text.slice(0, 200);
}

// ------------------------------------------------------------------ one command run at a time per project

/** The projects (real path of the project folder) where a command runs now, and whether its prompt is about an observed call: runs there share the handoff folder. */
const busyProjects = new Map<string, { call: boolean }>();

export const COMMAND_BUSY = "A command run is already going on in this project; wait for it to finish.";

const projectKey = (projectDir: string): string => {
  try {
    return fs.realpathSync(projectDir);
  } catch {
    return path.resolve(projectDir);
  }
};

/** Run `fn` as the project's one command run (a run or a Test); refused (`BmoError` "busy", HTTP 409) while another goes on. `call`: its prompt is about an observed call. */
export async function withCommandLock<T>(projectDir: string, fn: () => Promise<T>, call = false): Promise<T> {
  const key = projectKey(projectDir);
  if (busyProjects.has(key)) throw new BmoError("busy", COMMAND_BUSY);
  busyProjects.set(key, { call });
  try {
    return await fn();
  } finally {
    busyProjects.delete(key);
  }
}

/** Whether a command runs in the project now whose prompt is about an observed call: that run takes it out of the folder itself. */
export const callRuns = (projectDir: string): boolean => busyProjects.get(projectKey(projectDir))?.call ?? false;

/**
 * Run `argv` (no shell) in `cwd` with the cleaned environment, `stdin` on its standard input, under `timeoutMs`, with the
 * output caps. Resolves with standard output on exit code 0, else with why it failed (in words, never the environment).
 * The run ends when the program exits (output still in the pipe is read for a moment), not when every holder of its
 * pipes has closed them: whatever it left running in its group is killed then.
 */
export async function runCommand(
  call: { argv: readonly string[]; cwd: string; stdin: string; timeoutMs: number; signal?: AbortSignal },
  opts: Pick<CommandOptions, "spawn" | "maxStdoutBytes"> = {},
): Promise<CommandOutcome> {
  const cap = opts.maxStdoutBytes ?? MAX_ANSWER_BYTES;
  const program = call.argv[0]!;
  const r = await runChild({
    argv: [program, ...call.argv.slice(1)],
    cwd: call.cwd,
    env: { ...cleanEnv(process.env), ...NO_FILE_MENTIONS },
    stdin: call.stdin,
    timeoutMs: call.timeoutMs,
    maxStdoutBytes: cap,
    stderr: { bytes: MAX_STDERR_BYTES, keep: "start" },
    ending: "kill",
    ...(call.signal ? { signal: call.signal } : {}),
    ...(opts.spawn ? { spawn: opts.spawn } : {}),
  });
  if (r.ok) return { ok: true, stdout: r.stdout.toString("utf-8") };
  switch (r.why) {
    case "start":
      if (r.errno === "ENOENT") return { ok: false, why: "not-found", message: `dp could not start ${program}: not found.` };
      return { ok: false, why: "start-failed", message: `dp could not start ${program}: ${r.errno === "EACCES" ? "not allowed to run it (EACCES)" : (r.errno ?? "an error")}.` };
    case "timeout":
      return { ok: false, why: "timeout", message: `The command did not answer within ${Math.round(call.timeoutMs / 100) / 10} s.` };
    case "too-large":
      return { ok: false, why: "too-large", message: `The command printed more than ${cap} bytes; dp stopped it.` };
    case "cancelled":
      return { ok: false, why: "cancelled", message: "The run was cancelled." };
    case "exit": {
      const line = firstLine(r.stderr);
      const end = r.code === null ? `was stopped by ${r.signal ?? "a signal"}` : `ended with code ${r.code}`;
      return { ok: false, why: "exit", message: `The command ${end}.`, ...(line ? { stderr: line } : {}) };
    }
  }
}

/** What the command backend runs for one previewed prompt: the project, the task and the prompt built for it (the handoff variant).
 *  `settingsRoot`: the folder holding `.dp/bmo.json` (the hub in a hub), whose acceptance of the command is checked (commandAccept.ts). */
export interface CommandPrompt<I = unknown> {
  projectDir: string;
  settingsRoot: string;
  task: Task<I>;
  built: Preview;
  /** The prompt is about an observed call: nothing of it stays in the folder after the run. */
  call?: boolean;
}

/** The text a command gets on its standard input: the handoff's `prompt.md` for this prompt. */
export const commandStdin = <I>(p: CommandPrompt<I>): string => handoffPrompt(p.task, p.built, { template: p.built.template, folder: BMO_HANDOFF_FOLDER });

/** The folder is this run's until it gives the lock back, so nothing in it is asked: the program can have changed the manifest too. `dp serve` tries again when it stops and when it starts. */
function clearCall(projectDir: string): void {
  try {
    emptyBmoHandoff(projectDir);
  } catch (e) {
    logError("designPerspectives: the prompt of a command run about an observed call could not be removed:", e);
  }
}

/**
 * The command backend for one previewed prompt (see the file header). `settings` give the command and the timeout; the
 * options only how it is started and the limits for tests.
 */
export function commandBackend<I>(settings: BmoSettings, prompt: CommandPrompt<I>, opts: CommandOptions = {}): Backend {
  return {
    id: "command",
    async run(req) {
      const cmd = effectiveCommand(settings);
      if (!settings.enabled || !cmd) throw new BmoError("off", "The command backend is not set in the BMO settings.");
      // Checked again right here, whatever the caller checked: a command nobody accepted on this machine never starts.
      if (!isCommandAccepted(prompt.settingsRoot, settings)) throw new BmoError("off", NOT_ACCEPTED);
      // Only the prompt that was built (and previewed) for this run goes in: the same system and user text.
      if (promptHash(req.system, req.user) !== prompt.built.hash) throw new BmoError("refused", "The prompt is not the one built for this run.");
      // One command run at a time in a project: runs share the handoff folder (refused with "busy" while one goes on).
      const run = async () => {
        try {
          writeBmoHandoff(prompt.projectDir, prompt.task, prompt.built, { template: prompt.built.template });
          // The folder is checked again (plain folders all the way, no link) right before the program starts in it.
          const dir = openBmoHandoffDir(prompt.projectDir, true)!;
          const r = await runCommand(
            { argv: cmd.argv, cwd: dir, stdin: commandStdin(prompt), timeoutMs: opts.timeoutMs ?? cmd.timeoutSeconds * 1000, ...(req.signal ? { signal: req.signal } : {}) },
            opts,
          );
          // result.json in the folder (the one written before the run was removed): the program wrote its answer there.
          return { r, file: r.ok ? readHandoffResultAt(dir) : null };
        } finally {
          if (prompt.call) clearCall(prompt.projectDir);
        }
      };
      const { r, file } = await withCommandLock(prompt.projectDir, run, prompt.call);
      // The message holds no output of the program; its first line of standard error goes apart, for the CLI only.
      if (!r.ok) throw new BmoError(r.why === "too-large" ? "too-large" : "backend", r.message, r.stderr ? { programSaid: r.stderr } : {});
      if (file) {
        if (file.manifest?.hash !== prompt.built.hash) throw new BmoError("refused", "result.json in the handoff folder was written for another prompt.");
        return { text: file.raw };
      }
      if (!r.stdout.trim()) throw new BmoError("invalid-output", `The command wrote no answer: nothing on its standard output and no ${BMO_HANDOFF_FOLDER}/result.json.`);
      const pc = checkPaste(r.stdout, pasteExpectedOf(prompt.task));
      if (!pc.ok) throw new BmoError("invalid-output", `The command's answer could not be read: ${pc.message}`);
      return { text: pc.json };
    },
  };
}

/** The one word a Test sends: no model, code or request text. */
export const TEST_PROMPT = "ping";

/**
 * Test the command route (`POST /api/bmo/test`, route "command"): run the configured (and accepted) command in `cwd` with the word "ping" on
 * standard input, the same environment and caps, for at most 30 s (or the run timeout when lower). works: exit 0 with
 * something on standard output; refused: another exit, or no output; unreachable: not found, or no answer in time. The
 * output is never shown.
 */
export async function testCommand(
  settings: BmoSettings,
  settingsRoot: string,
  cwd: string,
  opts: CommandOptions = {},
): Promise<{ result: "works" | "refused" | "unreachable"; reason: string; programSaid?: string }> {
  const cmd = effectiveCommand(settings);
  if (!cmd) return { result: "refused", reason: "No command is set in the BMO settings." };
  // A command nobody accepted on this machine for `settingsRoot` (the folder holding `.dp/bmo.json`) is never started.
  if (!isCommandAccepted(settingsRoot, settings)) return { result: "refused", reason: NOT_ACCEPTED };
  const timeoutMs = opts.timeoutMs ?? Math.min(30, cmd.timeoutSeconds) * 1000;
  const r = await runCommand({ argv: cmd.argv, cwd, stdin: TEST_PROMPT, timeoutMs }, opts);
  const program = path.posix.basename(cmd.argv[0]!);
  if (r.ok) {
    if (!r.stdout.trim()) return { result: "refused", reason: `${program} ran and ended without printing an answer.` };
    return { result: "works", reason: `${program} ran with a one-word prompt and answered (${Buffer.byteLength(r.stdout, "utf-8")} bytes).` };
  }
  if (r.why === "not-found" || r.why === "timeout" || r.why === "start-failed") return { result: "unreachable", reason: r.message };
  // `programSaid` (the first line of standard error, masked) is for a CLI; an HTTP answer sends only the reason.
  return { result: "refused", reason: r.message, ...(r.stderr ? { programSaid: r.stderr } : {}) };
}
