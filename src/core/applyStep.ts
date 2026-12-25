/**
 * The apply of a draft as one step of main's history (DRF-01): what it does beside writing the model, and how undo takes all of it
 * back. `Drafts.apply` makes it and passes it to `Project.edit`, which calls it for the apply, each undo and each redo (`StepEffect`).
 *
 * The apply, in this order: a copy of what it takes away (recovery.ts), the code files (applyCode.ts), the model, the held items of an
 * import that is applied in part (the draft stays), the import's records, the comment threads a person chose to delete, and last the
 * draft, moved whole into the copy. When any of it fails, all of it is put back, and there is no step.
 *
 * Undo: the draft and the import's records, the model, the code files, the threads. Redo: the same way again, but the threads stay.
 * Both are all or nothing, except for what was changed since: a file that no longer holds what the step before left in it stays as it
 * is and is named in the report.
 * - The draft comes back byte for byte under its ID, which no new draft gets meanwhile (`Drafts.create`). Redo is refused once a person
 *   has worked on it again: applying it is then the way.
 * - When the copy is gone (only the last applies are kept), or none could be made, undo brings back the model and the threads and says so.
 * - A draft that stayed (a partial apply) gets its files back as they were. When it was changed since, its content stays and its copy of
 *   main (`base/`) becomes main as the undo leaves it, and the items that the apply took out of the review come back in it as accepted:
 *   with the newer `base/`, the next apply would read them as "main removed this" and drop them without a word. `base/` changes before
 *   main on an undo and after it on a redo, so a crash in between leaves changes that are in main already, never a base ahead of main.
 *
 * What a step knows is held in memory: paths, hashes, the threads, the import's records and the files of a draft that stayed. Only the
 * applied draft and the contents of the code files are read from the copy again, and only when their hashes are the recorded ones.
 */

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { foldApplied, dropPending, dropReview, ledgerPath, linkedOut, pendingPath, refuseLinkedOut, reviewPath } from "../import/lastImport.js";
import { AppliedCode } from "./applyCode.js";
import { hashesIn } from "./attachmentRefs.js";
import { CodePlan } from "./codeFiles.js";
import type { CommentStore } from "./comments.js";
import { BASE_DIR, DraftFiles, modelFilesFor, readModelFiles, writeModelFiles, type ModelFiles } from "./draftFiles.js";
import { FileJournal, removeEmptyFolder } from "./fileJournal.js";
import { logError } from "./logContext.js";
import { ModelError } from "./modelEdits.js";
import { NotFound, WORKSPACE_FILE, type ModelSource, type Project, type StepEffect, type StepWay } from "./project.js";
import { APPLIES_KEPT, folderPrint, NoCopy, Recovery, TRASH_DAYS, type ApplyCopy } from "./recovery.js";
import type { RecordCopy } from "./recordFiles.js";
import { atomicWrite, present, readPlainFile, realFolder, stableJson } from "./util.js";
import type { Workspace } from "./workspace.js";
import type { UndoneApply } from "../shared/types.js";

/** Comment threads to delete with an apply: `wanted` are their IDs, and `whyNot` says of one why it stays (null: it goes), given the model before and after. */
export interface ThreadRemoval {
  store: CommentStore;
  wanted: readonly string[];
  whyNot(before: Workspace, after: Workspace): (id: string) => string | null;
}

export interface ApplyJob {
  main: Project;
  /** The draft: its ID, title and folder. */
  id: string;
  title: string;
  folder: string;
  /** The draft's planned code edits; null: they are not part of this apply. */
  plan: CodePlan | null;
  /** Of an import that is applied in part. Null: the whole draft is applied and goes. */
  partial: {
    /** Write the held items as the draft, and main as its copy of main. */
    keep(): void;
    /** The review forgets the items that reached main. */
    applied(): void;
    /** They come back in a review that was changed since; `before`: its text before the apply. */
    undone(before: string): void;
    /** Refuse (ModelError) when a file of the draft is a link. */
    refuseLinks(): void;
  } | null;
  threads: ThreadRemoval | null;
  /** Forget what this process holds of the draft. */
  forget(): void;
  /** The clock (ms). */
  now(): number;
}

