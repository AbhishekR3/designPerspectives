/**
 * Taking single changes of an agent out of a draft again (agentChanges.ts, DRF-03), whatever people did in it since. Pure: units in, an
 * edit out.
 *
 * It is worked out from three versions: the draft before the agent's run, as the agent left it, and now.
 * - **An addition goes**, by the same functions as any delete, so what is inside it and every line to it goes along. An element that was there
 *   before and that somebody moved into it goes back to where it was, with what is in it now, and so do the ends of a line.
 * - **A change goes back** field by field. A field that somebody changed since stays as they left it; of a list, only the entries that
 *   the agent added or took out are undone (`keepBoth`).
 * - **A removal comes back**, with everything that went with it: what is inside, its lines, places, acknowledgements, the steps of flows, the links of
 *   connector stages, the notes that were stuck to it. What it stands in, or connects, comes back too when the agent removed that, but
 *   without the rest of what was there. Nothing comes back that a person removed, nor what cannot be without that.
 *
 * When the draft was updated from main since the run, the first two versions are brought to the main of today before anything is compared
 * (`broughtTo`): what is new from main is no change of anybody in the draft, and undoing the agent's change must not undo main's.
 */

import { modelOf, merge3, revertClosure, revertUnits, stepsOf, changedKeys, endsOf, DRAFT_ON_MAIN } from "./merge.js";
import { keepBoth } from "./keepBoth.js";
import { deleteElement, deleteRelationship, ModelError, STAGES_KEY } from "./modelEdits.js";
import { canon, pinnedOn, PROJECT_HOLDER, sameUnit, UnitError, type Unit, type Units } from "./modelUnits.js";
import { parseKey } from "./diagrams.js";
import { afterRemovals, withBack } from "./removals.js";
import { replaceContents } from "./seenDrafts.js";
import type { EditFn } from "./project.js";
import { isObj, type Obj } from "./util.js";
import type { Kind } from "./workspace.js";
import type { AgentChangeState } from "../shared/types.js";

/** The versions that an undo is worked out from, each with its views and flows in step. */
export interface RunUnits {
  /** The draft before the run, and as the agent left it; brought to today's main. */
  before: Units;
  after: Units;
  /** The draft now. */
  now: Units;
  /** The keys of the agent's changes that an update from main made a matter of the main model. */
  mains: ReadonlySet<string>;
}

/** The two copies of main: the one of the run, and the one the draft stands on now. */
export interface TwoMains {
  then: Units;
  now: Units;
}

/** `mains` null: the draft was not updated since. */
export function runUnits(before: Units, after: Units, now: Units, mains: TwoMains | null): RunUnits {
  if (!mains) return { before, after, now, mains: new Set() };
  const [b, a] = [broughtTo(mains, before), broughtTo(mains, after)];
  const theirs = [...changedKeys(before, after)].filter((k) => (!before.has(k) && mains.now.has(k) && !mains.then.has(k)) || sameUnit(b.get(k), a.get(k)));
  return { before: b, after: a, now, mains: new Set(theirs) };
}

/** A version of the draft with what is new in main: what an update of it would have made, had it needed no choice. Where both changed the same, it is the draft's. */
function broughtTo({ then, now }: TwoMains, version: Units): Units {
  const { conflicts } = merge3(then, now, version, DRAFT_ON_MAIN, new Map());
  const sides = conflicts.filter((c) => !c.missing.length).map(({ key }) => [key, keepBoth(then.get(key), now.get(key), version.get(key)) ?? ("theirs" as const)] as const);
  return merge3(then, now, version, DRAFT_ON_MAIN, new Map(sides)).units;
}

export function stateOf({ before, after, now, mains }: RunUnits, key: string): AgentChangeState {
  if (mains.has(key)) return "main";
  if (sameUnit(now.get(key), before.get(key))) return "out";
  return sameUnit(now.get(key), after.get(key)) ? "there" : "since";
}

// ------------------------------------------------------------------ what a unit needs

const viewScope = (diagram: string): string[] => {
  const scope = parseKey(diagram)?.scope;
  return scope ? [`el:${scope}`] : [];
};

/** The units that a unit cannot be without. `before`: the version before the run, which says whether a pinned code diagram is of an element or of a line. */
function needs(u: Unit, before: Units): string[] {
  switch (u.t) {
    case "el":
      return u.parent === null ? [] : [`el:${u.parent}`];
    case "rel":
      return endsOf(u).map((id) => `el:${id}`);
    case "view":
      return u.mode === "diagram" ? viewScope(String(u.v.key)) : [];
    case "vel":
      return [`view:${u.view}`, `el:${String(u.v.id)}`];
    case "vrel":
      return [`view:${u.view}`, `rel:${String(u.v.id)}`];
    case "stk":
      return [`view:${u.view}`];
    case "ack":
      return u.holder === PROJECT_HOLDER ? [] : [u.holder];
    case "seen":
      return [`rel:${u.rel}`];
    case "pin":
      return pinnedOn(u.diagram).filter((k) => before.has(k));
    default:
      return []; // settings, and looks: those of what is gone are dropped by every edit
  }
}

