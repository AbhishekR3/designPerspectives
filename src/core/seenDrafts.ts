/**
 * Drafts for a person whose role has a "Cannot see" list (Wave 19, SEC-04): whether a change touches a part they cannot see (a draft's in
 * drafts.ts, a commit's in history.ts), and how a merge is made for them.
 *
 * A merge says what it does in sentences and lists, and a sentence cannot be searched for what is hidden. So for such a person an apply and
 * an update from main are worked out on the three versions as they see them: every row, conflict and count is the ordinary one of a model
 * in which the hidden parts do not exist. What comes out is then carried into the real model as an edit of theirs is (visibleEdit.ts):
 * each hidden part stays as main has it, and what cannot be done without touching one is refused with one sentence that names nothing.
 *
 * That is right only while the draft itself changes nothing hidden. One that does, or that plans a file which is closed to them, is
 * somebody else's work: they get its visible part to look at, and may not apply, update or discard it. A draft's ID is made from its title,
 * so they are told neither: they get a stand-in for the ID (`standIn`), and may use it wherever a request names a draft (`Drafts.named`).
 */

import { createHmac, randomBytes } from "node:crypto";
import { AppliedDraft } from "./applyStep.js";
import type { CodePlan, CodeSource, PlannedFile } from "./codeFiles.js";
import { closedCode, closedIn, type ProjectFolders } from "./codeView.js";
import { ModelError } from "./modelEdits.js";
import { canon, flatten, type Units } from "./modelUnits.js";
import { nextRevision, type ModelParts, type ModelSource, type Project, type StepWay } from "./project.js";
import type { HiddenSet } from "./visibility.js";
import { editSeen, HiddenPart, mayStep, sameHidden } from "./visibleEdit.js";
import { unitsInStep, type Sight, type VisibleModel } from "./visibleModel.js";

/** Made anew by each process and told to nobody, so whoever guesses a title cannot work out the stand-in of its ID and compare. */
const KEY = randomBytes(32);

/**
 * What a person who may not know a draft's title gets for its ID. `folder`: the project's model folder. It is good until the server
 * restarts: after that dp knows no draft by it, and the page shows main, as for a draft that was discarded.
 */
export const standIn = (folder: string, id: string): string => `hidden-${createHmac("sha256", KEY).update(`${folder}\0${id}`).digest("hex").slice(0, 16)}`;

/** Which of `ids` a stand-in is for; undefined: none of them. */
export const behindStandIn = (folder: string, given: string, ids: readonly string[]): string | undefined => ids.find((id) => standIn(folder, id) === given);

/** Whether an ID begins like a stand-in, whoever made it: `Drafts.create` makes no such ID. */
export const likeStandIn = (id: string): boolean => /^hidden-[0-9a-f]{16}/.test(id);

/** Whether the change from one model to another touches something hidden in either of them. One that cannot be told counts as one that does. */
export function touchesHidden(sight: Sight, before: ModelParts, after: ModelParts): boolean {
  try {
    sameHidden(sight, before, after);
    return !sameGone(sight, before, after);
  } catch (e) {
    if (e instanceof ModelError) return true;
    throw e;
  }
}

/**
 * Throws HiddenPart when the step that an undo or a redo would take touches something hidden, or writes a code file that is closed: what
 * `mayStep` says, and the two things it does not see, which are what goes only because another goes (`goneFrom`) and a path that is a link
 * to a closed file. `code`: the code folder.
 */
export function needSeenStep(sight: Sight, project: Project, code: CodeSource, way: StepWay): void {
  mayStep(sight, project, way);
  const step = (way === "undo" ? project.undoStack : project.redoStack).at(-1);
  if (!step) return;
  const [workspace, sidecar, decisions, effect] = step;
  const next: ModelParts = { workspace, sidecar, decisions };
  if (!sameGone(sight, project, next)) throw new HiddenPart();
  const written = effect instanceof AppliedDraft ? effect.codeWritten() : [];
  if (written.some(closedFiles(project, code, [sight.hiddenIn(project), sight.hiddenIn(next)]))) throw new HiddenPart();
}

function sameGone(sight: Sight, before: ModelParts, after: ModelParts): boolean {
  const [was, is] = [goneFrom(sight, before, after), goneFrom(sight, after, before)];
  return was.size === is.size && [...was].every(([key, unit]) => is.get(key) === unit);
}

/**
 * The units of a model that the person does not see at all, as text. `sameHidden` looks at each unit on its own, so it does not count what
 * only goes because of another: a note, or the place of a box, on a flow of which no step is left.
 */
