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
 * - The answer: `result.json` when the program wrote one in the folder (the folder's own was removed before it started), else
 *   standard output, read like a pasted reply (`checkPaste`: one JSON answer, fenced or not). The task's validator and the
 *   citation check then run as for every other backend.
 *
 * Nothing here logs or returns the environment. `runCommand` is shared with the route's Test (`testCommand`).
 */

import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { BmoSettings } from "./settings.js";
import { effectiveCommand } from "./settings.js";
import { isCommandAccepted, NOT_ACCEPTED } from "./commandAccept.js";
import { BmoError, promptHash, type Backend } from "./backend.js";
import { handoffPrompt, openBmoHandoffDir, readHandoffResultAt, writeBmoHandoff } from "./handoffBackend.js";
import { checkPaste, pasteExpectedOf } from "./pasteCheck.js";
import { BMO_HANDOFF_FOLDER } from "./prompts.js";
import { redactText } from "./redact.js";
import { MAX_ANSWER_BYTES, type Preview, type Task } from "./tasks.js";

/** The environment variables a command may get, when the server has them; nothing else is passed. */
export const COMMAND_ENV_KEYS = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TERM"] as const;
/** A name that looks like it holds a secret is never passed, even when it is on the allow-list. */
export const SECRET_NAME = /KEY|TOKEN|SECRET|PASS|CRED/i;
/** Never passed, whatever the lists above say. */
const NEVER_PASSED: ReadonlySet<string> = new Set(["DP_SECRET_KEY"]);
/** What is kept of standard error (only its first line is ever shown, masked). */
export const MAX_STDERR_BYTES = 64 * 1024;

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

/** How a command is started (tests give their own, to see that nothing is started). */
export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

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

/** How long dp still reads the output after the program exited (what it printed last may still be in the pipe). */
export const EXIT_GRACE_MS = 200;

/** The first line of standard error, masked and cut short; empty when there is none (or masking failed). */
function firstLine(stderr: Buffer): string {
  const line =
    stderr
      .toString("utf-8")
      .split(/\r?\n/)
      .find((l) => l.trim()) ?? "";
  const r = redactText(line.trim().slice(0, 300));
  return r.failed ? "" : r.text.slice(0, 200);
}

/** Kill the command's whole process group (it was started in its own), else the process alone. */
function killGroup(child: ChildProcess): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      /* already gone */
    }
  }
}

// ------------------------------------------------------------------ the live process groups

/**
 * The process groups of the commands running now. A command runs in its own group (and session), so Ctrl+C at dp's
 * terminal never reaches it: dp kills these groups itself when it exits, or when it gets SIGINT, SIGTERM or SIGHUP. The
 * handlers are installed while a command runs and removed when none does.
 */
const liveGroups = new Set<number>();
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

function killLiveGroups(): void {
  for (const pid of liveGroups) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
  liveGroups.clear();
}

/** On a stop signal: kill the groups, then, when nothing else in dp handles the signal, end as the signal ends a process by default. */
function onStopSignal(sig: NodeJS.Signals): void {
  killLiveGroups();
  removeHandlers();
  if (process.listenerCount(sig) === 0) process.kill(process.pid, sig);
}

const signalHandlers = new Map<NodeJS.Signals, () => void>(STOP_SIGNALS.map((sig) => [sig, () => onStopSignal(sig)]));
let handlersOn = false;

function installHandlers(): void {
  if (handlersOn) return;
  handlersOn = true;
  process.on("exit", killLiveGroups);
  for (const [sig, h] of signalHandlers) process.on(sig, h);
}

function removeHandlers(): void {
  if (!handlersOn) return;
  handlersOn = false;
  process.off("exit", killLiveGroups);
  for (const [sig, h] of signalHandlers) process.off(sig, h);
}

function addLive(pid: number): void {
  liveGroups.add(pid);
  installHandlers();
}

