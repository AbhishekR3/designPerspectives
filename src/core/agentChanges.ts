/**
 * What a person does with the changes of an agent in a draft (Wave 36, DRF-03): look at them (`agentChanges`), take out single ones
 * (`takeOut`) and put the draft back to before all of them (`putBack`). It all goes by the copies of draftCopies.ts, which are of the runs on this
 * computer, and is for people who see the whole project only: the copies hold the real files (readFilters.ts).
 *
 * Each of the two changes is one step of the draft's history. It is asked for on the version that the person was shown (`version`), and refused
 * (`DraftStale`) when the draft is another one by then. Planned code edits stay as they are: an agent does not change them.
 */

import path from "node:path";
import { MarkSwap, PutBack } from "./agentStep.js";
import { broughtBack, removedBy } from "./batch.js";
import { DraftStale, inStep } from "./batchEdit.js";
import { diffModels, type Snapshot } from "./diff.js";
import { COPIES_FOLDER, isUsable, RUNS_KEPT, type DraftRun } from "./draftCopies.js";
import { modelOfFiles, readModelFiles, sameModelFiles, type ModelFiles } from "./draftFiles.js";
import { BASE_DIR, BaseSwap, versionOf, versionOfUnits, type Drafts } from "./drafts.js";
import { modelOf } from "./merge.js";
import { ModelError } from "./modelEdits.js";
import { canon, UnitError, unitLabel, type Unit, type Units } from "./modelUnits.js";
import { NotFound, type ModelParts, type Project } from "./project.js";
import { TRASH_DAYS } from "./recovery.js";
import { runUnits, stateOf, undoOf, type RunUnits, type Undo } from "./takeOut.js";
import { alike, unitsAsStored, unitsInStep } from "./visibleModel.js";
import type { AgentChangeRow, AgentChangesResponse, AgentRun, ChangeSet, ObjectChange, PutBackResponse, Removed, TakenOut, TakeOutResponse } from "../shared/types.js";

const SAME = "Taking it out would change nothing in the draft as it is now.";
const NOTHING: Removed = { lines: [], leftOut: 0, diagrams: 0, looks: 0 };

/** A run with the draft now, and all that is worked out from the two. */
interface Compared {
  units: RunUnits;
  changes: ChangeSet;
  /** The objects that the agent changed, by the key of their unit, in the order of `changes`. */
  objects: Map<string, ObjectChange>;
  before: Snapshot;
  updatedSince: boolean;
}

// ------------------------------------------------------------------ reading

/** The runs of an agent in a draft, one of them in full (`run`: its number; left out: the newest that can be used), and with `take` what taking out that change would do. Writes nothing. */
export function agentChanges(drafts: Drafts, id: string, { run: wanted, take }: { run?: number; take?: string } = {}): AgentChangesResponse {
  const draft = drafts.get(id);
  draft.reloadIfChanged();
  const version = versionOf(draft);
  const found = drafts.copies.runs(id);
  const run = wanted === undefined ? found.find(isUsable) : usableRun(drafts, id, wanted);
  const runs = found.map((r): AgentRun => (isUsable(r) ? { run: r.run, usable: true, began: r.began, last: r.last, by: r.by, made: r.made } : { run: r.run, usable: false, problem: r.problem }));
  if (!run) {
    if (take !== undefined) throw new ModelError(NO_SUCH_CHANGE);
    return { runs, run: null, changes: null, rows: [], version, changedSince: false, updatedSince: false };
  }
  const c = compare(drafts, id, run, draft);
  const rows = [...c.objects].map(([key, { type, id: of }]): AgentChangeRow => ({ type, id: of, key, state: stateOf(c.units, key) }));
  return {
    runs,
    run: run.run,
    changes: c.changes,
    rows,
    version,
    changedSince: versionOfUnits(c.updatedSince ? inStepAgain(c.units.after) : c.units.after) !== version,
    updatedSince: c.updatedSince,
    ...(take === undefined ? {} : { take: tookOut(draft, c, [take]) }),
  };
}

const NO_SUCH_CHANGE = "The agent changed nothing of that name in these changes. Look at them again.";

/** A run that is kept and can be used. NotFound for one that is not there (any more), a ModelError for one that is damaged. */
function usableRun(drafts: Drafts, id: string, n: number): DraftRun {
  const run = drafts.copies.read(id, n);
  if (!run) throw new NotFound(`These changes of the agent are not kept on this computer, or not any more: dp keeps the last ${RUNS_KEPT} runs of a draft, for ${TRASH_DAYS} days (${COPIES_FOLDER}).`);
  if (!isUsable(run)) throw new ModelError(run.problem);
  return run;
}

