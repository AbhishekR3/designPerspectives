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
 * The server handles one request at a time per project (Node is single-threaded and every edit
 * here is synchronous), so no lock is needed.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prune, syncViews } from "./diagrams.js";
import { DECISIONS_DIR, decisionsDir, decisionsStamp, readDecisions, writeDecisions } from "./decisions.js";
import { syncFlows } from "./flows.js";
import { atomicWrite, stableJson } from "./util.js";
import { ModelError } from "./modelEdits.js";
import { emptySidecar, NEW_PROJECT_CHARACTERISTICS, parseSidecar, sidecarData, type Sidecar } from "./designPerspectivesFile.js";
import { addedErrors, errors } from "./validate.js";
import { dumpWorkspace, emptyWorkspace, readWorkspace, type Workspace } from "./workspace.js";
import type { Decision } from "../shared/types.js";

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

type Snapshot = [Workspace, Sidecar, Decision[]];
type Stamp = string;

function stampOf(file: string): string {
  try {
    const s = fs.statSync(file, { bigint: true });
    return `${s.mtimeNs}:${s.size}`;
  } catch {
    return "-";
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
    if (!fs.existsSync(this.wsPath)) throw new NotFound(`No ${this.wsPath}`);
    this.workspace = readWorkspace(this.wsPath);
    this.sidecar = fs.existsSync(this.scPath) ? parseSidecar(fs.readFileSync(this.scPath, "utf-8")) : emptySidecar();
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
  readonly codeRoot: string;
  readonly dir: string;
  readonly wsPath: string;
  readonly scPath: string;
  workspace!: Workspace;
  sidecar!: Sidecar;
  decisions: Decision[] = [];
  loadErrors: string[] = [];
  undoStack: Snapshot[] = [];
  redoStack: Snapshot[] = [];
  /** Called at the end of every `write()` a person makes (an edit that is an undo step, an undo, a redo, a rebase). Only `Drafts.get` sets it, to note who changed a draft (DRF-03). It must not throw. */
  onWrite?: () => void;
  revision = "";
  private stamp: Stamp = "";

  /** `dir`: the folder holding the model files (default `<root>/architecture`; drafts live elsewhere). */
  constructor(root: string, codeRoot?: string | null, dir?: string) {
    this.root = path.resolve(root);
    this.codeRoot = codeRoot ? path.resolve(codeRoot) : this.root;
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
    if (!fs.existsSync(this.wsPath)) throw new NotFound(`No ${path.relative(this.root, this.wsPath) || WORKSPACE_FILE} in ${this.root}`);
    this.workspace = readWorkspace(this.wsPath);
    this.sidecar = fs.existsSync(this.scPath) ? parseSidecar(fs.readFileSync(this.scPath, "utf-8")) : emptySidecar();
    this.decisions = readDecisions(this.dir);
    this.loadErrors = errors(this.workspace, this.sidecar, this.decisions);
    this.stamp = this.fileStamp();
    this.revision = nextRevision();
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
   * Run `fn` on copies of the model as `edit` does (sync, prune, the same validation, the same ModelError), but write
   * nothing and record nothing: the changed copies and `fn`'s result. The BMO evaluation applies an import this way.
   */
  dryEdit<T>(fn: (ws: Workspace, sc: Sidecar, decisions: Decision[]) => T): { result: T; workspace: Workspace; sidecar: Sidecar; decisions: Decision[] } {
    this.reloadIfChanged();
    const ws = structuredClone(this.workspace);
    const sc = structuredClone(this.sidecar);
    const decs = structuredClone(this.decisions);
    const result = fn(ws, sc, decs);
    syncViews(ws);
    syncFlows(ws);
    prune(ws, sc);
    decs.sort((a, b) => a.file.localeCompare(b.file));
    const added = addedErrors(this.loadErrors, errors(ws, sc, decs));
    if (added.length) throw new ModelError(added.join(" "));
    return { result, workspace: ws, sidecar: sc, decisions: decs };
  }

  /** Run `fn` on copies of the model; keep the result only if it adds no validation error. */
  edit<T>(fn: (ws: Workspace, sc: Sidecar, decisions: Decision[]) => T, record = true): T {
    const { result, workspace: ws, sidecar: sc, decisions: decs } = this.dryEdit(fn);
    if (record) {
      this.undoStack.push(this.snapshot());
      this.undoStack.splice(0, Math.max(0, this.undoStack.length - Project.HISTORY));
      this.redoStack = [];
    }
    // An edit that is no undo step (boxes placed by the automatic layout, a detail saved with the edit before it) is the
    // app's, not the person's: `onWrite` is not told (a draft does not note it as a change, DRF-03).
    this.write(ws, sc, decs, record);
    return result;
  }

  private snapshot(): Snapshot {
    return [this.workspace, this.sidecar, this.decisions];
  }

  undo(): boolean {
    this.reloadIfChanged();
    const snap = this.undoStack.pop();
    if (!snap) return false;
    this.redoStack.push(this.snapshot());
    this.write(...snap);
    return true;
  }

  redo(): boolean {
    this.reloadIfChanged();
    const snap = this.redoStack.pop();
    if (!snap) return false;
    this.undoStack.push(this.snapshot());
    this.write(...snap);
    return true;
  }

  /** Write the model; decision files are written only where they changed. `decs` defaults to the current ones. `noted`: tell `onWrite`. */
  write(ws: Workspace, sc: Sidecar, decs: Decision[] = this.decisions, noted = true): void {
    atomicWrite(this.wsPath, dumpWorkspace(ws));
    atomicWrite(this.scPath, stableJson(sidecarData(sc)));
    writeDecisions(this.dir, this.decisions, decs);
    this.workspace = ws;
    this.sidecar = sc;
    this.decisions = decs;
    this.loadErrors = errors(ws, sc, decs);
    this.stamp = this.fileStamp();
    this.revision = nextRevision();
    if (noted) this.onWrite?.();
  }
}

export class NotFound extends Error {}
export class AlreadyExists extends Error {}

// -------------------------------------------------------------------- init

export const DEMO_DIR = path.join(PACKAGE_ROOT, "demo");

/** Files under `dir` (relative paths, with `/`); none when it does not exist. */
function filesUnder(dir: string, prefix = ""): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]));
}

