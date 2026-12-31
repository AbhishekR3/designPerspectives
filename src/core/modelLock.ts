/**
 * One save at a time in a project, whatever process makes it (Wave 36). `dp serve` and `dp mcp` can have the same project open, and each
 * save looks at the files, works something out from them and writes them: without a lock the later one writes over the earlier one. So
 * every change of the main model or of a draft takes this lock from its first look at the files to its last write. It is one lock for each
 * project, because an apply changes main, the draft and the import's records at once.
 *
 *   .dp/lock/.gitignore         `*`
 *   .dp/lock/model.lock         who saves now: process, computer, a random ID, and since when
 *   .dp/lock/after-<ID>.lock    who took over from the lock with that ID
 *
 * **When a lock is left.** At once when its process is gone, which only a process on the same computer can tell; and any lock, also one
 * that cannot be read, when nothing touched it for `LOCK_LEFT_MS`: a process number can be used again, and another computer or a container
 * cannot be asked. A holder that works for long touches its lock (`renewLock`): a step of the history before it writes and before the model
 * files, and an apply also after it worked out the merge. So not the whole apply has to fit in that time, only what lies between two of them.
 *
 * **Taking over.** Nobody removes a lock that somebody else made. (Two processes that both find a dead lock would each remove "the dead
 * one", and the slower one removes the new lock of the faster one. A second file that guards the removal has the same trouble when its
 * own holder dies.) A lock that was left is followed instead, by a file that has its ID in the name:
 * - Each file is made only if it is not there (O_EXCL), and an ID is never used twice. So of all that find the same dead lock, one gets to
 *   follow it. When that one dies too, its own lock is followed the same way, when the whole row is left: the last of the row holds the lock.
 * - Whoever followed a lock looks at the whole row again. The row can have been cleared away since it was read, or its last one can have
 *   turned out to be alive and touched its lock: then the new file counts for nothing, and its maker removes it and waits.
 * - The holder clears the row when it is done, `model.lock` first. From then on a new `model.lock` can be made, and a file that follows a
 *   lock of the old row is found by its maker to follow nothing.
 * - A holder that is alive but was slow touches its lock first and looks for a follower after that, and who follows makes its file first
 *   and looks at the time after that. So one of the two always sees the other.
 *
 * - A row of `ROW_MAX` locks is none of dp's: a repository can bring such files along. Nothing can be told from it, so nobody saves until a
 *   person removed the folder, and every save says so at once (`NotOurLocks`).
 *
 * **What is left.** A holder that the system stops for longer than `LOCK_LEFT_MS` between its last look at the lock and its last write (a
 * few milliseconds) can still write beside another one: no lock that is ever taken over can prevent that. The clocks of two computers
 * that share a folder must agree to within that time.
 *
 * Everything here is synchronous, as every save is. While a process waits for the lock it answers nothing else, for `LOCK_WAIT_MS` at most.
 */

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { logError } from "./logContext.js";
import { ModelError } from "./modelEdits.js";
import { FolderProblem, privateFolder } from "./privateFolder.js";
import { isObj, realFresh } from "./util.js";

const LEVELS = [".dp", "lock"] as const;
/** The lock's folder, relative to the project. */
export const LOCK_FOLDER = LEVELS.join("/");
/** The name of the first lock of a row. */
export const LOCK_FILE = "model.lock";
/** How long a save waits for another one. */
export const LOCK_WAIT_MS = 5_000;
/** When a lock that nobody touched counts as left. */
export const LOCK_LEFT_MS = 30_000;
/** A lock whose maker was stopped for so long between making the file and filling it is not used: it may count as left by now, as one that cannot be read. */
const LOCK_MADE_MS = 5_000;
/** The longest pause between two looks at the lock. */
const PAUSE_MS = 10;
/** Longer than any row that dp makes: a row grows by one each time that a process dies while it saves, and the next save that ends clears it. */
const ROW_MAX = 100;
const ID_RE = /^[0-9a-f]{16}$/;

/** Another process is saving this project, and did not finish while this one waited. */
export class ProjectBusy extends ModelError {
  constructor() {
    super("Another dP is saving this project at the moment, so this was not saved. Try again.");
  }
}

/** There can be no lock in this project; only for who asked for one (`needed`). */
export class NoLock extends ModelError {
  constructor(why: string) {
    super(`dP cannot make sure that no other dP saves this project at the same time (${why}), so nothing was changed.`);
  }
}

/** The lock's folder is full of locks that dp did not make. */
export class NotOurLocks extends ModelError {
  constructor() {
    super(`The folder ${LOCK_FOLDER} of this project holds lock files that dP did not make, so nothing can be saved. Stop every dP that has this project open, remove that folder, then try again.`);
  }
}

/** Processes are counted anew in each container: one there can have the number of one here. */
const countedIn = ((): string => {
  try {
    return ` ${fs.readlinkSync("/proc/self/ns/pid")}`;
  } catch {
    return ""; // not Linux
  }
})();

