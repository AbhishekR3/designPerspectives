/**
 * The files of a model as bytes, those of a draft and of the copy of main in it (`base/`) above all: to put them back after a write
 * that failed, to swap the copy of main when the draft is updated (drafts.ts `BaseSwap`), and to undo an apply (applyStep.ts).
 *
 * Only plain files are read and written, never one behind a link: a decision file that is a link would come back as a plain copy of
 * what it points to, and the decisions routes serve a plain file (security review of Wave 34, finding A).
 */

import fs from "node:fs";
import path from "node:path";
import { DECISION_FILE_RE, DECISIONS_DIR, serializeDecision } from "./decisions.js";
import { emptySidecar, parseSidecar, sidecarData } from "./designPerspectivesFile.js";
import { removeEmptyFolder } from "./fileJournal.js";
import { logError } from "./logContext.js";
import { ModelError } from "./modelEdits.js";
import { flatten, sameUnit, type Units } from "./modelUnits.js";
import { SIDECAR_FILE, WORKSPACE_FILE, type ModelSource, type Project, type StepWay } from "./project.js";
import { atomicWrite, present, readPlainFile, realFolder, stableJson } from "./util.js";
import { dumpWorkspace, toWorkspace } from "./workspace.js";

export const DRAFT_FILE = "draft.json";
export const BASE_DIR = "base";

/** The files of a model (its two JSON files and the decision records), by their path in the folder that holds them: `architecture/`, or a draft's `base/`. */
export type ModelFiles = Map<string, Buffer>;

const bytes = (s: string): Buffer => Buffer.from(s, "utf-8");

/** Main's files as a draft's copy of main holds them (as `Drafts.create` copies them). */
export function modelFilesOf(main: Project): ModelFiles {
  const out: ModelFiles = new Map([
    [WORKSPACE_FILE, fs.readFileSync(main.wsPath)],
    [SIDECAR_FILE, fs.existsSync(main.scPath) ? fs.readFileSync(main.scPath) : bytes(stableJson({ version: 1 }))],
  ]);
  for (const d of main.decisions) out.set(path.join(DECISIONS_DIR, d.file), readPlainFile(path.join(main.decisionsDir, d.file)) ?? bytes(serializeDecision(d)));
  return out;
}

/** The same for a model that is not on disk: what a write of it gives. */
export function modelFilesFor({ workspace, sidecar, decisions }: Pick<ModelSource, "workspace" | "sidecar" | "decisions">): ModelFiles {
  const out: ModelFiles = new Map([
    [WORKSPACE_FILE, bytes(dumpWorkspace(workspace))],
    [SIDECAR_FILE, bytes(stableJson(sidecarData(sidecar)))],
  ]);
  for (const d of decisions) out.set(path.join(DECISIONS_DIR, d.file), bytes(serializeDecision(d)));
  return out;
}

/** The files of the model in `dir`, as they are on disk. */
export function readModelFiles(dir: string): ModelFiles {
  const out: ModelFiles = new Map();
  const decisions = path.join(dir, DECISIONS_DIR);
  const records = realFolder(decisions) ? fs.readdirSync(decisions).filter((n) => DECISION_FILE_RE.test(n)) : [];
  for (const f of [WORKSPACE_FILE, SIDECAR_FILE, ...records.map((n) => path.join(DECISIONS_DIR, n))]) {
    const data = readPlainFile(path.join(dir, f));
    if (data) out.set(f, data);
  }
  return out;
}

export const sameModelFiles = (a: ModelFiles, b: ModelFiles): boolean => a.size === b.size && [...a].every(([f, data]) => b.get(f)?.equals(data));

/** Whether `dir`, or its folder of decision records, is something else than a real folder: a write would go through a link. */
export const linkedModel = (dir: string): boolean => [dir, path.join(dir, DECISIONS_DIR)].some((d) => present(d) && !realFolder(d));

/**
 * Whether `b` is `a` with nothing but places for boxes that had none: what the page saves by itself when a person only looks at a
 * diagram. The decision records are not compared.
 */
export function onlyPlacesAdded(a: ModelFiles, b: ModelFiles): boolean {
  try {
    const units = (files: ModelFiles): Units => {
      const [ws, sc] = [WORKSPACE_FILE, SIDECAR_FILE].map((f) => files.get(f)?.toString("utf-8"));
      return flatten(toWorkspace(JSON.parse(ws ?? "")), sc === undefined ? emptySidecar() : parseSidecar(sc));
    };
    const [was, now] = [units(a), units(b)];
    return [...was].every(([k, u]) => sameUnit(u, now.get(k))) && [...now].every(([k, u]) => was.has(k) || u.t === "vel");
  } catch {
    return false; // one of them cannot be read
  }
}

/** Make `dir` hold `files`: only what differs is written, and a decision record that is not among them is removed. Refused (ModelError), with nothing written, when `linkedModel`. */
export function writeModelFiles(dir: string, files: ModelFiles): void {
  if (linkedModel(dir)) throw new ModelError(`The folder ${path.basename(dir)} of the draft, or its folder ${DECISIONS_DIR}, is a link. Put the real folder back, then try again.`);
  const now = readModelFiles(dir);
  for (const [f, data] of files) if (!now.get(f)?.equals(data)) atomicWrite(path.join(dir, f), data);
  for (const f of now.keys()) if (!files.has(f)) fs.rmSync(path.join(dir, f), { force: true });
}

