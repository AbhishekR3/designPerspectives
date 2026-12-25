/**
 * Drafts: planned changes edited on a copy of the model, then applied to it or discarded.
 *
 *   architecture/drafts/<id>/draft.json                 title, description, created (date), author, branch, link
 *   architecture/drafts/<id>/workspace.json             the draft (edited like the main model)
 *   architecture/drafts/<id>/designperspectives.json
 *   architecture/drafts/<id>/base/workspace.json         the main model when the draft was made
 *   architecture/drafts/<id>/base/designperspectives.json
 *   architecture/drafts/<id>/decisions/, base/decisions/  decision records (decisions.ts), the same way
 *   architecture/drafts/<id>/code.json, code/<path>     planned code edits (see codeFiles.ts CodePlan)
 *
 * The base copy makes a three-way merge possible on apply (`merge.ts`): changes made to the main
 * model since the draft was made are kept, and an object changed on both sides is a conflict.
 * Drafts are plain files, so they can be committed and reviewed like any other change.
 *
 * Partial apply (an import draft under review, COD-02): the import module registers `DraftHooks`
 * (import/review.ts). Its `applyGuard` names the review items that are not accepted; `apply` resets their
 * units, plus what depends on them (`revertClosure`), to the base before the merge, so they cannot reach
 * main whoever calls apply. When something is held, the draft is not deleted but rebased: base := the new
 * main, draft := the new main with the held items on top. Writes, in this order: planned code files, main,
 * the draft's model files, the base copy, the import ledger, the review file. A crash after main is written
 * leaves the draft as it was (or rebased with the old base): applying it again finds the accepted items
 * already in main (no-ops) and still holds the rest.
 *
 * An apply is one step of main's history (applyStep.ts, DRF-01): a failure while writing puts back everything that was written, and
 * undoing it brings back the draft, the code files and the deleted comments too, from the copy in `.dp/trash/` (recovery.ts).
 *
 * Updating a draft from main (`rebase`, Wave 18; the rules are in rebase.ts): the draft becomes the merge of the three versions with
 * a person's choices, and `base/` becomes main as it is. Nothing is held back of an import draft: its review goes on. The draft's
 * model is written first and `base/` after it, so a crash in between leaves changes in the draft that are already in main. It is one
 * undo step of the draft, which puts the old `base/` back too (`BaseSwap`), so the steps before it stay valid.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AppliedDraft, type ApplyJob, type ThreadRemoval } from "./applyStep.js";
import { refsInVersion } from "./attachmentRefs.js";
import { ChecklistStore, checklistPath, reviewedDrafts } from "./checklist.js";
import { CodePlan, DiskCode, inProtectedFolder, OverlayCode, PROTECTED_MESSAGE, sha1 } from "./codeFiles.js";
import { diffModels, type Snapshot } from "./diff.js";
import { buildPlanItems, codingPlan } from "./codingPlan.js";
import type { CodeSource } from "./codeFiles.js";
import { DECISIONS_DIR, decisionNumbersIn, parseDecision, planRenumbering, serializeDecision } from "./decisions.js";
import { parseSidecar, sidecarData } from "./designPerspectivesFile.js";
import type { DotRule } from "./dotPaths.js";
import { BASE_DIR, DRAFT_FILE, linkedModel, modelFilesFor, readModelFiles, sameModelFiles, writeModelFiles, type ModelFiles } from "./draftFiles.js";
import { removeEmptyFolder } from "./fileJournal.js";
import { logError } from "./logContext.js";
import { isObj, present, readPlainFile, realFolder, stableJson } from "./util.js";
import { changedKeys, merge3, modelOf, revertClosure, revertUnits, type ClosureOptions } from "./merge.js";
import { dropPending, dropReview, importFilePath, pendingPath, reviewPath } from "../import/lastImport.js";
import { ModelError, slugify, unique } from "./modelEdits.js";
import { FileSnapshot, NotFound, Project, SIDECAR_FILE, WORKSPACE_FILE, atomicWrite, type StepEffect, type StepWay } from "./project.js";
import { planRebase, type RebaseResult, type Version } from "./rebase.js";
import { flatten, isLayoutUnit, sameUnit, unflatten, unitLabel, UnitError, type Units } from "./modelUnits.js";
import { dumpWorkspace, parseWorkspace, type Workspace } from "./workspace.js";
import { addedErrors, errors } from "./validate.js";
import { isoDay } from "../shared/decisionAlerts.js";
import type {
  ApplyHeld,
  ApplyOutcome,
  ApplyPreview,
  ApplyResponse,
  ChangeSet,
  CodingPlan,
  Conflict,
  DecisionRenumber,
  DraftInfo,
  RebaseChoice,
  RebasePreview,
  RebaseResponse,
} from "../shared/types.js";

export { BASE_DIR, DRAFT_FILE };
export const DRAFTS_DIR = "drafts";
const ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;

/** What an apply guard holds back: review item key → the draft's unit keys that carry the item. */
export interface ApplyHold {
  items: Map<string, string[]>;
  /** The draft's unit keys that carry the accepted items. Only an accepted item (and what it brings) may reach main: with none, nothing is applied, whatever else the draft changed. */
  accepted: string[];
}

/** Hooks the import module registers (import/review.ts), so this module needs no review internals. */
export interface DraftHooks {
  /** For an import draft: the items that are not accepted (held on apply). null: not an import draft. */
  applyGuard(drafts: Drafts, id: string): ApplyHold | null;
  /** After a partial apply, once the draft holds only the held items (e.g. forget the applied items). */
  afterPartialApply?(drafts: Drafts, id: string): void;
  /** A partial apply was undone, and the review was changed since: the items that `afterPartialApply` took out come back, as accepted. `before`: the review file's text before the apply. */
  undoPartialApply?(drafts: Drafts, id: string, before: string): void;
}

let hooks: DraftHooks | null = null;

/** Register the import module's hooks (one set per process; the last one wins). */
export function registerDraftHooks(h: DraftHooks | null): void {
  hooks = h;
}

