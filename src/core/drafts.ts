/**
 * Drafts: planned changes edited on a copy of the model, then applied to it or discarded.
 *
 *   architecture/drafts/<id>/draft.json                 title, description, created (date), author, branch, link; `changed` and `agent`: the
 *                                                       last change by somebody other than the author, and by a person's coding agent
 *   architecture/drafts/<id>/workspace.json             the draft (edited like the main model)
 *   architecture/drafts/<id>/designperspectives.json
 *   architecture/drafts/<id>/base/workspace.json         the main model when the draft was made
 *   architecture/drafts/<id>/base/designperspectives.json
 *   architecture/drafts/<id>/decisions/, base/decisions/  decision records (decisions.ts), the same way
 *   architecture/drafts/<id>/code.json, code/<path>     planned code edits (see codeFiles.ts CodePlan)
 *   architecture/drafts/.<id>.<random>.new/             a draft that is being made, which gets its own name last (`whole`)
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
 *
 * For a person whose role has a "Cannot see" list (Wave 19, SEC-04) the methods take what they see (`sight`; null: everything): what is
 * told is worked out on the versions without the hidden parts, and what is written is carried into the real ones (seenDrafts.ts). They all
 * take the ID that the draft has on disk. What a request says is looked up first (`named`), and what an answer says is what the lists of
 * that person say (`info`, `list`, `nameFor`).
 *
 * Every method that changes something runs in the project's lock (`saving`; modelLock.ts), so another dp process on the same project
 * neither loses a change nor has one lost, and works out again there whatever a preview worked out before. An apply can also be asked for
 * exactly what a preview showed (`ApplyOptions.of`).
 *
 * A person can mark elements of a draft Deprecated (Wave 38a; draftStatus.ts): the marks are in draft.json only, and an apply can make a
 * follow-up for each (a proposed decision in the same step, or a checklist item).
 *
 * What a person's coding agent changes in a draft (Wave 36) is in batchEdit.ts, and what a person does with it afterwards in agentChanges.ts;
 * the copies for that (`copies`) go here with their draft.
 */

import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AppliedDraft, removeHalfDrafts, type ApplyJob, type ThreadRemoval } from "./applyStep.js";
import { refsInVersion } from "./attachmentRefs.js";
import { ChecklistStore, checklistPath, reviewedDrafts } from "./checklist.js";
import { codeFolderNow, CodePlan, diskCodeOf, inProtectedFolder, OverlayCode, PROTECTED_MESSAGE, sha1 } from "./codeFiles.js";
import { diffModels, type Snapshot } from "./diff.js";
import { buildPlanItems, codingPlan, planMoved } from "./codingPlan.js";
import type { CodeSource } from "./codeFiles.js";
import { createDecision, DECISIONS_DIR, decisionNumbersIn, parseDecision, planRenumbering, serializeDecision } from "./decisions.js";
import { parseSidecar, sidecarData } from "./designPerspectivesFile.js";
import type { DotRule } from "./dotPaths.js";
import { agentMark, DraftCopies } from "./draftCopies.js";
import { BASE_DIR, DRAFT_FILE, DRAFT_ID_RE, hiddenName, linkedModel, modelFilesFor, readModelFiles, sameModelFiles, writeModelFiles, type ModelFiles } from "./draftFiles.js";
import { liveMarks, readMarks, withMark } from "./draftStatus.js";
import { removeEmptyFolder } from "./fileJournal.js";
import { logError } from "./logContext.js";
import { isObj, joinLines, present, readPlainFile, realFolder, stableJson } from "./util.js";
import { changedKeys, merge3, modelOf, revertClosure, revertUnits, type ClosureOptions } from "./merge.js";
import { dropPending, dropReview, importFilePath, pendingPath, reviewPath } from "../import/lastImport.js";
import { comesIntoView } from "./intoView.js";
import { buildIndex, ModelError, slugify, unique } from "./modelEdits.js";
import { renewLock, withModelLock } from "./modelLock.js";
import { FileSnapshot, NotFound, Project, SIDECAR_FILE, WORKSPACE_FILE, atomicWrite, type ModelParts, type ModelSource, type StepEffect, type StepWay } from "./project.js";
import { planRebase, type RebaseResult, type Version } from "./rebase.js";
import { hidingRolesLose, hidingRules } from "./roles.js";
import { behindStandIn, carriedInto, closedFiles, likeStandIn, openPlan, replaceContents, seenVersions, standIn, touchesHidden, type DraftVersions } from "./seenDrafts.js";
import { canon, flatten, isLayoutUnit, isWork, sameUnit, unflatten, unitLabel, UnitError, type Units } from "./modelUnits.js";
import { closedCode } from "./codeView.js";
import { HiddenPart } from "./visibleEdit.js";
import { hidesObject } from "./visibility.js";
import { isVisibleModel, unitsInStep, type Sight, type VisibleModel } from "./visibleModel.js";
import { dumpWorkspace, parseWorkspace, UnreadableFile, type Workspace } from "./workspace.js";
import { addedErrors, errors } from "./validate.js";
import { isoDay } from "../shared/decisionAlerts.js";
import { HIDDEN_DRAFT, NEEDS_WHOLE, PARTS_HIDDEN } from "../shared/hidingWords.js";
import type {
  AgentMark,
  ApplyFollowUp,
  ApplyFollowUpResult,
  ApplyHeld,
  ApplyOutcome,
  ApplyPreview,
  ApplyResponse,
  ApplyRetire,
  ChangeSet,
  CodingPlan,
  Conflict,
  DecisionRenumber,
  DeprecatedChange,
  DeprecatedMark,
  DraftInfo,
  PlanMoved,
  RebaseChoice,
  RebasePreview,
  RebaseResponse,
  RebaseRow,
} from "../shared/types.js";

export { BASE_DIR, DRAFT_FILE };
export const DRAFTS_DIR = "drafts";
/** What the ref of a draft's model starts with. */
const DRAFT_REF = "draft:";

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
  /** Main and the merge as the person sees them; for one who sees everything, main and `merged`. */
  shown: { main: Snapshot; merged: Snapshot | null };
  /** For a person with a rule: the apply would touch something they cannot see. `conflicts` has an entry for it. */
  hidden: boolean;
  /** `printOf` what it was worked out from. */
  of: string;
  /** The elements that are marked Deprecated, as the person sees the draft and its copy of main (sorted IDs). */
  marked: string[];
}

/** What the person who applies wants made for marked elements. `checklist`: where the items go. `author`: by whom both are. That they may is checked by the caller. */
export interface FollowUps {
  choices: readonly ApplyFollowUp[];
  checklist: ChecklistStore;
  author: string;
}

/**
 * How an apply goes: `code`: whether it writes the planned code edits too (default yes); `threads`: the comments to delete with it; `sight`:
 * what the person who applies sees (left out: everything); `of`: the `of` of the preview they saw: refused (`ApplyStale`) when a preview would have another one now;
 * `followUps`: what to make for elements that the draft marks Deprecated.
 */
export interface ApplyOptions {
  code?: boolean;
  threads?: ThreadRemoval;
  sight?: Sight | null;
  of?: string;
  followUps?: FollowUps;
}

