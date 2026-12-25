/**
 * What an apply takes away, kept so that undo can bring it back (DRF-01): one folder for each apply in `.dp/trash/`, outside git.
 *
 *   .dp/trash/.gitignore            `*`
 *   .dp/trash/apply-<n>/apply.json  for a person who recovers by hand: which draft, when, and what is where
 *   .dp/trash/apply-<n>/draft/      the applied draft, moved here whole (of a draft that stayed: a copy of its model files)
 *   .dp/trash/apply-<n>/main/       the main model's files before the apply
 *   .dp/trash/apply-<n>/code/<i>    what each code file held before, by the numbers of apply.json
 *   .dp/trash/apply-<n>/threads/    the comment threads the apply deleted
 *   .dp/trash/apply-<n>/import/     the import's ledger, pending ledger and review file before
 *
 * It can hold whatever the code and the draft hold, secrets included, so the folders are closed to other accounts (0700) and so
 * are the files dp writes (0600). The last `APPLIES_KEPT` applies are kept, for at most `TRASH_DAYS` days.
 *
 * Every level from the project down is looked at before each use and must be a real folder: nothing is read, written or removed
 * through a link, and only a folder named `apply-<digits>` is ever removed. Nothing here says where something goes back to: dp never
 * reads a path from these files. What the steps of the undo history know is held in memory (applyStep.ts), so after a restart
 * these folders serve a person only.
 */

import { createHash } from "node:crypto";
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
/** At most nine digits: a folder made by hand cannot push the numbers past what a number holds. */
const NAME_RE = /^apply-(\d{1,9})$/;
const NUMBER_MAX = 999_999_999;

/** A copy cannot be made or kept; the message says why, as the end of a sentence ("dp cannot write .dp/trash (EACCES)"). */
export class NoCopy extends Error {}

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? "error";

function lstat(file: string): fs.Stats | null {
  return fs.lstatSync(file, { throwIfNoEntry: false }) ?? null;
}

/**
 * A key of everything a folder holds: the names, the bytes of the files and where links point (a link is never followed). Two folders
 * with the same key hold the same. The file macOS leaves in a folder that was looked at does not count. Throws when something cannot be read.
 */
export function folderPrint(dir: string): string {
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
      for (const name of fs.readdirSync(at).sort()) if (name !== ".DS_Store") walk(path.join(at, name), `${rel}/${name}`);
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

  /** The names of the applies, the newest first; whatever has such a name. */
  private names(trash: string): string[] {
    const numberOf = (name: string): number => Number(NAME_RE.exec(name)![1]);
    return fs
      .readdirSync(trash)
      .filter((n) => NAME_RE.test(n))
      .sort((a, b) => numberOf(b) - numberOf(a));
  }

  /** A new, empty folder for one apply. `from`: the folder that will be moved into it, which must be on the same disk. Throws `NoCopy`. */
  open(from: string | null): ApplyCopy {
    const trash = this.folder(true)!;
    try {
      if (from !== null && fs.lstatSync(from).dev !== fs.lstatSync(trash).dev) throw new NoCopy(`${TRASH_FOLDER} is on another disk than the draft`);
      const newest = this.names(trash)[0];
      const n = newest === undefined ? 1 : Number(NAME_RE.exec(newest)![1]) + 1;
      if (n > NUMBER_MAX) throw new NoCopy(`the numbers in ${TRASH_FOLDER} are used up`);
      fs.mkdirSync(path.join(trash, `apply-${n}`), { mode: 0o700 }); // fails when something is there
      return new ApplyCopy(this, `apply-${n}`);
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

  private removeWhere(gone: (dir: string, place: number) => boolean): void {
    try {
      const trash = this.folder(false);
      if (trash === null) return;
      const folders = this.names(trash).filter((n) => realFolder(path.join(trash, n)));
      for (const name of folders.filter((n, place) => gone(path.join(trash, n), place))) this.remove(name);
    } catch (e) {
      if (!(e instanceof NoCopy)) logError(`Could not clear ${TRASH_FOLDER}:`, e);
    }
  }

  /** After an apply: keep the last `n`. Never throws. */
  keepLast(n = APPLIES_KEPT): void {
    this.removeWhere((_dir, place) => place >= n);
  }

  /** At a start: remove what is older than `days`, by the time the folder last changed. Never throws. */
  dropOlderThan(now: number, days = TRASH_DAYS): void {
    this.removeWhere((dir) => fs.lstatSync(dir).mtimeMs < now - days * DAY_MS);
  }
}

/** The folder of one apply. The names below it are given by dp's code, never read from a file. */
export class ApplyCopy {
  constructor(
    private readonly store: Recovery,
    private readonly name: string,
  ) {}

  /** The folder as a person is told of it: `.dp/trash/apply-3`. */
  get shown(): string {
    return `${TRASH_FOLDER}/${this.name}`;
  }

  /** Its folder, or null when it is not there (removed by a limit or by hand) or not a real folder. */
  private at(): string | null {
    try {
      const trash = this.store.folder(false);
      const dir = trash === null ? null : path.join(trash, this.name);
      return dir !== null && realFolder(dir) ? dir : null;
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
    this.store.remove(this.name);
  }
}