/** A draft's model as units, before and after holding back the guard's items. */
interface ApplyPlan {
  merged: Snapshot | null;
  conflicts: Conflict[];
  /** Set when an import draft has items held back. */
  hold: { held: ApplyHeld; rebased: Snapshot | null } | null;
  /** Decisions the draft added that get a new number. */
  renumbered: DecisionRenumber[];
}

/** How an apply goes: `code`: whether it writes the planned code edits too (default yes); `threads`: the comments to delete with it. */
export interface ApplyOptions {
  code?: boolean;
  threads?: ThreadRemoval;
}

/** What an apply did, for who wants to know of it (`Drafts.afterApply`). */
export interface ApplyRecord {
  draft: { id: string; title: string; description: string; author: string | null };
  /** The draft stayed, with what was not accepted (an import applied in part). */
  kept: boolean;
  /** What the apply changed in the main model. */
  changes: ChangeSet;
  /** What it wrote or removed in `architecture/`, relative to the project folder; a draft that went is its folder (`architecture/drafts/<id>`). */
  files: string[];
  /** The files it wrote or removed in the code folder, relative to that. */
  codeFiles: string[];
  /** The IDs of the comment threads it deleted. */
  threadsDeleted: string[];
}

/** Apply was refused; `conflicts` says why. */
export class ApplyConflict extends Error {
  constructor(readonly conflicts: Conflict[]) {
    super(`The draft cannot be applied: ${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"}.`);
  }
}

/** An update from main was refused: something is still open. `preview` holds the rows; `conflicts` says the open ones in the form an apply does. */
export class RebaseConflict extends Error {
  readonly conflicts: Conflict[];

  constructor(readonly preview: RebasePreview) {
    super(`The draft cannot be updated from main yet: ${preview.open} thing${preview.open === 1 ? " is" : "s are"} still open.`);
    this.conflicts = preview.rows.filter((r) => r.open).flatMap((r) => r.reasons.map((reason) => ({ label: r.label, reason, ...(r.key ? { key: r.key } : {}) })));
  }
}

/** The keys of a draft.json, or null when it is missing or cannot be read (a link or anything but a plain file is never read). */
function readMeta(file: string): Record<string, unknown> | null {
  const data = readPlainFile(file);
  if (!data) return null;
  try {
    const m: unknown = JSON.parse(data.toString("utf-8"));
    return isObj(m) ? m : null;
  } catch {
    return null;
  }
}

/** `changed` from draft.json: both values non-empty text and a time that parses; else none. */
function parseChanged(v: unknown): { by: string; at: string } | null {
  if (!isObj(v) || typeof v.by !== "string" || !v.by || typeof v.at !== "string" || !v.at || Number.isNaN(Date.parse(v.at))) return null;
  return { by: v.by, at: v.at };
}

/** Whether the draft was made by an import: dp keeps the import file (or the pending ledger) for it. */
export function isImportDraft(modelDir: string, draftId: string): boolean {
  return fs.existsSync(importFilePath(modelDir, draftId)) || fs.existsSync(pendingPath(modelDir, draftId));
}

export class Drafts {
  readonly dir: string;
  private open = new Map<string, Project>();
  private bases = new Map<string, FileSnapshot>();
  /** How far main has moved from each draft's base, by the revisions of the two models. */
  private behindCache = new Map<string, { key: string; n: number }>();
  /** Each draft's base key (`baseKey`), by the base file's inode, size and time when it was hashed. */
  private baseKeys = new Map<string, { stamp: string; key: string }>();
  /**
   * The one place to be told of an apply: each is called once, after everything of the apply is done, never for an undo or a redo.
   * A returned text (one sentence) goes into `ApplyResponse.notes`. One that throws is logged, and the apply stands.
   */
  readonly afterApply: ((record: ApplyRecord) => string | void)[] = [];

  /**
   * `author`: who new drafts are credited to when the client does not say (e.g. the git user name).
   * `opts.changedBy`: the signed-in person making the request, or null. Only with it does a change to a draft by someone
   * other than its author write `changed` to draft.json (DRF-03); the CLI, make-demo and tests pass none. `opts.now`: the clock (ms).
   */
  constructor(
    readonly main: Project,
    private readonly author: string | null = null,
    private readonly opts: { changedBy?: () => string | null; now?: () => number } = {},
  ) {
    this.dir = path.join(main.dir, DRAFTS_DIR);
  }

  private folder(id: string): string {
    if (!ID_RE.test(id)) throw new NotFound(`No draft "${id}".`);
    const f = path.join(this.dir, id);
    if (!fs.existsSync(path.join(f, WORKSPACE_FILE))) throw new NotFound(`No draft "${id}".`);
    return f;
  }

  /** The IDs of the drafts on disk, without reading their details (`list` compares each with main). */
  ids(): string[] {
    if (!fs.existsSync(this.dir)) return [];
    return fs
      .readdirSync(this.dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && ID_RE.test(e.name) && fs.existsSync(path.join(this.dir, e.name, WORKSPACE_FILE)))
      .map((e) => e.name)
      .sort();
  }

  /**
   * The decision numbers used in main's decisions folder and every open draft's (but `except`), from the
   * file names only: no file is read and no draft is loaded. New decisions are numbered above them all, so
   * two drafts do not take the same number.
   */
  decisionNumbers(except?: string): Set<string> {
    const out = new Set(decisionNumbersIn(this.main.dir));
    for (const id of this.ids()) if (id !== except) for (const n of decisionNumbersIn(path.join(this.dir, id))) out.add(n);
    return out;
  }

  list(): DraftInfo[] {
    if (!fs.existsSync(this.dir)) return [];
    const out: DraftInfo[] = [];
    const mainRead = this.readMain(); // once for every draft, not once per draft
    for (const e of fs.readdirSync(this.dir, { withFileTypes: true })) {
      if (!e.isDirectory() || !ID_RE.test(e.name) || !fs.existsSync(path.join(this.dir, e.name, WORKSPACE_FILE))) continue;
      out.push(this.describe(e.name, mainRead));
    }
    return out.sort((a, b) => a.created.localeCompare(b.created) || a.title.localeCompare(b.title));
  }