/** Create `<root>/architecture/` with an empty model (default) or the demo model. Never overwrites: it
 *  refuses, before writing anything, when the model file exists or when a demo draft or decision file
 *  would replace a file already in `drafts/` or `decisions/`. */
/** The demo's record folders that `initProject` copies into `architecture/`: decisions, the sample draft, the comment, the
 *  checklist (one assumption a decision cites), the reference notes (the starters) and the attached files (the store of
 *  `core/attachments.ts`, `ATTACHMENTS_DIR`: an image on the comment, a runbook on an element; Wave 16a). */
const DEMO_FOLDERS = [DECISIONS_DIR, "drafts", "comments", "checklist", "reference", "attachments"];

export function initProject(root: string, opts: { demo?: boolean; name?: string | null } = {}): string {
  const demo = opts.demo ?? false;
  const arch = path.join(root, ARCH_DIR);
  const wsPath = path.join(arch, WORKSPACE_FILE);
  if (fs.existsSync(wsPath)) throw new AlreadyExists(`${wsPath} already exists`);
  const demoCopies = demo ? DEMO_FOLDERS.flatMap((d) => filesUnder(path.join(DEMO_DIR, d)).map((f) => path.join(arch, d, f))) : [];
  const clash = demoCopies.find((f) => fs.existsSync(f));
  if (clash) throw new AlreadyExists(`${clash} already exists; the demo would overwrite it`);
  fs.mkdirSync(arch, { recursive: true });
  let wsText: string;
  let scText: string;
  if (demo) {
    wsText = fs.readFileSync(path.join(DEMO_DIR, WORKSPACE_FILE), "utf-8");
    scText = fs.readFileSync(path.join(DEMO_DIR, SIDECAR_FILE), "utf-8");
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
      const from = path.join(DEMO_DIR, d);
      if (fs.existsSync(from)) fs.cpSync(from, path.join(arch, d), { recursive: true });
    }
    copySampleCode(root);
    // One made-up trace, so the testing mode has a run to lay over the model (see scripts/make-demo.ts).
    const trace = path.join(DEMO_DIR, "traces", "sample.jsonl");
    const to = path.join(root, "traces", "sample.jsonl");
    if (fs.existsSync(trace) && !fs.existsSync(to)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(trace, to);
    }
  }
  return arch;
}

/** Copy the demo's example source files to `<root>/sample_code/` (never overwrites). */
export function copySampleCode(root: string): void {
  const src = path.join(DEMO_DIR, "sample_code");
  if (!fs.existsSync(src)) return;
  const walk = (from: string, to: string) => {
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      if (e.name === "__pycache__") continue;
      const a = path.join(from, e.name);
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

export function version(): string {
  return JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf-8")).version as string;
}