/** The bytes of a file beside the model; null: it is not there; "other": a link or a folder is, which dp leaves alone. */
type Held = Buffer | null | "other";
const RECORDS = ["ledger", "pending", "review"] as const;
type Records = Record<(typeof RECORDS)[number], Held>;

const held = (file: string): Held => readPlainFile(file) ?? (present(file) ? "other" : null);
const same = (a: Held, b: Held): boolean => a === b || (Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.equals(b));
const codeOf = (e: unknown): string => {
  const code = (e as NodeJS.ErrnoException).code;
  return code ? ` (${code})` : "";
};

/** What a step leaves behind for the next undo or redo. */
interface State {
  copy: ApplyCopy | null;
  /** Why there is no copy, as the end of a sentence. */
  noCopy: string;
  /** Where the applied draft is: in the copy, back in its place, or nowhere. "kept": it stayed. */
  draft: "copy" | "back" | "gone" | "kept";
  /** The key of the draft's folder as the last undo left it: a redo needs it unchanged. Null: the undo left no draft, or the step is not undone. */
  print: string | null;
  /** The import's records on this side of the step and on the other one; null when `architecture/import/` leads out of the project. */
  records: { now: Records; other: Records } | null;
  /** The same for the files of a draft that stayed. */
  files: { now: DraftFiles; other: DraftFiles } | null;
  /** The deleted threads that an undo brings back. */
  threads: RecordCopy[];
}

export class AppliedDraft implements StepEffect {
  readonly kind = "apply";
  readonly what: string;
  /** What the apply did with the threads it was asked to delete. */
  readonly threadsDeleted: string[] = [];
  readonly threadsKept: { id: string; reason: string }[] = [];

  private readonly store: Recovery;
  private readonly code: AppliedCode;
  /** Main before the apply. */
  private readonly mainBefore: Pick<ModelSource, "workspace" | "sidecar" | "decisions">;
  private first = true;
  private state: State;
  /** The key of the draft's folder as it was applied, and the stored files that the draft refers to. */
  private print = "";
  private readonly refs = new Set<string>();
  /** Absolute paths of what the apply wrote or removed beside the model. */
  private wrote: string[] = [];

  // Of the step that is being taken:
  private next: State;
  private journal = new FileJournal();
  /** What takes back what the journal does not know (a folder that moved, a thread), in the order it was done. */
  private back: (() => void)[] = [];
  /** What is left to clear away once the step is taken. */
  private onceDone: (() => void)[] = [];
  private outcome: UndoneApply;
  private notes: string[] = [];
  /** Main's files before the first apply. */
  private mainFiles: ModelFiles = new Map();

  /** Looks at the draft and the code folder, and changes nothing. Throws a ModelError when a planned code file cannot be read. */
  constructor(private readonly job: ApplyJob) {
    const { main, title } = job;
    this.what = `the apply of draft "${title}"`;
    this.store = new Recovery(main.root);
    this.mainBefore = { workspace: main.workspace, sidecar: main.sidecar, decisions: main.decisions };
    this.code = new AppliedCode(main, job.plan);
    this.next = this.state = { copy: null, noCopy: "", draft: job.partial ? "kept" : "back", print: null, records: null, files: null, threads: [] };
    this.outcome = this.nothingYet();
  }

  /** The ID of the draft: no other draft may get it while this step is in the history. */
  get id(): string {
    return this.job.id;
  }

  /** What undoing the apply would bring back. */
  get undoes(): { undo: "all" | "model"; undoReason?: string } {
    const { copy, noCopy } = this.state;
    return copy || (this.job.partial && !this.code.size) ? { undo: "all" } : { undo: "model", undoReason: noCopy };
  }

  /** What the apply wrote or removed in `architecture/`, relative to the project folder; a draft that went is its folder. */
  written(): string[] {
    const { main } = this.job;
    return [...new Set(this.wrote)].map((f) => path.relative(main.root, f).split(path.sep).join("/")).sort();
  }

  /** The files of the code folder that the apply wrote or removed. */
  codeWritten(): string[] {
    return this.code.paths().sort();
  }

