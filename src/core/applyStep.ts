/**
 * The apply of a draft as one step of main's history (DRF-01): what it does beside writing the model, and how undo takes all of it
 * back. `Drafts.apply` makes it and passes it to `Project.edit`, which calls it for the apply, each undo and each redo (`StepEffect`).
 *
 * The apply, in this order: a copy of what it takes away (recovery.ts), the code files (applyCode.ts), the model, the held items of an
 * import that is applied in part (the draft stays), the import's records, the comment threads a person chose to delete, the checklist
 * items asked for elements marked Deprecated, and last the draft, moved whole into the copy. When any of it fails, all of it is put
 * back, and there is no step. An item that cannot be written is no such failure: it is reported, and the apply stands.
 *
 * Undo: the draft and the import's records, the model, the code files, the threads, and the items that nobody changed since. Redo: the
 * same way again, with those items again, but the threads stay: nothing is lost by that, while without its items a redo would lose them.
 * Both are all or nothing, except for what was changed since: a file that no longer holds what the step before left in it stays as it
 * is and is named in the report.
 * - The draft comes back byte for byte under its ID, which no new draft gets meanwhile (`Drafts.create`). Redo is refused once a person
 *   has worked on it again: applying it is then the way.
 * - When the copy is gone (only the last applies are kept), or none could be made, undo brings back the model and the threads and says so.
 * - A draft that stayed (a partial apply) gets its files back as they were. When it was changed since, its content stays and its copy of
 *   main (`base/`) becomes main as the undo leaves it, and the items that the apply took out of the review come back in it as accepted:
 *   with the newer `base/`, the next apply would read them as "main removed this" and drop them without a word. `base/` changes before
 *   main on an undo and after it on a redo, so a crash in between leaves changes that are in main already, never a base ahead of main.
 * - That is right only on the main that this apply left. A draft that was updated from main since, or applied in part again, stands on a
 *   later one, with edits of main that are undone by now: they would read as the draft's own changes. So the draft's changes are first
 *   put on main as it is before this undo. When they do not go together, the draft and its `base/` stay as they are, and the report says
 *   so: the next apply then asks. A later apply never does to main what nobody did in the draft.
 *
 * What a step knows is held in memory: paths, hashes, the threads, the import's records and the files of a draft that stayed. Only the
 * applied draft and the contents of the code files are read from the copy again, and only when their hashes are the recorded ones.
 */

import fs from "node:fs";
import path from "node:path";
import { foldApplied, dropPending, dropReview, ledgerPath, linkedOut, pendingPath, refuseLinkedOut, reviewPath } from "../import/lastImport.js";
import { AppliedCode } from "./applyCode.js";
import { hashesIn } from "./attachmentRefs.js";
import { CodePlan } from "./codeFiles.js";
import type { ChecklistStore } from "./checklist.js";
import type { CommentStore } from "./comments.js";
import type { Snapshot } from "./diff.js";
import type { DraftCopies } from "./draftCopies.js";
import { BASE_DIR, DraftFiles, HIDDEN_NAME_RE, hiddenName, modelFilesFor, onlyPlacesAdded, readModelFiles, sameModelFiles, writeModelFiles, type ModelFiles } from "./draftFiles.js";
import { FileJournal, removeEmptyFolder } from "./fileJournal.js";
import { logError } from "./logContext.js";
import { ModelError } from "./modelEdits.js";
import { NotFound, SIDECAR_FILE, WORKSPACE_FILE, type ModelSource, type Project, type StepEffect, type StepWay } from "./project.js";
import { APPLIES_KEPT, folderPrint, NoCopy, Recovery, TRASH_DAYS, type ApplyCopy } from "./recovery.js";
import type { RecordCopy } from "./recordFiles.js";
import { withModelLock } from "./modelLock.js";
import { atomicWrite, present, readPlainFile, realFolder, stableJson } from "./util.js";
import type { Workspace } from "./workspace.js";
import type { UndoneApply } from "../shared/types.js";