  info(id: string): DraftInfo {
    return this.describe(id, this.readMain());
  }

  /** Reads main again if its files changed; false when they cannot be read (each draft is then 0 behind, as with no base copy). */
  private readMain(): boolean {
    try {
      this.main.reloadIfChanged();
      return true;
    } catch {
      return false;
    }
  }

  /** `mainRead`: main was read, so how far it moved can be said (else 0). */
  private describe(id: string, mainRead: boolean): DraftInfo {
    const f = this.folder(id);
    // No or broken draft.json (or a link): fall back to the folder name.
    const meta: Record<string, unknown> = readMeta(path.join(f, DRAFT_FILE)) ?? {};
    const s = (v: unknown) => (typeof v === "string" ? v : "");
    const changed = parseChanged(meta.changed);
    return {
      id,
      title: s(meta.title) || id,
      description: s(meta.description),
      created: s(meta.created),
      ...(s(meta.author) ? { author: s(meta.author) } : {}),
      behind: mainRead ? this.behind(id) : 0,
      branch: s(meta.branch),
      link: s(meta.link),
      plannedFiles: new CodePlan(f).files().size,
      ...(changed ? { changed } : {}),
      ...(fs.existsSync(reviewPath(this.main.dir, id)) || isImportDraft(this.main.dir, id) ? { imported: true } : {}),
    };
  }

  /** Objects added, changed or removed in main since the draft started. Cached by the two models' revisions. */
  private behind(id: string): number {
    try {
      const base = this.base(id);
      const key = `${this.main.revision}|${base.revision}`;
      const hit = this.behindCache.get(id);
      if (hit?.key === key) return hit.n;
      const { added, changed, removed } = diffModels(base, this.main, "main").summary;
      const n = added + changed + removed;
      this.behindCache.set(id, { key, n });
      return n;
    } catch {
      return 0; // no readable base copy (an older or hand-made draft)
    }
  }

  /** The draft's planned code edits. */
  codePlan(id: string): CodePlan {
    return new CodePlan(this.folder(id), () => this.noteChange(id));
  }

  /** The code as the draft plans it: the code folder with the planned edits on top. `dots`: which dot paths it reads and lists (default: the built-in list); a plan holds none. */
  code(id: string, dots?: DotRule): OverlayCode {
    return new OverlayCode(new DiskCode(this.main.codeRoot, dots), this.codePlan(id));
  }

  /** The draft as an editable project (its own undo history). */
  get(id: string): Project {
    const f = this.folder(id);
    let p = this.open.get(id);
    if (!p) {
      p = new Project(this.main.root, this.main.codeRoot, f);
      p.onWrite = () => this.noteChange(id);
      this.open.set(id, p);
    }
    return p;
  }

  /** The main model as it was when the draft was made. */
  base(id: string): FileSnapshot {
    const f = this.folder(id);
    let b = this.bases.get(id);
    if (!b) {
      b = new FileSnapshot(path.join(f, BASE_DIR, WORKSPACE_FILE), path.join(f, BASE_DIR, SIDECAR_FILE));
      this.bases.set(id, b);
    } else b.reloadIfChanged();
    return b;
  }

  /** The model of main ("main") or of an open draft ("draft:<id>") as it is on disk now; null when it cannot be read. */
  modelOf(ref: string): Workspace | null {
    try {
      const at = ref === "main" ? this.main : this.get(ref.slice("draft:".length));
      at.reloadIfChanged();
      return at.workspace;
    } catch {
      return null;
    }
  }

  /** The IDs of the drafts, open or gone, that design reviews are about: a review of a draft that is gone must not become one of a new draft (REC-05). */
  private reviewed(): ReadonlySet<string> {
    try {
      return reviewedDrafts(this.main.root);
    } catch {
      return new Set(); // a checklist that cannot be read stops no draft
    }
  }

  /** The IDs of the drafts that undoing or redoing an apply may bring back: a new draft gets another one, or it would be in their way. */
  private inHistory(): string[] {
    return [...this.main.undoStack, ...this.main.redoStack].flatMap(([, , , effect]) => (effect instanceof AppliedDraft ? [effect.id] : []));
  }

  /** `created`: the date recorded (YYYY-MM-DD; default today on this computer), so a generated draft can be made byte for byte again. */
  create(title: string, description = "", author?: string | null, created?: string): string {
    const t = title.trim();
    if (!t) throw new ModelError("A draft needs a name.");
    if (this.list().some((d) => d.title === t)) throw new ModelError(`A draft named "${t}" already exists.`);
    this.main.reloadIfChanged();
    const taken = new Set([...(fs.existsSync(this.dir) ? fs.readdirSync(this.dir) : []), ...this.reviewed(), ...this.inHistory()]);
    const id = unique(slugify(t).slice(0, 60), taken);
    const f = path.join(this.dir, id);
    // Import state left by a draft folder deleted by hand would otherwise attach to this new draft.
    dropPending(this.main.dir, id);
    dropReview(this.main.dir, id);
    const ws = fs.readFileSync(this.main.wsPath, "utf-8");
    const sc = fs.existsSync(this.main.scPath) ? fs.readFileSync(this.main.scPath, "utf-8") : stableJson({ version: 1 });
    const decs = this.main.decisionsDir;
    const by = author?.trim() || this.author;
    try {
      for (const dir of [f, path.join(f, BASE_DIR)]) {
        atomicWrite(path.join(dir, WORKSPACE_FILE), ws);
        atomicWrite(path.join(dir, SIDECAR_FILE), sc);
        // The copy of main gets the draft's records: main's own, read a second time, could have changed in between.
        const from = dir === f ? decs : path.join(f, DECISIONS_DIR);
        if (fs.existsSync(from)) fs.cpSync(from, path.join(dir, DECISIONS_DIR), { recursive: true });
      }
      atomicWrite(path.join(f, DRAFT_FILE), stableJson({ title: t, description: description.trim(), created: created ?? isoDay(), ...(by ? { author: by } : {}) }));
    } catch (e) {
      // Half a draft is none: without draft.json no list shows it, so nobody could remove it.
      fs.rmSync(f, { recursive: true, force: true });
      throw e;
    }
    return id;
  }

