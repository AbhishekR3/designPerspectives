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
 * - It shows nobody what a role's "Cannot see" list hides from them, because only a person decides who sees what. A list of changes is
 *   refused when something would come into view for people with one of these roles once the draft is applied (intoView.ts), whatever the
 *   agent itself sees: a part that is taken out of a hidden one, the code of a part whose path is taken away or given to another part, a decision
 *   that was about a part that goes. And a tag that a list names stays on its element, also where another tag or the part around it hides the element as
 *   well: a person who changes that one later would not know that this one is gone.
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
import { watchView } from "./intoView.js";
import { modelOf } from "./merge.js";
import { buildIndex, ModelError } from "./modelEdits.js";
import { isSynced, NotFound, SIDECAR_FILE, WORKSPACE_FILE, type ModelParts, type ModelSource, type Project } from "./project.js";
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

/** How long dp looks for the operation that a list is refused for (ms). Each look runs a part of the list again, while every other save of the project waits. */
export const SEARCH_MS = 2_000;

/** A list of an agent's that was run on a draft, with nothing written yet. */
interface Ran {
  draft: Project;
  /** The draft's copy of main. */
  base: ModelSource | null;
  /** What the agent sees; null: everything. */
  sight: Sight | null;
  operations: readonly BatchOp[];
  /** The draft after the first `n` operations. */
  after: (n: number) => ModelParts;
}

/** Refuse (ModelError) a list that would show people what their role cannot see: see the header. */
function refuseShown(drafts: Drafts, id: string, ran: Ran, model: ModelParts): void {
  const { main } = drafts;
  const rules = hidingRules(main.root);
  if (!rules.length) return;
  main.reloadIfChanged();
  let kept: ModelParts[] | null = null;
  /** The draft before each run of an agent's changes that is kept, the newest first, then its copy of main: an earlier change may have removed what this one adds again. */
  const earlier = (): ModelParts[] => (kept ??= [...versionsBefore(drafts, id), ...(ran.base ? [ran.base] : [])]);
  refuseTags(main.root, ran, model, earlier);

  const { draft, base, sight, operations, after } = ran;
  const shows = watchView(rules, { before: inStep(draft), base, main, earlier });
  let what = shows?.(model) ?? null;
  if (!shows || what === null) return;
  // The operation that does it: nothing shows after the first `none` of them, and something does after the first `all`.
  let [none, all] = [0, operations.length];
  const until = performance.now() + SEARCH_MS;
  while (all - none > 1 && performance.now() < until) {
    const n = (none + all) >> 1;
    let found: string | null = null;
    try {
      found = shows(after(n));
    } catch (e) {
      if (!(e instanceof ModelError)) throw e; // a part of the list can be one that is refused by itself
    }
    if (found === null) none = n;
    else [all, what] = [n, found];
  }
  const which = all - none > 1 ? `One of the operations ${none + 1} to ${all}` : called(all, operations[all - 1]);
  // Which roles there are, and what is kept from them, is told to nobody who sees only a part.
  throw new ModelError(
    sight
      ? `${which} is not for an agent to do: only a person does that, in the app. Leave it out, then send the list again.`
      : `${which} would show ${what} to people whose role cannot see it. Only a person does that, in the app. Leave it out, then send the list again.`,
  );
}

/** Refuse a list that takes a tag off an element, or changes one, that a "Cannot see" list names. */
function refuseTags(root: string, { draft, sight }: Ran, model: ModelParts, earlier: () => readonly ModelParts[]): void {
  const lost = listedTagLost(root);
  if (!lost) return;
  const was = buildIndex(draft.workspace).elements;
  let olds: { version: ModelParts; elements: ReadonlyMap<string, Element> }[] | null = null;
  for (const [id, el] of buildIndex(model.workspace).elements) {
    let old = was.get(id);
    if (!old) {
      olds ??= earlier().map((version) => ({ version, elements: buildIndex(version.workspace).elements }));
      const at = olds.find((o) => o.elements.has(id));
      old = at?.elements.get(id);
      if (at && old && sight?.hiddenIn(at.version).ids.has(id) && lost(old, el) !== null) throw new HiddenPart(); // it had an ID that the agent was never told
    }
    const tag = old ? lost(old, el) : null;
    if (!old || tag === null) continue;
    const why = sight ? "" : " It decides who can see that part.";
    throw new ModelError(
      `An agent does not take the tag "${inMessage(tag)}" off "${inMessage(old.name)}", or change it: only a person does that, in the app.${why} Leave that tag as it is, then send the list again.`,
    );
  }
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
export const editDraft = (drafts: Drafts, id: string, ask: BatchAsk & ByAgent): BatchAnswer => drafts.saving(() => editNow(drafts, id, ask, false), ask.agent !== null);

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
  return drafts.saving(() => {
    if (ask.agent !== null) drafts.refuseAgentDraft();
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
  const run = (n: number) => tryChange(draft, view, (ws, sc) => runBatch(ws, sc, operations.slice(0, n)));
  const tried = run(operations.length);
  if (agent !== null) refuseShown(drafts, id, { draft, base, sight, operations, after: (n) => run(n).model }, tried.model);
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