/** The units it only names, and goes on without: the steps of a flow, the element of a connector stage, what a note is stuck to. */
function names(u: Unit): string[] {
  if (u.t === "view") return u.mode === "flow" ? stepsOf(u).map((id) => `rel:${id}`) : [];
  if (u.t === "stk") return u.v.on === undefined ? [] : [`el:${u.v.on}`, `rel:${u.v.on}`];
  if (u.t !== "rel" || !isObj(u.v.properties)) return [];
  try {
    const stages: unknown = JSON.parse(String(u.v.properties[STAGES_KEY] ?? "[]"));
    return Array.isArray(stages) ? stages.flatMap((s) => (isObj(s) && typeof s.elementId === "string" ? [`el:${s.elementId}`] : [])) : [];
  } catch {
    return [];
  }
}

// ------------------------------------------------------------------ the undo

export interface Undo {
  /** Does it, on the draft as it is now. */
  edit: EditFn<void>;
  /** The keys that are undone. */
  taken: string[];
  /** The keys that are not, with why, as a sentence. Also something that nobody asked for: what should have got a part back with a removal that comes back, such as a flow its steps. */
  left: { key: string; why: string }[];
  /** Changed objects of which something stays, because somebody changed the same since. One that is not in `taken` stays whole. */
  stays: ReadonlySet<string>;
}

const WHY = {
  main: "Since the draft was updated, the main model has the same change, or something of its own under this ID, so there is nothing of the agent's to take out here.",
  out: "It is as it was before the agent's changes already.",
  again: "There is something under the same ID again, so this one cannot come back.",
  gone: "Somebody removed it since.",
  alone: "Something that it needs was removed since, so it cannot go back to how it was.",
  without: "Somebody changed it since, so it does not get back what it lost with the removal.",
} as const;

/** What undoing the changes `keys` of a run does. Each is a key of `changedKeys(before, after)`. */
export function undoOf(run: RunUnits, keys: readonly string[]): Undo {
  const { before, after, now } = run;
  const none: Undo["left"] = [];
  const [added, removed, changed]: [string[], string[], string[]] = [[], [], []];
  for (const key of new Set(keys)) {
    const state = stateOf(run, key);
    if (state === "main" || state === "out") none.push({ key, why: WHY[state] });
    else if (!before.has(key)) added.push(key);
    else if (after.has(key) && now.has(key)) changed.push(key);
    else if (after.has(key)) none.push({ key, why: WHY.gone });
    else if (now.has(key)) none.push({ key, why: WHY.again });
    else removed.push(key);
  }

  // A change goes back with what the object named then, such as the lines of a flow's steps. Where it turns out that the object does not name them again,
  // because somebody changed the same since, they stay away, and then it is worked out anew.
  let naming = changed;
  for (;;) {
    const work = workedOut(run, { added, removed, changed, naming });
    const still = naming.filter((key) => {
      const gone = namedAndGone(run, key);
      const u = work.units.get(key);
      const has = new Set(u ? relatesTo(u, run.before) : []);
      return !gone.length || gone.some((k) => has.has(k));
    });
    if (still.length === naming.length) return undoWith(work, added, [...new Set(keys)], none);
    naming = still;
  }
}

interface Work {
  /** The draft with the changes and removals undone; what the agent added is still there where an edit has to delete it. */
  units: Units;
  taken: ReadonlySet<string>;
  left: Undo["left"];
  stays: ReadonlySet<string>;
}

/** `naming`: those of the `changed` ones for which what they named comes back. */
function workedOut(run: RunUnits, { added, removed, changed, naming }: { added: string[]; removed: string[]; changed: string[]; naming: string[] }): Work {
  const { before, after, now } = run;
  const left: Undo["left"] = [];
  const back = comingBack(run, { removed, changed, naming });
  for (const key of removed) if (!back.units.has(key)) left.push({ key, why: WHY.alone });

  let units = withBack(revertUnits(new Map([...before, ...back.units]), now, new Set(back.units.keys())), back.was, back.is, (key) => {
    if (!changed.includes(key)) left.push({ key, why: WHY.without });
  });
  const doomed = added.filter((k) => k.startsWith("el:"));
  units = movedOut(units, before, new Set(doomed));

  const stays = new Set<string>();
  const taken = new Set([...added, ...removed.filter((k) => back.units.has(k))]);
  for (const key of changed) {
    const [cur, a] = [units.get(key), after.get(key)];
    const b = back.is.get(key) ?? before.get(key);
    if (!cur || !a || !b) continue; // each of them is in all three
    const r = fieldsBack(cur, a, b);
    // What it only names is left out of `b` where it cannot come back, so nothing may be left to undo.
    const undone = needs(r.unit, before).every((k) => units.has(k)) && !sameUnit(r.unit, now.get(key));
    if (r.stays) stays.add(key);
    else if (!undone) left.push({ key, why: WHY.alone });
    if (!undone) continue;
    units.set(key, r.unit);
    taken.add(key);
  }
  return { units, taken, left, stays };
}

