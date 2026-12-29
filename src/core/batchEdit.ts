/**
 * A list of changes (batch.ts) made in one step of a draft or of the main model, or in a new draft (Wave 36, PRO-12): `editDraft`,
 * `editMain` and `draftWith`, behind `POST /api/edits` and `POST /api/drafts`. The list is one edit as any other: all or nothing, in the
 * project's lock, on what the person sees (visibleEdit.ts). What is different here is the answer, which says everything that went with it and how the draft's
 * coding plan moved, and that it can be asked for on exactly the version that somebody read (`version`).
 *
 * What a person's coding agent asks for (`agent`) is a draft's alone, and has three more rules, so that a person always finds out, and can
 * take it back:
 * - It needs the lock. Everybody else goes on without one where there can be none (`withModelLock`).
 * - The draft is copied first, and the change is noted in its draft.json, with the change or not at all (agentStep.ts).
 * - It takes no tag off an element, and changes none, that some role's "Cannot see" list names: people with that role would then see the
 *   element, and only a person decides that. An element that was removed and added again under its ID is the same one here, also when it
 *   was removed by an earlier change of the draft.
 */

import path from "node:path";
import { removedBy, runBatch, type BatchOp } from "./batch.js";
import { AgentChange, MarkSwap } from "./agentStep.js";
import type { Snapshot } from "./diff.js";
import { modelFilesFor, readModelFiles, type ModelFiles } from "./draftFiles.js";
import { BASE_DIR, versionOf, type Drafts } from "./drafts.js";
import { modelOf } from "./merge.js";
import { buildIndex, ModelError } from "./modelEdits.js";
import { isSynced, NotFound, SIDECAR_FILE, WORKSPACE_FILE, type ModelParts, type ModelSource, type Project } from "./project.js";
import { listedTagLost } from "./roles.js";
import { tryChange, type TriedEdit } from "./visibleEdit.js";
import { alike, unitsAsStored, unitsInStep, type Sight } from "./visibleModel.js";
import type { BatchAnswer } from "../shared/types.js";

export interface BatchAsk {
  operations: readonly BatchOp[];
  /** The version that the list was made for (`CodingPlan.version`); refused (`DraftStale`) when it is another one now. Left out: whatever it is. */
  version?: string;
  /** What the person who asks sees, or whose agent does; null: everything. */
  sight: Sight | null;
}

/** An agent asks: whom it works for, as dp writes it down (`agentBy`). */
interface ByAgent {
  agent: string | null;
}

/** A change was refused: the draft (or the main model) is not as it was when it was read. */
export class DraftStale extends ModelError {
  constructor(agent: boolean) {
    super(
      agent
        ? "The draft changed since you read it, so nothing was changed. Read the draft again, then send what still fits."
        : "This changed since it was shown to you, so nothing was changed. Look at it again, then try again.",
    );
  }
}

/** An edit that would leave the model as it is. */
const changesNothing = (project: Project, model: ModelParts): boolean => {
  const [was, is] = [unitsInStep(project), unitsAsStored(model)];
  return was.size === is.size && [...is].every(([key, u]) => alike(was.get(key), u));
};

/** A model with its views and flows in step, as an edit leaves it: `removedBy` compares two such. */
export const inStep = (model: ModelParts): Snapshot => (isSynced(model.workspace) ? model : modelOf(unitsAsStored(model)));

/** Refuse (ModelError) what only a person does with tags. `base`: the draft's copy of main, for what an earlier change of the draft removed. */
function refuseTags(root: string, base: ModelParts | null, before: ModelParts, after: ModelParts, sight: Sight | null): void {
  const lost = listedTagLost(root);
  if (!lost) return;
  const [was, inMain] = [buildIndex(before.workspace).elements, base && buildIndex(base.workspace).elements];
  for (const [id, el] of buildIndex(after.workspace).elements) {
    const old = was.get(id) ?? inMain?.get(id);
    const tag = old ? lost(old, el) : null;
    if (!old || tag === null) continue;
    // Which roles there are, and what is kept from them, is told to nobody who sees only a part.
    const why = sight ? "" : " It decides who can see that part.";
    throw new ModelError(`An agent does not take the tag "${tag}" off "${old.name}", or change it: only a person does that, in the app.${why} Leave that tag as it is, then send the list again.`);
  }
}

