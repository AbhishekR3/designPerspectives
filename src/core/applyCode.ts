/**
 * The files of the code folder that the apply of a draft writes, and how undo and redo put them back (DRF-01).
 *
 * A file is written only while it holds what the step it belongs to left there. Undo puts back what a file held before the apply only
 * when it still holds what the apply wrote; redo writes the planned edit again only when the file holds what it held before. Any other
 * file was changed by someone since: it is left as it is and named, with why. Where a file is, and whether dp may write there, is
 * looked at again each time (`safePath`, `inProtectedFolder`).
 */

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { CodePlan, inProtectedFolder, PROTECTED_MESSAGE, safePath } from "./codeFiles.js";
import { writeCodeFile } from "./codeMap.js";
import { missingFolders, removeEmptyFolder, type FileJournal } from "./fileJournal.js";
import { ModelError } from "./modelEdits.js";
import type { Project, StepWay } from "./project.js";
import { atomicWrite } from "./util.js";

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
}

export interface CodeOutcome {
  restored: string[];
  left: { path: string; reason: string }[];
}

const hashOf = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex");
const codeOf = (e: unknown): string => {
  const code = (e as NodeJS.ErrnoException).code;
  return code ? ` (${code})` : "";
};

export class AppliedCode {
  private files: CodeFile[] = [];
  /** Until the first write: what each file held. */
  private bytes: (Buffer | null)[] = [];

  /** `plan`: the draft's planned edits. A file that is already as planned is none of the apply's. Reads only; throws a ModelError that names the file. */
  constructor(
    private readonly main: Project,
    plan: CodePlan | null,
  ) {
    // What a file will hold once the edits before it are written: two paths can lead to one file.
    const written = new Map<string, Buffer | null>();
    for (const [rel, p] of plan?.files() ?? []) {
      this.named(rel, "redo", () => {
        const target = safePath(main.codeRoot, rel);
        const on = written.has(target) ? null : fs.existsSync(target);
        const was = on === null ? written.get(target)! : on ? fs.readFileSync(target) : null;
        const content = p.change === "deleted" ? null : plan!.content(rel);
        if (content === null && p.change !== "deleted") {
          throw new ModelError(`The planned text of ${rel} cannot be read from the draft. Plan that change again, or take it out of the draft. Nothing was applied.`);
        }
        if (content === null ? !was : was?.toString("utf-8") === content) return;
        this.files.push({ rel, target, before: was && hashOf(was), after: content === null ? null : hashOf(content), mode: on ? fs.statSync(target).mode & 0o7777 : 0o644, folders: [] });
        this.bytes.push(was);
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

  /** What each file held before the apply, by its number (null: it was not there), as far as the disk still holds it. */
  *contentsBefore(): Iterable<{ rel: string; data: Buffer | null; removed: boolean }> {
    for (const [i, f] of this.files.entries()) yield { rel: f.rel, data: this.bytes[i] ?? null, removed: f.after === null };
  }

  /** Before a redo: read what the files hold, for a new copy. */
  readAgain(): void {
    this.bytes = this.files.map((f) => {
      let held: Buffer | null = null;
      this.named(f.rel, "redo", () => {
        const now = this.look(f);
        if ("data" in now && now.data && hashOf(now.data) === f.before) held = now.data;
      });
      return held;
    });
  }

  /** Write the planned edits, for the first time or again. `plan`: the draft's, null when it is not there. The first time, a file that cannot be written refuses the apply (a ModelError); a redo leaves a file that was changed since. */
  write(first: boolean, plan: CodePlan | null, journal: FileJournal): CodeOutcome {
    const out = this.each("redo", journal, (f) => {
      const content = plan?.content(f.rel) ?? null;
      return content !== null && hashOf(content) === f.after ? Buffer.from(content, "utf-8") : null;
    });
    this.bytes = [];
    if (first && out.left[0]) throw new ModelError(`Could not write ${out.left[0].path} in the code folder: ${out.left[0].reason} Nothing was applied.`);
    return out;
  }

  /** Put back what the files held before the apply. `read`: the copy of file number `i`; null when there is no copy at all, and then every file is left. */
  putBack(read: ((i: number) => Buffer | null) | null, journal: FileJournal): CodeOutcome {
    if (!read) return { restored: [], left: this.files.map((f) => ({ path: f.rel, reason: "dp has no copy of what it held before." })) };
    return this.each("undo", journal, (f) => {
      const data = read(this.files.indexOf(f));
      return data && hashOf(data) === f.before ? data : null;
    });
  }

  private each(way: StepWay, journal: FileJournal, content: (f: CodeFile) => Buffer | null): CodeOutcome {
    const out: CodeOutcome = { restored: [], left: [] };
    for (const f of way === "undo" ? [...this.files].reverse() : this.files) {
      this.named(f.rel, way, () => {
        const reason = this.change(f, way, journal, content);
        if (reason === "") out.restored.push(f.rel);
        else if (reason) out.left.push({ path: f.rel, reason });
      });
    }
    out.restored.sort();
    out.left.sort((a, b) => (a.path < b.path ? -1 : 1));
    return out;
  }

  /** Bring one file to the other side of the step. "": done; null: it is there already; else why it is left. */
  private change(f: CodeFile, way: StepWay, journal: FileJournal, content: (f: CodeFile) => Buffer | null): string | null {
    const [from, to] = way === "undo" ? [f.after, f.before] : [f.before, f.after];
    const now = this.look(f);
    if ("reason" in now) return now.reason;
    const held = now.data && hashOf(now.data);
    if (held === to) return null;
    if (held !== from) {
      const since = way === "undo" ? "the draft was applied" : "the apply was undone";
      return held === null ? `It was removed after ${since}.` : from === null ? `A file with that name was made after ${since}.` : `It was changed after ${since}.`;
    }
    const data = to === null ? null : content(f);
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
      writeCodeFile(this.main.codeRoot, f.rel, data.toString("utf-8"), null);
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
    try {
      if (safePath(main.codeRoot, f.rel) !== f.target) return { reason: "Its path leads somewhere else than when the draft was applied (a link)." };
    } catch (e) {
      if (e instanceof ModelError) return { reason: e.message };
      throw e;
    }
    if (inProtectedFolder(main.codeRoot, f.rel, [main.dir, path.join(main.root, ".dp")])) return { reason: PROTECTED_MESSAGE };
    let st: fs.Stats;
    try {
      st = fs.lstatSync(f.target);
    } catch (e) {
      // ENOTDIR: a file is where one of its folders was.
      if (["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")) return { data: null, mode: 0 };
      throw e;
    }
    return st.isFile() ? { data: fs.readFileSync(f.target), mode: st.mode & 0o7777 } : { reason: "There is something else than a file at its place." };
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
