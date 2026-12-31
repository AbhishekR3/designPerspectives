/**
 * Reading and writing the two model files in `<project>/architecture/`.
 *
 * - `workspace.json`           Structurizr workspace (model, views, positions, flows)
 * - `designperspectives.json`  sidecar (tag groups, lenses, styles, layouts)
 * - `decisions/NNNN-*.md`      decision records (decisions.ts)
 *
 * Every edit runs on a copy; the copy is synced, validated and written atomically, then becomes
 * current. An edit is refused if it adds a validation error (errors already in a file opened from
 * elsewhere are reported but do not block unrelated edits). Files changed on disk (e.g. by
 * `git checkout`) are picked up on the next request.
 *
 * A write is all or nothing: when one of the files cannot be written, those written before it are put back byte for byte, and
 * the project and its undo history stay as they were. A step of the history can carry an effect (`StepEffect`): what it changes
 * beside the model, which is undone and redone with it, or not at all.
 *
 * One process handles one change at a time (Node is single-threaded and every edit here is synchronous). Between processes, `dp serve` and
 * `dp mcp` on the same project, a lock does that (modelLock.ts): whatever changes the model runs in `saving`, from its first look at the
 * files to its last write, and looks at them again there. Reading takes no lock: what was read while another process writes several files
 * can be a mix of two versions until the next look, and is never what a change is made on.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { forgetOnApply } from "./commitSetting.js";
import { prune, syncViews } from "./diagrams.js";
import { DECISIONS_DIR, decisionsDir, decisionsStamp, readDecisions, writeDecisions } from "./decisions.js";
import { FileJournal } from "./fileJournal.js";
import { syncFlows } from "./flows.js";
import { logError } from "./logContext.js";
import { atomicWrite, realFresh, stableJson } from "./util.js";
import type { CodePlace } from "./codeFiles.js";
import { forgetMcp } from "./mcpAccept.js";
import { ModelError } from "./modelEdits.js";
import { renewLock, withModelLock } from "./modelLock.js";
import { emptySidecar, NEW_PROJECT_CHARACTERISTICS, parseSidecar, sidecarData, type Sidecar } from "./designPerspectivesFile.js";
import { addedErrors, errors } from "./validate.js";
import { dumpWorkspace, emptyWorkspace, parseWorkspace, UnreadableFile, type Workspace } from "./workspace.js";
import type { Decision, LostApply } from "../shared/types.js";

export const ARCH_DIR = "architecture";
export const WORKSPACE_FILE = "workspace.json";
export const SIDECAR_FILE = "designperspectives.json";

/** The folder the handoff files are written to, relative to the project folder (inside ARCH_DIR). Re-exported by `assistant/prompts.ts`. */
export const HANDOFF_FOLDER = `${ARCH_DIR}/import/handoff`;

/**
 * The project's own folders as paths relative to the code root, which no reader of code opens (Wave 5a: one rule for BMO's
 * doc walk, code search and the code tree): its model folder (ARCH_DIR), its handoff folder (HANDOFF_FOLDER) and its `.dp/`
 * (accounts and settings; no reader opens that name, but it can be a link to another folder). "" when the
 * code root is inside one of them (then all of the code is the project's own); none when they lie outside the code root.
 * Pure: path arithmetic only. `inFolders` (codeFiles.ts) tests a path against them, on its real path too.
 */
export function ownFolders(root: string, codeRoot: string): string[] {
  const out: string[] = [];
  for (const abs of [path.join(root, ARCH_DIR), path.join(root, HANDOFF_FOLDER), path.join(root, ".dp")]) {
    const rel = path.relative(codeRoot, abs).split(path.sep).join("/");
    if (rel === "" || rel.split("/").every((s) => s === "..")) out.push("");
    else if (rel !== ".." && !rel.startsWith("../") && !path.isAbsolute(rel)) out.push(rel);
  }
  return [...new Set(out)];
}

/** The package's root folder (holds package.json, demo/ and static/), from src/ or dist/. */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Kept here as a re-export: drafts.ts and others import it from project.ts.
export { atomicWrite };