  update(id: string, patch: { title?: string; description?: string; branch?: string; link?: string }): void {
    const cur = this.info(id);
    const title = patch.title === undefined ? cur.title : patch.title.trim();
    if (!title) throw new ModelError("A draft needs a name.");
    if (title !== cur.title && this.list().some((d) => d.title === title)) throw new ModelError(`A draft named "${title}" already exists.`);
    const pick = (v: string | undefined, old: string) => (v === undefined ? old : v.trim());
    const file = path.join(this.folder(id), DRAFT_FILE);
    const old = readMeta(file);
    // Never written over when it is there but cannot be read (git conflict markers, not JSON, a link): that would lose it.
    if (!old && present(file))
      throw new ModelError(
        `The details of draft "${cur.title}" (${path.basename(this.main.dir)}/${DRAFTS_DIR}/${id}/${DRAFT_FILE}) cannot be read, so dp does not write over them. Fix or remove that file, then try again.`,
      );
    // Rebuilt from what is in the file, so `changed` and any key dp does not know are kept.
    const known = new Set(["title", "description", "created", "author", "branch", "link"]);
    const meta: Record<string, unknown> = { title, description: pick(patch.description, cur.description), created: cur.created };
    if (cur.author) meta.author = cur.author;
    const branch = pick(patch.branch, cur.branch);
    const link = pick(patch.link, cur.link);
    if (branch) meta.branch = branch;
    if (link) meta.link = link;
    for (const [k, v] of Object.entries(old ?? {})) if (!known.has(k)) meta[k] = v;
    atomicWrite(file, stableJson(meta));
    this.noteChange(id);
  }

  /**
   * Record that someone other than the draft's author changed it: `changed: {by, at}` in draft.json, written only when the
   * request has a person (`opts.changedBy`) who is not the author (DRF-03), and only into a draft.json dp can read. Every other key is kept. It never throws: a
   * failure is logged and the change that called it goes on.
   */
  noteChange(id: string): void {
    try {
      const by = this.opts.changedBy?.()?.trim();
      if (!by) return;
      const file = path.join(this.folder(id), DRAFT_FILE);
      const meta = readMeta(file);
      // A draft.json that is missing or cannot be read is never written over (nor made again in a folder that is gone).
      if (!meta) return;
      const author = typeof meta.author === "string" ? meta.author.trim() : "";
      if (author.toLowerCase() === by.toLowerCase()) return;
      atomicWrite(file, stableJson({ ...meta, changed: { by, at: new Date((this.opts.now ?? Date.now)()).toISOString() } }));
    } catch (e) {
      logError(`Could not record the change to draft "${id}"`, e);
    }
  }

  /** Discard a draft: delete its folder (and, for an import draft, its pending ledger, review state and import file). */
  remove(id: string): void {
    const f = this.folder(id);
    fs.rmSync(f, { recursive: true, force: true });
    dropPending(this.main.dir, id); // a discarded import draft leaves nothing in the import ledger
    dropReview(this.main.dir, id);
    this.forget(id);
  }

  /** Read the draft from disk again at the next look; its undo history goes. */
  private forget(id: string): void {
    const p = this.open.get(id);
    if (p) [p.undoStack, p.redoStack] = [[], []];
    for (const cache of [this.open, this.bases, this.behindCache, this.baseKeys]) cache.delete(id);
  }

  /**
   * A key of the draft's base copy: the first 12 hex digits of the SHA-256 of its `workspace.json`, or "" with no plain base
   * file (missing, a link). It changes with the base's bytes (a rebase), not when the same bytes are written again (a restore
   * after a failed apply, a git checkout). The file is hashed again only when its inode, size or time changed.
   */
  baseKey(id: string): string {
    if (!ID_RE.test(id)) return "";
    const file = path.join(this.dir, id, BASE_DIR, WORKSPACE_FILE);
    let stamp: string;
    try {
      const st = fs.lstatSync(file);
      stamp = `${st.ino}|${st.size}|${st.mtimeMs}`;
    } catch {
      this.baseKeys.delete(id);
      return "";
    }
    const hit = this.baseKeys.get(id);
    if (hit?.stamp === stamp) return hit.key;
    const data = readPlainFile(file);
    if (!data) {
      this.baseKeys.delete(id);
      return "";
    }
    const key = createHash("sha256").update(data).digest("hex").slice(0, 12);
    this.baseKeys.set(id, { stamp, key });
    return key;
  }

  /** What applying would change in the main model, and what stops it. For an import draft with items
   *  that are not accepted, `changes` is what a partial apply would bring in and `held` says what stays. */
  preview(id: string, opts: { code?: boolean } = {}): ApplyPreview {
    return this.previewWithResult(id, opts).preview;
  }

  /** The preview, and the model main would become (`merged`; null when the merge has conflicts), from one merge. */
  previewWithResult(id: string, opts: { code?: boolean } = {}): { preview: ApplyPreview; merged: Snapshot | null } {
    const withCode = opts.code ?? true;
    const { merged, conflicts, hold, renumbered } = this.planApply(id);
    const disk = new DiskCode(this.main.codeRoot);
    const plan = this.codePlan(id);
    const changes = diffModels(this.main, merged ?? this.main, "main", withCode ? { before: disk, after: this.code(id), planned: [...plan.files().keys()] } : undefined);
    const code = [...plan.files()].map(([path, p]) => ({ path, change: p.change }));
    return { preview: { changes, conflicts: [...conflicts, ...(withCode ? this.codeConflicts(id) : [])], code, ...(hold ? { held: hold.held } : {}), renumbered }, merged };
  }

