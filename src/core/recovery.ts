/**
 * What an apply takes away, kept so that undo can bring it back (DRF-01): one folder for each apply in `.dp/trash/`, outside git.
 *
 *   .dp/trash/.gitignore            `*`
 *   .dp/trash/apply-<n>/.mark       a random text that says whose copy it is: a number can be used again
 *   .dp/trash/apply-<n>/apply.json  for a person who recovers by hand: which draft, when, and what is where
 *   .dp/trash/apply-<n>/draft/      the applied draft, moved here whole (of a draft that stayed: a copy of its model files)
 *   .dp/trash/apply-<n>/main/       the main model's files before the apply
 *   .dp/trash/apply-<n>/code/<i>    what each code file held before, by the numbers of apply.json
 *   .dp/trash/apply-<n>/threads/    the comment threads the apply deleted
 *   .dp/trash/apply-<n>/import/     the import's ledger, pending ledger and review file before
 *
 * It can hold whatever the code and the draft hold, secrets included, so the folders are closed to other accounts (0700) and so
 * are the files dp writes (0600). The last `APPLIES_KEPT` applies are kept. One that is older than `TRASH_DAYS` days goes the next time
 * that dp clears up: at a start that may write, and after an apply or a redo. So it can stay longer while dp does neither.
 *
 * Every level from the project down is looked at before each use and must be a real folder: nothing is read, written or removed
 * through a link, and only a folder named `apply-<digits>` is ever removed. Nothing here says where something goes back to: dp never
 * reads a path from these files. What the steps of the undo history know is held in memory (applyStep.ts), so after a restart
 * these folders serve a person only.
 */

import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { logError } from "./logContext.js";
import { atomicWrite, ignoreAll, present, readPlainFile, realFolder } from "./util.js";

const LEVELS = [".dp", "trash"] as const;
export const TRASH_FOLDER = LEVELS.join("/");
/** How many applies are kept. */
export const APPLIES_KEPT = 5;
/** How long one is kept, in days. */
export const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const NAME_RE = /^apply-(\d{1,9})$/;
/** What takes a number: on a disk that ignores letter case, APPLY-1 is in the way of apply-1. */
const NUMBER_RE = /^apply-(\d{1,9})$/i;
const NUMBER_MAX = 999_999_999;
const MARK_FILE = ".mark";

/** A copy cannot be made or kept; the message says why, as the end of a sentence ("dp cannot write .dp/trash (EACCES)"). */
export class NoCopy extends Error {}

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? "error";

function lstat(file: string): fs.Stats | null {
  return fs.lstatSync(file, { throwIfNoEntry: false }) ?? null;
}

/**
 * A key of everything a folder holds, but what is named in `skip` at its top: the names, the bytes of the files and where links point (a link is never followed). Two folders
 * with the same key hold the same. The file macOS leaves in a folder that was looked at does not count. Throws when something cannot be read.
 */
export function folderPrint(dir: string, skip: readonly string[] = []): string {
  const hash = createHash("sha256");
  const add = (kind: string, rel: string, data: string | Buffer = ""): void => {
    hash.update(`${kind}\u0000${rel}\u0000${Buffer.byteLength(data)}\u0000`);
    hash.update(data);
  };
  const walk = (at: string, rel: string): void => {
    const st = fs.lstatSync(at);
    if (st.isSymbolicLink()) add("link", rel, fs.readlinkSync(at));
    else if (st.isFile()) add("file", rel, fs.readFileSync(at));
    else if (!st.isDirectory()) add("other", rel);
    else {
      add("folder", rel);
      for (const name of fs.readdirSync(at).sort()) if (name !== ".DS_Store" && (rel || !skip.includes(name))) walk(path.join(at, name), `${rel}/${name}`);
    }
  };
  walk(dir, "");
  return hash.digest("hex");
}

export class Recovery {
  constructor(private readonly root: string) {}

