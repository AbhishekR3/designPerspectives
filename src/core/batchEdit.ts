/**
 * A list of changes (batch.ts) made in one step of a draft or of the main model, or in a new draft (Wave 36, PRO-12): `editDraft`,
 * `editMain` and `draftWith`, behind `POST /api/edits` and `POST /api/drafts`. The list is one edit as any other: all or nothing, in the
 * project's lock, on what the person sees (visibleEdit.ts). What is different here is the answer, which says everything that went with it and how the draft's
 * coding plan moved, and that it can be asked for on exactly the version that somebody read (`version`).
 *
 * What a person's coding agent asks for (`agent`) is a draft's alone, and has four more rules, so that a person always finds out, and can
 * take it back:
 * - It needs the lock. Everybody else goes on without one where there can be none (`withModelLock`).
 * - The draft is copied first, and the change is noted in its draft.json, with the change or not at all (agentStep.ts).
 * - It shows nobody what a role's "Cannot see" list hides from them, because only a person decides who sees what. A list of changes is
 *   refused when something would come into view for people with one of these roles once the draft is applied (intoView.ts), whatever the
 *   agent itself sees: a part that is taken out of a hidden one, the code of a part whose path is taken away or given to another part, a decision
 *   that was about a part that goes. And a tag that a list names stays on its element, also where another tag or the part around it hides the element as
 *   well: a person who changes that one later would not know that this one is gone. What a person does afterwards in main or with a role's list can
 *   still make an agent's earlier change show something: the preview of the apply says so (`ApplyPreview.shows`).
 * - Its draft grows only so far (`AGENT_DRAFT_BYTES`).
 *
 * What none of this can prevent: an agent that sees a part can write what it read there into the text of another one, or add a copy of it
 * under another name. Its role decides what it sees, and a person looks at the draft before it is applied.
 */

import path from "node:path";
import { called, removedBy, runBatch, shown as inMessage, type BatchOp } from "./batch.js";
import { AgentChange, MarkSwap } from "./agentStep.js";
import { modelFilesFor, modelOfFiles, readModelFiles, type ModelFiles } from "./draftFiles.js";
import { isUsable } from "./draftCopies.js";
import { BASE_DIR, versionOf, type Drafts } from "./drafts.js";
import { watchView, type IntoView } from "./intoView.js";
import { modelOf } from "./merge.js";
import { buildIndex, ModelError } from "./modelEdits.js";
import { isSynced, NotFound, SIDECAR_FILE, tryEdit, WORKSPACE_FILE, type ModelParts, type ModelSource, type Project } from "./project.js";
import { hidingRules, listedTagLost } from "./roles.js";
import { HiddenPart, tryChange, type TriedEdit } from "./visibleEdit.js";
import { alike, unitsAsStored, unitsInStep, type Sight } from "./visibleModel.js";
import type { Element } from "./workspace.js";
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
export const inStep = (model: ModelParts): ModelParts => (isSynced(model.workspace) ? model : modelOf(unitsAsStored(model)));

/** How long dp looks for the operation that a list is refused for (ms). Each look runs a part of the list again, and this dp answers nothing else meanwhile. */
export const SEARCH_MS = 2_000;

/**
 * An agent's change is refused when the draft's `workspace.json` would be larger than this, or than three times its copy of main if that is more. A model of 5,000
 * elements has about 7 MB. dp also keeps the draft as it was before each of the last runs of an agent's changes (`RUNS_KEPT`), so an agent that goes round in
 * circles would fill the disk with one draft.
 */
export const AGENT_DRAFT_BYTES = 20 * 1024 * 1024;

const TOO_LARGE =
  "This draft would grow larger than dP lets an agent make it, so nothing was changed. Ask the person to look through it and apply or discard it in the app, then go on in a new draft.";
const MISFIT =
  "The main model changed so much since this draft was started that the two do not fit together, so nothing was changed. A person updates the draft from main first, in the app. Then read it again, and send what still fits.";

/** Why a list of an agent's is refused: what it would show, or a tag that it takes off. */
type Refusal = IntoView | { kind: "tag"; tag: string; name: string };

/**
 * A list is refused, and dp has still to look for the operation that is at fault. Thrown in the project's lock, and `named` once that is let go
 * (`savingList`): nothing was written, and everybody else's saves would wait for the whole search.
 */