  /**
   * Reset units of the draft (`modelUnits.ts` keys) to the draft's base, with what depends on them
   * (`revertClosure`): rejecting an element also takes out its new children, the relationships that touch
   * it and its positions, styles and layout entries. Flow steps over a relationship that goes are dropped
   * (`syncFlows`), and decisions stop naming objects that go, unless `opts` reverts those too. One undo
   * step in the draft; refused (ModelError) if the result breaks a model rule. Returns the keys reset.
   */
  revertUnits(id: string, unitKeys: Iterable<string>, opts: ClosureOptions = {}): string[] {
    const draft = this.get(id);
    draft.reloadIfChanged();
    const base = this.base(id);
    const B = flatten(base.workspace, base.sidecar, base.decisions);
    const T = flatten(draft.workspace, draft.sidecar, draft.decisions);
    const set = revertClosure(B, T, unitKeys, opts);
    const keys = [...set.keys].filter((k) => !sameIn(B, T, k)).sort();
    if (!keys.length) return [];
    const units = revertUnits(B, T, set.keys);
    const gone = new Set([...set.keys].filter((k) => (k.startsWith("el:") || k.startsWith("rel:")) && !units.has(k)).map((k) => k.slice(k.indexOf(":") + 1)));
    draft.edit((ws, sc, decs) => {
      let r: ReturnType<typeof unflatten>;
      try {
        r = unflatten(units);
      } catch (e) {
        if (e instanceof UnitError) throw new ModelError(e.message);
        throw e;
      }
      replaceContents(ws, r.ws);
      replaceContents(sc, r.sc);
      decs.splice(0, decs.length, ...r.decisions.map((d) => (d.affects.some((a) => gone.has(a)) ? { ...d, affects: d.affects.filter((a) => !gone.has(a)) } : d)));
    });
    return keys;
  }

  /** The coding plan of a draft; checked against `target` (the code folder or a branch) when given. */
  plan(id: string, target: CodeSource | null): CodingPlan {
    const draft = this.get(id);
    draft.reloadIfChanged();
    const base = this.base(id);
    const cs = diffModels(base, draft, "base");
    return codingPlan(this.info(id), buildPlanItems(base, draft, cs, this.codePlan(id)), target);
  }

  /** Planned files whose current version in the code folder is not the one they were planned on. */
  codeConflicts(id: string): Conflict[] {
    const disk = new DiskCode(this.main.codeRoot);
    const plan = this.codePlan(id);
    const out: Conflict[] = [];
    for (const [rel, p] of plan.files()) {
      const cur = disk.read(rel);
      const planned = p.change === "deleted" ? null : plan.content(rel);
      const label = `File ${rel}`;
      if (planned === null && p.change !== "deleted") {
        out.push({ label, reason: "Its planned text cannot be read from the draft. Plan that change again, or take it out of the draft." });
        continue;
      }
      if (cur === planned) continue; // already like that
      if (inProtectedFolder(this.main.codeRoot, rel, [this.main.dir, path.join(this.main.root, ".dp")])) {
        out.push({ label, reason: PROTECTED_MESSAGE });
        continue;
      }
      if (!disk.hasRoot) out.push({ label, reason: "There is no code folder to write it to (start with --code-root)." });
      else if (p.base === null && cur !== null) out.push({ label, reason: "Planned as a new file, but a file with that name now exists in the code folder." });
      else if (p.base !== null && cur === null) out.push({ label, reason: "Removed from the code folder since the draft planned a change to it." });
      else if (p.base !== null && cur !== null && sha1(cur) !== p.base) out.push({ label, reason: "Changed in the code folder since the draft planned a change to it." });
    }
    return out;
  }

  /** Merge the draft into the main model (one undo step there); with `code`, also write the planned
   *  code edits to the code folder. Then delete the draft.
   *
   *  All or nothing (applyStep.ts): if a step fails, every touched file is put back as it was (created files and
   *  folders removed), the error is rethrown, and the draft stays.
   *
   *  An import draft with items that are not accepted is applied in part (see the header): the held
   *  items stay in the draft, rebased on the new main, and so do its planned code edits (written again
   *  on a later apply, which finds them already there). Refused with a ModelError when nothing is accepted. */
  apply(id: string, opts: ApplyOptions = {}): ApplyOutcome {
    const { kept, held, renumbered } = this.applyAndReport(id, opts);
    return { kept, held, renumbered };
  }

  /** The same with everything the apply route answers: the comments that were deleted, what an undo brings back, and the notes of `afterApply`. */
  applyAndReport(id: string, opts: ApplyOptions = {}): Omit<ApplyResponse, "ok"> {
    const withCode = opts.code ?? true;
    const { main } = this;
    const { merged, conflicts, hold, renumbered } = this.planApply(id);
    const all = [...conflicts, ...(withCode ? this.codeConflicts(id) : [])];
    if (all.length || !merged) throw new ApplyConflict(all);
    if (hold?.held.nothingAccepted) {
      const n = hold.held.items;
      throw new ModelError(`Nothing is accepted yet: accept items in the review first (${n} item${n === 1 ? " is" : "s are"} waiting). Nothing was applied.`);
    }
    const rebased = hold?.rebased ?? null;
    if (hold && !rebased) throw new ApplyConflict([{ label: "Draft", reason: "The held items could not be kept in the draft." }]);
    const { title, description, author } = this.describe(id, false);
    const before = { workspace: main.workspace, sidecar: main.sidecar, decisions: main.decisions };
    const job = this.applyJob(id, title, rebased);
    job.refuseLinks();
    if (withCode) job.plan = this.codePlan(id);
    job.threads = opts.threads ?? null;
    const step = new AppliedDraft(job);
    main.edit(
      (ws, sc, decs) => {
        replaceContents(ws, merged.workspace);
        replaceContents(sc, merged.sidecar);
        decs.splice(0, decs.length, ...(merged.decisions ?? []));
      },
      true,
      step,
    );
    const { threadsDeleted, threadsKept } = step;
    const kept = !!rebased;
    const notes = this.tell(() => ({
      draft: { id, title, description, author: author ?? null },
      kept,
      changes: diffModels(before, main, "main"),
      files: step.written(),
      codeFiles: step.codeWritten(),
      threadsDeleted,
    }));
    return { kept, held: hold?.held.items ?? 0, renumbered, threadsDeleted, threadsKept, ...step.undoes, notes };
  }

