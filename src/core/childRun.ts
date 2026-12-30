/**
 * Running one program and waiting for it: what BMO's command backend (assistant/commandBackend.ts, COD-08) and dp's own git
 * commands that write (gitWriteRun.ts, DRF-07) share.
 *
 * - The program is started from an argument list, never through a shell, with exactly the environment the caller gives.
 * - It runs in a process group (and session) of its own, so what it starts can be ended with it, and Ctrl+C at dp's terminal
 *   never reaches it: dp ends the live groups itself when it exits or gets SIGINT, SIGTERM or SIGHUP. What has to go with them, such as
 *   the folder one of them writes to, is cleared right after that (`whenDpEnds`).
 * - Its output is capped, its time is limited, and the caller can stop it (`signal`).
 * - The run ends when the program exits, also when a helper it left holds its pipes open; what it left running is ended then.
 * - The caller can have a second way to talk to it (`line`): one more pipe, on descriptor 8, for what must be in no argument, no
 *   environment and no file (gitTokenRun.ts).
 * - How it is ended is the caller's choice (`ending`): "kill" is SIGKILL at once. "gentle" is SIGTERM, so that git can take its
 *   lock files away, and SIGKILL five seconds later for what is still there.
 *
 * Nothing here logs or returns the environment, and the outcome says what happened, not in words: those are the caller's.
 */

import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { Socket } from "node:net";

/** A name that looks like it holds a secret: such a variable is never passed to a program dp starts. */
export const SECRET_NAME = /KEY|TOKEN|SECRET|PASS|CRED/i;

/** How a program is started (tests give their own, to see that nothing is started). */
export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

export interface ChildCall {
  /** The program and its arguments. */
  argv: readonly [string, ...string[]];
  cwd: string;
  /** All of its environment. */
  env: Record<string, string>;
  stdin: string;
  timeoutMs: number;
  /** The most bytes of standard output; more ends the run as "too-large". */
  maxStdoutBytes: number;
  /** What is kept of standard error: this many bytes of its start or its end. */
  stderr: { bytes: number; keep: "start" | "end" };
  ending: "kill" | "gentle";
  /**
   * Gives the program a pipe on descriptor `LINE_FD`, which everything it starts gets too, and is asked about each line that is written there. A
   * text is written back, once, and ends dp's side of the pipe: who reads after that finds nothing. Null: nothing is written now.
   */
  line?: (line: string) => string | null;
  signal?: AbortSignal;
  spawn?: SpawnFn;
}

export type ChildOutcome =
  | { ok: true; stdout: Buffer; stderr: Buffer }
  /** `errno`: the system's code of a program that did not start ("ENOENT"). */
  | { ok: false; why: "start"; errno: string | null }
  | { ok: false; why: "timeout" | "too-large" | "cancelled"; stdout: Buffer; stderr: Buffer }
  /** It ended with another code than 0, or by a signal (`code` null). */
  | { ok: false; why: "exit"; code: number | null; signal: NodeJS.Signals | null; stdout: Buffer; stderr: Buffer };

/** How long dp still reads the output after the program exited (what it printed last may still be in the pipe). */
export const EXIT_GRACE_MS = 200;
/** How long a program that is ended gently has before it is killed. */
export const GENTLE_MS = 5000;
/** How long after a SIGKILL the run ends, should the exit not be seen. */
const UNSEEN_MS = 2000;

/** The descriptor of the pipe for `line`. Scripts use the first ones after 2 for themselves ("3>&1"), and 9 for a lock: what they start would then write to the wrong place. */
export const LINE_FD = 8;
/** The most of one line there that is kept: its start. */
const LINE_MAX = 64 * 1024;

/** Ask `line` about each line on the pipe, and write its first answer back. What comes after that is still read, so nobody waits for dp. */
function talk(pipe: Socket, line: (line: string) => string | null): void {
  let at = "";
  let answered = false;
  pipe.on("error", () => {}); // nobody reads it any more: that is not an error of the run
  pipe.on("data", (b: Buffer) => {
    for (const [i, part] of b.toString("latin1").split("\n").entries()) {
      if (i > 0) {
        const answer = line(at);
        if (answer !== null && !answered) {
          answered = true;
          pipe.end(answer, "utf-8");
        }
        at = "";
      }
      if (at.length < LINE_MAX) at += part;
    }
  });
}