  /** `.dp/trash`, or null when it is not there. `make`: make what is missing, closed to other accounts. Throws `NoCopy` for a link or a file in its place, and when it cannot be made. */
  folder(make: boolean): string | null {
    let dir = path.resolve(this.root);
    let rel = "";
    for (const name of LEVELS) {
      dir = path.join(dir, name);
      rel = rel ? `${rel}/${name}` : name;
      try {
        const st = lstat(dir);
        if (st && !st.isDirectory()) throw new NoCopy(`${rel} must be a plain folder, not a link or a file`);
        if (!st && !make) return null;
        if (!st) fs.mkdirSync(dir, { mode: 0o700 });
        else if (make && rel === TRASH_FOLDER && st.mode & 0o077) fs.chmodSync(dir, 0o700);
        if (make && rel === TRASH_FOLDER) ignoreAll(dir);
      } catch (e) {
        if (e instanceof NoCopy) throw e;
        throw new NoCopy(`dp cannot write ${rel} (${codeOf(e)})`);
      }
    }
    return dir;
  }

  /** The next number: above whatever has one, or the lowest free one when the top number is taken (a repository can bring such a folder). */
  private nextNumber(trash: string): number {
    const taken = new Set<number>();
    for (const name of fs.readdirSync(trash)) {
      const m = NUMBER_RE.exec(name);
      if (m) taken.add(Number(m[1]));
    }
    let n = 1;
    for (const t of taken) n = Math.max(n, t + 1);
    if (n > NUMBER_MAX) for (n = 1; taken.has(n);) n++;
    return n;
  }

  /** A new, empty folder for one apply. `from`: the folder that will be moved into it, which must be on the same disk. Throws `NoCopy`. */
  open(from: string | null): ApplyCopy {
    const trash = this.folder(true)!;
    try {
      if (from !== null && fs.lstatSync(from).dev !== fs.lstatSync(trash).dev) throw new NoCopy(`${TRASH_FOLDER} is on another disk than the draft`);
      const name = `apply-${this.nextNumber(trash)}`;
      fs.mkdirSync(path.join(trash, name), { mode: 0o700 }); // fails when something is there
      const mark = randomBytes(16).toString("hex");
      try {
        atomicWrite(path.join(trash, name, MARK_FILE), mark, 0o600);
      } catch (e) {
        this.remove(name);
        throw e;
      }
      return new ApplyCopy(this, name, mark);
    } catch (e) {
      if (e instanceof NoCopy) throw e;
      throw new NoCopy(`dp cannot write ${TRASH_FOLDER} (${codeOf(e)})`);
    }
  }

  /** Remove one `apply-<digits>` folder with what it holds. A link in it is removed as a link. Any other name, and what is no real folder, stays. Never throws: a failure is logged. */
  remove(name: string): void {
    try {
      const trash = this.folder(false);
      if (trash === null || !NAME_RE.test(name)) return;
      const dir = path.join(trash, name);
      if (realFolder(dir)) fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      // A link at .dp or .dp/trash is a choice of the person's, and nothing of dp's is behind it.
      if (!(e instanceof NoCopy)) logError(`Could not remove ${TRASH_FOLDER}/${name}:`, e);
    }
  }

  /** `gone` says of an apply whether it goes, by the time its folder last changed (ms) and its place in that order (0: the newest). The numbers do not tell: they need not be in order (`nextNumber`). `keep` stays. */
  private removeWhere(gone: (changedAt: number, place: number) => boolean, keep: ApplyCopy | null): void {
    try {
      const trash = this.folder(false);
      if (trash === null) return;
      const folders = fs
        .readdirSync(trash)
        .filter((name) => NAME_RE.test(name) && realFolder(path.join(trash, name)))
        .map((name) => ({ name, n: Number(NAME_RE.exec(name)![1]), at: fs.lstatSync(path.join(trash, name)).mtimeMs }))
        .sort((a, b) => b.at - a.at || b.n - a.n);
      for (const { name } of folders.filter(({ at }, place) => gone(at, place))) if (name !== keep?.name) this.remove(name);
    } catch (e) {
      if (!(e instanceof NoCopy)) logError(`Could not clear ${TRASH_FOLDER}:`, e);
    }
  }