/** What the lock asks of the system. Tests replace it. */
export const lockEnv = {
  /** The time (ms), as the files have it. */
  now: (): number => Date.now(),
  /** Where the number of a process means something. Asked each time: macOS changes a computer's name with the network it is in. */
  host: (): string => os.hostname() + countedIn,
  /** Whether no process of this computer has this number. */
  gone(pid: number): boolean {
    try {
      process.kill(pid, 0); // sends nothing
      return false;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === "ESRCH"; // EPERM: it is somebody else's, and alive
    }
  },
};

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? "error";

/** A lock on the disk. `id`: its own, or for one that cannot be read which file it is, and since when. `by`: null when it cannot be read. */
interface Found {
  id: string;
  touched: number;
  by: { pid: number; host: string } | null;
}

/** The lock at `file`, never read through a link; null when there is none. One with an ID of `before`, which no lock of dp's can have, cannot be read either. */
function look(file: string, before: readonly Found[]): Found | null {
  const st = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (!st) return null;
  const bytes = Buffer.alloc(1024);
  let read = 0;
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      read = fs.readSync(fd, bytes, 0, bytes.length, 0);
    } finally {
      fs.closeSync(fd);
    }
  } catch (e) {
    if (codeOf(e) === "ENOENT") return null;
  }
  const said = readSaid(bytes.toString("utf-8", 0, read));
  const by = said && !before.some((l) => l.id === said.id) ? said : null;
  return { id: by?.id ?? `${st.ino}-${st.mtimeNs}`, touched: Number(st.mtimeNs / 1_000_000n), by };
}

function readSaid(text: string): { id: string; pid: number; host: string } | null {
  try {
    const v: unknown = JSON.parse(text);
    if (!isObj(v) || typeof v.id !== "string" || !ID_RE.test(v.id) || typeof v.host !== "string") return null;
    return typeof v.pid === "number" && Number.isInteger(v.pid) && v.pid > 0 ? { id: v.id, pid: v.pid, host: v.host } : null;
  } catch {
    return null;
  }
}

const after = (id: string): string => `after-${id}.lock`;

/** The row of locks: `model.lock`, the one that follows it, and so on. The last one holds. */
function rowIn(dir: string): Found[] {
  const row: Found[] = [];
  for (let next = look(path.join(dir, LOCK_FILE), row); next && row.length < ROW_MAX; next = look(path.join(dir, after(next.id)), row)) row.push(next);
  return row;
}

/** A time that lies ahead is as wrong as an old one: the clock was set back since. */
const isLeft = ({ by, touched }: Found): boolean => Math.abs(lockEnv.now() - touched) > LOCK_LEFT_MS || (by !== null && by.host === lockEnv.host() && lockEnv.gone(by.pid));

/** Make a lock with this ID. False when there is something at its name already. (One that is not used, `LOCK_MADE_MS`, stays until it counts as left: its name can be somebody else's by now.) */
function make(file: string, id: string): boolean {
  const began = lockEnv.now();
  let fd: number;
  try {
    fd = fs.openSync(file, "wx", 0o600);
  } catch (e) {
    if (codeOf(e) === "EEXIST") return false;
    throw e;
  }
  try {
    fs.writeSync(fd, `${JSON.stringify({ id, pid: process.pid, host: lockEnv.host(), since: new Date(began).toISOString() })}\n`);
    fs.futimesSync(fd, new Date(began), new Date(began)); // a disk in the network has a clock of its own
  } catch (e) {
    fs.rmSync(file, { force: true });
    throw e;
  } finally {
    fs.closeSync(fd);
  }
  return Math.abs(lockEnv.now() - began) < LOCK_MADE_MS;
}

/** The folder of the lock. Throws when there can be none. */
function lockFolder(root: string): string {
  for (let tries = 0; ; tries++) {
    try {
      return privateFolder(root, LEVELS, LEVELS.length - 1, true)!;
    } catch (e) {
      // Another process made the same folder at the same moment, or took it away.
      if (tries < 3 && e instanceof FolderProblem && ["EEXIST", "ENOENT"].includes(e.code)) continue;
      throw e;
    }
  }
}

/** Why there can be no lock, for a sentence. */
function whyNone(e: unknown): string {
  if (!(e instanceof FolderProblem)) return `it cannot write ${LOCK_FOLDER}: ${codeOf(e)}`;
  return e.kind === "plain" ? `${e.rel} must be a plain folder, not a link or a file` : `it cannot write ${e.rel}: ${e.code}`;
}

/** The lock as this process holds it. */
interface Held {
  dir: string;
  /** The IDs of the row, this process's own last. */
  row: string[];
}

/** The file names of a row. */
const filesOf = ({ dir, row }: Held): string[] => row.map((_id, i) => path.join(dir, i === 0 ? LOCK_FILE : after(row[i - 1]!)));

const sameRow = (row: readonly Found[], ids: readonly string[]): boolean => row.length === ids.length && row.every((l, i) => l.id === ids[i]);