function parse(files: ModelFiles): ModelParts {
  try {
    return modelOfFiles(files);
  } catch (e) {
    throw new ModelError(`The copy of these changes on this computer cannot be read (${e instanceof Error ? e.message : String(e)}), so they can only be changed by hand.`);
  }
}

const baseFiles = (drafts: Drafts, id: string): ModelFiles => readModelFiles(path.join(drafts.folder(id), BASE_DIR));

function compare(drafts: Drafts, id: string, run: DraftRun, draft: Project): Compared {
  const [before, after] = [inStep(parse(run.before.model)), inStep(parse(run.after))];
  const updatedSince = !sameModelFiles(run.before.base, baseFiles(drafts, id));
  const units = (m: Snapshot): Units => unitsAsStored({ decisions: [], ...m }); // in step already
  const [b, a] = [units(before), units(after)];
  const mains = updatedSince ? { then: unitsInStep(parse(run.before.base)), now: unitsInStep(drafts.base(id)) } : null;
  const changes = diffModels(before, after, "before the agent's changes");
  return { units: runUnits(b, a, unitsInStep(draft), mains), changes, objects: objectsOf(changes, b, a), before, updatedSince };
}

/** The units as a model has them whose views and flows are in step. A merge need not give such, and where it gives no model they stay. */
function inStepAgain(units: Units): Units {
  try {
    return unitsInStep(modelOf(units));
  } catch (e) {
    if (e instanceof UnitError) return units;
    throw e;
  }
}

/** The kind and the ID under which a change set names a unit (diff.ts). */
function namedAs(key: string, u: Unit): string {
  const as = (type: ObjectChange["type"], id: string): string => `${type}:${id}`;
  switch (u.t) {
    case "el":
      return as("element", String(u.v.id));
    case "rel":
      return as("relationship", String(u.v.id));
    case "view":
      return u.mode === "flow" ? as("flow", String(u.v.key)) : as("setting", key);
    case "dec":
      return as("decision", u.v.id);
    case "stk":
      return as("sticky", u.v.id);
    case "ack":
      return as("acknowledgement", u.v.finding);
    case "seen":
      return as("mark", key);
    default:
      return as("setting", key);
  }
}

/** The changed objects by the keys of their units. Two of a kind with one ID (a note's ID is its diagram's own) are told apart by their order, which is the same in both. */
function objectsOf(changes: ChangeSet, before: Units, after: Units): Map<string, ObjectChange> {
  const keys = new Map<string, string[]>();
  for (const [key, u] of [...after, ...[...before].filter(([k]) => !after.has(k))]) {
    if (alike(before.get(key), after.get(key))) continue;
    const name = namedAs(key, u);
    keys.set(name, [...(keys.get(name) ?? []), key]);
  }
  const { elements, relationships, flows, decisions, settings, stickies, acks, marks } = changes;
  return new Map(
    [...elements, ...relationships, ...flows, ...decisions, ...settings, ...stickies, ...acks, ...marks].flatMap((c): [string, ObjectChange][] => {
      const key = keys.get(`${c.type}:${c.id}`)?.shift();
      return key === undefined ? [] : [[key, c]];
    }),
  );
}

// ------------------------------------------------------------------ taking out

/** What taking out changes would do, with why where it cannot be done. */
function tookOut(draft: Project, c: Compared, keys: readonly string[]): TakenOut {
  const undo = undoFor(c, keys);
  try {
    return told(draft, c, keys, undo, draft.dryEdit(undo.edit));
  } catch (e) {
    if (!(e instanceof ModelError)) throw e;
    return { taken: [], left: keys.map((key) => ({ key, name: c.objects.get(key)!.name, why: e.message })), gone: NOTHING, back: NOTHING, changed: [] }; // `undoFor` knows each of them
  }
}

function undoFor(c: Compared, keys: readonly string[]): Undo {
  if (!keys.every((key) => c.objects.has(key))) throw new ModelError(NO_SUCH_CHANGE);
  return undoOf(c.units, keys);
}

/**
 * What undoing the changes `keys` did, in words. `after`: the draft with it. Whatever was worked out before (`undoOf`), an object that is in `after` as it is now was
 * not undone: a person is never told so, and a take-out that would do nothing is refused in place of leaving an undo step that does nothing.
 */