/** Send a signal to a whole process group. False: there is none any more. */
function signalGroup(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

/** The same for a program dp started; the program alone when its group cannot be reached. */
function endGroup(child: ChildProcess, signal: NodeJS.Signals): boolean {
  if (child.pid === undefined) return false;
  if (signalGroup(child.pid, signal)) return true;
  try {
    return child.kill(signal);
  } catch {
    return false; // already gone
  }
}

// ------------------------------------------------------------------ the live process groups

/** The groups running now, and how each is ended. The handlers are there while one runs or other work waits for the end of dp, and removed when neither does. */
const liveGroups = new Map<number, ChildCall["ending"]>();
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
/** What else is done when dp ends (`whenDpEnds`). */
const lastWork = new Set<() => void>();

/** dp ends: every group with it. A gentle one gets SIGTERM only, because dp is not there to wait for it. */
function endLiveGroups(): void {
  for (const [pid, ending] of liveGroups) signalGroup(pid, ending === "gentle" ? "SIGTERM" : "SIGKILL");
  liveGroups.clear();
}

/** dp ends: the groups first, so that none of them writes on while the rest is cleared away. */
function onEnd(): void {
  endLiveGroups();
  for (const work of lastWork) {
    try {
      work();
    } catch {
      // dp ends all the same, and nobody is there to be told
    }
  }
  lastWork.clear();
}

/** On a stop signal: end the groups, then, when nothing else in dp handles the signal, end as the signal ends a process by default. */
function onStopSignal(sig: NodeJS.Signals): void {
  onEnd();
  removeHandlers();
  if (process.listenerCount(sig) === 0) process.kill(process.pid, sig);
}

const signalHandlers = new Map<NodeJS.Signals, () => void>(STOP_SIGNALS.map((sig) => [sig, () => onStopSignal(sig)]));
let handlersOn = false;

function installHandlers(): void {
  if (handlersOn) return;
  handlersOn = true;
  process.on("exit", onEnd);
  for (const [sig, h] of signalHandlers) process.on(sig, h);
}

function removeHandlers(): void {
  if (!handlersOn) return;
  handlersOn = false;
  process.off("exit", onEnd);
  for (const [sig, h] of signalHandlers) process.off(sig, h);
}

function addLive(pid: number, ending: ChildCall["ending"]): void {
  liveGroups.set(pid, ending);
  installHandlers();
}

function dropLive(pid: number): void {
  liveGroups.delete(pid);
  if (!liveGroups.size && !lastWork.size) removeHandlers();
}

/** Do `work`, which must not wait for anything, when dp exits or gets a stop signal: once, and after every live group was ended. The answer takes it back. */
export function whenDpEnds(work: () => void): () => void {
  lastWork.add(work);
  installHandlers();
  return () => {
    lastWork.delete(work);
    if (!liveGroups.size && !lastWork.size) removeHandlers();
  };
}

/** End what a program that is over left running in its group, and forget the group. */
function endLeftOver(child: ChildProcess, ending: ChildCall["ending"]): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (ending === "kill") {
    endGroup(child, "SIGKILL");
    return dropLive(pid);
  }
  // Most often nothing is left. Else it stays a live group until it had its five seconds.
  if (!signalGroup(pid, "SIGTERM")) return dropLive(pid);
  setTimeout(() => {
    signalGroup(pid, "SIGKILL");
    dropLive(pid);
  }, GENTLE_MS).unref();
}

// ------------------------------------------------------------------ one run

/** The start or the end of what a program prints, at most so many bytes. */
class Kept {
  private parts: Buffer[] = [];
  private bytes = 0;

  constructor(
    private readonly max: number,
    private readonly keep: "start" | "end",
  ) {}

  add(b: Buffer): void {
    if (this.keep === "start") {
      const part = b.subarray(0, Math.max(0, this.max - this.bytes));
      if (part.length) this.parts.push(part);
      this.bytes += part.length;
      return;
    }
    this.parts.push(b);
    this.bytes += b.length;
    // Joined only now and then, so a program that prints much in small pieces costs no more than its output.
    if (this.bytes > this.max * 2) {
      this.parts = [this.all()];
      this.bytes = this.parts[0]!.length;
    }
  }