/**
 * The model files of a draft folder (its own and its base copy's) and its draft.json, byte for byte, to put back later. Only plain
 * files are recorded, each read without following a link (`readPlainFile`), and nothing behind a `base/` or decisions folder that is
 * a link. Putting back writes only what was recorded and removes only the names that appeared in the decision folders since: a link,
 * or anything else that was there and is not a plain file, is left as it is.
 */
export class DraftFiles {
  private readonly files = new Map<string, Buffer>();
  /** Each decision folder, with the names it held (null: it was not there). */
  private readonly dirs: { dir: string; names: Set<string> | null }[] = [];

  constructor(private readonly folder: string) {
    const base = path.join(folder, BASE_DIR);
    // A base/ that is a link is left alone; one that is not there yet is a folder still to come.
    const withBase = !present(base) || realFolder(base);
    const own = [WORKSPACE_FILE, SIDECAR_FILE].map((f) => path.join(folder, f));
    const inBase = withBase ? [WORKSPACE_FILE, SIDECAR_FILE].map((f) => path.join(base, f)) : [];
    // draft.json too: a rebase that is rolled back takes its `changed` record (DRF-03) back with it.
    for (const f of [...own, ...inBase, path.join(folder, DRAFT_FILE)]) {
      const data = readPlainFile(f);
      if (data) this.files.set(f, data);
    }
    for (const dir of [path.join(folder, DECISIONS_DIR), ...(withBase ? [path.join(base, DECISIONS_DIR)] : [])]) {
      if (!present(dir)) {
        this.dirs.push({ dir, names: null });
        continue;
      }
      if (!realFolder(dir)) continue; // a link, or a file: left alone
      const names = new Set(fs.readdirSync(dir));
      for (const n of names) {
        const data = readPlainFile(path.join(dir, n));
        if (data) this.files.set(path.join(dir, n), data);
      }
      this.dirs.push({ dir, names });
    }
  }

  /** The recorded files: the path of each in the draft's folder, as names from the top, and its bytes. */
  *entries(): Iterable<[string[], Buffer]> {
    for (const [f, data] of this.files) yield [path.relative(this.folder, f).split(path.sep), data];
  }

  /** The files that `other`, of the same folder, does not hold with the same bytes, or holds and this does not (absolute paths). */
  changedFrom(other: DraftFiles): string[] {
    return [...new Set([...this.files.keys(), ...other.files.keys()])].filter((f) => {
      const [a, b] = [this.files.get(f), other.files.get(f)];
      return !a || !b || !a.equals(b);
    });
  }

  /** Whether the model is the same in both: draft.json, which says who changed the draft, does not count. */
  sameModel(other: DraftFiles): boolean {
    return this.changedFrom(other).every((f) => f === path.join(this.folder, DRAFT_FILE));
  }

  /**
   * Make the folder hold what was recorded, where it held `over`: a draft.json that is not the one of `over` was changed since (a new
   * name), and stays. On an undo `base/` goes first and on a redo last, so a crash in between leaves changes in the draft that are in
   * main already, never a base that is ahead of the draft (the next apply would take that for something the draft removed).
   */
  put(over: DraftFiles, way: StepWay): void {
    this.each((_what, work) => work(), over, way);
  }

  /** The same after a failed write: draft.json goes back too, what cannot be put back is logged, and the rest still runs. Returns whether all of it is back. */
  restore(): boolean {
    let whole = true;
    const run = (what: string, work: () => void): void => {
      try {
        work();
      } catch (e) {
        whole = false;
        logError(`Could not restore ${what}:`, e);
      }
    };
    this.each(run, null, "undo");
    return whole;
  }

  private each(run: (what: string, work: () => void) => void, over: DraftFiles | null, way: StepWay): void {
    const base = path.join(this.folder, BASE_DIR) + path.sep;
    for (const inBase of way === "undo" ? [true, false] : [false, true]) this.half((f) => f.startsWith(base) === inBase, run, over);
  }

  private half(mine: (file: string) => boolean, run: (what: string, work: () => void) => void, over: DraftFiles | null): void {
    for (const { dir, names } of this.dirs) {
      if (!mine(dir) || !realFolder(dir)) continue;
      run(dir, () => {
        for (const n of fs.readdirSync(dir)) if (!names?.has(n) && !realFolder(path.join(dir, n))) run(path.join(dir, n), () => fs.rmSync(path.join(dir, n), { force: true }));
        if (!names) removeEmptyFolder(dir);
      });
    }
    const meta = path.join(this.folder, DRAFT_FILE);
    for (const [f, data] of this.files) {
      const now = readPlainFile(f);
      if (!mine(f) || now?.equals(data)) continue;
      if (f === meta && over && !(now && over.files.get(f)?.equals(now))) continue;
      // Into a new file renamed over the old one, byte for byte: a link that is there now is replaced, never written
      // through, and a temporary file that could not be renamed is removed (atomicWrite).
      run(f, () => atomicWrite(f, data));
    }
  }
}