function undoWith({ units, taken, left, stays }: Work, added: readonly string[], keys: readonly string[], none: Undo["left"]): Undo {
  const deletes = added.filter((k) => /^(?:el|rel):/.test(k));
  for (const key of added) if (!deletes.includes(key)) units.delete(key);

  const edit: EditFn<void> = (ws, sc, decisions) => {
    let made: ReturnType<typeof modelOf>;
    try {
      made = modelOf(units);
    } catch (e) {
      if (e instanceof UnitError) throw new ModelError(e.message);
      throw e;
    }
    replaceContents(ws, made.workspace);
    replaceContents(sc, made.sidecar);
    decisions.splice(0, decisions.length, ...made.decisions);
    const there = new Set(units.keys());
    for (const key of deletes) {
      if (!there.delete(key)) continue; // it went with the one before
      const id = key.slice(key.indexOf(":") + 1);
      if (key.startsWith("rel:")) {
        deleteRelationship(ws, id);
        continue;
      }
      const went = deleteElement(ws, id);
      for (const [k, u] of units) if ((u.t === "el" && went.has(String(u.v.id))) || (u.t === "rel" && endsOf(u).some((e) => went.has(e)))) there.delete(k);
    }
  };
  return { edit, taken: keys.filter((k) => taken.has(k)), left: [...none, ...left], stays };
}

interface Back {
  /** What comes back, as it was, but without a word of what stays away. */
  units: Units;
  /** The version before the run without all that is not in the draft now, and without what still stays away. */
  was: Units;
  is: Units;
}

const relatesTo = (u: Unit, before: Units): string[] => [...needs(u, before), ...names(u)];

/** Whether the agent took it out, and it is still out. */
const isAway = ({ before, after, now }: RunUnits, key: string): boolean => before.has(key) && !after.has(key) && !now.has(key);

/** What the unit `key` needed or named before the run, and the agent took out. */
function namedAndGone(run: RunUnits, key: string): string[] {
  const u = run.before.get(key);
  return u ? relatesTo(u, run.before).filter((k) => isAway(run, k)) : [];
}

/** What comes back with the removals `removed`, and with the changes that a removal of the agent's made (`naming`, of the `changed` ones: a flow that lost a step). */
function comingBack(run: RunUnits, { removed, changed, naming }: { removed: string[]; changed: string[]; naming: string[] }): Back {
  const { before, now } = run;
  const units = unitsBack(run, removed, [...new Set(naming.flatMap((k) => namedAndGone(run, k)))]);
  // Where nothing comes back, a change still must not go back to naming what stays away, or it would count as undone, and the edit would drop the name again.
  if (!units.size && !changed.some((k) => namedAndGone(run, k).length)) return { units, was: new Map(), is: new Map() };
  try {
    const { workspace, sidecar, decisions } = modelOf(before);
    const version = { workspace, sidecar, decisions };
    const [was, is] = [afterRemovals(version, before, [now]), afterRemovals(version, before, [now, units])];
    if (was && is) return { units: new Map([...units].map(([k, u]) => [k, is.get(k) ?? u])), was, is };
  } catch (e) {
    if (!(e instanceof UnitError)) throw e;
  }
  return { units, was: new Map(), is: new Map() }; // the versions cannot be put together any more: only the things themselves come back
}