/** Comment threads to delete with an apply: `wanted` are their IDs, and `whyNot` says of one why it stays (null: it goes), given the model before and after. */
export interface ThreadRemoval {
  store: CommentStore;
  wanted: readonly string[];
  whyNot(before: Workspace, after: Workspace): (id: string) => string | null;
}

/** Checklist items to make with an apply, one for each element that is to be retired. `author`: whose items they are. */
export interface RetireItems {
  store: ChecklistStore;
  author: string;
  wanted: readonly { id: string; name: string }[];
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
    /** The draft with the held items only. Null after the apply: it can be as large as the model, and a step lives long. */
    held: Snapshot | null;
    /** Write `held` as the draft, and main as its copy of main. */
    keep(held: Snapshot): void;
    /** The review forgets the items that reached main. */
    applied(): void;
    /** They come back in a review that was changed since; `before`: its text before the apply. */
    undone(before: string): void;
    /** The draft as it is on disk, with its changes on main as it is instead of on its own copy of main. Null when they do not go together. */
    onMain(): Snapshot | null;
  } | null;
  /** Refuse (ModelError) when a folder or a file of the draft is a link that this step would write, or move something, through. */
  refuseLinks(): void;
  threads: ThreadRemoval | null;
  /** The IDs of the elements that the draft marked Deprecated; none for an apply that keeps the draft. */
  marked: readonly string[];
  items: RetireItems | null;
  /** What an agent changed in the draft: it goes with a draft that is applied whole. */
  copies: DraftCopies;
  /** Forget what this process holds of the draft. */
  forget(): void;
  /** Whether a person took a step in the draft since it was forgotten. What the page saves by itself is no step. */
  edited(): boolean;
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
  /** The draft's folder as the last undo left it: a redo needs it unchanged. Null: the undo left no draft, or the step is not undone. */
  left: LeftDraft | null;
  /** The import's records on this side of the step and on the other one; null when `architecture/import/` leads out of the project. */
  records: { now: Records; other: Records } | null;
  /** The same for the files of a draft that stayed. */
  files: { now: DraftFiles; other: DraftFiles } | null;
  /** The deleted threads that an undo brings back. */
  threads: RecordCopy[];
  /** The checklist items the apply made, as they were written; `removed`: the last undo took it away, so a redo brings it back. */
  items: { copy: RecordCopy; removed: boolean }[];
}

/** A draft's folder at one moment. */
interface LeftDraft {
  /** The two files of the model. */
  model: ModelFiles;
  /** The key of everything else; "" when the folder cannot be read, which is like no other. */
  rest: string;
}

export class AppliedDraft implements StepEffect {
  readonly kind = "apply";
  readonly what: string;
  /** What the apply did with the threads it was asked to delete. */
  readonly threadsDeleted: string[] = [];
  readonly threadsKept: { id: string; reason: string }[] = [];
  /** By element ID: the checklist item the apply made for it, or why there is none. */
  readonly items = new Map<string, { made: string } | { error: string }>();
  /** The elements the draft marked Deprecated: undoing or redoing this is not for a person from whom one of them is hidden (seenDrafts.ts). */
  readonly marked: readonly string[];
  /** The commit dp made that holds what the apply wrote (gitCommit.ts), by its short hash; null: none that dp knows of. */
  committed: string | null = null;

  private readonly store: Recovery;
  private readonly code: AppliedCode;
  /** Main before the apply. */
  private readonly mainBefore: Pick<ModelSource, "workspace" | "sidecar" | "decisions">;
  private first = true;
  /** The draft had copies of what an agent changed in it, and they went with the apply. */
  private hadCopies = false;
  private state: State;
  /** The key of the draft's folder as it was applied, and the stored files that the draft refers to. */
  private print = "";
  private readonly refs = new Set<string>();
  /** Absolute paths of what the apply wrote or removed beside the model. */
  private wrote: string[] = [];