/** Which way a step of the history goes. Doing it for the first time is the same as redoing it. */
export type StepWay = "undo" | "redo";

/**
 * What a step of the history does beside changing the model: updating a draft from main also changes the draft's `base/`, an apply
 * also deletes the draft and writes code. It travels with the step between the undo and the redo stack.
 *
 * In this order: `check`, `before`, the model files, `after`; then the stacks move, then `done`. When `before`, the model files or
 * `after` fail, the model files are put back byte for byte, `rollback` is called, the stacks stay, and the error goes on to the
 * caller. So `check` changes nothing, and `rollback` puts back whatever this call changed so far, and nothing when that is nothing.
 */
export interface StepEffect {
  /** `agent`: a change that a person's coding agent made in a draft (agentChanges.ts); `back`: a draft that was put back to before one. */
  readonly kind: "update" | "apply" | "agent" | "back";
  /** The step in words, for a refusal: `the apply of draft "Plan"`. */
  readonly what?: string;
  /** Refuse with a ModelError, before anything is changed. */
  check?(way: StepWay): void;
  before?(way: StepWay): void;
  after?(way: StepWay): void;
  /** `whole`: the model files are back as they were. What could not be put back, and where it is, as a sentence for the error. Must not throw. */
  rollback?(way: StepWay, whole: boolean): string | void;
  /** The step was taken and is on the other stack. Must not throw. */
  done?(way: StepWay): void;
  /** What the step did beside the model, for the answer of undo and redo; asked for last. */
  report?(way: StepWay): unknown;
  /** Asks for the folder where a person finds what the step took away (".dp/trash/apply-3"; null: gone by now), without holding the step. Undefined: there never was one. */
  copyPlace?(): (() => string | null) | undefined;
  /** The stored attachments that the versions and records it holds refer to: no removal may touch them (attachmentRefs.ts). */
  hashes?(): Iterable<string>;
}

/** What `Project.step` did. `report`: what the step's effect says of it. */
export interface StepOutcome {
  effect: StepEffect | null;
  report?: unknown;
}

/** The model before the step (on the undo stack) or after it (on the redo stack), and the step's effect. */
type Step = [Workspace, Sidecar, Decision[], StepEffect?];
type Stamp = string;

function stampOf(file: string): string {
  try {
    const s = fs.statSync(file, { bigint: true });
    // Each write puts a new file in place (`atomicWrite`). On Linux two of them within a few milliseconds can have the same time.
    return `${s.mtimeNs}:${s.size}:${s.ino}`;
  } catch {
    return "-";
  }
}

/** A file of the model. `shown`: what a message calls it, which is never where the project lies on this computer. */
function readFrom<T>(file: string, shown: string, parse: (text: string) => T): T {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code === "ENOENT") throw e;
    throw new UnreadableFile(`dP cannot read ${shown}: ${code === "EACCES" || code === "EPERM" ? "the person dP runs as may not open it" : `it does not open (${code})`}.`, { cause: e });
  }
  try {
    return parse(text);
  } catch (e) {
    throw new UnreadableFile(`dP cannot read ${shown}: ${(e as Error).message} Put this right in a text editor or with git first.`, { cause: e });
  }
}

/** A new revision tag; unique within the server process, so a reloaded or replaced model never repeats one. */
let revisions = 0;
export const nextRevision = (): string => `r${++revisions}`;

/** A model version the server can show: the main model, a draft, or a read-only copy. */
export interface ModelSource {
  readonly workspace: Workspace;
  /** Changes whenever the model is written or reloaded from disk (the UI's cheap "anything changed?" check). */
  readonly revision: string;
  readonly sidecar: Sidecar;
  /** Decision records, by file name. */
  readonly decisions: Decision[];
  readonly loadErrors: string[];
  readonly readOnly: boolean;
  reloadIfChanged(): boolean;
}

/** The model of a version, as an edit leaves it. */
export interface ModelParts {
  workspace: Workspace;
  sidecar: Sidecar;
  decisions: Decision[];
}

/** A change of the model: it works on the copies it is given. */
export type EditFn<T> = (ws: Workspace, sc: Sidecar, decisions: Decision[]) => T;