  /** What the step of an apply needs of the drafts. `held`: the draft that stays, of an import applied in part. (On its own: the step lives long, and its functions must not hold the merge.) */
  private applyJob(id: string, title: string, held: Snapshot | null): ApplyJob {
    const folder = this.folder(id);
    const partial = held !== null;
    const so = "the step is not taken";
    return {
      main: this.main,
      id,
      title,
      folder,
      plan: null,
      partial: held && {
        held,
        keep: (rebased) => this.keepHeld(id, rebased),
        applied: () => hooks?.afterPartialApply?.(this, id),
        undone: (review) => hooks?.undoPartialApply?.(this, id, review),
        onMain: () => this.onMain(id),
      },
      threads: null,
      refuseLinks: () => (partial ? this.refuseLinks(id, folder, so) : this.refuseLinkedDrafts(so)),
      forget: () => this.forget(id),
      edited: () => (this.open.get(id)?.undoStack.length ?? 0) > 0,
      now: this.opts.now ?? Date.now,
    };
  }

  /** The draft as it is on disk, with its changes on main as it is instead of on its own copy of main; null when something needs a person's choice. */
  private onMain(id: string): Snapshot | null {
    const { main } = this;
    const draft = this.get(id);
    draft.reloadIfChanged();
    const base = this.base(id);
    const { decisions, renumbered } = planRenumbering(base.decisions, main.decisions, draft.decisions, this.decisionNumbers(id));
    if (renumbered.length) return null;
    const [B, O, T] = [base, main, { ...draft, decisions }].map((v) => flatten(v.workspace, v.sidecar, v.decisions)) as [Units, Units, Units];
    return this.resolve(merge3(B, O, T)).merged;
  }

  /** Call `afterApply`. The apply is done, so nothing that goes wrong here reaches the caller. */
  private tell(record: () => ApplyRecord): string[] {
    if (!this.afterApply.length) return [];
    const notes: string[] = [];
    const quietly = <T>(work: () => T): T | undefined => {
      try {
        return work();
      } catch (e) {
        logError("Something that follows an apply failed; the apply itself is done:", e);
        return undefined;
      }
    };
    const made = quietly(record);
    if (!made) return [];
    for (const after of this.afterApply) {
      const note = quietly(() => after(made));
      if (note) notes.push(note);
    }
    return notes;
  }

  /** What updating the draft from main would do with these choices, and what is still open. Nothing is written. */
  rebasePreview(id: string, choices: readonly RebaseChoice[] = []): RebasePreview {
    return this.planRebase(id, choices).preview;
  }

  /**
   * Update the draft from main: the rules and the choices are those of rebase.ts. All or nothing: refused with a `RebaseConflict`
   * while something is open and with a ModelError when main has not moved, and a failure while writing leaves the draft's folder
   * byte for byte as it was. What another program writes meanwhile is not lost: the draft's copy of main becomes the main that was
   * merged, so the draft is behind by what is new in main's files, and an update of a draft whose own files changed is refused.
   * Planned code edits are not touched: a file that changed in the code folder is a conflict of the apply.
   */
  rebase(id: string, choices: readonly RebaseChoice[] = []): RebaseResponse {
    const { preview, merged, main, base, draft } = this.planRebase(id, choices);
    if (!preview.mainChanged) throw new ModelError("Main has not changed since this draft was started or last updated, so there is nothing to update.");
    if (preview.unused.length) throw new ModelError("Main or the draft changed since you chose. Look at the update again.");
    if (!merged) throw new RebaseConflict(preview);
    const folder = this.folder(id);
    this.refuseLinks(id, folder, "the draft is not updated");
    // (The step lives long: it holds the new names, not the preview, and of the two versions only the stored files they name.)
    const { renumbered, renamed } = preview;
    const swap = new BaseSwap(path.join(folder, BASE_DIR), copyOf(main, this.main.dir), [base, main], (way) => {
      this.followNewNames(id, { renumbered, renamed }, way);
    });
    const project = this.get(id);
    project.reloadIfChanged();
    if (project.workspace !== draft.workspace || this.base(id).workspace !== base.workspace) {
      throw new ModelError("The draft was changed on disk while it was being updated. Nothing was changed. Try again.");
    }
    project.commit(merged, swap);
    return { ok: true, renumbered, renamed, notes: preview.notes };
  }

  /** The plan of an update, with the three versions it was made from: each project and copy reads its files again when they change, and has another model then. */
  private planRebase(id: string, choices: readonly RebaseChoice[]): RebaseResult & Record<"main" | "base" | "draft", Version> {
    const project = this.get(id);
    this.main.reloadIfChanged();
    project.reloadIfChanged();
    if (!fs.existsSync(path.join(this.folder(id), BASE_DIR, WORKSPACE_FILE))) {
      throw new ModelError("This draft has no copy of main as it was when the draft was started (its base folder), so dp cannot tell what changed since.");
    }
    const as = ({ workspace, sidecar, decisions }: Version): Version => ({ workspace, sidecar, decisions });
    const versions = { main: as(this.main), base: as(this.base(id)), draft: as(project) };
    const plan = planRebase(
      {
        ...versions,
        numbers: this.decisionNumbers(id),
        problems: { main: this.main.loadErrors, draft: project.loadErrors },
        imported: isImportDraft(this.main.dir, id) || fs.existsSync(reviewPath(this.main.dir, id)),
      },
      choices,
    );
    return { ...plan, ...versions };
  }