  all(): Buffer {
    const joined = Buffer.concat(this.parts);
    return this.keep === "end" ? joined.subarray(Math.max(0, joined.length - this.max)) : joined;
  }
}

/** Run a program to its end. The program is started before this returns, with nothing awaited in between: what the caller checked just before still holds. Never rejects. */
export function runChild(call: ChildCall): Promise<ChildOutcome> {
  const spawn = call.spawn ?? (nodeSpawn as SpawnFn);
  const [program, ...args] = call.argv;
  return new Promise((resolve) => {
    let done = false;
    let child: ChildProcess | undefined;
    let extra: Socket | undefined;
    const out: Buffer[] = [];
    let outBytes = 0;
    const err = new Kept(call.stderr.bytes, call.stderr.keep);
    let stopped: "timeout" | "too-large" | "cancelled" | null = null;
    const timers: NodeJS.Timeout[] = [];
    const printed = (): { stdout: Buffer; stderr: Buffer } => ({ stdout: Buffer.concat(out), stderr: err.all() });
    const finish = (o: ChildOutcome): void => {
      if (done) return;
      done = true;
      for (const t of timers) clearTimeout(t);
      call.signal?.removeEventListener("abort", onAbort);
      if (child) {
        endLeftOver(child, call.ending);
        child.stdout?.destroy();
        child.stderr?.destroy();
        extra?.destroy();
      }
      resolve(o);
    };
    const stop = (why: NonNullable<typeof stopped>): void => {
      if (stopped || done) return;
      stopped = why;
      const gentle = call.ending === "gentle";
      if (child) endGroup(child, gentle ? "SIGTERM" : "SIGKILL");
      if (gentle) timers.push(setTimeout(() => child && endGroup(child, "SIGKILL"), GENTLE_MS).unref());
      // It ends at its exit; should that not be seen, the run ends anyway, shortly after the kill.
      timers.push(setTimeout(() => finish({ ok: false, why, ...printed() }), UNSEEN_MS + (gentle ? GENTLE_MS : 0)).unref());
    };
    const onAbort = (): void => stop("cancelled");
    const ended = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (stopped) finish({ ok: false, why: stopped, ...printed() });
      else finish(code === 0 ? { ok: true, ...printed() } : { ok: false, why: "exit", code, signal, ...printed() });
    };
    try {
      child = spawn(program, args, {
        shell: false,
        cwd: call.cwd,
        env: call.env,
        stdio: ["pipe", "pipe", "pipe", ...(call.line ? [...Array<"ignore">(LINE_FD - 3).fill("ignore"), "pipe" as const] : [])],
        detached: true,
        windowsHide: true,
      });
    } catch (e) {
      finish({ ok: false, why: "start", errno: (e as NodeJS.ErrnoException).code ?? null });
      return;
    }
    const c = child;
    if (c.pid !== undefined) addLive(c.pid, call.ending);
    c.on("error", (e: NodeJS.ErrnoException) => {
      // An error of a program that runs (a signal that could not be sent) is not its end.
      if (c.pid === undefined || e.code === "ENOENT" || e.code === "EACCES") finish({ ok: false, why: "start", errno: e.code ?? null });
    });
    c.stdout?.on("data", (b: Buffer) => {
      if (stopped || done) return;
      outBytes += b.length;
      if (outBytes > call.maxStdoutBytes) return stop("too-large");
      out.push(b);
    });
    c.stderr?.on("data", (b: Buffer) => err.add(b));
    // The types know of the first five only.
    const more: readonly unknown[] = c.stdio;
    const pipe = more[LINE_FD];
    if (call.line && pipe instanceof Socket) talk((extra = pipe), call.line);
    // A program that does not read its input closes the pipe: that is not an error of the run.
    c.stdin?.on("error", () => {});
    c.stdin?.end(call.stdin, "utf-8");
    timers.push(setTimeout(() => stop("timeout"), call.timeoutMs));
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