function goneFrom(sight: Sight, model: ModelParts, beside: ModelParts): Map<string, string> {
  const seen = seenUnits(sight, model, beside);
  const out = new Map<string, string>();
  for (const [key, u] of unitsInStep(model)) {
    if (seen.has(key)) continue;
    // The number of a view says nothing: dp gives a file without them numbers at its first edit.
    const { order: _order, ...view } = u.t === "view" ? u.v : {};
    out.set(key, canon(u.t === "view" ? { ...u, v: view } : u));
  }
  return out;
}

/** The units of a model as the person sees it beside another. The lists of drafts ask for those of the versions that were worked out for them already, and that is most of the work. */
function seenUnits(sight: Sight, model: ModelParts, beside: ModelParts): Units {
  if (isVersion(model) && isVersion(beside)) return sight.see(model, beside).units;
  const { workspace, sidecar, decisions } = sight.filter(model, beside as ModelSource);
  return flatten(workspace, sidecar, decisions);
}

/** Whether a model is one that dp keeps, and not a copy that has no revision to tell it by. */
const isVersion = (model: ModelParts): model is ModelSource => "revision" in model;

/** Main as it was when the draft was made, main as it is, and the draft. */
export interface DraftVersions<T extends ModelSource = ModelSource> {
  base: T;
  main: T;
  draft: T;
}

/** The three as the person sees them. What one of them hides is hidden in the others too, or it would read as something that a side added or took away. */
export const seenVersions = (sight: Sight, { base, main, draft }: DraftVersions): DraftVersions<VisibleModel> => ({
  base: sight.see(base, draft),
  main: sight.see(main, base, draft),
  draft: sight.see(draft, base),
});

/**
 * Whether a planned file of a draft is closed to the person, in any of `seen`, by its own path and by the file that a link at that path
 * leads to. `code`: the code folder with the planned files on top. A path that cannot be followed is closed.
 */
export function closedFiles(project: ProjectFolders, code: CodeSource, seen: readonly HiddenSet[]): (rel: string) => boolean {
  const tests = seen.map((h) => closedIn(closedCode(project, code, () => h))!);
  return (rel) => tests.some((closed) => closed(rel));
}

/** The planned files of a draft without the closed ones. */
export function openPlan(plan: CodePlan, closed: (rel: string) => boolean): Pick<CodePlan, "files" | "content"> {
  return {
    files: () => new Map([...plan.files()].filter(([rel]: [string, PlannedFile]) => !closed(rel))),
    content: (rel) => (closed(rel) ? null : plan.content(rel)),
  };
}

/** Make `target` hold what `source` holds. */
export function replaceContents<T extends object>(target: T, source: T): void {
  for (const k of Object.keys(target)) delete (target as Record<string, unknown>)[k];
  Object.assign(target, source);
}

/** A model that takes an edit in memory, so that what the edit makes of it can be looked at, and written later or never. */
class Trial implements ModelSource {
  readonly readOnly = true;
  readonly revision = nextRevision();
  readonly workspace;
  readonly sidecar;
  readonly decisions;
  readonly loadErrors;
  result: ModelParts | null = null;

  constructor({ workspace, sidecar, decisions, loadErrors }: ModelSource) {
    this.workspace = workspace;
    this.sidecar = sidecar;
    this.decisions = decisions;
    this.loadErrors = loadErrors;
  }

  reloadIfChanged(): boolean {
    return false;
  }

  /** What an edit calls on a project to write its result. */
  put(model: ModelParts): void {
    this.result = model;
  }
}

/**
 * What the real `target` becomes when the person turns what they see of it into `made`: every hidden part as it is, and everything else as
 * they made it. `beside`: the versions whose hidden parts are hidden here too, those that `made` was worked out with. Nothing is written.
 * Throws HiddenPart when it cannot be done without touching something hidden.
 */
export function carriedInto(sight: Sight, target: ModelSource, beside: readonly ModelSource[], made: ModelParts): ModelParts {
  const trial = new Trial(target);
  editSeen(trial as unknown as Project, sight.see(trial, ...beside), (ws, sc, decisions) => {
    replaceContents(ws, structuredClone(made.workspace));
    replaceContents(sc, structuredClone(made.sidecar));
    decisions.splice(0, decisions.length, ...structuredClone(made.decisions));
  });
  if (!trial.result) throw new HiddenPart();
  sameHidden(sight, target, trial.result);
  return trial.result;
}
