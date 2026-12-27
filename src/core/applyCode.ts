/**
 * The files of the code folder that the apply of a draft writes, and how undo and redo put them back (DRF-01).
 *
 * A file is written only while it holds what the step it belongs to left there. Undo puts back what a file held before the apply only
 * when it still holds what the apply wrote; redo writes the planned edit again only when the file holds what it held before. Any other
 * file was changed by someone since: it is left as it is and named, with why. Where a file is, and whether dp may write there, is
 * looked at again each time (`safePath`, `inProtectedFolder`), and so is the code folder itself: one that is gone is never made again.
 */

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { codeFolderNow, CodePlan, inProtectedFolder, PROTECTED_MESSAGE, safePath } from "./codeFiles.js";
import { writeCodeFile } from "./codeMap.js";
import { missingFolders, removeEmptyFolder, type FileJournal } from "./fileJournal.js";
import { ModelError } from "./modelEdits.js";
import type { Project, StepWay } from "./project.js";
import { atomicWrite, present } from "./util.js";

interface CodeFile {
  /** Its path in the code folder, and where that really was when the draft was applied. */
  rel: string;
  target: string;
  /** The hashes of what it held before the apply and of what the apply wrote; null: no file. */
  before: string | null;
  after: string | null;
  /** The permissions it had before the apply. */
  mode: number;
  /** The folders that the apply made for it, the innermost first. */
  folders: string[];
  /** What the apply wrote, for a redo: only when an undo found that the draft plans something else by then. */
  applied?: Buffer;
}

export interface CodeOutcome {
  restored: string[];
  left: { path: string; reason: string }[];
}

/** One file as the copy of an apply keeps it. */
export interface KeptFile {
  path: string;
  /** What it held before the apply, as far as the disk still holds it; null: it does not, or there was no file (`existed`). */
  data: Buffer | null;
  existed: boolean;
  /** The apply removes it. */
  removed: boolean;
  /** Someone changed it since the last step, so this one leaves it alone. */
  left: boolean;
}

const hashOf = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex");
const codeOf = (e: unknown): string => {
  const code = (e as NodeJS.ErrnoException).code;
  return code ? ` (${code})` : "";
};

/** The permissions of a file that is made. */
const NEW_MODE = 0o644;

/** What is at `target`, a path with its links resolved (`safePath`). Null when that is not a plain file: a pipe is not opened, because reading one can wait for ever. */
function readFile(target: string): { data: Buffer | null; mode: number } | null {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(target);
  } catch (e) {
    // ENOTDIR: a file is where one of its folders was.
    if (["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")) return { data: null, mode: NEW_MODE };
    throw e;
  }
  return st.isFile() ? { data: fs.readFileSync(target), mode: st.mode & 0o7777 } : null;
}

export class AppliedCode {
  private files: CodeFile[] = [];
  /** Until the next write: what each file holds, for the copy. */
  private found: { data: Buffer | null; left: boolean }[] = [];
  /** Nothing was written yet. */
  private fresh = true;

  /** `plan`: the draft's planned edits. A file that is already as planned is none of the apply's. Reads only; throws a ModelError that names the file. */
  constructor(
    private readonly main: Project,
    plan: CodePlan | null,
  ) {
    const planned = [...(plan?.files() ?? [])];
    const noFolder = planned.length ? codeFolderNow(main) : null;
    if (noFolder !== null) throw new ModelError(`This draft holds planned code edits, and there is no folder to write them to. ${noFolder} Nothing was applied.`);
    // What a file will hold once the edits before it are written: two paths can lead to one file.
    const written = new Map<string, Buffer | null>();
    for (const [rel, p] of planned) {
      this.named(rel, "redo", () => {
        const target = safePath(main, rel);
        const on = written.has(target) ? { data: written.get(target)!, mode: NEW_MODE } : readFile(target);
        if (!on) throw new ModelError(`There is something else than a file at the place of ${rel} in the code folder. Nothing was applied.`);
        const was = on.data;
        const content = p.change === "deleted" ? null : plan!.content(rel);
        if (content === null && p.change !== "deleted") {
          throw new ModelError(`The planned text of ${rel} cannot be read from the draft. Plan that change again, or take it out of the draft. Nothing was applied.`);
        }
        if (content === null ? !was : was?.toString("utf-8") === content) return;
        this.files.push({ rel, target, before: was && hashOf(was), after: content === null ? null : hashOf(content), mode: on.mode, folders: [] });
        this.found.push({ data: was, left: false });
        written.set(target, content === null ? null : Buffer.from(content, "utf-8"));
      });
    }
  }