/** The units that come back with `removed` and all that is inside them, and with `named`, without that. Each with what it cannot be without, where the agent took that out. */
function unitsBack(run: RunUnits, removed: readonly string[], named: readonly string[]): Units {
  const { before, after, now } = run;
  const stayed: Units = new Map([...before].filter(([k]) => after.has(k)));
  const roots = new Set([...removed, ...named]);
  for (;;) {
    const wanted = new Set(roots);
    // (A set is walked to its end, with what is added meanwhile.)
    for (const k of wanted) for (const n of needs(before.get(k)!, before)) if (isAway(run, n)) wanted.add(n); // each of them is a unit of `before`
    if (!wanted.size) return new Map();
    const inside = revertClosure(
      stayed,
      before,
      removed.filter((k) => roots.has(k)),
    ).keys;
    const around = revertClosure(stayed, before, wanted).keys;
    const units: Units = new Map([...before].filter(([k, u]) => isAway(run, k) && (inside.has(k) || wanted.has(k) || (around.has(k) && u.t !== "el" && u.t !== "rel"))));
    const there = (k: string): boolean => units.has(k) || now.has(k);
    for (let more = true; more;) {
      more = false;
      for (const [k, u] of units) if (!needs(u, before).every(there)) more = units.delete(k);
    }
    // What a line stands on does not come back when the line itself cannot, because a person removed its other end.
    const stuck = [...roots].filter((k) => !units.has(k));
    if (!stuck.length) return units;
    for (const k of stuck) roots.delete(k);
  }
}

/**
 * The units with everything out of the elements `doomed`, which will go, that was in the draft before the agent added them.
 *
 * Each is looked at with the ones before it moved already, from the top down: a component stays in a container that goes back itself, and goes
 * back into one that was moved as well. The lines come last.
 */
function movedOut(units: Units, before: Units, doomed: ReadonlySet<string>): Units {
  if (!doomed.size) return units;
  const out = new Map(units);
  const goes = (key: string): boolean => {
    for (let k: string | null = key; k !== null;) {
      if (doomed.has(k)) return true;
      const u = out.get(k);
      k = u?.t === "el" && u.parent !== null ? `el:${u.parent}` : null;
    }
    return false;
  };
  const stays = (id: string): boolean => out.has(`el:${id}`) && !goes(`el:${id}`);
  for (const kind of ["container", "component"] satisfies Kind[]) {
    for (const [key, u] of out) {
      const b = before.get(key);
      if (u.t === "el" && u.kind === kind && b?.t === "el" && goes(key) && (b.parent === null || stays(b.parent))) out.set(key, { ...u, kind: b.kind, parent: b.parent });
    }
  }
  for (const [key, u] of out) {
    const b = before.get(key);
    if (u.t === "rel" && b?.t === "rel" && endsOf(u).some((id) => !stays(id)) && endsOf(b).every(stays)) {
      out.set(key, { ...u, owner: b.owner, v: { ...u.v, sourceId: b.v.sourceId, destinationId: b.v.destinationId } });
    }
  }
  return out;
}

/** `cur` with what the agent changed between `b` and `a` as in `b` again. `stays`: some of it cannot go back, because somebody changed the same since. */
function fieldsBack(cur: Unit, a: Unit, b: Unit): { unit: Unit; stays: boolean } {
  if (sameUnit(cur, a)) return { unit: b, stays: false };
  let unit = cur;
  let stays = false;
  for (const piece of pieces(a, b)) {
    const next = sameUnit(unit, b) ? unit : keepBoth(a, unit, piece);
    if (next) unit = next;
    else stays = true;
  }
  return { unit, stays };
}

/** `a` once for each field that is another one in `b`, with that field as in `b`. */
function pieces(a: Unit, b: Unit): Unit[] {
  if (a.t === "el" && b.t === "el" && a.kind === b.kind) {
    return [...(a.parent === b.parent ? [] : [{ ...a, parent: b.parent }]), ...fieldsOf(a.v, b.v).map((v): Unit => ({ ...a, v }))];
  }
  if (a.t === "rel" && b.t === "rel") {
    const ends = (u: typeof a): Obj => ({ sourceId: u.v.sourceId, destinationId: u.v.destinationId });
    const moved = a.owner !== b.owner || canon(ends(a)) !== canon(ends(b));
    return [...(moved ? [{ ...a, owner: b.owner, v: { ...a.v, ...ends(b) } }] : []), ...fieldsOf(a.v, { ...b.v, ...ends(a) }).map((v): Unit => ({ ...a, v }))];
  }
  return [b];
}

function fieldsOf(a: Obj, b: Obj): Obj[] {
  const differ = (x: Obj, y: Obj): string[] => [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => canon(x[k]) !== canon(y[k]));
  const taken = (x: Obj, y: Obj, k: string): Obj => {
    const { [k]: _old, ...rest } = x;
    return y[k] === undefined ? rest : { ...rest, [k]: y[k] };
  };
  return differ(a, b).flatMap((k) => {
    const [x, y] = [a[k] ?? {}, b[k] ?? {}];
    if (k !== "properties" || !isObj(x) || !isObj(y)) return [taken(a, b, k)];
    return differ(x, y).map((name) => ({ ...a, properties: taken(x, y, name) }));
  });
}
