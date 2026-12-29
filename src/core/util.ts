/** Small helpers shared across the model modules: atomic file writes and JSON / value utilities. */

import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ATTACHMENT_NAME_MAX } from "../shared/types.js";

/** Write via a temporary file and rename (no half-written files). `text`: a string is written as UTF-8, bytes as they are.
 *  `mode`: the new file's permissions (set when the temporary file is created, so the content is never readable with wider ones).
 *  The temporary file has a name no one can guess and is created only if nothing is there (O_EXCL), so a link planted
 *  at that name in a folder others can write to (such as /tmp, with `dp export csv --out`) is never written through.
 *  `before`: called right before the rename, when the new text is on the disk: what it throws leaves the old file as it is. */
export function atomicWrite(file: string, text: string | Uint8Array, mode?: number, before?: () => void): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  let created = false;
  try {
    const fd = fs.openSync(tmp, "wx", mode ?? 0o666);
    created = true;
    try {
      if (mode !== undefined) fs.fchmodSync(fd, mode);
      fs.writeFileSync(fd, text, "utf-8");
    } finally {
      fs.closeSync(fd);
    }
    before?.();
    fs.renameSync(tmp, file);
  } catch (e) {
    // Only what this call created is removed: a file found at the name is not this call's.
    if (created) fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** Whether `name` is the temporary file of an `atomicWrite` of one of `files` (names, no paths): one that is still there was left by a process that was stopped. */
export function isTempOf(name: string, files: readonly string[]): boolean {
  const file = /^\.(.+)\.\d+\.[0-9a-f]{12}\.tmp$/.exec(name)?.[1];
  return file !== undefined && files.includes(file);
}

/**
 * A plain file's bytes, never read through a link: null when it is missing, a link, or not a plain file. The type is
 * looked at before the file is opened, so a FIFO never blocks, and the open refuses a link put there in between.
 * Null also for one of more than `max` bytes.
 */
export function readPlainFile(file: string, max = Infinity): Buffer | null {
  try {
    if (!fs.lstatSync(file).isFile()) return null;
  } catch {
    return null;
  }
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    return st.isFile() && st.size <= max ? fs.readFileSync(fd) : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/** Whether anything is at `file`, a link included (even one that points nowhere). */
export function present(file: string): boolean {
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

/** What is at this path: a link itself, not what it leads to. Undefined: nothing, also when a file is where one of the folders above would be. */
export function entryAt(file: string): fs.BigIntStats | undefined {
  try {
    return fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOTDIR") return undefined;
    throw e;
  }
}

/** Whether `dir` is a folder itself, never a link to one. */
export function realFolder(dir: string): boolean {
  try {
    return fs.lstatSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** `*` in the `.gitignore` of a private folder, so that git picks up nothing in it (a link or another text there is replaced, never followed). */
export function ignoreAll(dir: string): void {
  const file = path.join(dir, ".gitignore");
  if (readPlainFile(file)?.equals(Buffer.from("*\n"))) return;
  atomicWrite(file, "*\n", 0o600);
}

/** Create `file` with `text` only if nothing is there yet, never half-written: the text goes to a temporary
 *  file beside it (created with `mode`, so it is never readable with wider permissions), is flushed to disk,
 *  and is then hard-linked into place, which fails if `file` exists (on a disk without hard links the file is created
 *  directly with O_EXCL). The folder must exist. When `file`
 *  already exists the error is the link's own (`code` "EEXIST"), so callers can word it. */
export function createExclusive(file: string, text: string, mode = 0o600): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
  try {
    const fd = fs.openSync(tmp, "wx", mode);
    try {
      fs.fchmodSync(fd, mode);
      fs.writeFileSync(fd, text, "utf-8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.linkSync(tmp, file);
    } catch (e) {
      // A disk without hard links: create the file itself with O_EXCL, which also refuses an existing file.
      if (!["EPERM", "ENOTSUP", "EXDEV", "ENOSYS", "EOPNOTSUPP"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      const fd2 = fs.openSync(file, "wx", mode);
      try {
        fs.fchmodSync(fd2, mode);
        fs.writeFileSync(fd2, text, "utf-8");
        fs.fsyncSync(fd2);
      } finally {
        fs.closeSync(fd2);
      }
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * What one `withRealpathMemo` call keeps (null outside one), and at most how many answers: `realLoose`'s real paths under the
 * path asked, and answers made from them (`keptAnswer`) under a key that starts with a NUL character, which no path holds.
 */
let realMemo: Map<string, unknown> | null = null;
const REAL_MEMO_MAX = 100_000;

/**
 * Runs `fn`, which must be synchronous, with `realLoose`'s answers kept until it returns (Wave 5a). A code search or a
 * key-code check asks for the real path of the same files and folders many times (the listing, the test for the project's own
 * folders and BMO's file gate each ask it of every file), and each answer is a system call; kept, each is asked once. Nothing
 * outlives the call, so the next one sees the disk as it is then, and a read of a file's bytes resolves its path again
 * (`realFresh`), as before. A call inside another one shares the outer call's answers.
 */
export function withRealpathMemo<T>(fn: () => T): T {
  if (realMemo) return fn();
  realMemo = new Map();
  try {
    const out = fn();
    if (out instanceof Promise) throw new Error("withRealpathMemo needs a function that has done its work when it returns, not a promise.");
    return out;
  } finally {
    realMemo = null;
  }
}

/** `p` made absolute with every existing part resolved to its real name (symlinks, and letter case on
 *  case-insensitive disks: `realpathSync.native` asks the operating system, plain `realpathSync` keeps the
 *  case as typed); the parts that do not exist yet are kept as given, except a link whose target is not there, which is
 *  followed to where it points (see `realFresh`). Inside `withRealpathMemo` the disk is asked once per path and the answer
 *  kept until that call returns. */
export function realLoose(p: string): string {
  const memo = realMemo;
  if (!memo) return realFresh(p);
  // Kept under the path as asked and as made absolute, so the next ask of either spelling needs no path arithmetic.
  const asked = memo.get(p);
  if (typeof asked === "string") return asked;
  const abs = path.resolve(p);
  const kept = memo.get(abs);
  const real = typeof kept === "string" ? kept : realFresh(abs);
  if (memo.size < REAL_MEMO_MAX) memo.set(abs, real).set(p, real);
  return real;
}

/**
 * `real`, which `realFresh` has just answered for the absolute path `abs`. Inside `withRealpathMemo` it is kept as the answer for
 * `abs` when none is kept yet, so the disk is not asked a second time; an answer kept before stays, and a caller that compares
 * the two still sees a path that changed in between.
 */
export function keepReal(abs: string, real: string): string {
  if (realMemo && !realMemo.has(abs) && realMemo.size < REAL_MEMO_MAX) realMemo.set(abs, real);
  return real;
}

/** True inside a `withRealpathMemo` call. */
export const realpathsKept = (): boolean => realMemo !== null;

/**
 * Inside `withRealpathMemo`, the answer kept under `key`, made by `compute` the first time it is asked; outside one, `compute()`.
 * Only for answers made from real paths and the paths asked, such as the code folder's check of a path (`safeTarget` in
 * codeFiles.ts), so a kept answer is as fresh as the real paths it was made from.
 */
export function keptAnswer<T>(key: string, compute: () => T): T {
  const memo = realMemo;
  if (!memo) return compute();
  const k = `\u0000${key}`;
  if (memo.has(k)) return memo.get(k) as T;
  const v = compute();
  if (memo.size < REAL_MEMO_MAX) memo.set(k, v);
  return v;
}

/** At most this many links are followed past a missing target, as the operating system follows at most about 40. */
const DANGLING_HOPS = 40;

/**
 * `realLoose` asked of the disk now, never from what `withRealpathMemo` keeps: for a path whose bytes are read or written
 * next, so a file or folder swapped for a link while dp checked it is resolved again just before it is used.
 *
 * A link whose target is not there is followed to where it points (its parts resolved the same way, at most DANGLING_HOPS
 * links), so a link is judged by its target whether or not the target exists: a link into a closed folder is closed, and a
 * link to `.git/hooks/x` or outside the code root is refused, before and after that file is made.
 */
export function realFresh(p: string): string {
  let abs = path.resolve(p);
  for (let hops = 0; ; hops++) {
    const rest: string[] = [];
    let cur = abs;
    let real: string | null = null;
    while (real === null) {
      try {
        real = fs.realpathSync.native(cur);
      } catch {
        const parent = path.dirname(cur);
        if (parent === cur) return abs;
        rest.push(path.basename(cur));
        cur = parent;
      }
    }
    rest.reverse();
    if (!rest.length) return real;
    // `real` is there and `rest[0]` inside it is not: when that is a link, follow it.
    let target: string | null = null;
    if (hops < DANGLING_HOPS) {
      try {
        const link = path.join(real, rest[0]!);
        if (fs.lstatSync(link).isSymbolicLink()) target = fs.readlinkSync(link);
      } catch {
        // Not there at all (or not readable): kept as given.
      }
    }
    if (target === null) return path.join(real, ...rest);
    abs = path.resolve(real, target, ...rest.slice(1));
  }
}

/** True if the disk holding `dir` ignores letter case in names (the default on macOS): the same
 *  path in other letters reaches the same folder. Checked by looking the path up again in other case. */
export function caseInsensitiveDisk(dir: string): boolean {
  try {
    const real = realLoose(dir);
    const id = fs.statSync(real);
    for (const alt of [real.toUpperCase(), real.toLowerCase()]) {
      if (alt === real) continue;
      try {
        const s = fs.statSync(alt);
        if (s.ino === id.ino && s.dev === id.dev) return true;
      } catch {
        /* not found in this case: keep looking */
      }
    }
  } catch {
    /* an unreadable folder: treat the disk as case-sensitive */
  }
  return false;
}

// ---- JSON and value helpers ----

export type Obj = Record<string, unknown>;

export function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** File format: 2-space indent and a final newline, so `git diff` stays readable. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, null, 2) + "\n";
}

/**
 * One-line JSON with ", " and ": " separators. Used for the JSON stored inside `dp.*` properties,
 * so values written by earlier (Python) versions keep the same text when re-saved.
 */
export function inlineJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return "[" + value.map(inlineJson).join(", ") + "]";
  if (isObj(value)) {
    return (
      "{" +
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => JSON.stringify(k) + ": " + inlineJson(v))
        .join(", ") +
      "}"
    );
  }
  return JSON.stringify(value);
}

/** The sha1 of a text (UTF-8), in hex: for telling texts apart, never for a secret. */
export const sha1 = (text: string): string => createHash("sha1").update(text, "utf-8").digest("hex");

/** Round half to even (as Python's round()), so exact .5 values land where earlier versions put them. */
export function roundHalfEven(x: number): number {
  const r = Math.round(x);
  if (Math.abs(x % 1) === 0.5) return 2 * Math.round(x / 2);
  return r;
}

export function round2(x: number): number {
  return Math.round((x + Number.EPSILON) * 100) / 100;
}

export function deepClone<T>(v: T): T {
  return structuredClone(v);
}

/** Order keys: the listed ones first (in that order), then any others in their original order. */
export function ordered(obj: Obj, keys: readonly string[], drop: (k: string, v: unknown) => boolean = () => false): Obj {
  const out: Obj = {};
  for (const k of keys) {
    if (k in obj && obj[k] !== null && obj[k] !== undefined && !drop(k, obj[k])) out[k] = obj[k];
  }
  for (const [k, v] of Object.entries(obj)) {
    if (!keys.includes(k) && v !== null && v !== undefined) out[k] = v;
  }
  return out;
}

/** True if any segment of a relative path starts with "." (.git, .env, a/.hidden/x). dp never writes, plans or opens a
 *  hidden file or folder, and reads, lists and maps only the few a `DotRule` covers (dotPaths.ts, SEC-02). */
export function isHidden(rel: string): boolean {
  return rel.split(/[\\/]/).some((part) => part.startsWith(".") && part !== "." && part !== "..");
}

export function str(v: unknown): string {
  if (v === null || v === undefined) return "";
  try {
    return String(v);
  } catch {
    return ""; // an object whose "toString" is no function, which a file edited by hand can hold
  }
}

/** Each run of white space that holds a line feed becomes one space; other runs stay. The same result as replacing the pattern "white space, line feed, white space" (each part any length), in linear time. */
export function joinLines(text: string): string {
  return text.replace(/\s+/g, (run) => (run.includes("\n") ? " " : run));
}

const SLASH = 47;

/**
 * `p` without a leading "/" run (or "./" and the run after it) and without the "/" run at its end: what
 * `p.replace(/^\.?\/+|\/+$/g, "")` gives, in linear time (that pattern is quadratic on a long run of "/" that is not at
 * the end, and a hand-edited code path can hold one).
 */
export function trimSlashes(p: string): string {
  // A "." counts only when a "/" follows it, as `\.?\/+` needs one.
  let start = p.charCodeAt(0) === 46 && p.charCodeAt(1) === SLASH ? 1 : 0;
  while (p.charCodeAt(start) === SLASH) start++;
  return trimEndSlashes(p.slice(start));
}

/** `p` without the "/" run at its end: what `p.replace(/\/+$/, "")` gives, in linear time (that pattern is quadratic too). */
export function trimEndSlashes(p: string): string {
  let end = p.length;
  while (end > 0 && p.charCodeAt(end - 1) === SLASH) end--;
  return end === p.length ? p : p.slice(0, end);
}

/**
 * `text` on one line, as dp reads a stored one-line value: each run of white space that holds a line break (CR or LF)
 * becomes one space, every other run stays as it is, and the ends are trimmed. Linear in the length of the text: `\s+`
 * matches each run once. The pattern `\s*[\r\n]+\s*` gives the same result but backtracks quadratically over a long run
 * of white space with no line break (a stored value of 100,000 spaces took about 40 seconds per read).
 */
export function lineBreaksAsSpaces(text: string): string {
  if (!/[\r\n]/.test(text)) return text.trim();
  return text.replace(/\s+/g, (run) => (/[\r\n]/.test(run) ? " " : run)).trim();
}

// ---- text rules shared by attachments and decision links ----

/** Longest path of a file on the reader's computer (a decision's `local:` link, a local attachment). */
export const LOCAL_PATH_MAX = 500;
// eslint-disable-next-line no-control-regex
const LOCAL_CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * Why `p` cannot be kept as the path of a file on the reader's computer, or null: at most LOCAL_PATH_MAX characters, no
 * line break or control character, absolute (starting with "/") or starting with "~/", no space at either end. Text checks
 * only: the path is never read, resolved or looked up. `what` names the thing in the sentence (`the link "Plan"`).
 */
export function localPathProblem(p: string, what: string): string | null {
  if (p.length > LOCAL_PATH_MAX) return `The path of ${what} is longer than ${LOCAL_PATH_MAX} characters.`;
  if (LOCAL_CONTROL.test(p)) return `The path of ${what} cannot hold a line break or control characters.`;
  if (!p.startsWith("/") && !p.startsWith("~/")) return `${what.charAt(0).toUpperCase()}${what.slice(1)} must be an absolute path (starting with "/") or start with "~/".`;
  if (p !== p.trim()) return `The path of ${what} cannot start or end with a space.`;
  return null;
}

// Control characters, and the characters that change the direction of text (a right-to-left override can make a name
// that ends in .pdf show as one that ends in .png).
// eslint-disable-next-line no-control-regex
const NAME_BAD = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/**
 * Why `name` (trimmed) cannot be an attachment's file name, or null: empty, longer than ATTACHMENT_NAME_MAX characters, a
 * control or text-direction character, or a path (a "/" or "\"). No path on disk is built from a name. The page shows it
 * and saves a download under it only once it fits the file's type (shared/attachmentNames.ts); a stored file's name must
 * also fit its type when it is attached (modelEdits.ts `applyAttachmentChange`).
 */
export function attachmentNameProblem(name: string): string | null {
  if (!name) return "The file needs a name.";
  if ([...name].length > ATTACHMENT_NAME_MAX) return `A file name can be at most ${ATTACHMENT_NAME_MAX} characters.`;
  if (NAME_BAD.test(name)) return "A file name cannot hold control characters or characters that change the direction of text.";
  if (/[/\\]/.test(name)) return 'A file name cannot hold "/" or "\\": send the name of the file only, without its folder.';
  return null;
}

// What a terminal acts on, or what changes how a printed line reads: control characters but the tab and the line feed
// (escape sequences, a carriage return that writes over the line), the line and paragraph separators, and the characters
// that change the direction of text.
// eslint-disable-next-line no-control-regex
const TERMINAL_UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * `text` as it may be printed to a terminal: each character a terminal acts on or that changes how a line reads (see
 * TERMINAL_UNSAFE) becomes a space; tabs and line feeds stay. For text dp did not write itself (an LLM's answer, a path or a
 * line of code, a comment, a hand-edited model), in text output; JSON output escapes them already. Linear.
 */
export const terminalSafe = (text: string): string => text.replace(TERMINAL_UNSAFE, " ");

// What a program prints to change how a terminal shows its text: a control sequence (a colour, a cleared line; one that is cut off at
// the end too), a text for the terminal itself (a title, the address of a link), and the short ones. No part can match where the part
// before it stopped, so each character is read a few times at most, also in a text made to be slow (node:util's
// stripVTControlCharacters takes minutes for such a one).
// eslint-disable-next-line no-control-regex
const TERMINAL_CODES = /(?:\u001b\[|\u009b)[0-?]*[ -/]*(?:[@-~]|$)|\u001b\][^\u0007\u001b\u009c\n]*(?:\u0007|\u001b\\|\u009c)|\u001b[ -/]*[0-~]/g;

/** `text` without the codes for a terminal in it, for what a program printed. What is left can still hold single control characters: `terminalSafe`. Linear. */
export const withoutTerminalCodes = (text: string): string => text.replace(TERMINAL_CODES, "");

/** `terminalSafe` for one line: line breaks become spaces too (`joinLines`). */
export const terminalLine = (text: string): string => terminalSafe(joinLines(text));

/** A value as one word for a POSIX shell, to print in a command a person may copy: as it is when it holds only safe characters, else in single quotes (`'` as `'\''`). */
export function shellWord(s: string): string {
  if (s && /^[A-Za-z0-9_@%+=:,./-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * What no one-line value dp stores may hold (a key-code path or note): every control character, the tab and line breaks
 * included, the line and paragraph separators and the characters that change the direction of text.
 */
// eslint-disable-next-line no-control-regex
export const ONE_LINE_BAD = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

/**
 * Characters that no editor shows and a program reads all the same: with them a text could say something to an LLM or an agent alone. The two joiners
 * (U+200C, U+200D) and the last two variation selectors (U+FE0E, U+FE0F) are not among them, because some scripts and emoji need them.
 */
export const UNSEEN = /\u034f|[\ufe00-\ufe0d]|[\u00ad\u180e\u200b\u2060-\u206f\ufeff\ufff9-\ufffb\u{E0000}-\u{E0FFF}]/gu;

/** Longest "who attached it" the server writes (`cleanAttacher`); an entry read back may hold more (modelEdits.ts). */
export const ATTACHER_MAX = 80;
// eslint-disable-next-line no-control-regex
const ATTACHER_DROPPED = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * Who attached a file, as the server writes it in every attachment entry (modelEdits.ts `applyAttachmentChange`): spaces
 * and line breaks become one space, other control characters and the characters that change the direction of text are
 * dropped, at most ATTACHER_MAX characters are kept, and "Anonymous" stands for a name with nothing left. So each entry the
 * server writes reads back: an entry whose name could not be read would be dropped, and with it the last reference to its
 * file, which "Remove unused files" would then delete.
 */
export function cleanAttacher(name: unknown): string {
  const one = (typeof name === "string" ? name : "").replace(/\s+/g, " ").replace(ATTACHER_DROPPED, "").replace(/\s+/g, " ").trim();
  return [...one].slice(0, ATTACHER_MAX).join("").trim() || "Anonymous";
}

export function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The `fetch` the server uses for outside calls (injectable for tests; default: the global `fetch`).
 *  `method`, `body` and `text()` are for the LLM backends (POST with a JSON body, error text). */
export type Fetch = (
  url: string,
  init: { method?: string; headers: Record<string, string>; body?: string; signal: AbortSignal; redirect?: "error" | "manual" | "follow" },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text?(): Promise<string> }>;