function dropLive(pid: number): void {
  liveGroups.delete(pid);
  if (!liveGroups.size) removeHandlers();
}

// ------------------------------------------------------------------ one command run at a time per project

/** The projects (real path of the project folder) where a command runs now: runs there share the handoff folder. */
const busyProjects = new Set<string>();

export const COMMAND_BUSY = "A command run is already going on in this project; wait for it to finish.";

const projectKey = (projectDir: string): string => {
  try {
    return fs.realpathSync(projectDir);
  } catch {
    return path.resolve(projectDir);
  }
};

/** Run `fn` as the project's one command run (a run or a Test); refused (`BmoError` "busy", HTTP 409) while another goes on. */
export async function withCommandLock<T>(projectDir: string, fn: () => Promise<T>): Promise<T> {
  const key = projectKey(projectDir);
  if (busyProjects.has(key)) throw new BmoError("busy", COMMAND_BUSY);
  busyProjects.add(key);
  try {
    return await fn();
  } finally {
    busyProjects.delete(key);
  }
}

/**
 * Run `argv` (no shell) in `cwd` with the cleaned environment, `stdin` on its standard input, under `timeoutMs`, with the
 * output caps. Resolves with standard output on exit code 0, else with why it failed (in words, never the environment).
 * The run ends when the program exits (output still in the pipe is read for EXIT_GRACE_MS), not when every holder of its
 * pipes has closed them: whatever it left running in its group is killed then.
 */
export function runCommand(
  call: { argv: readonly string[]; cwd: string; stdin: string; timeoutMs: number; signal?: AbortSignal },
  opts: Pick<CommandOptions, "spawn" | "maxStdoutBytes"> = {},
): Promise<CommandOutcome> {
  const spawn = opts.spawn ?? (nodeSpawn as SpawnFn);
  const cap = opts.maxStdoutBytes ?? MAX_ANSWER_BYTES;
  const program = call.argv[0]!;
  const secs = Math.round(call.timeoutMs / 100) / 10;
  return new Promise((resolve) => {
    let done = false;
    let child: ChildProcess | undefined;
    const out: Buffer[] = [];
    let outBytes = 0;
    const err: Buffer[] = [];
    let errBytes = 0;
    let stopped: CommandOutcome | null = null;
    const timers: NodeJS.Timeout[] = [];
    /** Kill what is left of the group and let go of the pipes. */
    const cleanUp = () => {
      if (!child) return;
      killGroup(child);
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (child.pid !== undefined) dropLive(child.pid);
    };
    const finish = (o: CommandOutcome) => {
      if (done) return;
      done = true;
      for (const t of timers) clearTimeout(t);
      call.signal?.removeEventListener("abort", onAbort);
      cleanUp();
      resolve(o);
    };
    const stop = (o: CommandOutcome) => {
      if (stopped || done) return;
      stopped = o;
      if (child) killGroup(child);
      // The program ends at once (SIGKILL); should its exit not be seen, the run ends anyway, shortly after.
      timers.push(setTimeout(() => finish(o), 2000).unref());
    };
    const onAbort = () => stop({ ok: false, why: "cancelled", message: "The run was cancelled." });
    /** The program ended: the answer is what it printed. */
    const ended = (code: number | null, signal: NodeJS.Signals | null) => {
      if (done) return;
      if (stopped) return finish(stopped);
      if (code === 0) return finish({ ok: true, stdout: Buffer.concat(out).toString("utf-8") });
      const line = firstLine(Buffer.concat(err));
      const end = code === null ? `was stopped by ${signal ?? "a signal"}` : `ended with code ${code}`;
      finish({ ok: false, why: "exit", message: `The command ${end}.`, ...(line ? { stderr: line } : {}) });
    };
    try {
      child = spawn(program, call.argv.slice(1), { shell: false, cwd: call.cwd, env: cleanEnv(process.env), stdio: ["pipe", "pipe", "pipe"], detached: true, windowsHide: true });
    } catch (e) {
      finish({ ok: false, why: "start-failed", message: `dp could not start ${program}: ${(e as NodeJS.ErrnoException).code ?? "an error"}.` });
      return;
    }
    const c = child;
    if (c.pid !== undefined) addLive(c.pid);
    c.on("error", (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") finish({ ok: false, why: "not-found", message: `dp could not start ${program}: not found.` });
      else if (e.code === "EACCES") finish({ ok: false, why: "start-failed", message: `dp could not start ${program}: not allowed to run it (EACCES).` });
      else if (c.pid === undefined) finish({ ok: false, why: "start-failed", message: `dp could not start ${program}: ${e.code ?? "an error"}.` });
    });
    c.stdout?.on("data", (b: Buffer) => {
      if (stopped || done) return;
      outBytes += b.length;
      if (outBytes > cap) {
        stop({ ok: false, why: "too-large", message: `The command printed more than ${cap} bytes; dp stopped it.` });
        return;
      }
      out.push(b);
    });
    c.stderr?.on("data", (b: Buffer) => {
      if (errBytes >= MAX_STDERR_BYTES) return;
      const part = b.subarray(0, MAX_STDERR_BYTES - errBytes);
      errBytes += part.length;
      err.push(part);
    });
    // A program that does not read its input closes the pipe: that is not an error of the run.
    c.stdin?.on("error", () => {});
    c.stdin?.end(call.stdin, "utf-8");
    timers.push(setTimeout(() => stop({ ok: false, why: "timeout", message: `The command did not answer within ${secs} s.` }), call.timeoutMs));
    if (call.signal) {
      if (call.signal.aborted) onAbort();
      else call.signal.addEventListener("abort", onAbort, { once: true });
    }
    // The pipes closed: everything printed has been read.
    c.on("close", (code, signal) => ended(code, signal));
    // The program exited, and a helper it left may hold the pipes open: what is still in them is read for a moment, then the run ends.
    c.on("exit", (code, signal) => {
      timers.push(setTimeout(() => ended(code, signal), EXIT_GRACE_MS));
    });
  });
}