  *hashes(): Iterable<string> {
    const { draft, files, threads } = this.state;
    if (draft !== "gone") yield* this.refs;
    for (const f of files ? [files.now, files.other] : []) for (const [, data] of f.entries()) yield* hashesIn(data.toString("utf-8"));
    for (const t of threads) yield* hashesIn(t.data.toString("utf-8"));
  }

  // ---------------------------------------------------------------- the step

  check(way: StepWay): void {
    if (this.first) return;
    const { job, state } = this;
    const { records } = state;
    if (records && RECORDS.some((r) => !same(records.now[r], records.other[r]))) refuseLinkedOut(job.main.dir);
    if (job.partial && present(job.folder)) job.partial.refuseLinks();
    if (way === "undo" || state.print === null) return;
    if (!present(job.folder)) throw new ModelError(`The draft "${job.title}" was removed since its apply was undone, so that apply cannot be done again.`);
    const now = this.readRecords();
    const asLeft = state.print !== "" && printOf(job.folder) === state.print && (["pending", "review"] as const).every((r) => !records || (now && same(now[r], records.now[r])));
    if (!asLeft) throw new ModelError(`The draft "${job.title}" was changed since its apply was undone, so that apply cannot be done again. Apply the draft itself instead.`);
  }

  before(way: StepWay): void {
    this.next = { ...this.state };
    this.journal = new FileJournal();
    this.back = [];
    this.onceDone = [];
    this.outcome = this.nothingYet();
    this.notes = [];
    if (way === "redo") {
      if (this.first) this.lookAtDraft();
      this.keepCopy();
      this.writeCode();
      return;
    }
    if (this.job.partial) this.partBack();
    else this.draftBack();
    this.swapRecord("ledger");
  }

  after(way: StepWay): void {
    if (way === "undo") {
      this.codeBack();
      this.threadsBack();
      this.next.print = this.outcome.draft === "missing" ? null : printOf(this.job.folder);
      // Nothing is left that only the copy holds: it goes.
      const { copy } = this.next;
      if (copy && this.outcome.draft !== "missing" && !this.outcome.codeLeft.length) {
        this.next.copy = null;
        this.onceDone.push(() => copy.remove());
      }
      return;
    }
    if (this.first) this.applyRecords();
    else this.applyAgain();
    this.next.print = null;
    if (!this.job.partial) this.draftAway();
  }

  rollback(): void {
    for (const back of this.back.reverse()) {
      try {
        back();
      } catch (e) {
        logError(`Could not put everything back after ${this.what} failed:`, e);
      }
    }
    this.journal.restore();
    this.tidy();
  }

  done(way: StepWay): void {
    this.state = this.next;
    // The review of a draft that stayed goes on with what this process holds of it.
    if (!(this.first && this.job.partial)) this.job.forget();
    this.first = false;
    for (const clear of this.onceDone) clear();
    if (way === "redo") this.store.keepLast();
    this.tidy();
  }

  /** The step is over: what it needed goes. */
  private tidy(): void {
    this.journal = new FileJournal();
    this.back = [];
    this.onceDone = [];
    this.mainFiles = new Map();
  }

  report(): UndoneApply {
    return { ...this.outcome, ...(this.notes.length ? { note: this.notes.join(" ") } : {}) };
  }

  private nothingYet(): UndoneApply {
    return { title: this.job.title, draft: "missing", codeRestored: [], codeLeft: [], threadsRestored: 0 };
  }

  // ---------------------------------------------------------------- the apply, and a redo

  /** Before the first apply: the draft and the import's records as they are. */
  private lookAtDraft(): void {
    const { job, next } = this;
    // Another program wrote main between the merge and this write: the merge does not know of it.
    if (job.main.workspace !== this.mainBefore.workspace) throw new ModelError("The main model was changed on disk while the draft was being applied. Nothing was applied. Try again.");
    const files = new DraftFiles(job.folder);
    if (job.partial) next.files = { now: files, other: files };
    else for (const [, data] of files.entries()) for (const hash of hashesIn(data.toString("utf-8"))) this.refs.add(hash);
    const records = this.readRecords();
    next.records = records && { now: records, other: records };
    this.mainFiles = readModelFiles(job.main.dir);
  }