/** Models whose views and flows are known to be in step with their elements: the results of edits. A file read from disk may not be. */
const synced = new WeakSet<Workspace>();
export const isSynced = (ws: Workspace): boolean => synced.has(ws);

const keptBeside: { delete(ws: Workspace): boolean }[] = [];
/**
 * A place to keep what is worked out from a version, for as long as the version is of use: not all the time that it stays in the undo
 * history, where up to `Project.HISTORY` of them wait and nobody asks for more than the model itself. Asked for again, it is made again.
 */
export function besideVersions<T>(): WeakMap<Workspace, T> {
  const kept = new WeakMap<Workspace, T>();
  keptBeside.push(kept);
  return kept;
}

/** Put a version on a stack of the history. What was worked out from the one below it goes: only the last one is still compared with. */
function putOn(stack: Step[], was: Step): void {
  const below = stack.at(-1);
  if (below) for (const kept of keptBeside) kept.delete(below[0]);
  stack.push(was);
}

/**
 * Run `fn` on copies of a model and make the result one that can be saved: views and flows in step, layout of what is gone dropped, and
 * no new error. Throws a ModelError with the new errors. Writes nothing; every edit goes through here.
 */
export function tryEdit<T>(model: Readonly<ModelParts> & { readonly loadErrors: string[] }, fn: EditFn<T>): { result: T } & ModelParts {
  const ws = structuredClone(model.workspace);
  const sc = structuredClone(model.sidecar);
  const decs = structuredClone(model.decisions);
  const result = fn(ws, sc, decs);
  syncViews(ws);
  syncFlows(ws);
  prune(ws, sc);
  decs.sort((a, b) => a.file.localeCompare(b.file));
  const added = addedErrors(model.loadErrors, errors(ws, sc, decs));
  if (added.length) throw new ModelError(added.join(" "));
  synced.add(ws);
  return { result, workspace: ws, sidecar: sc, decisions: decs };
}

/** A read-only model version read from a folder's files (e.g. a draft's base copy). */
export class FileSnapshot implements ModelSource {
  readonly readOnly = true;
  workspace!: Workspace;
  sidecar!: Sidecar;
  decisions: Decision[] = [];
  loadErrors: string[] = [];
  revision = "";
  private stamp = "";
  private readonly dir: string;

  constructor(
    readonly wsPath: string,
    readonly scPath: string,
  ) {
    this.dir = path.dirname(wsPath);
    this.reloadIfChanged();
  }

  reloadIfChanged(): boolean {
    const now = `${stampOf(this.wsPath)}|${stampOf(this.scPath)}|${decisionsStamp(this.dir)}`;
    if (now === this.stamp) return false;
    if (!fs.existsSync(this.wsPath)) throw new NotFound("This draft has no copy of main as it was when the draft was started (its base folder).");
    const from = "in this draft's copy of main (its base folder)";
    this.workspace = readFrom(this.wsPath, `${WORKSPACE_FILE} ${from}`, parseWorkspace);
    this.sidecar = fs.existsSync(this.scPath) ? readFrom(this.scPath, `${SIDECAR_FILE} ${from}`, parseSidecar) : emptySidecar();
    this.decisions = readDecisions(this.dir);
    this.loadErrors = errors(this.workspace, this.sidecar, this.decisions);
    this.stamp = now;
    this.revision = nextRevision();
    return true;
  }
}

