/**
 * Writing for a person whose role has a rule (Wave 19, SEC-04). The change is made once, on a copy of the version as they see it, so its
 * errors and its answer are the ordinary ones and a hidden thing simply does not exist. The units it changed are then carried into the real
 * model. What cannot be carried without touching a hidden part is refused with one sentence that names nothing (`PARTS_HIDDEN`).
 *
 * What is refused: taking the ID or the name of something hidden; deleting or moving something visible that a hidden line, step, note or
 * element hangs on; changing a field that is not shown whole; and a change after which the person would see something else than what they
 * made (they gave an element a hidden tag, or named a code path that belongs to a hidden part).
 *
 * Before it is written, the result is looked at again as a whole: each hidden part is as it was, and the person sees exactly what they
 * made. So a case nobody thought of above is refused, not written.
 *
 * Marks of contracts (Wave 13) are the one exception, since a mark is hidden by where its contract is (`HiddenSet.marks`) and not by what
 * the person does to it: one goes out of sight when they change the contract it is of, or comes back with it, and stays as it is in the
 * model; and one that they do not see goes with its line when they delete that, as an acknowledgement about a contract does. A mark that
 * they make themselves is carried like anything else.
 */

import { onContract } from "./ackData.js";
import { contractFiles } from "./contractData.js";
import { syncSupersedes } from "./decisions.js";
import { FLOW_PROPERTY } from "./flows.js";
import { DRAFT_ON_MAIN, merge3, modelOf } from "./merge.js";
import { CODE_FROM_KEY, CODE_TO_KEY, getJson, ModelError, STAGES_KEY, storedCodePaths, storedKeyCode } from "./modelEdits.js";
import { canon, flatten, sameRulesForm, UnitError, type Unit, type Units } from "./modelUnits.js";
import { tryEdit, type EditFn, type ModelParts, type ModelSource, type Project } from "./project.js";
import { deepEqual, isObj, type Obj } from "./util.js";
import { addedErrors, errors } from "./validate.js";
import { closesPath, hiddenBeside, type HiddenSet } from "./visibility.js";
import { alike, asSeen, realOf, unitsAsStored, unitsInStep, visibleUnits, type Sight, type VisibleModel } from "./visibleModel.js";
import { emptyWorkspace } from "./workspace.js";
import { PARTS_HIDDEN } from "../shared/hidingWords.js";
import type { Stage } from "../shared/types.js";

export type { ModelParts };

/** A change reaches something the person cannot see. Its message never says what, so it can go to them as it is (422). */
export class HiddenPart extends ModelError {
  constructor() {
    super(PARTS_HIDDEN);
  }
}

const refuseIf = (reaches: boolean): void => {
  if (reaches) throw new HiddenPart();
};

// ------------------------------------------------------------------ a unit, field by field

/** A unit taken apart so that two people's changes of it can be told apart: the fields of what it holds, each property on its own, and what the unit says itself. */
type Fields = Map<string, unknown>;

function fieldsOf(u: Unit): Fields {
  const out: Fields = new Map();
  const { v, ...head } = u as Unit & { v: unknown };
  for (const [k, x] of Object.entries(head)) out.set(`unit ${k}`, x);
  if (!isObj(v)) return out.set("value", v);
  for (const [k, x] of Object.entries(v)) {
    if (k === "properties" && isObj(x)) for (const [p, value] of Object.entries(x)) out.set(`property ${p}`, value);
    else out.set(`field ${k}`, x);
  }
  return out;
}

function unitOf(fields: Fields): Unit {
  const [head, v, properties]: [Obj, Obj, Obj] = [{}, {}, {}];
  for (const [key, x] of fields) {
    const at = key.indexOf(" ");
    const into = key.startsWith("unit ") ? head : key.startsWith("property ") ? properties : v;
    if (key !== "value") into[key.slice(at + 1)] = x;
  }
  if (Object.keys(properties).length) v.properties = properties;
  return { ...head, v: fields.has("value") ? fields.get("value") : v } as unknown as Unit;
}

const same = (a: unknown, b: unknown): boolean => a === b || deepEqual(a, b) || canon(a) === canon(b);

/** Fields that dp works out from the rest of the model, so what was seen of them decides nothing: the scope of its own flows, and what replaced a decision. */
const workedOut = (u: Unit, field: string): boolean =>
  (u.t === "dec" && field === "field supersededBy") || (u.t === "view" && u.mode === "flow" && field === "field elementId" && (u.v.properties as Obj | undefined)?.[FLOW_PROPERTY] === "true");