  // Of the step that is being taken:
  private next: State;
  private journal = new FileJournal();
  /** What takes back what the journal does not know (a folder that moved, a thread), in the order it was done. False: not all of it is back. */
  private back: (() => boolean | void)[] = [];
  /** The copy that this step made. */
  private made: ApplyCopy | null = null;
  /** What is left to clear away once the step is taken. */
  private onceDone: (() => void)[] = [];
  private outcome: UndoneApply;
  private notes: string[] = [];
  /** An undo that could not put the draft's changes on another main, and left the draft. */
  private asIs = false;
  /** Main's files before the first apply. */
  private mainFiles: ModelFiles = new Map();

  /** Looks at the draft and the code folder, and changes nothing. Throws a ModelError when a planned code file cannot be read. */
  constructor(private readonly job: ApplyJob) {
    const { main, title } = job;
    this.what = `the apply of draft "${title}"`;
    this.store = new Recovery(main.root);
    this.mainBefore = { workspace: main.workspace, sidecar: main.sidecar, decisions: main.decisions };
    this.code = new AppliedCode(main, job.plan);
    this.marked = job.marked;
    this.next = this.state = { copy: null, noCopy: "", draft: job.partial ? "kept" : "back", left: null, records: null, files: null, threads: [], items: [] };
    this.outcome = this.nothingYet();
  }

  /** The ID of the draft: no other draft may get it while this step is in the history. */
  get id(): string {
    return this.job.id;
  }

  /** What the draft was called when it was applied. */
  get title(): string {
    return this.job.title;
  }

  /** What undoing the apply would bring back. */
  get undoes(): { undo: "all" | "model"; undoReason?: string } {
    const { copy, noCopy } = this.state;
    return copy || (this.job.partial && !this.code.size) ? { undo: "all" } : { undo: "model", undoReason: noCopy };
  }

  copyPlace(): (() => string | null) | undefined {
    const { copy } = this.state;
    return copy ? () => (copy.there() ? copy.shown : null) : undefined;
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
    const taken = way === "redo" && state.left !== null; // the draft goes, or its files are written
    if (present(job.folder) && (job.partial || taken)) job.refuseLinks();
    if (!taken) return;
    if (!present(job.folder)) throw new ModelError(`The draft "${job.title}" was removed since its apply was undone, so that apply cannot be done again.`);
    const now = this.readRecords();
    const asLeft = this.draftAsLeft() && (["pending", "review"] as const).every((r) => !records || (now && same(now[r], records.now[r])));
    if (!asLeft) throw new ModelError(`The draft "${job.title}" was changed since its apply was undone, so that apply cannot be done again. Apply the draft itself instead.`);
  }

  /**
   * Whether the draft is as the undo left it. The places that the page gives to boxes without one, as soon as a person looks at a diagram,
   * are no change: the redo applies the draft as it was applied, and the next undo brings it back with them. In the files a box that the
   * page placed and a person moved looks like one that was only placed, so the draft's own history is asked too.
   */
  private draftAsLeft(): boolean {
    const was = this.state.left!;
    const now = lookAt(this.job.folder);
    if (now.rest === "" || now.rest !== was.rest) return false;
    return sameModelFiles(now.model, was.model) || (!this.job.edited() && onlyPlacesAdded(was.model, now.model));
  }