/** The answer of a list that was run: worked out before anything is written, but for the version. */
function answerOf(before: ModelParts, { result, made }: TriedEdit<ReturnType<typeof runBatch>>): Omit<BatchAnswer, "version" | "plan"> {
  return { ...result, gone: removedBy(inStep(before), made) };
}

const partsOf = ({ workspace, sidecar, decisions }: ModelParts): ModelParts => ({ workspace, sidecar, decisions });

/** Run the list on a project's main model, as one step. */
export function editMain(main: Project, { operations, version, sight }: BatchAsk): BatchAnswer {
  return main.saving(() => {
    main.reloadIfChanged();
    const view = sight?.see(main) ?? null;
    const shown = view ?? main;
    if (version !== undefined && version !== versionOf(shown)) throw new DraftStale(false);
    const tried = tryChange(main, view, (ws, sc) => runBatch(ws, sc, operations));
    const answer = answerOf(partsOf(shown), tried);
    if (!changesNothing(main, tried.model)) {
      main.put(tried.model);
      tried.keep();
    }
    return { ...answer, version: versionOf(shown) };
  });
}

/** Run the list on a draft, as one step of its history. */
export const editDraft = (drafts: Drafts, id: string, ask: BatchAsk & ByAgent): BatchAnswer => drafts.saving(() => editNow(drafts, id, ask, false), ask.agent !== null);

/** Make a draft and run the list in it: both, or nothing is left of either. */
export function draftWith(drafts: Drafts, draft: { title: string; description: string; author: string | null }, ask: Omit<BatchAsk, "version"> & ByAgent): { id: string } & BatchAnswer {
  return drafts.saving(() => {
    const { main } = drafts;
    main.reloadIfChanged();
    // On main first, so that what is wrong with the list is told before anything is made.
    tryChange(main, ask.sight?.see(main) ?? null, (ws, sc) => runBatch(ws, sc, ask.operations));
    return drafts.createAnd(draft.title, draft.description, draft.author, ask.sight, (id) => ({ id, ...editNow(drafts, id, ask, true) }));
  }, ask.agent !== null);
}

/** `made`: the draft was made for this list. */
function editNow(drafts: Drafts, id: string, { operations, version, sight, agent }: BatchAsk & ByAgent, made: boolean): BatchAnswer {
  const draft = drafts.get(id);
  draft.reloadIfChanged();
  if (agent !== null) drafts.refuseLinks(id, drafts.folder(id), "the draft is not changed");
  const base = baseOf(drafts, id);
  const view = sight?.see(draft, base) ?? null;
  const shown = view ?? draft;
  if (version !== undefined && version !== versionOf(shown)) throw new DraftStale(agent !== null);
  const before = partsOf(shown);
  const tried = tryChange(draft, view, (ws, sc) => runBatch(ws, sc, operations));
  if (agent !== null) refuseTags(drafts.main.root, sight && base ? sight.see(base, draft) : base, before, tried.made, sight);
  const plan = drafts.planMoves(id, tried.made, sight);
  const answer = answerOf(before, tried);
  if (!changesNothing(draft, tried.model)) {
    draft.put(tried.model, true, agent === null ? undefined : stepFor(drafts, id, tried.model, agent, made));
    tried.keep();
  }
  return { ...answer, version: versionOf(shown), ...(plan ? { plan } : {}) };
}

function baseOf(drafts: Drafts, id: string): ModelSource | null {
  try {
    return drafts.base(id);
  } catch (e) {
    if (e instanceof NotFound) return null; // a draft made by hand can be without it
    throw e;
  }
}

function stepFor(drafts: Drafts, id: string, model: ModelParts, by: string, made: boolean): AgentChange {
  const folder = drafts.folder(id);
  const at = new Date(drafts.now()).toISOString();
  const now = readModelFiles(folder);
  const written = modelFilesFor(model);
  // The list changes no decision record, so those stay byte for byte as they are.
  const after: ModelFiles = new Map(now);
  for (const f of [WORKSPACE_FILE, SIDECAR_FILE]) after.set(f, written.get(f)!); // `modelFilesFor` always gives the two
  const change = { before: { model: now, base: readModelFiles(path.join(folder, BASE_DIR)) }, after, at, by, made };
  return new AgentChange(drafts.copies, id, new MarkSwap(folder, { at, by }), change);
}