/** The change from `seen` to `made` on the real unit, which differs from what was seen: a field that was shown as it is takes the person's value, any other cannot be changed. */
function changed(seen: Unit, made: Unit, real: Unit): Unit {
  const [was, is, all] = [fieldsOf(seen), fieldsOf(made), fieldsOf(real)];
  const out: Fields = new Map(all);
  for (const key of new Set([...was.keys(), ...is.keys()])) {
    if (same(was.get(key), is.get(key))) continue;
    if (!same(was.get(key), all.get(key))) refuseIf(!workedOut(real, key));
    else if (is.has(key)) out.set(key, is.get(key));
    else out.delete(key);
  }
  return unitOf(out);
}

// ------------------------------------------------------------------ carrying a change into the real model

/** What a change gives, with nothing written yet. */
export interface TriedEdit<T> {
  /** What the change returned. */
  result: T;
  /** The version after it, as the person sees it. */
  made: ModelParts;
  /** The real version after it, which `Project.put` writes in the same `saving`. */
  model: ModelParts;
  /** To be called once `model` is written: the next look at what the person sees costs nothing then. */
  keep: () => void;
}

/** `project.edit(fn, record)` for a person who sees `view` of it (`sight.see(project, ...)`). Returns what `fn` returned. Throws HiddenPart, or the ordinary error of the change. */
export function editSeen<T>(project: Project, view: VisibleModel, fn: EditFn<T>, record = true): T {
  if (realOf(view) !== project) throw new Error("the view is not of this project");
  return project.saving(() => {
    const { result, model, keep } = trySeen(project, view, fn);
    project.put(model, record);
    keep();
    return result;
  });
}

/** What `project.edit(fn)` would do, for a person who sees `view` of it, or all of it with null. It throws what the edit would. */
export function tryChange<T>(project: Project, view: VisibleModel | null, fn: EditFn<T>): TriedEdit<T> {
  if (view) {
    if (realOf(view) !== project) throw new Error("the view is not of this project");
    return trySeen(project, view, fn);
  }
  const { result, ...model } = project.dryEdit(fn);
  return { result, made: model, model, keep: () => {} };
}

function trySeen<T>(project: Project, view: VisibleModel, fn: EditFn<T>): TriedEdit<T> {
  view.reloadIfChanged();
  refuseIf(view.hidden.everything);
  const { result, ...made } = tryEdit(view, fn);
  const after = flatten(made.workspace, made.sidecar, made.decisions);
  checkAdded(view, after);
  const real = unitsInStep(project);
  checkRemoved(view, after, real);
  const model = carry(view, after, real);
  const added = addedErrors(project.loadErrors, errors(model.workspace, model.sidecar, model.decisions));
  if (added.length) {
    // A file with a problem that the first edit finds: the person sees it too, and is told what anyone would be. Any other has to do with a hidden part.
    const shown = new Set(errors(made.workspace, made.sidecar, made.decisions));
    refuseIf(!added.every((e) => shown.has(e)));
    throw new ModelError(added.join(" "));
  }
  keepsHidden(view, real, unitsAsStored(model));
  const next = asSeen(view, model);
  seesTheirs(view, after, next.units);
  return { result, made, model, keep: next.keep };
}

/** What a change may not name, although the version as seen has nothing against it. */
function checkAdded(view: VisibleModel, after: Units): void {
  const closed = closesPath(view.hidden);
  for (const [key, u] of after) {
    if (u.t !== "el" && u.t !== "rel" && u.t !== "dec") continue;
    const was = view.units.get(key);
    if (alike(was, u)) continue;
    // Whoever names a file gets to read it, so the files of a hidden part cannot be named.
    const paths = new Set(pathsIn(was));
    refuseIf(pathsIn(u).some((p) => !paths.has(p) && closed(p)));
    // A decision may name anything. Something hidden would hide it from its author, and only that would: so nothing unknown can be named, whatever it is.
    if (u.t !== "dec" || !view.hidden.ids.size) continue;
    const about = new Set(was?.t === "dec" ? was.v.affects : []);
    refuseIf(u.v.affects.some((id) => !about.has(id) && !after.has(`el:${id}`) && !after.has(`rel:${id}`)));
  }
}

/** What a hidden part names besides its ends, which no merge looks at: a stage of a line links to an element, and what dp does not read may name anything. */
function checkRemoved(view: VisibleModel, after: Units, real: Units): void {
  const ids = (from: Units, to: Units): string[] => [...from.keys()].filter((k) => (k.startsWith("el:") || k.startsWith("rel:")) && !to.has(k)).map((k) => k.slice(k.indexOf(":") + 1));
  const removed = new Set(ids(view.units, after));
  if (!removed.size) return;
  for (const [key, u] of real) {
    if (u.t !== "rel" || (view.units.has(key) && !view.cleaned.has(key))) continue;
    const seen = view.units.get(key);
    const known = new Set(seen?.t === "rel" ? linksOf(seen) : []);
    refuseIf(linksOf(u).some((id) => removed.has(id) && !known.has(id)));
  }
  // An element that got another ID. An ordinary edit leaves the ID alone when something it does not know refers to it.
  if (!ids(after, view.units).length) return;
  const unread = [...real]
    .filter(([key]) => !view.units.has(key))
    .flatMap(([, u]) => (u.t === "model" || u.t === "views" || u.t === "ws" || u.t === "sc" || (u.t === "view" && u.mode === "whole") ? [JSON.stringify(u)] : []));
  refuseIf([...removed].some((id) => unread.some((text) => text.includes(JSON.stringify(id)))));
}