function told(draft: Project, c: Compared, keys: readonly string[], undo: Undo, after: ModelParts): TakenOut {
  const now = inStep({ workspace: draft.workspace, sidecar: draft.sidecar, decisions: draft.decisions });
  const { elements, relationships, flows, decisions, settings, stickies, acks, marks } = diffModels(now, after, "now");
  const nameOf = (key: string): string => {
    const u = c.units.now.get(key);
    return c.objects.get(key)?.name ?? (u ? unitLabel(u) : key);
  };
  const units = unitsAsStored(after);
  const undone = (key: string): boolean => !alike(c.units.now.get(key), units.get(key));
  // One that nothing could be done about by itself can be back all the same: a line gets the part that a stage of it stands for back with the part.
  const isBack = new Set(undo.left.map((l) => l.key).filter((key) => undone(key) && alike(units.get(key), c.units.before.get(key))));
  const taken = [...undo.taken.filter(undone), ...keys.filter((key) => isBack.has(key) && !undo.taken.includes(key))];
  const left = undo.left.filter((l) => !isBack.has(l.key)).map(({ key, why }) => ({ key, name: nameOf(key), why }));
  if (undo.stays.size) {
    const since = diffModels(c.before, after, "before the agent's changes");
    const still = new Map([...since.elements, ...since.relationships, ...since.flows].map((o) => [`${o.type}:${o.id}`, new Set(o.fields.map((f) => f.field))]));
    for (const key of undo.stays) {
      const o = c.objects.get(key);
      const fields = (o?.fields ?? []).filter((f) => still.get(`${o?.type}:${o?.id}`)?.has(f.field)).map((f) => f.label);
      left.push({ key, name: nameOf(key), why: `Somebody changed the same since, so this stays as it is: ${fields.join(", ") || "a part of it"}.` });
    }
  }
  for (const key of undo.taken) if (!undone(key) && !left.some((l) => l.key === key)) left.push({ key, name: nameOf(key), why: SAME });
  if (!taken.length) return { taken, left, gone: NOTHING, back: NOTHING, changed: [] };
  return {
    taken,
    left,
    gone: removedBy(now, after),
    back: broughtBack(now, after),
    changed: [...elements, ...relationships, ...flows, ...decisions, ...settings, ...stickies, ...acks, ...marks]
      .filter((o) => o.change === "changed")
      .map(({ type, id, name }) => ({ type, id, name })),
  };
}

/** Undo single changes of a run, as one step of the draft's history. Refused (ModelError) when none of them can be undone; those that stay are in the answer. */
export function takeOut(drafts: Drafts, id: string, { run: n, keys, version }: { run: number; keys: readonly string[]; version: string }): TakeOutResponse {
  return drafts.saving(() => {
    const draft = asShown(drafts, id, version);
    const c = compare(drafts, id, usableRun(drafts, id, n), draft);
    const undo = undoFor(c, keys);
    const { result: _none, ...after } = draft.dryEdit(undo.edit);
    const done = told(draft, c, keys, undo, after);
    if (!done.taken.length) throw new ModelError(`Nothing was changed. ${[...new Set(done.left.map((l) => l.why))].join(" ")}`.trim());
    draft.put(after);
    return { ok: true, ...done, version: versionOf(draft) };
  });
}

/** The draft, when it is still as the person was shown it. */
function asShown(drafts: Drafts, id: string, version: string): Project {
  const draft = drafts.get(id);
  draft.reloadIfChanged();
  if (version !== versionOf(draft)) throw new DraftStale(false);
  return draft;
}

// ------------------------------------------------------------------ putting back

/**
 * The draft as it was before a run, with its copy of main and the mark of an agent's change that it had then, as one step of its history. What
 * people changed since goes too, also an update from main: undo brings it all back.
 */
export function putBack(drafts: Drafts, id: string, { run: n, version }: { run: number; version: string }): PutBackResponse {
  return drafts.saving(() => {
    const draft = asShown(drafts, id, version);
    const run = usableRun(drafts, id, n);
    const folder = drafts.folder(id);
    drafts.refuseLinks(id, folder, "the draft is not put back");
    const [model, base] = [parse(run.before.model), parse(run.before.base)];
    const mark = new MarkSwap(folder, run.agent);
    const [was, is] = [unitsAsStored(draft), unitsAsStored(model)];
    const asBefore = was.size === is.size && [...is].every(([key, u]) => alike(was.get(key), u));
    if (asBefore && canon(mark.was) === canon(run.agent) && sameModelFiles(run.before.base, baseFiles(drafts, id)))
      throw new ModelError("The draft is as it was before these changes already, so there is nothing to put back.");
    const swap = new BaseSwap(path.join(folder, BASE_DIR), run.before.base, [drafts.base(id), base], () => {}, "the draft was put back");
    draft.commit(model, new PutBack(swap, mark));
    return { ok: true, version: versionOf(draft) };
  });
}