  /** After an apply: keep the last `n`, and `keep`, the copy of that apply, whatever the clock says. Never throws. */
  keepLast(n = APPLIES_KEPT, keep: ApplyCopy | null = null): void {
    this.removeWhere((_at, place) => place >= n, keep);
  }

  /** At a start and after an apply: remove what is older than `TRASH_DAYS`, but not `keep`. Never throws. */
  dropOlderThan(now: number, keep: ApplyCopy | null = null): void {
    this.removeWhere((at) => at < now - TRASH_DAYS * DAY_MS, keep);
  }
}

/** The folder of one apply. The names below it are given by dp's code, never read from a file. */
export class ApplyCopy {
  constructor(
    private readonly store: Recovery,
    readonly name: string,
    private readonly mark: string,
  ) {}

  /** The folder as a person is told of it: `.dp/trash/apply-3`. */
  get shown(): string {
    return `${TRASH_FOLDER}/${this.name}`;
  }

  /** Its folder, or null when it is not there (removed by a limit or by hand), not a real folder, or another one under its name. */
  private at(): string | null {
    try {
      const trash = this.store.folder(false);
      const dir = trash === null ? null : path.join(trash, this.name);
      return dir !== null && realFolder(dir) && readPlainFile(path.join(dir, MARK_FILE))?.toString("utf-8") === this.mark ? dir : null;
    } catch {
      return null;
    }
  }

  there(): boolean {
    return this.at() !== null;
  }

  private need(): string {
    const dir = this.at();
    if (dir === null) throw new NoCopy(`${this.shown} is not there`);
    return dir;
  }

  /** Keep bytes at `parts`, for example `("code", "0")`. Throws `NoCopy`. */
  put(data: Buffer | string, ...parts: string[]): void {
    let dir = this.need();
    try {
      for (const name of parts.slice(0, -1)) {
        dir = path.join(dir, name);
        if (!present(dir)) fs.mkdirSync(dir, { mode: 0o700 });
        if (!realFolder(dir)) throw new NoCopy(`${this.shown}/${name} must be a plain folder`);
      }
      atomicWrite(path.join(dir, parts.at(-1)!), data, 0o600);
    } catch (e) {
      if (e instanceof NoCopy) throw e;
      throw new NoCopy(`dp cannot write ${this.shown} (${codeOf(e)})`);
    }
  }

  /** The bytes kept at `(folder, name)`, or null: not there, a link on the way, or not a plain file. */
  read(folder: string, name: string): Buffer | null {
    const dir = this.at();
    return dir !== null && realFolder(path.join(dir, folder)) ? readPlainFile(path.join(dir, folder, name)) : null;
  }

  /** Where the applied draft is in it, to read it; null when it is not there. */
  draftFolder(): string | null {
    const dir = this.at();
    return dir !== null && present(path.join(dir, "draft")) ? path.join(dir, "draft") : null;
  }

  /** The key of `draft/` as it is there (`folderPrint`); "" when it is not there or cannot be read. */
  draftPrint(): string {
    try {
      const dir = this.draftFolder();
      return dir === null ? "" : folderPrint(dir);
    } catch {
      return "";
    }
  }

  /** Move `folder` in as `draft/`, whole and with one rename, so that a link in it stays a link. Throws `NoCopy` (another disk, no permission), and nothing has moved then. */
  take(folder: string): void {
    const to = path.join(this.need(), "draft");
    if (present(to)) throw new NoCopy(`${this.shown}/draft is there already`);
    try {
      fs.renameSync(folder, to);
    } catch (e) {
      throw new NoCopy(`the draft's folder cannot be moved to ${this.shown} (${codeOf(e)})`);
    }
  }

  /** Move `draft/` back out to `folder`, which must not be there. */
  give(folder: string): void {
    const from = this.draftFolder();
    if (from === null) throw new NoCopy(`${this.shown}/draft is not there`);
    fs.renameSync(from, folder);
  }

  remove(): void {
    if (this.there()) this.store.remove(this.name);
  }
}