/** What the changes of a preview are between, as the person sees both, with the code of each: for who should hear of them (consumersOfChange.ts). */
export interface BetweenTwo {
  before: Snapshot;
  after: Snapshot;
  code: { before: CodeSource; after: CodeSource };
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

/** A change of a mark is refused with these words, whether the element is hidden from the person, is not there or was added by the draft. */
export const NOT_MARKABLE = "Only an element that this draft has, and that the main model had when the draft was started or last updated, can be marked Deprecated.";
/** A follow-up is refused with these words, whatever is wrong with the element. */
export const NOT_MARKED = "A follow-up can be made only for an element that this draft marks Deprecated and that is still there after the apply. Nothing was applied: look at the changes again.";
export const PARTIAL_FOLLOW_UPS = "This import is applied in part and keeps its Deprecated marks, so no follow-up can be made yet. Nothing was applied: apply again without follow-ups.";

/** Apply was refused; `conflicts` says why. */
export class ApplyConflict extends Error {
  constructor(readonly conflicts: Conflict[]) {
    super(`The draft cannot be applied: ${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"}.`);
  }
}

/**
 * The most open drafts that an agent made or changed for it to start another one. Each holds the whole model twice, and its copies hold it again, so an
 * agent that goes round in circles would fill the disk and the list of drafts; and nobody looks through more than a few.
 */
export const AGENT_DRAFTS_MAX = 50;

/** Apply was refused: the draft or main is not as the preview showed them. */
export class ApplyStale extends ModelError {
  constructor() {
    super("The draft or the main model changed since this was shown to you, so nothing was applied. Look at the changes again, then apply.");
  }
}

/** A folder or a file of a draft is a link, or something else than dp makes there, or its copy of main is missing. The message names it, by the files on disk. */
export class DraftLinked extends ModelError {}

/** What an apply, or an update, says of what a person with a rule cannot see. */
const HIDDEN_CONFLICT: Conflict = { label: "Draft", reason: PARTS_HIDDEN };
const HIDDEN_ROW: RebaseRow = { key: "", label: "Draft", reasons: [PARTS_HIDDEN], main: null, draft: null, options: [], of: "", taken: null, open: true };

/** An update from main was refused: something is still open. `preview` holds the rows; `conflicts` says the open ones in the form an apply does. */
export class RebaseConflict extends Error {
  readonly conflicts: Conflict[];