  /** Keep what this step takes away. An apply goes ahead without a copy; a redo that would delete the draft or write over code does not. */
  private keepCopy(): void {
    const { job, next, first } = this;
    if (next.copy?.there()) return; // of an undo that left something behind: it holds all of it
    next.copy = null;
    if (!first && !job.partial && next.draft !== "back") return; // there is no draft to take away
    if (!first) this.code.readAgain();
    try {
      const copy = this.fill();
      next.copy = copy;
      this.back.push(() => copy.remove());
    } catch (e) {
      if (!(e instanceof NoCopy)) throw e;
      if (!first && !(job.partial && !this.code.size)) {
        throw new ModelError(`The apply of draft "${job.title}" cannot be done again: dp cannot keep a copy of what it takes away (${e.message}).`);
      }
      next.noCopy = e.message;
    }
  }

  private fill(): ApplyCopy {
    const { job, next } = this;
    let copy: ApplyCopy | null = null;
    try {
      if (!job.partial) this.print = folderPrint(job.folder);
      copy = this.store.open(job.partial ? null : job.folder);
      // Of a file that is a link there are no bytes: that one as dp would write it.
      for (const [f, data] of new Map([...modelFilesFor(job.main), ...readModelFiles(job.main.dir)])) copy.put(data, "main", ...f.split(path.sep));
      for (const name of RECORDS) {
        const data = next.records?.now[name];
        if (Buffer.isBuffer(data)) copy.put(data, "import", `${name}.json`);
      }
      if (job.partial && next.files) for (const [parts, data] of next.files.now.entries()) copy.put(data, "draft", ...parts);
      const code: ReadMeFile[] = [];
      for (const { rel, data, removed } of this.code.contentsBefore()) {
        if (data) copy.put(data, "code", String(code.length));
        code.push({ path: rel, before: data ? `code/${code.length}` : "not there", apply: removed ? "removed" : "written" });
      }
      copy.put(stableJson(this.readMe(code)), "apply.json");
      return copy;
    } catch (e) {
      copy?.remove();
      if (e instanceof NoCopy || typeof (e as NodeJS.ErrnoException).code !== "string") throw e;
      throw new NoCopy(`the draft cannot be read${codeOf(e)}`);
    }
  }

  /** For a person who brings something back by hand, without knowing dp. */
  private readMe(code: ReadMeFile[]): Record<string, unknown> {
    const { job } = this;
    const at = new Date(job.now()).toISOString();
    const [arch, draft] = [path.basename(job.main.dir), path.relative(job.main.root, job.folder).split(path.sep).join("/")];
    return {
      readMe: [
        `dp (designPerspectives) made this folder when the draft "${job.title}" was applied to the main model. It holds what that apply changed or took away.`,
        "The Undo button of dp brings it back, as long as dp was not stopped since. Later you can do it by hand: stop dp, then copy what you need to the places named here. They are folders of the project.",
        job.partial
          ? `draft/ holds the files of the draft as they were. The draft itself stayed, with the items that were not accepted: copy these files over the ones in ${draft}/.`
          : `draft/, when it is here, is the draft. To have it back, copy the folder draft/ to ${draft}/.`,
        `main/ holds the main model as it was. To undo the apply, copy these files over the ones in ${arch}/, and delete the files in ${arch}/decisions/ that are not in main/decisions/.`,
        ...(code.length
          ? [
              `code/ holds source files as they were, each under a number. The list "code" says which file each one is, in the folder ${job.main.codeRoot}. A file with "before": "not there" was made by the apply: delete it to undo that.`,
            ]
          : []),
        `threads/, when it is here, holds the comments that were deleted with the apply. Copy them to ${arch}/comments/.`,
        `import/, when it is here, holds dp's records of an import. Copy ledger.json to ${arch}/import/, and pending.json and review.json to ${arch}/import/pending/${job.id}.json and ${arch}/import/reviews/${job.id}.json.`,
        `dp deletes this folder after ${APPLIES_KEPT} more applies, and when it starts and the folder is older than ${TRASH_DAYS} days. Copy it to another place to keep it longer.`,
        "The files can hold secrets from your code. Do not share them and do not add them to git.",
      ],
      draft: { id: job.id, title: job.title },
      appliedAt: at,
      ...(code.length ? { code } : {}),
    };
  }