/** The elements that the stages of a line link to. */
const linksOf = (u: Extract<Unit, { t: "rel" }>): string[] =>
  getJson<Stage>(u.v as { properties?: Record<string, string> }, STAGES_KEY).flatMap((st) => (isObj(st) && typeof st.elementId === "string" ? [st.elementId] : []));

/** The files and folders that an element or a line names. */
function pathsIn(u: Unit | undefined): string[] {
  if (u?.t !== "el" && u?.t !== "rel") return [];
  const o = u.v as { properties?: Record<string, string> };
  return [...storedCodePaths(o), ...storedKeyCode(o).map((k) => k.path), ...contractFiles(o), ...[CODE_FROM_KEY, CODE_TO_KEY].flatMap((k) => o.properties?.[k] ?? [])];
}

/** The real model with the change: each unit the person changed as they made it, each other one as it is. */
function carry(view: VisibleModel, made: Units, all: Units): ModelParts {
  const [before, after, real] = sameRulesForm(view.units, made, all);
  const sides = new Map<string, "theirs" | "none" | Unit>();
  let decisions = false;
  for (const [key, r] of real) {
    const [b, a] = [before.get(key), after.get(key)];
    // Hidden, or cleaned away: something new cannot take its place.
    if (!b) refuseIf(a !== undefined);
    if (!b || alike(b, a)) {
      sides.set(key, "theirs");
      continue;
    }
    decisions ||= r.t === "dec";
    if (alike(b, r)) sides.set(key, a ?? "none");
    else if (a) sides.set(key, changed(b, a, r));
    else throw new HiddenPart(); // more would go than was seen
  }
  for (const [key, a] of after) {
    if (real.has(key)) continue;
    decisions ||= a.t === "dec";
    // A new view gets the next number of the real model, not the next of those that are seen.
    sides.set(key, a.t === "view" && !before.has(key) ? withoutOrder(a) : a);
  }
  // The person's order, with what they do not see after what it follows in the real model.
  const { units, conflicts } = merge3(before, after, real, DRAFT_ON_MAIN, sides);
  // Something that stays needs something that goes. A line that pointed nowhere before is not of this change.
  refuseIf(conflicts.some((c) => !c.missing.length || c.missing.some((k) => real.has(k))));
  let model: ModelParts;
  try {
    model = modelOf(units);
  } catch (e) {
    if (e instanceof UnitError) throw new HiddenPart();
    throw e;
  }
  // A decision may be replaced by one that is hidden, which the edit could not take into account.
  if (decisions && view.hidden.decisions.size) syncSupersedes(model.decisions);
  return model;
}

function withoutOrder(u: Extract<Unit, { t: "view" }>): Unit {
  const { order: _order, ...v } = u.v;
  return { ...u, v };
}

/** Whether a unit is a mark of a contract, or an acknowledgement about one, on a line that `other` does not have. It says nothing without its line, so nobody has to be told that it was there. */
const withoutItsLine = (u: Unit, other: Units): boolean => (u.t === "seen" ? !other.has(`rel:${u.rel}`) : u.t === "ack" && onContract(u.v.finding) && !other.has(u.holder));

/** Each unit that was not seen is as it was, and so is each part of a unit that was not seen. */
function keepsHidden(view: VisibleModel, real: Units, result: Units): void {
  for (const [key, r] of real) {
    const b = view.units.get(key);
    const n = result.get(key);
    if (!b) refuseIf(!alike(r, n) && !withoutItsLine(r, result));
    else if (n && view.cleaned.has(key)) {
      const [seen, was, is] = [fieldsOf(b), fieldsOf(r), fieldsOf(n)];
      for (const [field, value] of was) refuseIf(!same(seen.get(field), value) && !same(is.get(field), value) && !workedOut(r, field));
    }
  }
}

/** The views that were there before, in the order of their numbers. The numbers themselves count what is hidden too, and a new view gets one of its own (`carry`). */
const viewsInOrder = (view: VisibleModel, units: Units): string[] =>
  [...units]
    .flatMap(([key, u]) => (u.t === "view" && view.units.has(key) ? [u.v] : []))
    .sort((a, b) => Number(a.order ?? Infinity) - Number(b.order ?? Infinity) || 0)
    .map((v) => String(v.key));

