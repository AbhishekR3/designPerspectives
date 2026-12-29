/**
 * Files as they are before a write, so that a write of several files is all or nothing: `keep` each file before it is written or
 * removed, and `restore` puts all of them back when a later one fails (project.ts for the model files, applyStep.ts for an apply).
 */

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { logError } from "./logContext.js";
import { atomicWrite } from "./util.js";

/** The folders above `file` that are not there, the innermost first: what a write of `file` makes. */
export function missingFolders(file: string): string[] {
  const out: string[] = [];
  for (let d = path.dirname(file); !fs.existsSync(d) && path.dirname(d) !== d; d = path.dirname(d)) out.push(d);
  return out;
}

/** Remove a folder when it is empty; one that holds something, or is not there, stays as it is. */
export function removeEmptyFolder(dir: string): void {
  try {
    fs.rmdirSync(dir);
  } catch {
    /* not there, not empty, or a link */
  }
}

/** What was at a name: nothing (null), a plain file, or a link with where it points; "other": something else, which cannot be put back. */
type Was = { data: Buffer; mode: number } | { link: string } | "other" | null;

/** Where a link points; null when `file` is no link. */
function linkAt(file: string): string | null {
  try {
    return fs.readlinkSync(file);
  } catch {
    return null;
  }
}

export class FileJournal {
  /** What each write met, in the order of the writes: a folder that was not there, or a file with what was at its name. */
  private readonly log: ({ folder: string } | { file: string; was: Was })[] = [];
  private readonly known = new Set<string>();

  /** Record `file` before it is written or removed. Of a link it is the link: a write puts a file in its place and never changes what it points to (`atomicWrite`). */
  readonly keep = (file: string): void => {
    if (this.known.has(file)) return;
    const was = this.look(file);
    for (const folder of missingFolders(file).reverse()) this.log.push({ folder });
    this.log.push({ file, was });
    this.known.add(file);
  };

  /** Nothing was recorded, so nothing was written yet. */
  get empty(): boolean {
    return this.log.length === 0;
  }

  private look(file: string): Was {
    let st: fs.Stats;
    try {
      st = fs.lstatSync(file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      return null;
    }
    if (st.isSymbolicLink()) return { link: fs.readlinkSync(file) };
    return st.isFile() ? { data: fs.readFileSync(file), mode: st.mode & 0o7777 } : "other";
  }

  /**
   * Put back what differs, with its permissions, and remove the folders that were made and are empty again: the last write first, so
   * that a folder made where a file was is gone before the file comes back. Returns whether all of it is as it was: false when
   * something could not be put back (it is logged, and the rest still runs) or was not recorded.
   */
  restore(): boolean {
    let whole = true;
    for (const entry of [...this.log].reverse()) {
      if ("folder" in entry) {
        removeEmptyFolder(entry.folder);
        continue;
      }
      try {
        if (!this.putBack(entry.file, entry.was)) whole = false;
      } catch (e) {
        whole = false;
        logError(`Could not restore ${entry.file}:`, e);
      }
    }
    return whole;
  }

  private putBack(file: string, was: Was): boolean {
    if (was === "other") return false;
    if (was === null) fs.rmSync(file, { force: true });
    else if ("link" in was) {
      if (linkAt(file) !== was.link) putLink(file, was.link);
    } else if (!fs.existsSync(file) || !was.data.equals(fs.readFileSync(file))) atomicWrite(file, was.data, was.mode);
    else if ((fs.statSync(file).mode & 0o7777) !== was.mode) fs.chmodSync(file, was.mode);
    return true;
  }
}

/** A link at `file`, in place of whatever file is there, with one rename. */
function putLink(file: string, to: string): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(6).toString("hex")}.tmp`);
  fs.symlinkSync(to, tmp);
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}
