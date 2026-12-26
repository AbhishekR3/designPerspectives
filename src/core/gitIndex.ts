/**
 * Git's index (`.git/index`, what is staged) around a commit that dp makes (DRF-07). Git commits a new file by name only once it knows
 * it, so dp tells it first (`git add --intent-to-add`). When the commit then does not work, for example because a hook refused it, the
 * index is put back as it was, byte for byte: what a person had staged, and git's own notes in it.
 *
 * It is written by git's own rules: only while dp holds `index.lock`, and only when nobody changed the index since. When somebody did
 * (another program, a hook), git itself takes out only the entries that dp added, and brings back the ones that had to go for them:
 * the index cannot hold a file and a folder of the same name.
 */

import fs from "node:fs";
import path from "node:path";
import { runGitWrite } from "./gitWriteRun.js";
import type { GitPlace } from "./gitPlace.js";
import { gitText } from "./gitRun.js";
import { readPlainFile } from "./util.js";

const TIME_LIMIT_MS = 30_000;

const same = (a: Buffer | null, b: Buffer | null): boolean => a === b || (a !== null && b !== null && a.equals(b));

/** The entries: "<mode> <id> <stage>\t<path>". */
const rowsOf = (place: GitPlace): string[] => gitText(place.top, ["ls-files", "-z", "--stage"]).split("\0").filter(Boolean);
const pathOf = (row: string): string => row.slice(row.indexOf("\t") + 1);

const foldersAbove = (file: string): string[] => {
  const parts = file.split("/");
  return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join("/"));
};
/** Whether a path cannot be in the index beside these: one of them is a folder on its way, or it is a folder on theirs. */
function clashWith(files: ReadonlySet<string>): (file: string) => boolean {
  const folders = new Set([...files].flatMap(foldersAbove));
  return (file) => folders.has(file) || foldersAbove(file).some((dir) => files.has(dir));
}

export class IndexBefore {
  private readonly file: string;
  private readonly bytes: Buffer | null;
  private readonly stat: fs.Stats | undefined;
  private readonly rows: string[];
  private added: ReadonlySet<string> = new Set();
  /** The index as dp's own `add` left it; undefined: something else changed with it, so its bytes are not dp's to put back. */
  private left: Buffer | null | undefined;

  constructor(private readonly place: GitPlace) {
    this.file = path.join(place.gitDir, "index");
    this.stat = fs.lstatSync(this.file, { throwIfNoEntry: false });
    this.bytes = readPlainFile(this.file);
    this.rows = rowsOf(place);
  }

  /** Called when `add` has ended, also when it failed. `paths`: what it was to add, from the top folder. */
  afterAdd(paths: readonly string[]): void {
    this.added = new Set(paths);
    const left = readPlainFile(this.file);
    try {
      const others = rowsOf(this.place).filter((r) => !this.added.has(pathOf(r)));
      const replaced = clashWith(this.added);
      const kept = this.rows.filter((r) => !replaced(pathOf(r)));
      if (others.length === kept.length && others.every((r, i) => r === kept[i])) this.left = left;
    } catch {
      // Git did not say, so putting it back is git's own work.
    }
  }

  /**
   * Put the old bytes back while the index is still as dp's own `add` left it. False: it is not. Also right when nobody knows whether the
   * commit was made: git writes the index with it, so then it is not as dp left it.
   */
  putBackBytes(): boolean {
    return same(readPlainFile(this.file), this.bytes) || (this.left !== undefined && this.swap(this.left));
  }

  /** Only after a commit that was not made. False: dp could not, and git still has the new files marked as to be added. */
  async putBack(): Promise<boolean> {
    if (this.putBackBytes()) return true;
    // Only what is still as `add --intent-to-add` leaves it: no content yet. A person may have staged the file itself since.
    const empty = gitText(this.place.top, ["hash-object", "-t", "blob", "--stdin"], { input: "" }).trim();
    const now = rowsOf(this.place);
    const out = new Set(now.filter((r) => this.added.has(pathOf(r)) && r.split(" ")[1] === empty).map(pathOf));
    if (!out.size) return true;
    const stay = new Set(now.map(pathOf).filter((p) => !out.has(p)));
    const [replaced, taken] = [clashWith(out), clashWith(stay)];
    const back = this.rows.filter((r) => replaced(pathOf(r)) && !stay.has(pathOf(r)) && !taken(pathOf(r)));
    const done = await runGitWrite({
      top: this.place.top,
      args: ["update-index", "-z", "--index-info"],
      // Mode 0 takes a path out, whatever the ID beside it.
      input: [...[...out].map((p) => `0 ${empty}\t${p}`), ...back].map((row) => `${row}\0`).join(""),
      timeoutMs: TIME_LIMIT_MS,
      hooks: false,
    });
    return done.ok;
  }

  /** The old bytes for `now`, if the index is still that. */
  private swap(now: Buffer | null): boolean {
    const lock = `${this.file}.lock`;
    let fd: number;
    try {
      fd = fs.openSync(lock, "wx", 0o600);
    } catch {
      return false; // another git command is at it
    }
    let held = true;
    try {
      if (!same(readPlainFile(this.file), now)) return false;
      if (this.bytes === null || !this.stat) {
        fs.unlinkSync(this.file); // there was none
        return true;
      }
      fs.writeFileSync(fd, this.bytes);
      fs.fchmodSync(fd, this.stat.mode & 0o777);
      // Git trusts a file's times only when they are older than the index: with a later time a change made meanwhile could be missed.
      const at = Math.floor(this.stat.mtimeMs / 1000);
      fs.futimesSync(fd, at, at);
      fs.renameSync(lock, this.file);
      held = false; // from now on a lock there is somebody else's
      return true;
    } catch {
      return false;
    } finally {
      fs.closeSync(fd);
      if (held) fs.rmSync(lock, { force: true });
    }
  }
}