  constructor(readonly preview: RebasePreview) {
    super(`The draft cannot be updated from main yet: ${preview.open} thing${preview.open === 1 ? " is" : "s are"} still open.`);
    this.conflicts = preview.rows.filter((r) => r.open).flatMap((r) => r.reasons.map((reason) => ({ label: r.label, reason, ...(r.key ? { key: r.key } : {}) })));
  }
}

/** The keys of a draft.json, or null when it is missing or cannot be read (a link or anything but a plain file is never read). */
export function readMeta(file: string): Record<string, unknown> | null {
  const data = readPlainFile(file);
  if (!data) return null;
  try {
    const m: unknown = JSON.parse(data.toString("utf-8"));
    return isObj(m) ? m : null;
  } catch {
    return null;
  }
}

/** Whether two names are one person's: people are kept apart without looking at the case (users.ts). */
const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether every word of a title is in the draft's ID, which was made from the title that its author gave it. A letter that an ID cannot hold counts as one that is not. */
function inId(title: string, id: string): boolean {
  const slug = slugify(title);
  return /^[ -~]*$/.test(title) && (id === slug || id.startsWith(`${slug}-`));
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

/** How many objects main added, changed or removed since `base`. */
function howFar(base: ModelSource, main: ModelSource): number {
  const { added, changed, removed } = diffModels(base, main, "main").summary;
  return added + changed + removed;
}

/** What a new draft is made with (`Drafts.create`). */
interface NewDraft {
  title: string;
  description: string;
  author?: string | null;
  created?: string;
  agent?: AgentMark | null;
}

export class Drafts {
  readonly dir: string;
  /** What an agent changed in the drafts, and how they were before (this computer only). */
  readonly copies: DraftCopies;
  private open = new Map<string, Project>();
  private bases = new Map<string, FileSnapshot>();
  /** The draft that is being made, and its folder until it is whole (`whole`). */
  private making: { id: string; at: string } | null = null;
  /** How far main has moved from each draft's base, by the revisions of the two models. */
  private behindCache = new Map<string, { key: string; n: number }>();
  /**
   * The same for each person's rule, by the revisions of the draft's three versions; and whether the draft changes something that they
   * cannot see, by what main hides instead of main's revision, since that is all it asks of main and it takes the longest.
   */
  private readonly seenCache = new WeakMap<Sight, Map<string, { behind?: { key: string; n: number }; touches?: { key: string; is: boolean } }>>();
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
   * other than its author write `changed` to draft.json (DRF-03); the CLI, make-demo and tests pass none. `opts.inPart`: whether that
   * person's role hides a part of the project. `opts.now`: the clock (ms).
   */
  constructor(
    readonly main: Project,
    private readonly author: string | null = null,
    private readonly opts: { changedBy?: () => string | null; inPart?: () => boolean; now?: () => number } = {},
  ) {
    this.dir = path.join(main.dir, DRAFTS_DIR);
    this.copies = new DraftCopies(main.root);
  }

  /**
   * Run `work`, which changes a draft or what is kept beside it, while no other dp process saves anything of the project (`withModelLock`).
   * It must be synchronous, and look at the files again. Not `main.saving`: a draft can change where main cannot (`Project.writesOff`).
   * `needed`: refuse where there can be no lock, as for an agent's change.
   */
  saving<T>(work: () => T, needed = false): T {
    return withModelLock(this.main.root, work, { needed });
  }

  /** The time (ms) by the clock of these drafts. */
  now(): number {
    return (this.opts.now ?? Date.now)();
  }

  /** The folder of a draft that is there; NotFound for any other ID. */
  folder(id: string): string {
    if (this.making?.id === id) return this.making.at;
    const f = path.join(this.dir, id);
    if (DRAFT_ID_RE.test(id) && fs.existsSync(path.join(f, WORKSPACE_FILE))) return f;
    // What a request named was looked up before (`named`): it went since, and the ID can be one that this person was never told.
    throw new NotFound(this.opts.inPart?.() ? "This draft is not there any more." : `No draft "${id}".`);
  }

  /** The IDs of the drafts on disk, without reading their details (`list` compares each with main). */
  ids(): string[] {
    if (!fs.existsSync(this.dir)) return [];
    return fs
      .readdirSync(this.dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && DRAFT_ID_RE.test(e.name) && fs.existsSync(path.join(this.dir, e.name, WORKSPACE_FILE)))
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

  /** `sight`: what the person sees (null: everything), and `person`: who they are; each draft is then as `info` has it for them. */
  list(sight: Sight | null = null, person: string | null = this.person()): DraftInfo[] {
    if (!fs.existsSync(this.dir)) return [];
    const out: DraftInfo[] = [];
    const mainRead = this.readMain(); // once for every draft, not once per draft
    for (const e of fs.readdirSync(this.dir, { withFileTypes: true })) {
      if (!e.isDirectory() || !DRAFT_ID_RE.test(e.name) || !fs.existsSync(path.join(this.dir, e.name, WORKSPACE_FILE))) continue;
      out.push(this.describe(e.name, mainRead, sight, person));
    }
    // Several drafts can have the fixed title. In the order of the folder they would tell how their own IDs sort.
    return out.sort((a, b) => a.created.localeCompare(b.created) || a.title.localeCompare(b.title) || (sight ? a.id.localeCompare(b.id) : 0));
  }

  /**
   * What the lists say of a draft. For a person with a rule (`sight`) the counts are of what they see, and one that touches something they
   * cannot see has a fixed text for its title, a stand-in for its ID and nothing else that a person wrote: any of it may be about that part.
   * Who and when stay. In a draft of their own (`person`) the title and the ID are their own words, which they keep.
   */
  info(id: string, sight: Sight | null = null, person: string | null = this.person()): DraftInfo {
    return this.describe(id, this.readMain(), sight, person);
  }

  /** The signed-in person of the request that is being answered; null outside one. */
  private person(): string | null {
    return this.opts.changedBy?.() ?? null;
  }

  /**
   * The ID on disk of the draft that a request names, where its person has a rule: an ID as their lists give it, or a stand-in. Anything else
   * is no draft to them, and the real ID of one whose title they are not told reads the same as one that was made up.
   */
  named(given: string, sight: Sight | null, person: string | null = this.person()): string {
    if (!sight) return given;
    const ids = this.ids();
    if (ids.includes(given) && this.info(given, sight, person).id === given) return given;
    const id = behindStandIn(this.main.dir, given, ids);
    if (id === undefined) throw new NotFound(`No draft "${given}".`);
    return id;
  }

  /** The ID and the title that a draft has in the person's lists, from its ID on disk. One that is not there any more has the fixed title: nothing says what it was about. */
  nameFor(id: string, sight: Sight, person: string | null = this.person()): Pick<DraftInfo, "id" | "title"> {
    try {
      const { id: shown, title } = this.info(id, sight, person);
      return { id: shown, title };
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
      return { id: standIn(this.main.dir, id), title: HIDDEN_DRAFT };
    }
  }

  /** A model version as the person may read it, from the ref dp keeps: another one than kept for a draft that has a stand-in. */
  refFor(ref: string, sight: Sight | null, person: string | null = this.person()): string {
    return sight && ref.startsWith(DRAFT_REF) ? `${DRAFT_REF}${this.nameFor(ref.slice(DRAFT_REF.length), sight, person).id}` : ref;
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
  private describe(id: string, mainRead: boolean, sight: Sight | null = null, person: string | null = null): DraftInfo {
    const f = this.folder(id);
    // No or broken draft.json (or a link): fall back to the folder name.
    const meta: Record<string, unknown> = readMeta(path.join(f, DRAFT_FILE)) ?? {};
    const s = (v: unknown) => (typeof v === "string" ? v : "");
    const changed = parseChanged(meta.changed);
    const agent = agentMark(meta.agent);
    const info: DraftInfo = {
      id,
      title: s(meta.title) || id,
      description: s(meta.description),
      created: s(meta.created),
      ...(s(meta.author) ? { author: s(meta.author) } : {}),
      behind: mainRead && !sight ? this.behind(id) : 0,
      branch: s(meta.branch),
      link: s(meta.link),
      plannedFiles: new CodePlan(f).files().size,
      ...(changed ? { changed } : {}),
      ...(agent ? { agent } : {}),
      ...(fs.existsSync(reviewPath(this.main.dir, id)) || isImportDraft(this.main.dir, id) ? { imported: true } : {}),
    };
    if (!sight) return info;
    // Whatever cannot be read or told: as one that touches a hidden part, with nothing to count.
    const seen = mainRead ? this.seenAs(id, sight) : null;
    const counted = { ...info, behind: seen?.behind ?? 0, plannedFiles: seen?.open ?? 0 };
    if (seen && !seen.touches) return counted;
    const own = person !== null && info.author !== undefined && sameName(info.author, person);
    return {
      ...counted,
      id: own ? id : standIn(this.main.dir, id),
      title: own && (!changed || inId(info.title, id)) ? info.title : HIDDEN_DRAFT,
      description: "",
      branch: "",
      link: "",
      partial: true,
    };
  }

  /** The three versions of a draft as they are. Each is read again when its files changed. NotFound for one without its copy of main. */
  versionsOf(id: string): DraftVersions {
    this.main.reloadIfChanged();
    const draft = this.get(id);
    draft.reloadIfChanged();
    return { base: this.base(id), main: this.main, draft };
  }

  /** What a draft is to a person with a rule: how far main moved from it, whether it touches something they cannot see, and how many of its planned files are open to them. Null when one of its versions cannot be read. */
  private seenAs(id: string, sight: Sight): { behind: number; touches: boolean; open: number } | null {
    try {
      const real = this.versionsOf(id);
      const seen = seenVersions(sight, real);
      const own = `${real.base.revision}|${real.draft.revision}`;
      const known = this.seenCache.get(sight) ?? new Map();
      this.seenCache.set(sight, known);
      const { behind, touches } = known.get(id) ?? {};
      const [atMain, atHidden] = [`${own}|${real.main.revision}`, `${own}|${sight.hiddenIn(real.main).key}`];
      const now = {
        behind: behind?.key === atMain ? behind : { key: atMain, n: howFar(seen.base, seen.main) },
        touches: touches?.key === atHidden ? touches : { key: atHidden, is: touchesHidden(sight, real.base, real.draft) },
      };
      known.set(id, now);
      const files = [...this.codePlan(id).files().keys()];
      const closed = files.length ? this.closedTo(id, seen) : () => false;
      const open = files.filter((rel) => !closed(rel)).length;
      // A mark on a hidden part, too. Asked at each look: a mark changes neither model, so no key of the cache would move.
      const marked = this.marks(id).some((m) => [seen.draft, seen.base].some((v) => hidesObject(v.hidden, m.id)));
      return { behind: now.behind.n, touches: now.touches.is || marked || open < files.length, open };
    } catch {
      return null; // no readable base copy, or a model with a mistake in it
    }
  }

  /** Which of the draft's planned files are closed to a person who sees `seen` of its versions. */
  private closedTo(id: string, seen: DraftVersions<VisibleModel>): (rel: string) => boolean {
    return closedFiles(
      this.main,
      this.code(id),
      [seen.draft, seen.main, seen.base].map((v) => v.hidden),
    );
  }

  /** Refuse (HiddenPart) when a draft touches something that a person with a rule cannot see: it is not theirs to apply, update, rename or discard. */
  private needSeen(id: string, sight: Sight | null): void {
    this.folder(id); // NotFound for an unknown draft
    if (sight && (this.readMain() ? this.seenAs(id, sight) : null)?.touches !== false) throw new HiddenPart();
  }

  /** Objects added, changed or removed in main since the draft started. Cached by the two models' revisions. */
  private behind(id: string): number {
    try {
      const base = this.base(id);
      const key = `${this.main.revision}|${base.revision}`;
      const hit = this.behindCache.get(id);
      if (hit?.key === key) return hit.n;
      const n = howFar(base, this.main);
      this.behindCache.set(id, { key, n });
      return n;
    } catch {
      return 0; // no readable base copy (an older or hand-made draft)
    }
  }

  /** The draft's stored marks, also those whose element is not there. */
  private marks(id: string): DeprecatedMark[] {
    return readMarks(readMeta(path.join(this.folder(id), DRAFT_FILE)));
  }

  /** The marks on elements that `shown` (the draft, as the person sees it) and the draft's copy of main have. None when that copy cannot be read. */
  marksIn(id: string, shown: Workspace): DeprecatedMark[] {
    const marks = this.marks(id);
    if (!marks.length) return [];
    try {
      return liveMarks(marks, buildIndex(this.base(id).workspace).elements, buildIndex(shown).elements);
    } catch (e) {
      if (e instanceof NotFound || e instanceof UnreadableFile || e instanceof ModelError) return [];
      throw e;
    }
  }

  /** The draft's planned code edits. */
  codePlan(id: string): CodePlan {
    return new CodePlan(
      this.folder(id),
      () => this.noteChange(id),
      (work) =>
        this.saving(() => {
          this.folder(id); // NotFound when another process took the draft away meanwhile: a write would make its folder again
          renewLock(this.main.root);
          work();
        }),
    );
  }

  /** The code as the draft plans it: the code folder with the planned edits on top. `dots`: which dot paths it reads and lists (default: the built-in list); a plan holds none. */
  code(id: string, dots?: DotRule): OverlayCode {
    return new OverlayCode(diskCodeOf(this.main, dots), this.codePlan(id));
  }

  /** The draft as an editable project (its own undo history). */
  get(id: string): Project {
    const f = this.folder(id);
    let p = this.open.get(id);
    if (!p) {
      p = new Project(this.main.root, this.main, f);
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

  /** Refuse a title that another draft in the person's lists has. A person with a rule may take one that only a draft has whose title they are not told: a refusal would tell them that they guessed it. */
  private needFreeTitle(title: string, sight: Sight | null): void {
    if (this.list(sight).some((d) => d.title === title)) throw new ModelError(`A draft named "${title}" already exists.`);
  }

  /** The ID of a new draft. For a person with a rule always with a random end: "-2" would tell them that another one has the title without it. */
  private newId(title: string, sight: Sight | null): string {
    const slug = slugify(title).slice(0, 60);
    const start = likeStandIn(slug) ? `draft-${slug}` : slug;
    const taken = new Set([...(fs.existsSync(this.dir) ? fs.readdirSync(this.dir) : []), ...this.reviewed(), ...this.inHistory()]);
    return unique(sight ? `${start}-${randomBytes(3).toString("hex")}` : start, taken);
  }

  /**
   * Refuse a new draft that an agent asks for, before anything is written: where the drafts would be written through a link that came with a
   * repository, and when there are `AGENT_DRAFTS_MAX` that an agent made or changed already. In the lock, or another agent could be one too many.
   */
  refuseAgentDraft(): void {
    if (present(this.dir)) this.refuseLinkedDrafts("no draft is made");
    const theirs = this.ids().filter((id) => agentMark(readMeta(path.join(this.dir, id, DRAFT_FILE))?.agent));
    if (theirs.length < AGENT_DRAFTS_MAX) return;
    throw new ModelError(
      `There are ${AGENT_DRAFTS_MAX} open drafts or more that an agent made or changed, so an agent starts no other one: each holds the whole model. Ask the person to apply or discard some of them in the app, then try again.`,
    );
  }

  /**
   * `created`: the date recorded (YYYY-MM-DD; default today on this computer), so a generated draft can be made byte for byte again. `agent`: by
   * whom it is, when an agent makes it. A draft is a copy of main as it is, whoever makes it (`sight`): what a person with a rule cannot see is left out of what they are shown, not of the files.
   */
  create(title: string, description = "", author?: string | null, created?: string, sight: Sight | null = null, agent: AgentMark | null = null): string {
    return this.whole({ title, description, author, created, agent }, sight, (id) => id);
  }

  /** `create`, and `then`, which changes the new draft: both, or nothing is left of either. Returns what `then` does. */
  createAnd<T>(title: string, description: string, author: string | null, sight: Sight | null, then: (id: string) => T): T {
    return this.whole({ title, description, author }, sight, then);
  }

  /**
   * Make a draft and let `then` change it, all under a name that no list shows. It gets its own name last, with one rename: however this ends, the draft is there
   * with all that belongs to it, or not at all. What a process that was stopped before that leaves goes with the next new draft, or at a start (`removeHalfDrafts`).
   */
  private whole<T>(draft: NewDraft, sight: Sight | null, then: (id: string) => T): T {
    return this.saving(() => {
      const title = draft.title.trim();
      if (!title) throw new ModelError("A draft needs a name.");
      this.needFreeTitle(title, sight);
      this.main.reloadIfChanged();
      removeHalfDrafts(this.dir);
      const id = this.newId(title, sight);
      renewLock(this.main.root);
      // Import state left by a draft folder deleted by hand would otherwise attach to this new draft.
      dropPending(this.main.dir, id);
      dropReview(this.main.dir, id);
      this.copies.remove(id); // and so would what an agent changed in it
      this.forget(id); // and what was read of a draft with this ID that another dp discarded or applied, with the steps of its undo
      const first = !present(this.dir);
      const at = path.join(this.dir, hiddenName(id, "new"));
      try {
        this.fill(at, { ...draft, title });
        this.making = { id, at };
        const out = then(id);
        const steps = this.open.get(id)?.undoStack ?? [];
        renewLock(this.main.root);
        fs.renameSync(at, path.join(this.dir, id));
        // It is there: nothing that goes wrong from here on may say that it is not.
        this.making = null;
        this.forget(id); // what was read has the files under the other name
        this.keepSteps(id, steps);
        return out;
      } catch (e) {
        this.making = null;
        try {
          this.forget(id);
          fs.rmSync(at, { recursive: true, force: true });
          this.copies.remove(id);
          if (first) removeEmptyFolder(this.dir);
        } catch (left) {
          logError(`Could not remove draft "${id}", which was not finished:`, left);
        }
        throw e;
      }
    });
  }

  /** Write the files of a new draft into the folder `at`, which is made: main as it is on the disk, twice, and what is said of the draft. */
  private fill(at: string, { title, description, author, created, agent }: NewDraft): void {
    const ws = fs.readFileSync(this.main.wsPath, "utf-8");
    const sc = fs.existsSync(this.main.scPath) ? fs.readFileSync(this.main.scPath, "utf-8") : stableJson({ version: 1 });
    const by = author?.trim() || this.author;
    for (const dir of [at, path.join(at, BASE_DIR)]) {
      fs.mkdirSync(dir, { recursive: true });
      // (Straight into their places: the folder has no name that counts yet.)
      fs.writeFileSync(path.join(dir, WORKSPACE_FILE), ws, { flag: "wx" });
      fs.writeFileSync(path.join(dir, SIDECAR_FILE), sc, { flag: "wx" });
      // The copy of main gets the draft's records: main's own, read a second time, could have changed in between.
      const from = dir === at ? this.main.decisionsDir : path.join(at, DECISIONS_DIR);
      if (fs.existsSync(from)) fs.cpSync(from, path.join(dir, DECISIONS_DIR), { recursive: true });
    }
    const meta = { title, description: description.trim(), created: created ?? isoDay(), ...(by ? { author: by } : {}), ...(agent ? { agent } : {}) };
    fs.writeFileSync(path.join(at, DRAFT_FILE), stableJson(meta), { flag: "wx" });
  }

  /** The steps that a new draft was made with stay steps of its history. Those of an agent do not: they belong to files under the name that the folder had, and an agent undoes nothing. */
  private keepSteps(id: string, steps: Project["undoStack"]): void {
    if (!steps.length || steps.some(([, , , effect]) => effect)) return;
    try {
      this.get(id).undoStack = steps;
    } catch (e) {
      logError(`Could not read draft "${id}" again after it was made:`, e);
    }
  }

  update(id: string, patch: { title?: string; description?: string; branch?: string; link?: string; deprecated?: DeprecatedChange }, sight: Sight | null = null): void {
    this.saving(() => {
      this.needSeen(id, sight); // what they would write over is not shown to them
      const cur = this.info(id);
      const title = patch.title === undefined ? cur.title : patch.title.trim();
      if (!title) throw new ModelError("A draft needs a name.");
      if (title !== cur.title) this.needFreeTitle(title, sight);
      const pick = (v: string | undefined, old: string) => (v === undefined ? old : v.trim());
      const file = path.join(this.folder(id), DRAFT_FILE);
      const old = readMeta(file);
      // Never written over when it is there but cannot be read (git conflict markers, not JSON, a link): that would lose it.
      if (!old && present(file))
        throw new ModelError(
          `The details of draft "${cur.title}" (${path.basename(this.main.dir)}/${DRAFTS_DIR}/${id}/${DRAFT_FILE}) cannot be read, so dP does not write over them. Fix or remove that file, then try again.`,
        );
      // Rebuilt from what is in the file, so `changed`, `agent` and any key dp does not know are kept.
      const known = new Set(["title", "description", "created", "author", "branch", "link"]);
      const meta: Record<string, unknown> = { title, description: pick(patch.description, cur.description), created: cur.created };
      if (cur.author) meta.author = cur.author;
      const branch = pick(patch.branch, cur.branch);
      const link = pick(patch.link, cur.link);
      if (branch) meta.branch = branch;
      if (link) meta.link = link;
      for (const [k, v] of Object.entries(old ?? {})) if (!known.has(k)) meta[k] = v;
      // After the loop: it copies the marks as they were.
      const next = patch.deprecated ? this.marked(id, meta, patch.deprecated, sight) : meta;
      renewLock(this.main.root);
      atomicWrite(file, stableJson(next));
      this.noteChange(id);
    });
  }

  /** The draft.json `meta` with one mark changed. Refused for an element that the person cannot mark, with one text for every reason. */
  private marked(id: string, meta: Record<string, unknown>, { id: element, on }: DeprecatedChange, sight: Sight | null): Record<string, unknown> {
    const real = this.versionsOf(id);
    const { base, draft } = sight ? seenVersions(sight, real) : real;
    if (![base, draft].every((v) => buildIndex(v.workspace).elements.has(element))) throw new ModelError(NOT_MARKABLE);
    const by = this.opts.changedBy?.()?.trim();
    const next = withMark(meta, { id: element, on, ...(by ? { by } : {}), at: new Date(this.now()).toISOString() });
    if (next) return next;
    throw new ModelError(
      `The Deprecated marks of this draft (${path.basename(this.main.dir)}/${DRAFTS_DIR}/${id}/${DRAFT_FILE}, "deprecated") are not a list, so dP does not write over them. Fix or remove that entry, then try again.`,
    );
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
      this.saving(() => {
        const file = path.join(this.folder(id), DRAFT_FILE);
        const meta = readMeta(file);
        // A draft.json that is missing or cannot be read is never written over (nor made again in a folder that is gone).
        if (!meta) return;
        if (sameName(typeof meta.author === "string" ? meta.author : "", by)) return;
        atomicWrite(file, stableJson({ ...meta, changed: { by, at: new Date(this.now()).toISOString() } }));
      });
    } catch (e) {
      logError(`Could not record the change to draft "${id}"`, e);
    }
  }

  /** Discard a draft: delete its folder (and, for an import draft, its pending ledger, review state and import file). */
  remove(id: string, sight: Sight | null = null): void {
    this.saving(() => {
      this.needSeen(id, sight);
      const f = this.folder(id);
      fs.rmSync(f, { recursive: true, force: true });
      dropPending(this.main.dir, id); // a discarded import draft leaves nothing in the import ledger
      dropReview(this.main.dir, id);
      this.copies.remove(id);
      this.forget(id);
    });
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
    if (!DRAFT_ID_RE.test(id)) return "";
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
  preview(id: string, opts: { code?: boolean; sight?: Sight | null } = {}): ApplyPreview {
    return this.previewWithResult(id, opts).preview;
  }

  /**
   * The preview, and main before the apply and as it would become, as the person sees both (`after`: null when it would not be applied),
   * from one merge. `shown`: what the preview's changes are between (null when there is no merge), with the code of each.
   */
  previewWithResult(id: string, opts: { code?: boolean; sight?: Sight | null } = {}): { preview: ApplyPreview; before: Snapshot; after: Snapshot | null; shown: BetweenTwo | null } {
    const withCode = opts.code ?? true;
    const sight = opts.sight ?? null;
    const { merged: result, conflicts, hold, renumbered, shown, hidden, of, marked } = this.planApply(id, sight);
    const { files, code: seen } = this.filesOf(id, sight);
    const { main, merged } = shown;
    const changes = diffModels(main, merged ?? main, "main", withCode ? { ...seen, planned: [...files.keys()] } : undefined);
    const code = [...files].map(([path, p]) => ({ path, change: p.change }));
    const shows = result && this.showsOnApply(id, result, sight);
    const preview = {
      changes,
      conflicts: [...conflicts, ...(withCode ? this.codeConflicts(id, files) : [])],
      code,
      ...(hold ? { held: hold.held } : {}),
      renumbered,
      ...(shows ? { shows } : {}),
      of,
    };
    // An import that is applied in part keeps its marks and offers nothing.
    const retire = !hidden && !hold ? retiredBy(marked, merged) : [];
    if (retire.length) Object.assign(preview, { deprecated: retire });
    const between = merged ? { before: main, after: merged, code: { before: seen.before, after: withCode ? seen.after : seen.before } } : null;
    return { preview, before: main, after: hidden ? null : merged, shown: between };
  }

  /**
   * What the apply of a draft that an agent changed shows to people whose role cannot see it now, as a sentence for who applies it; null: nothing.
   * An agent's change is refused when it would show something (batchEdit.ts), but that is asked when it is made: afterwards a person can close in main what was open
   * then, or put a tag on a list that the agent took off. What a person showed in the same draft is said too, since nothing tells the two apart.
   * `of` does not say that this changed: it covers the two models, and a list that is changed while somebody looks at the preview is that person's to think of.
   */
  private showsOnApply(id: string, result: Snapshot, sight: Sight | null): string | null {
    if (!agentMark(readMeta(path.join(this.folder(id), DRAFT_FILE))?.agent)) return null;
    const [first, ...more] = comesIntoView(hidingRules(this.main.root), this.main, { decisions: [], ...result });
    if (first === undefined) return null;
    // Which roles there are, and what is kept from them, is told to nobody who sees only a part.
    if (sight) return "Applying this draft shows something to people whose role cannot see it now. Ask someone who can see the whole project to look at it first.";
    const [rest, it] = more.length ? [` and ${more.length} more thing${more.length === 1 ? "" : "s"}`, "them"] : ["", "it"];
    return `Applying this draft shows ${first}${rest} to people whose role cannot see ${it} now.`;
  }

  /** The draft's planned files, and the code folder without and with them, for a person with a rule without what is closed to them. */
  private filesOf(id: string, sight: Sight | null): { files: ReturnType<CodePlan["files"]>; code: { before: CodeSource; after: CodeSource } } {
    const [disk, planned, plan] = [diskCodeOf(this.main), this.code(id), this.codePlan(id)];
    if (!sight) return { files: plan.files(), code: { before: disk, after: planned } };
    const seen = seenVersions(sight, this.versionsOf(id));
    const open = (source: CodeSource, version: VisibleModel): CodeSource => closedCode(this.main, source, () => version.hidden);
    return { files: openPlan(plan, this.closedTo(id, seen)).files(), code: { before: open(disk, seen.main), after: open(planned, seen.draft) } };
  }

  /**
   * Reset units of the draft (`modelUnits.ts` keys) to the draft's base, with what depends on them
   * (`revertClosure`): rejecting an element also takes out its new children, the relationships that touch
   * it and its positions, styles and layout entries. Flow steps over a relationship that goes are dropped
   * (`syncFlows`), and decisions stop naming objects that go, unless `opts` reverts those too. One undo
   * step in the draft; refused (ModelError) if the result breaks a model rule. Returns the keys reset.
   */
  revertUnits(id: string, unitKeys: Iterable<string>, opts: ClosureOptions = {}): string[] {
    return this.saving(() => {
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
    });
  }

  /** The coding plan of a draft; checked against `target` (the code folder or a branch) when given, which for a person with a rule is without the files closed to them (`closedCode`). */
  plan(id: string, target: CodeSource | null, sight: Sight | null = null): CodingPlan {
    const project = this.get(id);
    project.reloadIfChanged();
    const { draft, steps } = this.plansOf(id, { base: this.base(id), main: this.main, draft: project }, sight);
    return { ...codingPlan(this.info(id, sight), steps(draft), target), version: versionOf(draft) };
  }

  /** The draft as the person sees it, and the steps of the coding plan that it, or the model it would become, has. */
  private plansOf(id: string, real: DraftVersions, sight: Sight | null): { draft: ModelSource; steps: (to: Snapshot) => ReturnType<typeof buildPlanItems> } {
    const seen = sight && seenVersions(sight, real);
    const { base, draft } = seen ?? real;
    const files = seen ? openPlan(this.codePlan(id), this.closedTo(id, seen)) : this.codePlan(id);
    return { draft, steps: (to) => buildPlanItems(base, to, diffModels(base, to, "base"), files) };
  }

  /** How the coding plan of a draft moves when its model becomes `after` (as the person sees it), which is not written yet. Undefined for a draft whose copy of main is missing or cannot be read: it has no plan. */
  planMoves(id: string, after: Snapshot, sight: Sight | null): PlanMoved | undefined {
    try {
      const { draft, steps } = this.plansOf(id, this.versionsOf(id), sight);
      return planMoved(steps(draft), steps(after));
    } catch (e) {
      if (e instanceof NotFound || e instanceof UnreadableFile || e instanceof ModelError) return undefined;
      throw e;
    }
  }

  /** Planned files whose current version in the code folder is not the one they were planned on. `files`: the ones to look at (left out: all of them). */
  codeConflicts(id: string, files?: ReturnType<CodePlan["files"]>): Conflict[] {
    const disk = diskCodeOf(this.main);
    const plan = this.codePlan(id);
    const out: Conflict[] = [];
    const noFolder = codeFolderNow(this.main);
    for (const [rel, p] of files ?? plan.files()) {
      const cur = disk.read(rel);
      const planned = p.change === "deleted" ? null : plan.content(rel);
      const label = `File ${rel}`;
      if (planned === null && p.change !== "deleted") {
        out.push({ label, reason: "Its planned text cannot be read from the draft. Plan that change again, or take it out of the draft." });
        continue;
      }
      if (noFolder !== null) {
        out.push({ label, reason: noFolder });
        continue;
      }
      if (cur === planned) continue; // already like that
      if (inProtectedFolder(this.main, rel, [this.main.dir, path.join(this.main.root, ".dp")])) {
        out.push({ label, reason: PROTECTED_MESSAGE });
        continue;
      }
      if (p.base === null && cur !== null) out.push({ label, reason: "Planned as a new file, but a file with that name now exists in the code folder." });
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
    return this.main.saving(() => this.applyNow(id, opts));
  }

  private applyNow(id: string, opts: ApplyOptions): Omit<ApplyResponse, "ok"> {
    const withCode = opts.code ?? true;
    const sight = opts.sight ?? null;
    const { main } = this;
    const { merged, conflicts, hold, renumbered, hidden, of, shown, marked } = this.planApply(id, sight);
    if (hidden) throw new HiddenPart();
    if (opts.of !== undefined && opts.of !== of) throw new ApplyStale();
    renewLock(main.root); // the merge of a large model takes long
    const all = [...conflicts, ...(withCode ? this.codeConflicts(id) : [])];
    if (all.length || !merged) throw new ApplyConflict(all);
    if (hold?.held.nothingAccepted) {
      const n = hold.held.items;
      throw new ModelError(`Nothing is accepted yet: accept items in the review first (${n} item${n === 1 ? " is" : "s are"} waiting). Nothing was applied.`);
    }
    const rebased = hold?.rebased ?? null;
    if (hold && !rebased) throw new ApplyConflict([{ label: "Draft", reason: "The held items could not be kept in the draft." }]);
    const choices = opts.followUps?.choices ?? [];
    if (choices.length && rebased) throw new ModelError(PARTIAL_FOLLOW_UPS);
    const retire = new Map(choices.length ? retiredBy(marked, shown.merged).map((r) => [r.id, r]) : []);
    const chosen = choices.map(({ id: element, as }) => {
      const found = retire.get(element);
      if (!found) throw new ModelError(NOT_MARKED);
      return { ...found, as };
    });
    const { title, description, author } = this.describe(id, false);
    const before = { workspace: main.workspace, sidecar: main.sidecar, decisions: main.decisions };
    const job = this.applyJob(id, title, rebased);
    job.refuseLinks();
    if (withCode) job.plan = this.codePlan(id);
    job.threads = opts.threads ?? null;
    // Every stored mark: undoing this is for people who see all of them (needSeenStep).
    if (!rebased) job.marked = this.marks(id).map((m) => m.id);
    const items = chosen.filter((c) => c.as === "checklist");
    if (opts.followUps && items.length) {
      const { checklist, author: by } = opts.followUps;
      job.items = { store: checklist, author: by, wanted: items.map((c) => ({ id: c.id, name: c.name })) };
    }
    const proposals = chosen.filter((c) => c.as === "decision");
    const numbers = proposals.length ? this.decisionNumbers(id) : new Set<string>();
    const proposed = new Map<string, string>();
    const step = new AppliedDraft(job);
    main.edit(
      (ws, sc, decs) => {
        replaceContents(ws, merged.workspace);
        replaceContents(sc, merged.sidecar);
        decs.splice(0, decs.length, ...(merged.decisions ?? []));
        // In the same edit, so the decisions are part of the step: an undo takes them away with the rest.
        for (const { id: element, name } of proposals) {
          // Without the draft's title: whoever sees this element reads it, and a title can name what their role hides (SEC-04).
          const about = `A draft that was applied to the main model marked ${joinLines(name)} as Deprecated. Decide whether and how to retire it.`;
          proposed.set(element, createDecision(decs, { title: `Retire ${name}`, status: "proposed", affects: [element], context: about }, { taken: numbers, proposedBy: opts.followUps?.author }));
        }
      },
      true,
      step,
    );
    const made = chosen.map((c): ApplyFollowUpResult => {
      const { id: element, name, as } = c;
      if (as === "decision") return { id: element, name, as, made: proposed.get(element)! }; // made for each of them just above
      const item = step.items.get(element)!; // the step tried each of job.items
      return "made" in item ? { id: element, name, as, made: item.made } : { id: element, name, as, error: item.error };
    });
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
    // The notes are about the whole apply, and nothing says which of them a person with a rule may read.
    return { kept, held: hold?.held.items ?? 0, renumbered, threadsDeleted, threadsKept, ...step.undoes, notes: sight ? [] : notes, ...(made.length ? { followUps: made } : {}) };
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
      marked: [],
      items: null,
      copies: this.copies,
      refuseLinks: () => (partial ? this.refuseLinks(id, folder, so) : this.refuseLinkedDrafts(so)),
      forget: () => this.forget(id),
      edited: () => (this.open.get(id)?.undoStack.length ?? 0) > 0,
      now: () => this.now(),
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
    return this.resolve(merge3(B, O, T), main).merged;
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
  rebasePreview(id: string, choices: readonly RebaseChoice[] = [], sight: Sight | null = null): RebasePreview {
    return this.planRebase(id, choices, sight).preview;
  }

  /** The preview of an update, and what its changes are between: the new main and the draft as it would be, with the code of each. Null while something is open. */
  rebasePreviewWithResult(id: string, choices: readonly RebaseChoice[] = [], sight: Sight | null = null): { preview: RebasePreview; shown: BetweenTwo | null } {
    const { preview, shown } = this.planRebase(id, choices, sight);
    return { preview, shown: shown && { ...shown, code: this.filesOf(id, sight).code } };
  }

  /**
   * Update the draft from main: the rules and the choices are those of rebase.ts. All or nothing: refused with a `RebaseConflict`
   * while something is open and with a ModelError when main has not moved, and a failure while writing leaves the draft's folder
   * byte for byte as it was. What another program writes meanwhile is not lost: the draft's copy of main becomes the main that was
   * merged, so the draft is behind by what is new in main's files, and an update of a draft whose own files changed is refused.
   * Planned code edits are not touched: a file that changed in the code folder is a conflict of the apply.
   */
  rebase(id: string, choices: readonly RebaseChoice[] = [], sight: Sight | null = null): RebaseResponse {
    return this.saving(() => {
      const { preview, merged, main, base, draft, hidden } = this.planRebase(id, choices, sight);
      if (hidden) throw new HiddenPart();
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
      if (this.main.workspace !== main.workspace || project.workspace !== draft.workspace || this.base(id).workspace !== base.workspace) {
        throw new ModelError("Main or the draft was changed on disk while the draft was being updated. Nothing was changed. Try again.");
      }
      project.commit(merged, swap);
      return { ok: true, renumbered, renamed, notes: preview.notes };
    });
  }

  /**
   * The plan of an update, with the three versions it was made from: each project and copy reads its files again when they change, and has another model then.
   * `hidden`: for a person with a rule, the update would touch something they cannot see; an open row of the preview says so.
   */
  private planRebase(
    id: string,
    choices: readonly RebaseChoice[],
    sight: Sight | null,
  ): RebaseResult & Record<"main" | "base" | "draft", Version> & { hidden: boolean; shown: Omit<BetweenTwo, "code"> | null } {
    const project = this.get(id);
    this.main.reloadIfChanged();
    project.reloadIfChanged();
    if (!fs.existsSync(path.join(this.folder(id), BASE_DIR, WORKSPACE_FILE))) {
      throw new ModelError("This draft has no copy of main as it was when the draft was started (its base folder), so dP cannot tell what changed since.");
    }
    const as = ({ workspace, sidecar, decisions }: Version): Version => ({ workspace, sidecar, decisions });
    const versions = { main: as(this.main), base: as(this.base(id)), draft: as(project) };
    const about = { numbers: this.decisionNumbers(id), imported: isImportDraft(this.main.dir, id) || fs.existsSync(reviewPath(this.main.dir, id)) };
    if (!sight) {
      const planned = planRebase({ ...versions, ...about, problems: { main: this.main.loadErrors, draft: project.loadErrors } }, choices);
      return { ...planned, ...versions, hidden: false, shown: planned.merged && { before: versions.main, after: planned.merged } };
    }

    // Read once more, with main first: what is hidden is worked out from the very versions that the plan is made of.
    const real = this.versionsOf(id);
    const read = { main: as(real.main), base: as(real.base), draft: as(real.draft) };
    const seen = seenVersions(sight, real);
    // A decision of the draft whose number something hidden in main has by now gets a new one first: the plan cannot know of that number.
    const taken = read.main.decisions.filter((d) => seen.main.hidden.decisions.has(d.file));
    const { decisions, renumbered } = planRenumbering(seen.base.decisions, taken, seen.draft.decisions, about.numbers);
    const { preview, merged } = planRebase(
      { ...about, base: as(seen.base), main: as(seen.main), draft: { ...as(seen.draft), decisions }, problems: { main: seen.main.loadErrors, draft: seen.draft.loadErrors } },
      choices,
    );
    preview.renumbered = [...renumbered, ...preview.renumbered];
    let carried: Version | null = null;
    let hidden = this.seenAs(id, sight)?.touches !== false;
    try {
      if (!hidden && merged) carried = carriedInto(sight, this.main, [real.base, real.draft], merged);
    } catch (e) {
      if (!(e instanceof HiddenPart)) throw e;
      hidden = true;
    }
    if (hidden) {
      preview.rows.push(HIDDEN_ROW);
      preview.open++;
      preview.changes = null;
      preview.notes = [];
    }
    return { preview, merged: carried, ...read, hidden, shown: !hidden && merged ? { before: seen.main, after: merged } : null };
  }

  /** Refuse when the folder that holds the drafts is a link: the drafts are outside the project then, and a step would write or move something there. */
  private refuseLinkedDrafts(so: string): void {
    if (realFolder(this.dir)) return;
    const name = `${path.basename(this.main.dir)}/${DRAFTS_DIR}`;
    throw new DraftLinked(`${name} is a link to a folder in another place, so ${so}. Remove the link, make a real folder ${name} and copy the drafts into it, then try again.`);
  }

  /** Refuse to change a draft whose files dp could not put back after a failure, or would write through: a link in place of one of its folders or model files. `so`: what does not happen, for the message. */
  refuseLinks(id: string, folder: string, so: string): void {
    this.refuseLinkedDrafts(so);
    const named = (...parts: string[]): string => [path.basename(this.main.dir), DRAFTS_DIR, id, ...parts].join("/");
    const refuse = (what: string): never => {
      throw new DraftLinked(`${what} is a link, or something else than dP makes there, so ${so}. Put the real file or folder back, then try again.`);
    };
    for (const sub of [[], [BASE_DIR]]) {
      const dir = path.join(folder, ...sub);
      if (sub.length && !present(dir))
        throw new DraftLinked(
          `This draft has no copy of the main model as it was when the draft was started: the folder ${named(...sub)} is missing, so ${so}. Put that folder back, or start a new draft.`,
        );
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
   *
   * For a person with a rule (`sight`) the merge is made of what they see, and then carried into main (seenDrafts.ts).
   */
  private planApply(id: string, sight: Sight | null = null): ApplyPlan {
    const real = this.versionsOf(id);
    if (!sight) {
      const plan = this.mergeOf(id, real, this.codePlan(id));
      const shows = plan.merged && hidingRolesLose(this.main.root, this.main, plan.merged);
      const conflicts = shows ? [...plan.conflicts, { label: "Tag groups", reason: shows }] : plan.conflicts;
      return { ...plan, conflicts, shown: { main: this.main, merged: plan.merged }, hidden: false };
    }
    const seen = seenVersions(sight, real);
    const plan = this.mergeOf(id, seen, openPlan(this.codePlan(id), this.closedTo(id, seen)));
    const shown = { main: seen.main, merged: plan.merged };
    const conflicts = [...plan.conflicts];
    // What an import holds back is a matter of its review, which is about the whole project.
    if (plan.hold) conflicts.push({ label: "Draft", reason: NEEDS_WHOLE });
    let hidden = this.seenAs(id, sight)?.touches !== false;
    let merged: Snapshot | null = null;
    try {
      if (!hidden && plan.merged && !plan.hold) merged = carriedInto(sight, this.main, [real.base, real.draft], { decisions: [], ...plan.merged });
      if (merged && hidingRolesLose(this.main.root, this.main, merged)) hidden = true;
    } catch (e) {
      if (!(e instanceof HiddenPart)) throw e;
      hidden = true;
    }
    if (hidden) conflicts.push(HIDDEN_CONFLICT);
    return { merged, conflicts, hold: null, renumbered: plan.renumbered, shown, hidden, of: plan.of, marked: plan.marked };
  }

  /** The merge of the three versions of a draft, as they are or as a person with a rule sees them. `plan`: its planned code edits, in the same way. */
  private mergeOf(id: string, { base, main: ours, draft }: DraftVersions, plan: Pick<CodePlan, "files" | "content">): Omit<ApplyPlan, "shown" | "hidden"> {
    const marks = this.marks(id);
    const marked = marks.length ? liveMarks(marks, buildIndex(base.workspace).elements, buildIndex(draft.workspace).elements).map((m) => m.id) : [];
    marked.sort();
    // Decisions the draft added under a number main has used since get new numbers first.
    // The new numbers also avoid the other open drafts' numbers. (A number that something hidden in main has is used too.)
    const { decisions: theirDecisions, renumbered } = planRenumbering(base.decisions, this.main.decisions, draft.decisions, this.decisionNumbers(id));
    const B = flatten(base.workspace, base.sidecar, base.decisions);
    const O = flatten(ours.workspace, ours.sidecar, ours.decisions);
    const T = flatten(draft.workspace, draft.sidecar, theirDecisions);

    const guard = this.guard(id);
    const of = printOf([B, O, T], guard, plan, marked);
    const renamed = new Map(draft.decisions.map((d, i) => [`dec:${d.file}`, `dec:${theirDecisions[i]!.file}`]));
    const seeds: string[] = [];
    let items = 0;
    for (const unitKeys of guard?.items.values() ?? []) {
      const live = unitKeys.map((k) => renamed.get(k) ?? k).filter((k) => !sameIn(B, T, k));
      if (!live.length) continue;
      items++;
      seeds.push(...live);
    }
    if (!items) return { ...this.resolve(merge3(B, O, T), ours), hold: null, renumbered, of, marked };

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

    const main = this.resolve(merge3(B, O, TH), ours);
    if (!main.merged) return { ...main, hold: { held, rebased: null }, renumbered, of, marked };
    // The draft after the apply: the new main, with the held items (TH → T) on top.
    const newMain = flatten(main.merged.workspace, main.merged.sidecar, main.merged.decisions ?? []);
    const again = merge3(TH, newMain, T, { ours: "main", theirs: "the held items" });
    const rebased = this.resolve(again, ours);
    if (!rebased.merged)
      return { merged: null, conflicts: rebased.conflicts.map((c) => ({ label: c.label, reason: `Kept in the draft: ${c.reason}` })), hold: { held, rebased: null }, renumbered, of, marked };
    return { merged: main.merged, conflicts: [], hold: { held, rebased: rebased.merged }, renumbered, of, marked };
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

  /** Units after a merge into `main` → a model (views and flows synced, layout pruned), or why not. */
  private resolve({ units, conflicts }: { units: Units; conflicts: Conflict[] }, main: Pick<ModelSource, "loadErrors">): { merged: Snapshot | null; conflicts: Conflict[] } {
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
    const added = addedErrors(main.loadErrors, errors(result.workspace, result.sidecar, result.decisions));
    if (added.length) return { merged: null, conflicts: added.map((reason) => ({ label: "Model rule", reason })) };
    return { merged: result, conflicts: [] };
  }
}

const sameIn = (a: Units, b: Units, key: string): boolean => sameUnit(a.get(key), b.get(key));

/**
 * What a model says, for a comparison with what somebody was shown: the key of each unit and the unit as text, always in the same order.
 * Where things stand and how they look is left out, and what dp keeps in the views for that: the page saves such things by itself when a
 * person only opens a diagram.
 */
function* saidIn(units: Units): Generator<[key: string, said: string]> {
  for (const key of [...units.keys()].sort()) {
    const u = units.get(key)!; // one of its own keys
    if (!isWork(u) || u.t === "vrel") continue;
    // The number of a new view tells only which diagram was opened first.
    yield [key, canon(u.t === "view" ? { ...u, v: { ...u.v, order: undefined } } : u)];
  }
}

/**
 * One short text for what an apply is worked out from: the three versions of the draft (`saidIn`), its planned code edits and its marks, as the person
 * sees them, and what a review holds back. It is another one when anything of that changed, whichever process changed it, and never because
 * of a part that is hidden from the person.
 */
function printOf(versions: readonly Units[], guard: ApplyHold | null, plan: Pick<CodePlan, "files" | "content">, marked: readonly string[]): string {
  const hash = createHash("sha256");
  const add = (...parts: string[]): void => {
    for (const p of parts) hash.update(`${Buffer.byteLength(p)}:`).update(p);
  };
  for (const units of versions) {
    for (const said of saidIn(units)) add(...said);
    add("");
  }
  add(JSON.stringify(guard && [[...guard.items].sort(([a], [b]) => (a < b ? -1 : 1)), [...guard.accepted].sort()]));
  for (const [rel, p] of [...plan.files()].sort(([a], [b]) => (a < b ? -1 : 1))) add(rel, p.change, p.base ?? "", plan.content(rel) ?? "");
  if (marked.length) add("marks", ...marked);
  return hash.digest("hex").slice(0, 32);
}

/** Of the marked elements, those that `merged` still has: main can have deleted one that the draft left alone. */
function retiredBy(marked: readonly string[], merged: Snapshot | null): ApplyRetire[] {
  if (!merged || !marked.length) return [];
  const idx = buildIndex(merged.workspace);
  return marked.flatMap((id) => {
    const element = idx.elements.get(id);
    return element ? [{ id, name: element.name, kind: idx.kindOf(id) }] : [];
  });
}

/**
 * The version of a model, as short text for who changes it later: another one when anything of it changed, whichever process changed it. It
 * is the same for everybody who sees the same of it, and never another one because of a part that is hidden from the person. What does not
 * count is said at `saidIn`.
 */
export const versionOf = (model: ModelSource | ModelParts): string => versionOfUnits("revision" in model && isVisibleModel(model) ? model.units : unitsInStep(model));

export function versionOfUnits(units: Units): string {
  const hash = createHash("sha256");
  for (const said of saidIn(units)) for (const part of said) hash.update(`${Buffer.byteLength(part)}:`).update(part);
  return hash.digest("hex").slice(0, 16);
}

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
 * for byte, when it is undone. Putting a draft back to an earlier version is such a step too (agentStep.ts). On the way there the draft is written before its base, on the way back after it: whichever of the two
 * a crash leaves behind, the draft has changes that are in main already, never a base that is ahead of it.
 */
export class BaseSwap implements StepEffect {
  readonly kind = "update";
  private readonly from: ModelFiles;
  private readonly hadDecisions: boolean;
  /** The stored files that the old and the new base copy name. */
  private readonly refs = new Set<string>();

  /** `to`: the files of the new base copy. `versions`: the models of the old and the new one. `followed`: called when the step was taken. `since`: what the step was, for a refusal. */
  constructor(
    private readonly dir: string,
    private readonly to: ModelFiles,
    versions: Pick<Version, "workspace" | "decisions">[],
    private readonly followed: (way: StepWay) => void,
    private readonly since = "the update from main",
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
    throw new ModelError(`The draft's copy of main (its base folder) was changed outside dP since ${this.since}, so that step cannot be ${way === "undo" ? "undone" : "done again"}.`);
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