  before(way: StepWay): void {
    this.next = { ...this.state };
    this.journal = new FileJournal();
    this.back = [];
    this.made = null;
    this.onceDone = [];
    this.outcome = this.nothingYet();
    this.notes = [];
    this.asIs = false;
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
      this.itemsBack();
      this.next.left = this.outcome.draft === "missing" ? null : lookAt(this.job.folder);
      // Nothing is left that only the copy holds: it goes.
      const { copy } = this.next;
      if (copy && this.outcome.draft !== "missing" && !this.outcome.codeLeft.length && !this.asIs) {
        this.next.copy = null;
        this.onceDone.push(() => copy.remove());
      }
      return;
    }
    if (this.first) this.applyRecords();
    else this.applyAgain();
    this.next.left = null;
    if (!this.job.partial) this.draftAway();
  }

  rollback(_way: StepWay, whole: boolean): string | void {
    let all = whole;
    for (const back of this.back.reverse()) {
      try {
        if (back() === false) all = false;
      } catch (e) {
        all = false;
        logError(`Could not put everything back after ${this.what} failed:`, e);
      }
    }
    if (!this.journal.restore()) all = false;
    // The copy goes only when nobody needs it.
    const copy = this.made ?? this.state.copy;
    if (all) this.made?.remove();
    this.tidy();
    if (all) return;
    return `dp could not put everything back: ${copy?.there() ? `what was there before is in ${copy.shown}, and its apply.json says what is where.` : "its log names the files."}`;
  }

  done(way: StepWay): void {
    this.state = this.next;
    const { job } = this;
    // The review of a draft that stayed goes on with what this process holds of it.
    if (!(this.first && job.partial)) job.forget();
    this.first = false;
    // Only the first apply needs these, and they hold a model, and a request.
    if (job.partial) job.partial.held = null;
    if (job.threads) job.threads = { store: job.threads.store, wanted: [], whyNot: () => () => null };
    if (job.items) job.items = { ...job.items, wanted: [] };
    for (const clear of this.onceDone) clear();
    if (way === "redo") {
      this.store.keepLast(APPLIES_KEPT, this.state.copy);
      this.store.dropOlderThan(job.now(), this.state.copy);
      if (!job.partial && job.copies.remove(job.id)) this.hadCopies = true;
      job.copies.dropOlderThan(job.now());
    }
    this.tidy();
  }

  /** The step is over: what it needed goes. */
  private tidy(): void {
    this.journal = new FileJournal();
    this.back = [];
    this.made = null;
    this.onceDone = [];
    this.mainFiles = new Map();
  }

  report(): UndoneApply {
    return { ...this.outcome, ...(this.notes.length ? { note: this.notes.join(" ") } : {}), ...(this.committed ? { commit: this.committed } : {}) };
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
    if (!first) this.code.readAgain(this.planNow(this.state.left !== null));
    if (!next.copy?.there()) next.copy = null;
    if (!next.copy && !first && !job.partial && next.draft !== "back") return; // there is no draft to take away
    try {
      if (!job.partial && next.draft === "back") this.print = printOf(job.folder);
      // The copy of an undo that left something behind holds all but the texts that were not there when it was made.
      if (next.copy) this.fillCode(next.copy);
      else this.made = next.copy = this.fill();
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
      copy = this.store.open(job.partial ? null : job.folder);
      // Of a file that is a link there are no bytes: that one as dp would write it.
      for (const [f, data] of new Map([...modelFilesFor(job.main), ...readModelFiles(job.main.dir)])) copy.put(data, "main", ...f.split(path.sep));
      for (const name of RECORDS) {
        const data = next.records?.now[name];
        if (Buffer.isBuffer(data)) copy.put(data, "import", `${name}.json`);
      }
      if (job.partial && next.files) for (const [parts, data] of next.files.now.entries()) copy.put(data, "draft", ...parts);
      this.fillCode(copy);
      return copy;
    } catch (e) {
      copy?.remove();
      throw e;
    }
  }

  /** The code files as they are, and apply.json. */
  private fillCode(copy: ApplyCopy): void {
    const code = this.code.toKeep().map(({ path: file, data, existed, removed, left }, i): ReadMeFile => {
      if (data) copy.put(data, "code", String(i));
      const kept = data !== null || (existed && copy.read("code", String(i)) !== null);
      return { path: file, before: kept ? `code/${i}` : existed ? "not kept" : "not there", apply: left ? "not touched, because it was changed since" : removed ? "removed" : "written" };
    });
    copy.put(stableJson(this.readMe(code)), "apply.json");
  }

  /** For a person who brings something back by hand, without knowing dp. */
  private readMe(code: ReadMeFile[]): Record<string, unknown> {
    const { job } = this;
    const at = new Date(job.now()).toISOString();
    const [arch, draft] = [path.basename(job.main.dir), path.relative(job.main.root, job.folder).split(path.sep).join("/")];
    return {
      readMe: [
        `dp (designPerspectives) made this folder when the draft "${job.title}" was applied to the main model. It holds what that apply changed or took away.`,
        "The Undo button of dp brings it back, as long as dp was not stopped and no file of the model was changed outside dp since. Later you can do it by hand: stop dp, then copy what you need to the places named here. They are folders of the project.",
        job.partial
          ? `draft/ holds the files of the draft as they were. The draft itself stayed, with the items that were not accepted: copy these files over the ones in ${draft}/.`
          : `draft/, when it is here, is the draft. To have it back, copy the folder draft/ to ${draft}/.`,
        `main/ holds the main model as it was. To undo the apply, copy these files over the ones in ${arch}/, and delete the files in ${arch}/decisions/ that are not in main/decisions/. This also takes away everything that changed in the model since the apply, by other people too. Copy draft/ alone to have only the draft back.`,
        ...(code.length
          ? [
              `code/ holds source files as they were, each under a number. The list "code" says which file each one is, in the folder ${job.main.codeRoot}. A file with "before": "not there" and "apply": "written" was made by the apply: delete it to undo that. A file with "apply": "not touched…" holds what someone wrote there since: leave it as it is.`,
            ]
          : []),
        `threads/, when it is here, holds the comments that were deleted with the apply. Copy them to ${arch}/comments/.`,
        `import/, when it is here, holds dp's records of an import. Copy ledger.json to ${arch}/import/, and pending.json and review.json to ${arch}/import/pending/${job.id}.json and ${arch}/import/reviews/${job.id}.json.`,
        `dp deletes this folder after ${APPLIES_KEPT} more applies. When it is older than ${TRASH_DAYS} days, dp deletes it the next time it starts or a draft is applied, not on the day itself. Copy it to another place to keep it longer, or delete it yourself when you do not need it.`,
        "The files can hold secrets from your code. Do not share them and do not add them to git.",
      ],
      draft: { id: job.id, title: job.title },
      appliedAt: at,
      ...(code.length ? { code } : {}),
    };
  }

  /** The planned edits of the draft, where it is now (`here`: in its place), or in the copy; null when it is nowhere. */
  private planNow(here: boolean): CodePlan | null {
    const { job, first, state } = this;
    if (first) return job.plan;
    const at = here ? job.folder : (state.copy?.draftFolder() ?? null);
    return at === null ? null : new CodePlan(at);
  }

  private writeCode(): void {
    const { restored, left } = this.code.write(this.planNow(this.state.left !== null), this.journal);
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
        job.forget();
        return was.restore();
      });
      partial.keep(partial.held!);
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
    this.addItems();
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
  }

  /** Delete the threads that a person chose, each only when nothing speaks against it. One that cannot be deleted stays, with why; it never stops the apply. */
  private removeThreads(): void {
    const { job, next, threadsKept, threadsDeleted } = this;
    if (!job.threads?.wanted.length) return;
    const { store, wanted } = job.threads;
    const whyNot = job.threads.whyNot(this.mainBefore.workspace, job.main.workspace);
    const threads: RecordCopy[] = [];
    const files = recordStamps(store.dir);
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
          this.back.push(() => void store.putBack(copy));
        }
        threadsDeleted.push(id);
      } catch (e) {
        threadsKept.push({ id, reason: e instanceof ModelError || e instanceof NotFound ? e.message : `It could not be deleted${codeOf(e)}.` });
      }
    }
    next.threads = threads;
    this.noteRecords(store.dir, files);
  }

  /** What changed in a folder of records since `before`. An old single file is split into a file for each record by the first change, so the files are compared. */
  private noteRecords(dir: string, before: ReadonlyMap<string, string>): void {
    const now = recordStamps(dir);
    for (const f of new Set([...before.keys(), ...now.keys()])) if (before.get(f) !== now.get(f)) this.wrote.push(f);
  }

  /** The checklist items for the elements that are to be retired. One that cannot be written is reported, and never stops the apply. */
  private addItems(): void {
    const { job, next } = this;
    if (!job.items?.wanted.length) return;
    const { store, author, wanted } = job.items;
    const items: State["items"] = [];
    let before: ReadonlyMap<string, string> | null = null;
    for (const { id, name } of wanted) {
      try {
        before ??= recordStamps(store.dir);
        const made = store.retire(id, name, author);
        this.back.push(() => store.remove(made));
        const copy = store.copyOf(made);
        if (copy) items.push({ copy, removed: false });
        this.items.set(id, { made });
      } catch (e) {
        this.items.set(id, { error: e instanceof ModelError ? e.message : `It could not be added${codeOf(e)}.` });
      }
    }
    next.items = items;
    if (before) this.noteRecords(store.dir, before);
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
    const gone = path.join(path.dirname(folder), hiddenName(id, "gone"));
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
    this.itemsAgain();
    if (state.left === null) return;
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
    if (this.hadCopies) notes.push("What a coding agent changed in the draft can no longer be taken out change by change or put back: dp's copies for that went with the apply.");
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
    const base = path.join(folder, BASE_DIR);
    this.swapFiles(new DraftFiles(folder), (found) => {
      // (Of an undo that left the draft as it was, `other` and `now` are the same: that is looked at again.)
      if (found.sameModel(files.now) && !files.other.sameModel(files.now)) return files.other.put(files.now, "undo");
      const onThisMain = sameModelFiles(readModelFiles(base), readModelFiles(job.main.dir));
      const moved = onThisMain ? null : job.partial!.onMain();
      this.asIs = !onThisMain && !moved;
      if (this.asIs) return;
      writeModelFiles(base, modelFilesFor(this.mainBefore));
      if (moved) writeModelFiles(folder, modelFilesFor({ ...moved, decisions: moved.decisions ?? [] }));
    });
    if (this.asIs) {
      notes.push(
        `The draft "${job.title}" and main changed the same thing after this apply, so the draft stays as it is. Use "Update from main…" in it before you apply it again. What this undo takes out of main is not among its changes any more${copy?.there() ? `: its files from before the apply are in ${copy.shown}/draft` : ""}.`,
      );
      for (const name of ["pending", "review"] as const) this.leaveRecord(name);
      return;
    }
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
      job.forget();
      return found.restore();
    });
    change(found);
    next.files = { now: new DraftFiles(job.folder), other: found };
  }

  private codeBack(): void {
    const { next, outcome } = this;
    if (!this.code.size) return;
    const copy = next.copy?.there() ? next.copy : null;
    const { restored, left } = this.code.putBack(copy && ((i) => copy.read("code", String(i))), this.planNow(outcome.draft !== "missing"), this.journal);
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

  /** Take away the items that the apply made, each only while its file holds what dp wrote. One that somebody deleted stays deleted. */
  private itemsBack(): void {
    const { job, state, next, outcome } = this;
    if (!job.items || !state.items.length) return;
    const { store } = job.items;
    let [removed, left] = [0, 0];
    next.items = state.items.map((item) => {
      const { copy } = item;
      try {
        const now = store.compare(copy);
        if (now === "changed") left++;
        if (now !== "same") return { copy, removed: false };
        store.remove(copy.id);
        this.back.push(() => void store.putBack(copy));
        removed++;
        return { copy, removed: true };
      } catch (e) {
        logError(`Could not remove checklist item ${copy.id}:`, e);
        left++;
        return { copy, removed: false };
      }
    });
    if (removed) outcome.itemsRemoved = removed;
    if (left) outcome.itemsLeft = left;
  }

  /** A redo makes again what the undo took away, with the same IDs and words. */
  private itemsAgain(): void {
    const { job, state, next, notes } = this;
    if (!job.items || !state.items.length) return;
    const { store } = job.items;
    let failed = 0;
    next.items = state.items.map((item) => {
      const { copy, removed } = item;
      if (!removed) return item;
      try {
        if (store.putBack(copy)) this.back.push(() => store.remove(copy.id));
        return { copy, removed: false };
      } catch (e) {
        logError(`Could not make checklist item ${copy.id} again:`, e);
        failed++;
        return item;
      }
    });
    if (failed) notes.push(`${failed} checklist item${failed === 1 ? "" : "s"} of this apply could not be made again. Add ${failed === 1 ? "it" : "them"} on the checklist.`);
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

  /** A record stays as it is, on this undo and on the next redo. */
  private leaveRecord(name: keyof Records): void {
    const { next } = this;
    if (!next.records) return;
    const found = held(this.recordPath(name));
    next.records = { now: { ...next.records.now, [name]: found }, other: { ...next.records.other, [name]: found } };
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
  apply: "written" | "removed" | "not touched, because it was changed since";
}

/** A key for each file of a folder of records (comments, checklist): those in it, and the single file of an earlier dp beside it, under each name it gets (recordFiles.ts). */
function recordStamps(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const add = (folder: string, name: (n: string) => boolean): void => {
    for (const n of fs.existsSync(folder) ? fs.readdirSync(folder).filter(name) : []) {
      const file = path.join(folder, n);
      const st = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
      if (st?.isFile()) out.set(file, `${st.ino}:${st.size}:${st.mtimeNs}`);
    }
  };
  add(path.dirname(dir), (n) => n.startsWith(`${path.basename(dir)}.json`));
  add(dir, () => true);
  return out;
}

/**
 * At a start, and before a new draft: delete what a process that was stopped left in the folder `drafts` under a name for the time being (`hiddenName`): an applied
 * draft, which is in main, or a new one that nobody was told of. Only real folders with exactly such a name, and nothing behind a link. Where there can be
 * no lock it stays: another dp could be at work on it. Never throws.
 */
export function removeHalfDrafts(drafts: string): void {
  try {
    if (!realFolder(drafts)) return;
    const left = (): string[] =>
      fs
        .readdirSync(drafts)
        .filter((n) => HIDDEN_NAME_RE.test(n))
        .map((n) => path.join(drafts, n))
        .filter(realFolder);
    if (!left().length) return;
    // Another dp process can be in the middle of an apply, and still move its draft back, or of making one: what is there when nobody saves was left.
    const remove = (): void => {
      for (const dir of left()) fs.rmSync(dir, { recursive: true, force: true });
    };
    withModelLock(path.dirname(path.dirname(drafts)), remove, { needed: true });
  } catch (e) {
    logError(`Could not delete what a stopped dp left in ${drafts}:`, e);
  }
}

/** The key of a draft that goes into a copy. Throws `NoCopy` when a file of it cannot be read. */
function printOf(folder: string): string {
  try {
    return folderPrint(folder);
  } catch (e) {
    throw new NoCopy(`the draft cannot be read${codeOf(e)}`);
  }
}

/** A draft's folder as it is. */
function lookAt(folder: string): LeftDraft {
  try {
    const model = readModelFiles(folder);
    for (const f of model.keys()) if (f !== WORKSPACE_FILE && f !== SIDECAR_FILE) model.delete(f); // the decision records are in `rest`
    return { model, rest: folderPrint(folder, [WORKSPACE_FILE, SIDECAR_FILE]) };
  } catch {
    return { model: new Map(), rest: "" };
  }
}