/** What the command backend runs for one previewed prompt: the project, the task and the prompt built for it (the handoff variant).
 *  `settingsRoot`: the folder holding `.dp/bmo.json` (the hub in a hub), whose acceptance of the command is checked (commandAccept.ts). */
export interface CommandPrompt<I = unknown> {
  projectDir: string;
  settingsRoot: string;
  task: Task<I>;
  built: Preview;
}

/** The text a command gets on its standard input: the handoff's `prompt.md` for this prompt. */
export const commandStdin = <I>(p: CommandPrompt<I>): string => handoffPrompt(p.task, p.built, { template: p.built.template, folder: BMO_HANDOFF_FOLDER });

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
      const { r, cwd } = await withCommandLock(prompt.projectDir, async () => {
        writeBmoHandoff(prompt.projectDir, prompt.task, prompt.built, { template: prompt.built.template });
        // The folder is checked again (plain folders all the way, no link) right before the program starts in it.
        const dir = openBmoHandoffDir(prompt.projectDir, true)!;
        const run = await runCommand(
          { argv: cmd.argv, cwd: dir, stdin: commandStdin(prompt), timeoutMs: opts.timeoutMs ?? cmd.timeoutSeconds * 1000, ...(req.signal ? { signal: req.signal } : {}) },
          opts,
        );
        return { r: run, cwd: dir };
      });
      // The message holds no output of the program; its first line of standard error goes apart, for the CLI only.
      if (!r.ok) throw new BmoError(r.why === "too-large" ? "too-large" : "backend", r.message, r.stderr ? { programSaid: r.stderr } : {});
      // result.json in the folder (the one written before the run was removed): the program wrote its answer there.
      const file = readHandoffResultAt(cwd);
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