  private writeCode(): void {
    const { job, first, next } = this;
    const at = first || next.print !== null ? job.folder : (next.copy?.draftFolder() ?? null);
    const { restored, left } = this.code.write(first, at === null ? null : first ? job.plan : new CodePlan(at), this.journal);
    this.outcome.codeRestored = restored;
    this.outcome.codeLeft = left;
  }

  /** The first apply, once main is written: the draft that stays, the import's records and the threads. */
  private applyRecords(): void {
    const { job, next } = this;
    const { main, id, partial } = job;
    if (next.records) for (const name of RECORDS) if (next.records.now[name] !== "other") this.journal.keep(this.recordPath(name));
    if (partial && next.files) {
      const was = next.files.now;
      this.back.push(() => {
        was.restore();
        job.forget();
      });
      partial.keep();
      this.outcome.draft = "kept";
    }
    try {
      // An import draft: what it wrote and main now holds becomes the import ledger's base (import/lastImport.ts);
      // a partial apply keeps the entries of the held items pending.
      foldApplied(main.dir, main.workspace, id, { keepPending: !!partial });
    } catch (e) {
      logError(`designPerspectives: could not update the import ledger after applying draft "${id}":`, e);
    }
    if (partial) {
      try {
        partial.applied();
      } catch (e) {
        logError(`designPerspectives: could not update the review of draft "${id}" after a partial apply:`, e);
      }
    } else {
      dropPending(main.dir, id);
      dropReview(main.dir, id, { keepFile: true }); // the import file stays, as the record of what was proposed
    }
    this.removeThreads();
    this.noteWritten();
  }

  /** The state after the first apply, and what it wrote. */
  private noteWritten(): void {
    const { job, next } = this;
    const { main, partial, folder } = job;
    const now = this.readRecords();
    if (next.records && now) {
      const other = next.records.now;
      next.records = { now, other };
      for (const name of RECORDS) if (!same(now[name], other[name])) this.wrote.push(this.recordPath(name));
    }
    if (partial && next.files) {
      next.files = { now: new DraftFiles(folder), other: next.files.now };
      this.wrote.push(...next.files.now.changedFrom(next.files.other));
    } else this.wrote.push(folder);
    const files = readModelFiles(main.dir);
    for (const f of new Set([...files.keys(), ...this.mainFiles.keys()])) {
      const [a, b] = [files.get(f), this.mainFiles.get(f)];
      if (!a || !b || !a.equals(b)) this.wrote.push(path.join(main.dir, f));
    }
    for (const id of this.threadsDeleted) this.wrote.push(path.join(job.threads!.store.dir, `${id}.json`));
  }

  /** Delete the threads that a person chose, each only when nothing speaks against it. One that cannot be deleted stays, with why; it never stops the apply. */
  private removeThreads(): void {
    const { job, next, threadsKept, threadsDeleted } = this;
    if (!job.threads?.wanted.length) return;
    const { store, wanted } = job.threads;
    const whyNot = job.threads.whyNot(this.mainBefore.workspace, job.main.workspace);
    const threads: RecordCopy[] = [];
    for (const id of wanted) {
      const reason = whyNot(id);
      if (reason) {
        threadsKept.push({ id, reason });
        continue;
      }
      try {
        const copy = store.copyOf(id);
        if (copy) this.keepThread(copy);
        store.remove(id);
        if (copy) {
          threads.push(copy);
          this.back.push(() => store.putBack(copy));
        }
        threadsDeleted.push(id);
      } catch (e) {
        threadsKept.push({ id, reason: e instanceof ModelError || e instanceof NotFound ? e.message : `It could not be deleted${codeOf(e)}.` });
      }
    }
    next.threads = threads;
  }

  /** For a person who recovers by hand; undo has the thread in memory. */
  private keepThread(copy: RecordCopy): void {
    try {
      this.next.copy?.put(copy.data, "threads", `${copy.id}.json`);
    } catch (e) {
      logError(`Could not keep a copy of comment ${copy.id}:`, e);
    }
  }