  /** Refuse when the folder that holds the drafts is a link: the drafts are outside the project then, and a step would write or move something there. */
  private refuseLinkedDrafts(so: string): void {
    if (realFolder(this.dir)) return;
    const name = `${path.basename(this.main.dir)}/${DRAFTS_DIR}`;
    throw new ModelError(`${name} is a link to a folder in another place, so ${so}. Remove the link, make a real folder ${name} and copy the drafts into it, then try again.`);
  }

  /** Refuse to change a draft whose files dp could not put back after a failure, or would write through: a link in place of one of its folders or model files. `so`: what does not happen, for the message. */
  private refuseLinks(id: string, folder: string, so: string): void {
    this.refuseLinkedDrafts(so);
    const named = (...parts: string[]): string => [path.basename(this.main.dir), DRAFTS_DIR, id, ...parts].join("/");
    const refuse = (what: string): never => {
      throw new ModelError(`${what} is a link, or something else than dp makes there, so ${so}. Put the real file or folder back, then try again.`);
    };
    for (const sub of [[], [BASE_DIR]]) {
      const dir = path.join(folder, ...sub);
      if (!realFolder(dir)) refuse(named(...sub));
      for (const f of [WORKSPACE_FILE, SIDECAR_FILE]) if (present(path.join(dir, f)) && !readPlainFile(path.join(dir, f))) refuse(named(...sub, f));
      const decisions = path.join(dir, DECISIONS_DIR);
      if (!present(decisions)) continue;
      if (!realFolder(decisions)) refuse(named(...sub, DECISIONS_DIR));
      const link = fs.readdirSync(decisions, { withFileTypes: true }).find((e) => e.isSymbolicLink());
      if (link) refuse(named(...sub, DECISIONS_DIR, link.name));
    }
  }

  /** The rows of design reviews about the draft follow the decisions and objects that got a new number or ID, or back again. The update stands without it: a failure is logged. */
  private followNewNames(id: string, { renumbered, renamed }: Pick<RebasePreview, "renumbered" | "renamed">, way: StepWay): void {
    if (!renumbered.length && !renamed.length) return;
    try {
      const names = (list: readonly { from: string; to: string }[]) => new Map(list.map(({ from, to }) => (way === "redo" ? [from, to] : [to, from])));
      new ChecklistStore(checklistPath(this.main.root)).followNewNames(id, names(renumbered), names(renamed));
    } catch (e) {
      logError(`Could not change the design reviews about draft "${id}" after its update from main:`, e);
    }
  }

  /** After a partial apply the draft becomes `rebased` over the main model as it is now: the draft's model files
   *  first, then the base copy (so a crash in between leaves a draft whose extra changes are already in main: no-ops).
   *  The draft's undo history is cleared: an undo would bring back the old base's view of main. */
  private keepHeld(id: string, rebased: Snapshot): void {
    const draft = this.get(id);
    draft.write(rebased.workspace, rebased.sidecar, rebased.decisions ?? []);
    draft.undoStack = [];
    draft.redoStack = [];
    this.writeBase(id);
    this.behindCache.delete(id);
  }

  /** Make main, as this process has it, the draft's copy of main. */
  private writeBase(id: string): void {
    writeModelFiles(path.join(this.folder(id), BASE_DIR), copyOf(this.main, this.main.dir));
    this.base(id); // reload the cached copy
  }

  /**
   * The merge an apply would do. Without a guard (or with nothing held) this is the plain three-way merge
   * of base, main and draft. With held items: their units and the closure (`revertClosure`, following flows
   * and decisions too, so an accepted item that depends on a held one is held as well and reported in
   * `dependent`) are reset to the base in the draft's units before the merge; the rebased draft is the
   * merge of (draft without held items → new main, draft), so only the held items stay its changes.
   */
  private planApply(id: string): ApplyPlan {
    this.main.reloadIfChanged();
    const draft = this.get(id);
    draft.reloadIfChanged();
    const base = this.base(id);
    // Decisions the draft added under a number main has used since get new numbers first.
    // The new numbers also avoid the other open drafts' numbers.
    const { decisions: theirDecisions, renumbered } = planRenumbering(base.decisions, this.main.decisions, draft.decisions, this.decisionNumbers(id));
    const B = flatten(base.workspace, base.sidecar, base.decisions);
    const O = flatten(this.main.workspace, this.main.sidecar, this.main.decisions);
    const T = flatten(draft.workspace, draft.sidecar, theirDecisions);

    const guard = this.guard(id);
    const renamed = new Map(draft.decisions.map((d, i) => [`dec:${d.file}`, `dec:${theirDecisions[i]!.file}`]));
    const seeds: string[] = [];
    let items = 0;
    for (const unitKeys of guard?.items.values() ?? []) {
      const live = unitKeys.map((k) => renamed.get(k) ?? k).filter((k) => !sameIn(B, T, k));
      if (!live.length) continue;
      items++;
      seeds.push(...live);
    }
    if (!items) return { ...this.resolve(merge3(B, O, T)), hold: null, renumbered };

    const set = revertClosure(B, T, seeds, { flows: true, decisions: true });
    const TH = revertUnits(B, T, set.keys);
    const seedSet = new Set(seeds);
    const rootOf = (k: string): string => {
      for (let i = 0; i < 100 && set.because.has(k); i++) k = set.because.get(k)!;
      return k;
    };
    const labelOf = (k: string) => {
      const u = T.get(k) ?? B.get(k);
      return u ? unitLabel(u) : k;
    };
    const dependent: Conflict[] = [...set.keys]
      .filter((k) => !seedSet.has(k) && !sameIn(B, T, k) && !isLayoutUnit((T.get(k) ?? B.get(k))!))
      .map((k) => ({ label: labelOf(k), reason: `Held because it depends on ${labelOf(rootOf(k))}, which is not accepted.` }));
    // Positions, styles, layout, tag groups and lenses are not items: they go along with an accepted item, never alone.
    const acceptedKeys = new Set((guard?.accepted ?? []).map((k) => renamed.get(k) ?? k));
    const nothingAccepted = ![...changedKeys(B, TH)].some((k) => acceptedKeys.has(k));
    const held: ApplyHeld = { items, dependent, nothingAccepted };

    const main = this.resolve(merge3(B, O, TH));
    if (!main.merged) return { ...main, hold: { held, rebased: null }, renumbered };
    // The draft after the apply: the new main, with the held items (TH → T) on top.
    const newMain = flatten(main.merged.workspace, main.merged.sidecar, main.merged.decisions ?? []);
    const again = merge3(TH, newMain, T, { ours: "main", theirs: "the held items" });
    const rebased = this.resolve(again);
    if (!rebased.merged) return { merged: null, conflicts: rebased.conflicts.map((c) => ({ label: c.label, reason: `Kept in the draft: ${c.reason}` })), hold: { held, rebased: null }, renumbered };
    return { merged: main.merged, conflicts: [], hold: { held, rebased: rebased.merged }, renumbered };
  }