class AtFault extends Error {
  constructor(readonly named: () => ModelError) {
    super("a list of changes is refused");
  }
}

/** `drafts.saving` for a list of changes; an agent needs the lock. */
function savingList<T>(drafts: Drafts, { agent }: ByAgent, work: () => T): T {
  try {
    return drafts.saving(work, agent !== null);
  } catch (e) {
    throw e instanceof AtFault ? e.named() : e;
  }
}

/** A list of an agent's that was run on a draft, with nothing written yet. */
interface Ran {
  draft: Project;
  /** The draft's copy of main. */
  base: ModelSource | null;
  /** What the agent sees; null: everything. */
  sight: Sight | null;
  operations: readonly BatchOp[];
}

/** Refuse a list that would show people what their role cannot see: see the header. Throws a ModelError, or `AtFault`, which makes one. */
function refuseShown(drafts: Drafts, id: string, { draft, base, sight, operations }: Ran, model: ModelParts): void {
  const { main } = drafts;
  const rules = hidingRules(main.root);
  if (!rules.length) return;
  main.reloadIfChanged();
  // The versions themselves, not what reads them from the files: those can be other ones, or gone with a new draft, when dp looks for the operation.
  const [was, from, onto] = [partsOf(draft), base && partsOf(base), partsOf(main)];
  const { loadErrors } = draft;
  let kept: ModelParts[] | null = null;
  /** The draft before each run of an agent's changes that is kept, the newest first, then its copy of main: an earlier change may have removed what this one adds again. */
  const earlier = (): ModelParts[] => (kept ??= [...versionsBefore(drafts, id), ...(from ? [from] : [])]);
  const shows = watchView(rules, { before: inStep(was), base: from, main: onto, earlier });
  const tagLost = watchTags(main.root, was, sight, earlier);
  const first = tagLost(model) ?? shows?.(model) ?? null;
  if (first === null) return;
  if (first.kind === "misfit") throw new ModelError(MISFIT);
  if (first.kind === "tag" && !sight)
    throw new ModelError(
      `An agent does not take the tag "${inMessage(first.tag)}" off "${inMessage(first.name)}", or change it: only a person does that, in the app. It decides who can see that part. Leave that tag as it is, then send the list again.`,
    );

  const ask: (after: ModelParts) => Refusal | null = first.kind === "tag" ? tagLost : (after) => shows?.(after) ?? null;
  throw new AtFault(() => {
    let why: Refusal = first;
    // The operation that does it: nothing is refused after the first `none` of them, and something is after the first `all`. The list is run on the
    // whole draft, also for an agent that sees a part of it: the list as a whole went through for what it sees, and all it is told is a place in it.
    let [none, all] = [0, operations.length];
    const until = performance.now() + SEARCH_MS;
    while (all - none > 1 && performance.now() < until) {
      const n = (none + all) >> 1;
      let found: Refusal | null = null;
      try {
        found = ask(tryEdit({ ...was, loadErrors }, (ws, sc) => runBatch(ws, sc, operations.slice(0, n))));
      } catch (e) {
        if (!(e instanceof ModelError)) throw e; // a part of the list can be one that is refused by itself
      }
      if (found === null || found.kind === "misfit") none = n;
      else [all, why] = [n, found];
    }
    const which = all - none > 1 ? `One of the operations ${none + 1} to ${all}` : called(all, operations[all - 1]);
    // Which roles there are, what is kept from them and by which tag is told to nobody who sees only a part.
    return new ModelError(
      sight || why.kind !== "shows"
        ? `${which} is not for an agent to do: only a person does that, in the app. Leave it out, then send the list again.`
        : `${which} would show ${why.what} to people whose role cannot see it. Only a person does that, in the app. Leave it out, then send the list again.`,
    );
  });
}