  /** The draft goes, as the last thing of an apply: into the copy, or away when there is none. */
  private draftAway(): void {
    const { job, next, first } = this;
    const { folder, id } = job;
    if (next.draft !== "back") {
      if (next.draft === "copy" && next.copy) this.notes.push(`The draft is still in ${next.copy.shown}/draft.`);
      return;
    }
    this.outcome.draft = "removed";
    const { copy } = next;
    if (copy) {
      try {
        copy.take(folder);
        this.back.push(() => copy.give(folder));
        next.draft = "copy";
        return;
      } catch (e) {
        if (!(e instanceof NoCopy)) throw e;
        if (!first) throw new ModelError(`The apply of draft "${job.title}" cannot be done again: ${e.message}.`);
        this.onceDone.push(() => copy.remove());
        next.copy = null;
        next.noCopy = e.message;
      }
    }
    // Out of the way with one rename, which can be taken back, and deleted once the step is taken: never half a draft.
    const gone = path.join(path.dirname(folder), `.${id}.${randomBytes(6).toString("hex")}.gone`);
    try {
      fs.renameSync(folder, gone);
    } catch (e) {
      throw new ModelError(`The folder of draft "${job.title}" cannot be removed${codeOf(e)}. Nothing was applied.`);
    }
    this.back.push(() => fs.renameSync(gone, folder));
    this.onceDone.push(() => {
      try {
        fs.rmSync(gone, { recursive: true, force: true });
      } catch (e) {
        logError(`Could not delete ${gone}:`, e);
      }
    });
    next.draft = "gone";
  }

  /** A redo, once main is written: what the undo put back is as it left it (`check`), so the other side goes in whole. */
  private applyAgain(): void {
    const { job, state, next } = this;
    this.swapRecord("ledger");
    next.threads = []; // they stay, so there is none for the next undo to bring back
    if (state.print === null) return;
    if (job.partial && state.files) {
      this.swapFiles(new DraftFiles(job.folder), (found) => state.files!.other.put(found, "redo"));
      this.outcome.draft = "kept";
    }
    this.swapRecord("pending");
    this.swapRecord("review");
  }

  // ---------------------------------------------------------------- undo

  /** The draft of a whole apply comes back out of the copy, with its part of the import's records; or the report says why not. */
  private draftBack(): void {
    const { job, state, next, notes } = this;
    const { folder, id } = job;
    const { copy } = state;
    const only = "so the draft and its code files do not come back.";
    if (!copy) return void notes.push(`dp has no copy of what the apply took away (${state.noCopy}), ${only}`);
    if (!copy.there()) {
      next.copy = null;
      next.draft = "gone";
      next.noCopy = `${copy.shown} is not there any more`;
      return void notes.push(`The copy in ${copy.shown} is not there any more (dp keeps the last ${APPLIES_KEPT} applies, for ${TRASH_DAYS} days), ${only}`);
    }
    const where = `Its files are in ${copy.shown}/draft.`;
    const drafts = path.dirname(folder);
    if (present(folder)) return void notes.push(`There is another draft with the ID "${id}", so this one is not brought back. ${where}`);
    if (present(drafts) && !realFolder(drafts)) return void notes.push(`${path.basename(job.main.dir)}/drafts is a link, so the draft is not brought back. ${where}`);
    if (copy.draftPrint() !== this.print) return void notes.push(`The files in ${copy.shown}/draft were changed or removed by hand, so the draft is not brought back.`);
    try {
      if (!present(drafts)) {
        fs.mkdirSync(drafts);
        this.back.push(() => removeEmptyFolder(drafts));
      }
      copy.give(folder);
    } catch (e) {
      throw new ModelError(`The draft "${job.title}" cannot be brought back${codeOf(e)}. Nothing was undone.`);
    }
    this.back.push(() => copy.take(folder));
    next.draft = "back";
    this.outcome.draft = "restored";
    this.swapRecord("pending");
    this.swapRecord("review");
  }