  get size(): number {
    return this.files.length;
  }

  /** The paths of the files, in the code folder. */
  paths(): string[] {
    return this.files.map((f) => f.rel);
  }

  /** The files, by their numbers, for the copy that a step makes before it writes. */
  toKeep(): KeptFile[] {
    return this.files.map((f, i) => ({ path: f.rel, data: this.found[i]?.data ?? null, existed: f.before !== null, removed: f.after === null, left: this.found[i]?.left ?? false }));
  }

  /** Before a redo: look at the files again. `plan`: the draft's planned edits. */
  readAgain(plan: CodePlan | null): void {
    // As in the constructor: what a file will hold once the edits before it are written.
    const written = new Map<string, Buffer | null>();
    this.found = this.files.map((f) => {
      let found = { data: null as Buffer | null, left: true };
      this.named(f.rel, "redo", () => {
        const at = written.has(f.target) ? { data: written.get(f.target)! } : this.look(f);
        if (!("data" in at)) return;
        const hash = at.data && hashOf(at.data);
        if (hash !== f.before && hash !== f.after) return;
        found = { data: hash === f.before ? at.data : null, left: false };
        written.set(f.target, hash === f.after ? at.data : this.planned(f, plan));
      });
      return found;
    });
  }

  /** What the apply wrote, from the draft while it still plans that. Null for a file that the apply removes, and when nothing holds it. */
  private planned(f: CodeFile, plan: CodePlan | null): Buffer | null {
    const content = f.after === null ? null : (plan?.content(f.rel) ?? null);
    return content !== null && hashOf(content) === f.after ? Buffer.from(content, "utf-8") : (f.applied ?? null);
  }

  /** Write the planned edits, for the first time or again. `plan`: the draft's, null when it is not there. The first time, a file that cannot be written refuses the apply (a ModelError); a redo leaves a file that was changed since. */
  write(plan: CodePlan | null, journal: FileJournal): CodeOutcome {
    const out = this.each("redo", journal, (f) => this.planned(f, plan));
    const first = this.fresh;
    this.fresh = false;
    this.found = [];
    if (first && out.left[0]) throw new ModelError(`Could not write ${out.left[0].path} in the code folder: ${out.left[0].reason} Nothing was applied.`);
    return out;
  }

  /** Put back what the files held before the apply. `read`: the copy of file number `i`; null when there is no copy at all, and then every file is left. `plan`: the draft's planned edits by then. */
  putBack(read: ((i: number) => Buffer | null) | null, plan: CodePlan | null, journal: FileJournal): CodeOutcome {
    if (!read) return { restored: [], left: this.files.map((f) => ({ path: f.rel, reason: "dp has no copy of what it held before." })) };
    for (const f of this.files) {
      if (f.after === null || this.planned(f, plan)) continue;
      this.named(f.rel, "undo", () => {
        const now = this.look(f);
        if ("data" in now && now.data && hashOf(now.data) === f.after) f.applied = now.data;
      });
    }
    return this.each("undo", journal, (f, i) => {
      const data = read(i);
      return data && hashOf(data) === f.before ? data : null;
    });
  }