/** Asks a version after a list which tag it took off an element, or changed, that a "Cannot see" list names. */
function watchTags(root: string, draft: ModelParts, sight: Sight | null, earlier: () => readonly ModelParts[]): (after: ModelParts) => Refusal | null {
  const lost = listedTagLost(root);
  if (!lost) return () => null;
  const was = buildIndex(draft.workspace).elements;
  let olds: { version: ModelParts; elements: ReadonlyMap<string, Element> }[] | null = null;
  return (after) => {
    for (const [id, el] of buildIndex(after.workspace).elements) {
      let old = was.get(id);
      if (!old) {
        olds ??= earlier().map((version) => ({ version, elements: buildIndex(version.workspace).elements }));
        const at = olds.find((o) => o.elements.has(id));
        old = at?.elements.get(id);
        if (at && old && sight?.hiddenIn(at.version).ids.has(id) && lost(old, el) !== null) throw new HiddenPart(); // it had an ID that the agent was never told
      }
      const tag = old ? lost(old, el) : null;
      if (old && tag !== null) return { kind: "tag", tag, name: old.name };
    }
    return null;
  };
}

/** The versions of a draft that dp keeps from before an agent's changes, the newest first. */
function versionsBefore(drafts: Drafts, id: string): ModelParts[] {
  return drafts.copies.runs(id).flatMap((run) => {
    if (!isUsable(run)) return [];
    try {
      const version = modelOfFiles(run.before.model);
      buildIndex(version.workspace);
      return [version];
    } catch {
      return []; // the draft had a mistake then that kept it from being read
    }
  });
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
export const editDraft = (drafts: Drafts, id: string, ask: BatchAsk & ByAgent): BatchAnswer => savingList(drafts, ask, () => editNow(drafts, id, ask, false));

/** What a new draft is told of itself. */
interface NewDraft {
  title: string;
  description: string;
  author: string | null;
}

/** Make a draft with nothing in it, and return its ID. One that an agent makes has its mark, as one that it changes. */
export function emptyDraft(drafts: Drafts, { title, description, author }: NewDraft, { sight, agent }: Pick<BatchAsk, "sight"> & ByAgent): string {
  return drafts.saving(() => {
    if (agent !== null) drafts.refuseAgentDraft();
    return drafts.create(title, description, author, undefined, sight, agent === null ? null : { at: new Date(drafts.now()).toISOString(), by: agent });
  }, agent !== null);
}

/** Make a draft and run the list in it: both, or nothing is left of either. */
export function draftWith(drafts: Drafts, draft: NewDraft, ask: Omit<BatchAsk, "version"> & ByAgent): { id: string } & BatchAnswer {
  return savingList(drafts, ask, () => {
    if (ask.agent !== null) drafts.refuseAgentDraft();
    const { main } = drafts;
    main.reloadIfChanged();
    // On main first, so that what is wrong with the list is told before anything is made.
    tryChange(main, ask.sight?.see(main) ?? null, (ws, sc) => runBatch(ws, sc, ask.operations));
    return drafts.createAnd(draft.title, draft.description, draft.author, ask.sight, (id) => {
      const answer = editNow(drafts, id, ask, true);
      if (ask.agent !== null) markMade(drafts, id, ask.agent);
      return { id, ...answer };
    });
  });
}

/** A draft that an agent made has its mark, also when the list for it changed nothing. */
function markMade(drafts: Drafts, id: string, by: string): void {
  const mark = new MarkSwap(drafts.folder(id), { at: new Date(drafts.now()).toISOString(), by });
  if (mark.was === null) mark.put("redo");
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
  if (agent !== null) refuseShown(drafts, id, { draft, base, sight, operations }, tried.model);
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

const sizeOf = (files: ModelFiles): number => files.get(WORKSPACE_FILE)?.length ?? 0;

function stepFor(drafts: Drafts, id: string, model: ModelParts, by: string, made: boolean): AgentChange {
  const folder = drafts.folder(id);
  const at = new Date(drafts.now()).toISOString();
  const now = readModelFiles(folder);
  const written = modelFilesFor(model);
  // The list changes no decision record, so those stay byte for byte as they are.
  const after: ModelFiles = new Map(now);
  for (const f of [WORKSPACE_FILE, SIDECAR_FILE]) after.set(f, written.get(f)!); // `modelFilesFor` always gives the two
  const base = readModelFiles(path.join(folder, BASE_DIR));
  const size = sizeOf(after);
  // One that a person made so large can still be made smaller.
  if (size > Math.max(AGENT_DRAFT_BYTES, 3 * sizeOf(base)) && size > sizeOf(now)) throw new ModelError(TOO_LARGE);
  const change = { before: { model: now, base }, after, at, by, made };
  return new AgentChange(drafts.copies, id, new MarkSwap(folder, { at, by }), change);
}