export class Project implements ModelSource {
  static HISTORY = 50;
  readonly readOnly = false;
  readonly root: string;
  /** The code folder, or null when there is none to read (`codeOff`). It was there when the project was opened; whether it still is, `codeFolderNow` says (codeFiles.ts). */
  readonly codeRoot: string | null;
  /** The real path the code folder had then, when it was given; null for the project's own folder. The folder counts only while it is there (`CodePlace`). */
  readonly codeReal: string | null;
  /** Why there was no code folder then, as a sentence that everyone who may open the project can read; null when there was one. */
  readonly codeOff: string | null;
  readonly dir: string;
  readonly wsPath: string;
  readonly scPath: string;
  workspace!: Workspace;
  sidecar!: Sidecar;
  decisions: Decision[] = [];
  loadErrors: string[] = [];
  undoStack: Step[] = [];
  redoStack: Step[] = [];
  /** The last apply that could be undone until files changed outside dp ended the history. Null: there was none since this project was opened. */
  lostApply: (Omit<LostApply, "copy"> & { copy(): string | null }) | null = null;
  /** Called at the end of every write a person makes (an edit that is an undo step, an undo, a redo, an update from main, a partial apply). Only `Drafts.get` sets it, to note who changed a draft (DRF-03). It must not throw. */
  onWrite?: () => void;
  /** Set: nothing is written here, and this says why (`dp mcp` sets it for the main model). Every change is refused with it (ModelError) before anything is done: an edit, an undo, a redo, the apply of a draft. The drafts are projects of their own, without it. */
  writesOff?: string;
  revision = "";
  private stamp: Stamp = "";

  /**
   * `code`: the code folder a person named (left out: the project's own folder), which is from now on the folder that leads to; or a place
   * that was checked before, or that says why the project has none, which is said and never replaced by a guess.
   * `dir`: the folder holding the model files (default `<root>/architecture`; drafts live elsewhere).
   */
  constructor(root: string, code?: string | CodePlace | null, dir?: string) {
    this.root = path.resolve(root);
    const named = typeof code === "string" && code ? path.resolve(code) : null;
    const at: CodePlace = typeof code === "object" && code !== null ? code : named === null ? { codeRoot: this.root } : { codeRoot: named, codeReal: realFresh(named) };
    this.codeRoot = at.codeRoot;
    this.codeReal = at.codeReal ?? null;
    this.codeOff = at.codeOff ?? null;
    this.dir = dir ? path.resolve(dir) : path.join(this.root, ARCH_DIR);
    this.wsPath = path.join(this.dir, WORKSPACE_FILE);
    this.scPath = path.join(this.dir, SIDECAR_FILE);
    this.load();
  }

  private fileStamp(): Stamp {
    return `${stampOf(this.wsPath)}|${stampOf(this.scPath)}|${decisionsStamp(this.dir)}`;
  }

  /** The folder of decision records. */
  get decisionsDir(): string {
    return decisionsDir(this.dir);
  }

  load(): void {
    if (!fs.existsSync(this.wsPath)) {
      // A draft's folder is named after its title, which not everybody is told.
      const isMain = this.dir === path.join(this.root, ARCH_DIR);
      throw new NotFound(isMain ? `No ${path.relative(this.root, this.wsPath) || WORKSPACE_FILE} in ${this.root}` : `The model of this draft is gone (${WORKSPACE_FILE} in its folder).`);
    }
    const stamp = this.fileStamp(); // before the files are read: what another program writes meanwhile is then found by the next look
    this.workspace = readFrom(this.wsPath, path.relative(this.root, this.wsPath), parseWorkspace);
    this.sidecar = fs.existsSync(this.scPath) ? readFrom(this.scPath, path.relative(this.root, this.scPath), parseSidecar) : emptySidecar();
    this.decisions = readDecisions(this.dir);
    this.loadErrors = errors(this.workspace, this.sidecar, this.decisions);
    this.stamp = stamp;
    this.revision = nextRevision();
    const applies = this.undoStack.flatMap((s) => (s[3]?.kind === "apply" ? [s[3]] : []));
    const last = applies.at(-1);
    if (last) this.lostApply = { what: last.what ?? "the apply of a draft", before: applies.length - 1, copy: last.copyPlace?.() ?? (() => null), at: Date.now() };
    this.undoStack = [];
    this.redoStack = [];
  }

  reloadIfChanged(): boolean {
    if (this.fileStamp() !== this.stamp) {
      this.load();
      return true;
    }
    return false;
  }

  /**
   * Run `work`, which looks at this model and then changes it, while no other dp process saves anything of the project (`withModelLock`, of
   * the project's folder, for a draft too). It must be synchronous, and look at the files again (`reloadIfChanged`). Every change goes
   * through here; one inside another runs in the lock of that one.
   */
  saving<T>(work: () => T): T {
    if (this.writesOff !== undefined) throw new ModelError(this.writesOff);
    return withModelLock(this.root, work);
  }