/** What the person sees of the result is what they made. */
function seesTheirs(view: VisibleModel, made: Units, seen: Units): void {
  const out = new Set([...made].flatMap(([key, a]) => (a.t === "seen" && !seen.has(key) && alike(view.units.get(key), a) ? [key] : [])));
  const back = [...seen].filter(([key, s]) => s.t === "seen" && !made.has(key) && !view.units.has(key)).length;
  refuseIf(seen.size - back !== made.size - out.size || !same(viewsInOrder(view, seen), viewsInOrder(view, made)));
  for (const [key, a] of made) {
    if (out.has(key)) continue;
    const s = seen.get(key);
    refuseIf(!alike(s, a) && !(a.t === "view" && s?.t === "view" && alike(withoutOrder(s), withoutOrder(a))));
  }
}

// ------------------------------------------------------------------ one version in the place of another

/** Throws HiddenPart when the hidden parts of two models differ: for a person with this rule, one may not take the place of the other (an undo, a redo, an apply, an update). */
export function sameHidden(sight: Sight, before: ModelParts, after: ModelParts): void {
  const main = sight.hiddenIn({ workspace: emptyWorkspace(), decisions: [] });
  const hiddenIn = (m: ModelParts, also: HiddenSet[] = []): HiddenSet => hiddenBeside(m, sight.rule, main, also);
  // What one of them hides counts in the other too, so something that would come out of hiding, or go into it, is a difference.
  const [b, a] = [hiddenIn(before), hiddenIn(after)];
  const [was, is] = [notSeen(before, hiddenIn(before, [a]), after), notSeen(after, hiddenIn(after, [b]), before)];
  refuseIf(!was || !is || was.size !== is.size);
  for (const [key, fields] of was!) {
    const now = is!.get(key);
    refuseIf(!now || now.size !== fields.size || [...fields].some(([field, value]) => !now.has(field) || !same(now.get(field), value)));
  }
  const [gone, goes] = [goneFrom(sight, before, after), goneFrom(sight, after, before)];
  refuseIf(gone.size !== goes.size || [...gone].some(([key, unit]) => goes.get(key) !== unit));
}

/** The hidden units of a model, and of the cleaned ones the fields that are not shown as they are; null when nothing of it can be shown. `other`: the model it is compared with. */
function notSeen(model: ModelParts, hidden: HiddenSet, other: ModelParts): Map<string, Fields> | null {
  if (hidden.everything) return null;
  const [units, others] = [unitsInStep(model), unitsInStep(other)];
  const seen = visibleUnits(units, hidden);
  const out = new Map<string, Fields>();
  for (const [key, u] of units) {
    const s = seen.get(key);
    if (s === u || (!s && withoutItsLine(u, others))) continue;
    const fields = fieldsOf(u);
    if (s) for (const [field, value] of fieldsOf(s)) if (same(fields.get(field), value)) fields.delete(field);
    // What dp works out changes with what the person decides: that their decision replaced one is no change of the hidden one that did too.
    if (s) for (const field of [...fields.keys()]) if (workedOut(u, field)) fields.delete(field);
    // The number of a view says nothing: dp gives a file without them numbers at its first edit, and that edit can be undone.
    if (u.t === "view") fields.delete("field order");
    if (!s || fields.size) out.set(key, fields);
  }
  return out;
}

/**
 * The units of a model that the person does not see at all, as text. `notSeen` looks at each unit on its own, so it does not count what only
 * goes because of another: a note, or the place of a box, on a flow of which no step is left.
 */
function goneFrom(sight: Sight, model: ModelParts, beside: ModelParts): Map<string, string> {
  const seen = seenUnits(sight, model, beside);
  const others = unitsInStep(beside);
  const out = new Map<string, string>();
  for (const [key, u] of unitsInStep(model)) {
    if (seen.has(key) || withoutItsLine(u, others)) continue;
    // The number of a view says nothing: dp gives a file without them numbers at its first edit.
    out.set(key, canon(u.t === "view" ? withoutOrder(u) : u));
  }
  return out;
}

/** Whether a model is one that dp keeps, and not a copy that has no revision to tell it by. */
const isVersion = (model: ModelParts): model is ModelSource => "revision" in model;

/** The units of a model as the person sees it beside another. The lists of drafts ask for those of the versions that were worked out for them already, and that is most of the work. */
function seenUnits(sight: Sight, model: ModelParts, beside: ModelParts): Units {
  if (isVersion(model) && isVersion(beside)) return sight.see(model, beside).units;
  const { workspace, sidecar, decisions } = sight.filter(model, beside as ModelSource);
  return flatten(workspace, sidecar, decisions);
}