  /** A draft that stayed gets its files back as they were; one that was changed since keeps its content, on the main that the undo leaves. */
  private partBack(): void {
    const { job, state, notes } = this;
    const { folder } = job;
    const { copy, files } = state;
    if (!files || !fs.existsSync(path.join(folder, WORKSPACE_FILE))) {
      notes.push(`The draft "${job.title}" is not there any more.${copy?.there() ? ` Its files from before the apply are in ${copy.shown}/draft.` : ""}`);
      return;
    }
    this.outcome.draft = "kept";
    this.swapFiles(new DraftFiles(folder), (found) => {
      if (found.sameModel(files.now)) files.other.put(files.now, "undo");
      else writeModelFiles(path.join(folder, BASE_DIR), modelFilesFor(this.mainBefore));
    });
    this.swapRecord("pending");
    const was = state.records?.other.review;
    if (!this.swapRecord("review") && Buffer.isBuffer(was)) {
      this.journal.keep(this.recordPath("review"));
      job.partial!.undone(was.toString("utf-8"));
      this.next.records!.now.review = held(this.recordPath("review"));
    }
  }

  /** Change the files of a draft that stayed with `change`; `found`: as they are. The next step puts back `found`. */
  private swapFiles(found: DraftFiles, change: (found: DraftFiles) => void): void {
    const { job, next } = this;
    this.back.push(() => {
      found.restore();
      job.forget();
    });
    change(found);
    next.files = { now: new DraftFiles(job.folder), other: found };
  }

  private codeBack(): void {
    const { next, outcome } = this;
    if (!this.code.size) return;
    const copy = next.copy?.there() ? next.copy : null;
    const { restored, left } = this.code.putBack(copy && ((i) => copy.read("code", String(i))), this.journal);
    outcome.codeRestored = restored;
    outcome.codeLeft = left;
    if (copy && left.length) this.notes.push(`What the code files held before the apply is in ${copy.shown}. Its apply.json says which file is which.`);
  }

  private threadsBack(): void {
    const { job, state, next, outcome } = this;
    if (!state.threads.length || !job.threads) return;
    const { store } = job.threads;
    try {
      for (const t of state.threads) {
        if (!store.putBack(t)) continue; // there again: that one stays
        this.back.push(() => store.remove(t.id));
        outcome.threadsRestored++;
      }
    } catch (e) {
      throw e instanceof ModelError ? e : new ModelError(`The deleted comments cannot be brought back${codeOf(e)}. Nothing was undone.`);
    }
    next.threads = [];
  }

  // ---------------------------------------------------------------- the import's records

  private recordPath(name: keyof Records): string {
    const { main, id } = this.job;
    return name === "ledger" ? ledgerPath(main.dir) : name === "pending" ? pendingPath(main.dir, id) : reviewPath(main.dir, id);
  }

  private readRecords(): Records | null {
    if (linkedOut(this.job.main.dir)) return null;
    return { ledger: held(this.recordPath("ledger")), pending: held(this.recordPath("pending")), review: held(this.recordPath("review")) };
  }

  /** A record gets what it held on the other side of the step, but only when it still holds what this side left in it (false: it does not, and stays). The next step puts back what it holds here. */
  private swapRecord(name: keyof Records): boolean {
    const { next } = this;
    if (!next.records) return true;
    const file = this.recordPath(name);
    const found = held(file);
    const { now, other } = next.records;
    const swap = same(found, now[name]) && other[name] !== "other" && found !== "other";
    if (swap && !same(found, other[name])) {
      this.journal.keep(file);
      const to = other[name];
      if (Buffer.isBuffer(to)) atomicWrite(file, to);
      else fs.rmSync(file, { force: true });
    }
    next.records = { now: { ...now, [name]: held(file) }, other: { ...other, [name]: found } };
    return swap;
  }
}

/** One code file in apply.json: where its earlier text is in the folder. */
interface ReadMeFile {
  path: string;
  before: string;
  apply: "written" | "removed";
}

/** The key of a draft's folder; "" when it cannot be read, which is like no other. */
function printOf(folder: string): string {
  try {
    return folderPrint(folder);
  } catch {
    return "";
  }
}