  /** `content`: what goes into file number `i`. */
  private each(way: StepWay, journal: FileJournal, content: (f: CodeFile, i: number) => Buffer | null): CodeOutcome {
    const out: CodeOutcome = { restored: [], left: [] };
    const files = [...this.files.entries()];
    for (const [i, f] of way === "undo" ? files.reverse() : files) {
      this.named(f.rel, way, () => {
        const reason = this.change(f, way, journal, () => content(f, i));
        if (reason === "") out.restored.push(f.rel);
        else if (reason) out.left.push({ path: f.rel, reason });
      });
    }
    out.restored.sort();
    out.left.sort((a, b) => (a.path < b.path ? -1 : 1));
    return out;
  }

  /** Bring one file to the other side of the step. "": done; null: it is there already; else why it is left. */
  private change(f: CodeFile, way: StepWay, journal: FileJournal, content: () => Buffer | null): string | null {
    const [from, to] = way === "undo" ? [f.after, f.before] : [f.before, f.after];
    // Where it is can be told only now: a file before it can have made its folder, in other letters on a disk that ignores case.
    if (this.fresh) f.target = safePath(this.main, f.rel);
    const now = this.look(f);
    if ("reason" in now) return now.reason;
    const held = now.data && hashOf(now.data);
    if (held === to) return null;
    if (held !== from) {
      // At a redo dp cannot know when: a file that was changed before the undo was left by it, and holds the same now.
      if (way === "redo" && !this.fresh) {
        return held === null ? "It is not there any more." : from === null ? "There is a file with that name, and there was none before the apply." : "It does not hold what it held before the apply.";
      }
      const since = way === "undo" ? "the draft was applied" : "the apply began";
      return held === null ? `It was removed after ${since}.` : from === null ? `A file with that name was made after ${since}.` : `It was changed after ${since}.`;
    }
    const data = to === null ? null : content();
    if (to !== null && !data) return way === "undo" ? "dp has no copy of what it held before." : "The draft does not hold the planned text any more.";
    journal.keep(f.target);
    if (!data) {
      fs.rmSync(f.target, { force: true });
      // Only the folders that the apply made, and only while they are empty.
      if (way === "undo") for (const dir of f.folders) removeEmptyFolder(dir);
    } else if (way === "undo") {
      // A file that is there keeps the permissions it has; one that the apply removed gets those it had.
      atomicWrite(f.target, data, now.data ? now.mode : f.mode);
    } else if (now.data) {
      writeCodeFile(this.main, f.rel, data.toString("utf-8"), null);
    } else {
      const made = missingFolders(f.target);
      f.folders = [...made, ...f.folders.filter((d) => !made.includes(d))].sort((a, b) => b.length - a.length);
      atomicWrite(f.target, data);
    }
    return "";
  }

  /** What is at a file's place, or why dp leaves it alone. */
  private look(f: CodeFile): { data: Buffer | null; mode: number } | { reason: string } {
    const { main } = this;
    const noFolder = codeFolderNow(main);
    if (noFolder !== null) return { reason: noFolder };
    try {
      const at = safePath(main, f.rel);
      // Where nothing is, only the letters can differ: the folder that gave them is not there (see `change`).
      if (at !== f.target && (at.toLowerCase() !== f.target.toLowerCase() || present(at))) return { reason: "Its path leads somewhere else than when the draft was applied (a link)." };
    } catch (e) {
      if (e instanceof ModelError) return { reason: e.message };
      throw e;
    }
    if (inProtectedFolder(main, f.rel, [main.dir, path.join(main.root, ".dp")])) return { reason: PROTECTED_MESSAGE };
    return readFile(f.target) ?? { reason: "There is something else than a file at its place." };
  }

  /** Run `work` on one file. An error of the file system (ENOTDIR, EACCES) comes out as a ModelError that names the file, not the absolute path. */
  private named(rel: string, way: StepWay, work: () => void): void {
    try {
      work();
    } catch (e) {
      if (e instanceof ModelError) throw e;
      throw new ModelError(`Could not write ${rel} in the code folder${codeOf(e)}. Nothing was ${way === "undo" ? "undone" : "applied"}.`);
    }
  }
}