/** One try to get the lock; null when somebody holds it. */
function tryTake(root: string): Held | null {
  const dir = lockFolder(root);
  const id = randomBytes(8).toString("hex");
  if (make(path.join(dir, LOCK_FILE), id)) return { dir, row: [id] };
  const row = rowIn(dir);
  if (row.length >= ROW_MAX) throw new NotOurLocks();
  const last = row.at(-1);
  if (!last || !row.every(isLeft)) return null;
  const file = path.join(dir, after(last.id));
  if (!make(file, id)) return null;
  const held = { dir, row: [...row.map((l) => l.id), id] };
  const now = rowIn(dir);
  if (sameRow(now, held.row) && now.slice(0, -1).every(isLeft)) {
    clearOld(held);
    return held;
  }
  fs.rmSync(file, { force: true });
  return null;
}

/** Remove what other processes left in the folder when they were stopped. Nothing can follow those files any more: whoever follows a lock from now on follows this one. */
function clearOld(held: Held): void {
  try {
    const row = new Set(filesOf(held).map((f) => path.basename(f)));
    const names = fs.readdirSync(held.dir).filter((n) => n.startsWith("after-") && !row.has(n));
    if (names.includes(after(held.row.at(-1)!))) return; // not the holder any more
    for (const n of names) fs.rmSync(path.join(held.dir, n), { force: true });
  } catch {
    // They are in nobody's way.
  }
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));

/** Wait for the lock and take it. Throws `ProjectBusy` after `LOCK_WAIT_MS`, and whatever says that there can be no lock. */
function take(root: string): Held {
  const until = performance.now() + LOCK_WAIT_MS; // a clock that nobody sets
  for (let pause = 1; ; pause = Math.min(pause * 2, PAUSE_MS)) {
    try {
      const held = tryTake(root);
      if (held) return held;
    } catch (e) {
      if (e instanceof FolderProblem || codeOf(e) !== "ENOENT") throw e; // else the folder was taken away a moment ago: it is made again
    }
    if (performance.now() > until) throw new ProjectBusy();
    Atomics.wait(sleeper, 0, 0, pause * (0.5 + Math.random()));
  }
}

/** Touch the lock, and say whether this process still holds it. In this order: see the header. */
function stillHeld(held: Held): boolean {
  try {
    const now = new Date(lockEnv.now());
    fs.utimesSync(filesOf(held).at(-1)!, now, now);
    return sameRow(rowIn(held.dir), held.row);
  } catch {
    return false; // it is not there any more
  }
}

function release(held: Held): void {
  if (!stillHeld(held)) return;
  for (const f of filesOf(held)) {
    try {
      fs.rmSync(f, { force: true });
    } catch (e) {
      // What cannot be removed is no lock of dp's (a folder has its name), and is followed again by the next save.
      logError(`Could not remove ${LOCK_FOLDER}/${path.basename(f)}:`, e);
    }
  }
}

/** The locks this process holds, by the real path of the project; null: it saves without one, because there can be none. */
const mine = new Map<string, Held | null>();

/** What `fn` gave, which must be done with its work. */
function done<T>(out: T): T {
  if (isObj(out) && typeof out.then === "function") throw new Error("withModelLock needs a function that has done its work when it returns, not a promise.");
  return out;
}

/**
 * Run `fn`, which changes the main model or a draft of the project in `root`, while no other dp process does. It must be synchronous, and
 * look at the files itself: what was worked out before counts for nothing. A call inside another one runs in the lock of that one.
 *
 * Waits while somebody else saves, then throws `ProjectBusy`; `NotOurLocks` says that no waiting helps. Where there can be no lock (`.dp` is a link or a file, or cannot be
 * written) `fn` runs without one, as dp did before there was one; with `needed` that throws `NoLock`, and `fn` does not run.
 */
export function withModelLock<T>(root: string, fn: () => T, { needed = false }: { needed?: boolean } = {}): T {
  const key = realFresh(root);
  const outer = mine.get(key);
  if (outer || (outer === null && !needed)) return done(fn());
  let held: Held | null = null;
  try {
    held = take(root);
  } catch (e) {
    if (e instanceof ProjectBusy || e instanceof NotOurLocks) throw e;
    if (needed) throw new NoLock(whyNone(e));
  }
  mine.set(key, held);
  try {
    return done(fn());
  } finally {
    if (outer === null) mine.set(key, null);
    else mine.delete(key);
    if (held) release(held);
  }
}

/**
 * Before the first write of a save, and between the parts of a long one: touch the lock, so that it does not count as left while this
 * process works, and refuse (ModelError) when another process took it over meanwhile. Outside `withModelLock`, and where there can be no
 * lock, it does nothing.
 */
export function renewLock(root: string): void {
  const held = mine.get(realFresh(root));
  if (held && !stillHeld(held)) throw new ModelError("Saving this took so long that another dP began to save this project. Nothing was changed. Try again.");
}

/** Whether this project can have a lock: its folder is made when it is not there, and a file in it. For who does not want to save without one. */
export function canLock(root: string): boolean {
  if (mine.get(realFresh(root))) return true;
  try {
    const file = path.join(lockFolder(root), `try-${randomBytes(8).toString("hex")}`);
    fs.closeSync(fs.openSync(file, "wx", 0o600));
    fs.rmSync(file);
    return true;
  } catch {
    return false;
  }
}