  /**
   * Run `fn` on copies of the model as `edit` does (sync, prune, the same validation, the same ModelError), but write
   * nothing and record nothing: the changed copies and `fn`'s result. The BMO evaluation applies an import this way.
   */
  dryEdit<T>(fn: EditFn<T>): { result: T } & ModelParts {
    this.reloadIfChanged();
    return tryEdit(this, fn);
  }

  /** Run `fn` on copies of the model; keep the result only if it adds no validation error. `effect`: what the step does beside the model (the apply of a draft), all or nothing with it. */
  edit<T>(fn: EditFn<T>, record = true, effect?: StepEffect): T {
    return this.saving(() => {
      const { result, workspace: ws, sidecar: sc, decisions: decs } = this.dryEdit(fn);
      this.put({ workspace: ws, sidecar: sc, decisions: decs }, record, effect);
      return result;
    });
  }

  /**
   * Make `model` the current one as the result of an edit, as one step of the history, or as none without `record`. It is synced and checked already: by `edit`, or
   * by an edit that was tried first (visibleEdit.ts), in the same `saving` as this call. `effect`: as in `edit`; such a step is always one of the history.
   */
  put({ workspace: ws, sidecar: sc, decisions: decs }: ModelParts, record = true, effect?: StepEffect): void {
    this.saving(() => {
      synced.add(ws);
      if (effect) return this.take([ws, sc, decs, effect], effect);
      const was = this.now();
      // An edit that is no undo step (boxes placed by the automatic layout, a detail saved with the edit before it) is the
      // app's, not the person's: `onWrite` is not told (a draft does not note it as a change, DRF-03).
      this.write(ws, sc, decs, record);
      if (record) this.record(was);
    });
  }

  /**
   * Make `model` the current one, as one step of the history with an effect, which is done too. Unlike an edit the model is taken
   * as it is: the caller has synced and checked it (a merge brings what main has, a problem of main's included).
   */
  commit(model: { workspace: Workspace; sidecar: Sidecar; decisions: Decision[] }, effect: StepEffect): void {
    this.saving(() => {
      this.reloadIfChanged();
      this.take([model.workspace, model.sidecar, model.decisions, effect], effect);
    });
  }

  /** Take a new step with an effect. */
  private take(step: Step, effect: StepEffect): void {
    const was = this.now(effect);
    this.run("redo", step);
    this.record(was);
    this.onWrite?.();
    effect.done?.("redo");
  }

  /** The current model as a step of a stack holds it. */
  private now(effect?: StepEffect): Step {
    return effect ? [this.workspace, this.sidecar, this.decisions, effect] : [this.workspace, this.sidecar, this.decisions];
  }

  /** A new step was taken; `was`: the model before it. */
  private record(was: Step): void {
    putOn(this.undoStack, was);
    this.undoStack.splice(0, Math.max(0, this.undoStack.length - Project.HISTORY));
    this.redoStack = [];
  }

  /** The effect of the step that an undo or a redo would take, to look at before taking it (null: it has none); undefined when there is no step. */
  peek(way: StepWay): StepEffect | null | undefined {
    this.reloadIfChanged();
    const next = (way === "undo" ? this.undoStack : this.redoStack).at(-1);
    return next && (next[3] ?? null);
  }

  /** Take the last step back, or again, with its effect. Null when there is none. It is all or nothing (`StepEffect`). */
  step(way: StepWay): StepOutcome | null {
    return this.saving(() => {
      this.reloadIfChanged();
      const [from, to] = way === "undo" ? [this.undoStack, this.redoStack] : [this.redoStack, this.undoStack];
      const next = from.at(-1);
      if (!next) return null;
      const effect = next[3];
      effect?.check?.(way);
      const was = this.now(effect);
      this.run(way, next);
      from.pop();
      putOn(to, was);
      this.onWrite?.();
      effect?.done?.(way);
      return { effect: effect ?? null, report: effect?.report?.(way) };
    });
  }