  /** The registered guard's hold for an import draft; null for any other draft. */
  private guard(id: string): ApplyHold | null {
    if (hooks) return hooks.applyGuard(this, id);
    // Fail safe: an import draft under review is never applied whole because the review rules were not loaded.
    if (fs.existsSync(reviewPath(this.main.dir, id))) {
      throw new ModelError(`Draft "${id}" is an import under review, but the review rules are not loaded in this process, so it cannot be applied safely.`);
    }
    return null;
  }

  /** Units after a merge → a model (views and flows synced, layout pruned), or why not. */
  private resolve({ units, conflicts }: { units: Units; conflicts: Conflict[] }): { merged: Snapshot | null; conflicts: Conflict[] } {
    if (conflicts.length) return { merged: null, conflicts };
    let result: Snapshot;
    try {
      result = modelOf(units);
    } catch (e) {
      if (e instanceof UnitError || e instanceof ModelError) return { merged: null, conflicts: [{ label: "Model", reason: e.message }] };
      throw e;
    }
    // Model rules (e.g. both sides added a container with the same name) are checked here so the
    // preview can show them; errors already in the main model do not count.
    const added = addedErrors(this.main.loadErrors, errors(result.workspace, result.sidecar, result.decisions));
    if (added.length) return { merged: null, conflicts: added.map((reason) => ({ label: "Model rule", reason })) };
    return { merged: result, conflicts: [] };
  }
}

const sameIn = (a: Units, b: Units, key: string): boolean => sameUnit(a.get(key), b.get(key));

/**
 * The files of a draft's copy of main, for the version `main` that the draft has the changes of. Main's own bytes in `dir` where they
 * say the same, so a file that a person wrote keeps its form; else what a write of `main` gives. Another program (an editor, a git
 * checkout) has written that file since `main` was read then, and in a copy of main that is ahead of the draft all that is new would
 * look like something the draft took out: the next apply would take it out of main without asking.
 */
function copyOf(main: Version, dir: string): ModelFiles {
  const onDisk = readModelFiles(dir);
  const files = modelFilesFor(main);
  for (const [file, data] of files) {
    const own = onDisk.get(file);
    if (own && asWritten(file, own) === data.toString("utf-8")) files.set(file, own);
  }
  return files;
}

/** What dp writes for a model file that says the same; null when it cannot be read. */
function asWritten(file: string, data: Buffer): string | null {
  const text = data.toString("utf-8");
  try {
    if (file === WORKSPACE_FILE) return dumpWorkspace(parseWorkspace(text));
    if (file === SIDECAR_FILE) return stableJson(sidecarData(parseSidecar(text)));
    return serializeDecision(parseDecision(path.basename(file), text));
  } catch {
    return null;
  }
}

/**
 * The effect of the undo step of an update from main: the draft's `base/` becomes the new main with it, and the old base again, byte
 * for byte, when it is undone. On the way there the draft is written before its base, on the way back after it: whichever of the two
 * a crash leaves behind, the draft has changes that are in main already, never a base that is ahead of it.
 */
class BaseSwap implements StepEffect {
  readonly kind = "update";
  private readonly from: ModelFiles;
  private readonly hadDecisions: boolean;
  /** The stored files that the old and the new base copy name. */
  private readonly refs = new Set<string>();

  /** `to`: the files of the new base copy. `versions`: the models of the old and the new one. `followed`: called when the step was taken. */
  constructor(
    private readonly dir: string,
    private readonly to: ModelFiles,
    versions: Pick<Version, "workspace" | "decisions">[],
    private readonly followed: (way: StepWay) => void,
  ) {
    this.hadDecisions = present(path.join(dir, DECISIONS_DIR));
    this.from = readModelFiles(dir);
    for (const { workspace, decisions } of versions) for (const { hash } of refsInVersion(workspace, decisions, { unreadable: true })) this.refs.add(hash);
  }

  private put(files: ModelFiles): void {
    writeModelFiles(this.dir, files);
    if (files === this.from && !this.hadDecisions) removeEmptyFolder(path.join(this.dir, DECISIONS_DIR)); // the update made it; it stays when it holds something else
  }

  check(way: StepWay): void {
    if (realFolder(this.dir) && !linkedModel(this.dir) && sameModelFiles(readModelFiles(this.dir), way === "undo" ? this.to : this.from)) return;
    throw new ModelError(`The draft's copy of main (its base folder) was changed outside dp since the update from main, so that step cannot be ${way === "undo" ? "undone" : "done again"}.`);
  }

  before(way: StepWay): void {
    if (way === "undo") this.put(this.from);
  }

  after(way: StepWay): void {
    if (way === "redo") this.put(this.to);
  }

  rollback(way: StepWay): void {
    try {
      this.put(way === "undo" ? this.to : this.from);
    } catch (e) {
      logError("Could not put a draft's copy of main back after a failed update:", e);
    }
  }

  done(way: StepWay): void {
    this.followed(way);
  }

  hashes(): Iterable<string> {
    return this.refs;
  }
}

function replaceContents<T extends object>(target: T, source: T): void {
  for (const k of Object.keys(target)) delete (target as Record<string, unknown>)[k];
  Object.assign(target, source);
}