  undo(): boolean {
    return this.step("undo") !== null;
  }

  redo(): boolean {
    return this.step("redo") !== null;
  }

  /** Write the model of a step, with the work of its effect before and after it. */
  private run(way: StepWay, [ws, sc, decs, effect]: Step): void {
    if (effect) renewLock(this.root); // its `before` writes too
    this.allOrNothing(
      (journal) => {
        effect?.before?.(way);
        this.writeFiles(ws, sc, decs, journal);
        effect?.after?.(way);
      },
      (whole) => effect?.rollback?.(way, whole),
    );
  }

  /** Write the model, whatever the files hold; decision files are written only where they changed. `decs` defaults to the current ones. `noted`: tell `onWrite`. */
  write(ws: Workspace, sc: Sidecar, decs: Decision[] = this.decisions, noted = true): void {
    this.saving(() => {
      if (!fs.existsSync(this.wsPath)) this.load(); // says that it is gone: another process took the draft away, and a write would make its folder again
      this.allOrNothing((journal) => this.writeFiles(ws, sc, decs, journal));
      if (noted) this.onWrite?.();
    });
  }

  private writeFiles(ws: Workspace, sc: Sidecar, decs: Decision[], journal: FileJournal): void {
    renewLock(this.root); // before anything is kept: when this refuses, no model file is touched
    for (const f of [this.wsPath, this.scPath]) journal.keep(f);
    atomicWrite(this.wsPath, dumpWorkspace(ws));
    atomicWrite(this.scPath, stableJson(sidecarData(sc)));
    writeDecisions(this.dir, this.decisions, decs, journal.keep);
    this.workspace = ws;
    this.sidecar = sc;
    this.decisions = decs;
    this.loadErrors = errors(ws, sc, decs);
    this.stamp = this.fileStamp();
    this.revision = nextRevision();
  }

  /** Run `fn`, which writes the model. When it throws, the model files are put back, then `rollback` runs, and this project is as it was before. What `rollback` says is added to the error. */
  private allOrNothing(fn: (journal: FileJournal) => void, rollback?: (whole: boolean) => string | void): void {
    const { workspace, sidecar, decisions, loadErrors, revision, stamp } = this;
    const current = this.fileStamp() === stamp;
    const journal = new FileJournal();
    try {
      fn(journal);
    } catch (e) {
      const whole = journal.restore();
      Object.assign(this, { workspace, sidecar, decisions, loadErrors, revision, stamp });
      // The files hold the same bytes under a new time: they are the ones this project has read, so its history stays.
      if (whole && current && !journal.empty) this.stamp = this.fileStamp();
      const left = rollback?.(whole);
      if (!left) throw e;
      if (e instanceof ModelError) throw new ModelError(`${e.message} ${left}`);
      logError("A step of the history failed:", e);
      throw new ModelError(`The files could not be written${typeof (e as NodeJS.ErrnoException).code === "string" ? ` (${(e as NodeJS.ErrnoException).code})` : ""}. ${left}`);
    }
  }
}

export class NotFound extends Error {}
export class AlreadyExists extends Error {}

// -------------------------------------------------------------------- init

export const DEMO_DIR = path.join(PACKAGE_ROOT, "demo");
/**
 * The demo bank as it was on 2026-12-30, kept as it is: what BMO's evaluation (src/assistant/eval.ts) and most of dP's own tests run on, so that
 * the demo can grow and the scores and the tests stay. `initProject(root, { demo: true, from: BANK_DIR })` makes a project of it.
 */
export const BANK_DIR = path.join(DEMO_DIR, "bmo-eval", "bank");

/** Files under `dir` (relative paths, with `/`); none when it does not exist. */
function filesUnder(dir: string, prefix = ""): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]));
}

/** Create `<root>/architecture/` with an empty model (default) or the demo model. Never overwrites: it
 *  refuses, before writing anything, when the model file exists or when a demo draft or decision file
 *  would replace a file already in `drafts/` or `decisions/`. `from`: the folder of the demo (default: the shipped one). */
/** The demo's record folders that `initProject` copies into `architecture/`: decisions, the sample draft, the comment, the
 *  checklist (one assumption a decision cites), the reference notes (the starters) and the attached files (the store of
 *  `core/attachments.ts`, `ATTACHMENTS_DIR`: an image on the comment, a runbook on an element; Wave 16a). */
const DEMO_FOLDERS = [DECISIONS_DIR, "drafts", "comments", "checklist", "reference", "attachments"];

export function initProject(root: string, opts: { demo?: boolean; from?: string; name?: string | null } = {}): string {
  const demo = opts.demo ?? false;
  const from = opts.from ?? DEMO_DIR;
  const arch = path.join(root, ARCH_DIR);
  const wsPath = path.join(arch, WORKSPACE_FILE);
  if (fs.existsSync(wsPath)) throw new AlreadyExists(`${wsPath} already exists`);
  const demoCopies = demo ? DEMO_FOLDERS.flatMap((d) => filesUnder(path.join(from, d)).map((f) => path.join(arch, d, f))) : [];
  const clash = demoCopies.find((f) => fs.existsSync(f));
  if (clash) throw new AlreadyExists(`${clash} already exists; the demo would overwrite it`);
  fs.mkdirSync(arch, { recursive: true });
  forgetOnApply(root); // what was switched on for an earlier project in this folder
  forgetMcp(root); // and what a coding agent was allowed to ask it for
  let wsText: string;
  let scText: string;
  if (demo) {
    wsText = fs.readFileSync(path.join(from, WORKSPACE_FILE), "utf-8");
    scText = fs.readFileSync(path.join(from, SIDECAR_FILE), "utf-8");
  } else {
    wsText = dumpWorkspace(emptyWorkspace(opts.name || path.basename(path.resolve(root)) || "Workspace"));
    scText = stableJson(sidecarData({ ...emptySidecar(), characteristics: NEW_PROJECT_CHARACTERISTICS.map((c) => ({ ...c })) }));
  }
  atomicWrite(wsPath, wsText);
  atomicWrite(path.join(arch, SIDECAR_FILE), scText);
  if (demo) {
    // Decisions, the sample draft(s) (a planned change to read, compare and apply), the placed comment thread (REC-01),
    // the checklist, the reference notes and the attached files: see scripts/make-demo.ts.
    for (const d of DEMO_FOLDERS) {
      const records = path.join(from, d);
      if (fs.existsSync(records)) fs.cpSync(records, path.join(arch, d), { recursive: true });
    }
    copySampleCode(root, from);
    // One made-up trace, so the testing mode has a run to lay over the model (see scripts/make-demo.ts).
    const trace = path.join(from, "traces", "sample.jsonl");
    const to = path.join(root, "traces", "sample.jsonl");
    if (fs.existsSync(trace) && !fs.existsSync(to)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(trace, to);
    }
  }
  return arch;
}

/** Copy the demo's example source files to `<root>/sample_code/` (never overwrites). */
export function copySampleCode(root: string, from = DEMO_DIR): void {
  const src = path.join(from, "sample_code");
  if (!fs.existsSync(src)) return;
  const walk = (dir: string, to: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "__pycache__") continue;
      const a = path.join(dir, e.name);
      const b = path.join(to, e.name);
      if (e.isDirectory()) walk(a, b);
      else if (!fs.existsSync(b)) {
        fs.mkdirSync(to, { recursive: true });
        fs.copyFileSync(a, b);
      }
    }
  };
  walk(src, path.join(root, "sample_code"));
}

export function staticDir(): string | null {
  const p = path.join(PACKAGE_ROOT, "static");
  return fs.existsSync(path.join(p, "index.html")) ? p : null;
}

/** The classic-script UI build the static export copies next to its page (`static-export/assets`), or null when it is not built. */
export function exportAssetsDir(): string | null {
  const p = path.join(PACKAGE_ROOT, "static-export", "assets");
  return fs.existsSync(path.join(p, "app.js")) ? p : null;
}

// Read once, when dp starts: after an update on disk the program that still runs is the old one, and says so.
const VERSION = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf-8")).version as string;

/** The version of the dp that runs. */
export const version = (): string => VERSION;
