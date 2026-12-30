/**
 * Three-way merge of model units (see `modelUnits.ts`), used to apply a draft to the main model.
 *
 * `base` is the main model as it was when the draft was made, `ours` is main now, `theirs` is the
 * draft. Per unit: if only one side changed it, that side wins; if both made the same change, it
 * is kept; if both changed it differently, that is a conflict and nothing is applied. Positions
 * and other layout data never conflict: the draft's layout wins (it is cheap to redo). Nor does the view that dp makes
 * by itself when somebody first opens a diagram (`isBareView`): what the other side did with that diagram is taken, and
 * main's where both only opened it.
 *
 * A sticky note changed on both sides merges field by field: its text conflicts when both changed it differently;
 * its place (x, y and what it is stuck to, one group) is taken from the side that changed it, and from the draft when
 * both did (like layout). What it is stuck to is not checked here: `syncViews` frees a note whose object is gone.
 * A note deleted on one side and only re-placed or freed on the other (a draft that deletes a box frees the notes on
 * it) is deleted, with no conflict; a note whose text changed on one side and that was deleted on the other conflicts.
 *
 * The same finding acknowledged on both sides (added in both, or changed in both) keeps main's acknowledgement, with no
 * conflict: both say the finding is fine. One removed on one side and changed on the other conflicts as usual. One whose
 * holder (the element, relationship or diagram it is about) is gone after the merge goes with it, without a word.
 *
 * A mark that something of a contract was checked never conflicts: changed on both sides, the draft's is kept, since an apply writes
 * the draft's contract files too; changed on one side and gone on the other, it is kept. That is safe either way, because a mark counts
 * only while it says what the contract says now. It goes with its relationship.
 *
 * The same stars set by two people, on main and in the draft, are no conflict (MOD-14): who set a rating and when is not what the
 * rating says, and neither is the order the rows were saved in. When an element differs from the base in that alone on one side,
 * the other side's element is taken; where the draft's is, its rows with main's stars name who set them in main, since main has
 * said so already. Any other difference in the element is compared as before.
 *
 * Presets of rules and changes of single rules are units of their own (rulesData.ts), so two sides that switch on different
 * presets, or change different rules, do not conflict; the same rule changed differently on both sides does. When one version
 * holds the rules settings in a form dp does not write, they are one unit in all three versions (`sameRulesForm`).
 *
 * An element's parent is part of its unit, so moving an element (to another system or container) is
 * a change to that element: it merges like any other change, conflicts with a different change to
 * the same element on the other side, and a move into a parent the other side removed is caught by
 * the reference check below.
 *
 * After the per-unit merge, references are checked: an element inside a removed element, a
 * relationship to a removed element, or a flow step over a removed relationship is a conflict.
 * Model rules (unique names, ...) are checked by the caller when the result is saved.
 *
 * With `sides` (the choices of a person who updates a draft, `rebase.ts`) a unit is not merged but taken from the side named, or is the
 * unit given; each conflict then says which unit it is about and what it misses. Without it nothing here is any different.
 *
 * `revertClosure` / `revertUnits` reset chosen units of a draft to its base with what depends on them; they
 * take an item out of an import draft (a reject) and hold items back on a partial apply (drafts.ts).
 */

import { parseKey, prune, syncViews } from "./diagrams.js";
import { syncFlows } from "./flows.js";
import { isBareView, isLayoutUnit, onlyRatersDiffer, pinnedOn, PROJECT_HOLDER, sameRulesForm, sameUnit, unflatten, unitLabel, withRatersOf, type Unit, type Units } from "./modelUnits.js";
import type { Sidecar } from "./designPerspectivesFile.js";
import type { Workspace } from "./workspace.js";
import type { Conflict, Decision } from "../shared/types.js";

export interface MergeNames {
  ours: string;
  theirs: string;
}

export interface MergeResult {
  units: Units;
  conflicts: Conflict[];
}

/** Whose version a unit takes (a unit that side does not have goes), `none` when it goes, or the unit itself. */
export type MergeSides = ReadonlyMap<string, "ours" | "theirs" | "none" | Unit>;

/** A conflict of a merge with `sides`: the unit it is about, and the elements and relationships it names that are not in the result. */
export interface KeyedConflict extends Conflict {
  key: string;
  missing: string[];
}

export function merge3(baseUnits: Units, ourUnits: Units, theirUnits: Units, names?: MergeNames): MergeResult;
export function merge3(baseUnits: Units, ourUnits: Units, theirUnits: Units, names: MergeNames, sides: MergeSides): { units: Units; conflicts: KeyedConflict[] };
export function merge3(baseUnits: Units, ourUnits: Units, theirUnits: Units, names: MergeNames = DRAFT_ON_MAIN, sides?: MergeSides): MergeResult {
  const { units, conflicts } = merged(baseUnits, ourUnits, theirUnits, names, sides ?? new Map());
  return { units, conflicts: sides ? conflicts : conflicts.map(({ label, reason }) => ({ label, reason })) };
}

export const DRAFT_ON_MAIN: MergeNames = { ours: "main", theirs: "the draft" };

function merged(baseUnits: Units, ourUnits: Units, theirUnits: Units, names: MergeNames, sides: MergeSides): { units: Units; conflicts: KeyedConflict[] } {
  const [base, ours, theirs] = sameRulesForm(baseUnits, ourUnits, theirUnits);
  const conflicts: KeyedConflict[] = [];
  const chosen = new Map<string, Unit>();
  /** Conflicts over an acknowledgement, by its holder: they stand only when the holder is still there after the merge. */
  const ackConflicts: { holder: string; conflict: KeyedConflict }[] = [];

  for (const key of keyOrder(ours, theirs)) {
    const b = base.get(key);
    const o = ours.get(key);
    const t = theirs.get(key);
    let pick: Unit | undefined;
    const side = sides.get(key);
    if (side !== undefined) pick = side === "ours" ? o : side === "theirs" ? t : side === "none" ? undefined : side;
    else if (sameUnit(o, t)) pick = o;
    else if (sameUnit(b, o)) pick = t;
    else if (sameUnit(b, t)) pick = o;
    else if (onlyRatersDiffer(o, t)) pick = o;
    else if (onlyRatersDiffer(b, o)) pick = withRatersOf(t, o);
    else if (onlyRatersDiffer(b, t)) pick = o;
    else if (isLayoutUnit((t ?? o)!)) pick = t;
    else if (t && isBareView(t) && (!b || isBareView(b))) pick = o;
    else if (o && isBareView(o) && (!b || isBareView(b))) pick = t;
    else if (b?.t === "stk" && (!o || !t) && onlyPlaced(b, (o ?? t)!)) pick = undefined;
    else if (b?.t === "stk" && o?.t === "stk" && t?.t === "stk" && (b.v.text === o.v.text || b.v.text === t.v.text || o.v.text === t.v.text)) pick = mergeSticky(b, o, t);
    else if (o?.t === "ack" && t?.t === "ack") pick = o;
    else if ((o ?? t)!.t === "seen") pick = t ?? o;
    else {
      const u = (t ?? o)!;
      const conflict: KeyedConflict = { label: unitLabel(u), reason: bothReason(b, o, t, names), key, missing: [] };
      if (u.t === "ack") ackConflicts.push({ holder: u.holder, conflict });
      else conflicts.push(conflict);
      pick = o;
    }
    if (pick) chosen.set(key, pick);
  }

  // An acknowledgement stays only where its holder does, and so does a mark.
  const held = (holder: string) => holder === PROJECT_HOLDER || chosen.has(holder);
  for (const [key, u] of chosen) if ((u.t === "ack" && !held(u.holder)) || (u.t === "seen" && !held(`rel:${u.rel}`))) chosen.delete(key);
  conflicts.push(...ackConflicts.filter((c) => held(c.holder)).map((c) => c.conflict));

  // References between units.
  const removedBy = (key: string) => (ours.has(key) ? names.theirs : names.ours);
  const elName = (id: string) => {
    const u = base.get(`el:${id}`) ?? ours.get(`el:${id}`) ?? theirs.get(`el:${id}`);
    return u && u.t === "el" ? `"${String(u.v.name)}"` : `"${id}"`;
  };
  for (const [key, u] of chosen) {
    if (u.t === "el" && u.parent !== null && !chosen.has(`el:${u.parent}`)) {
      conflicts.push({ label: unitLabel(u), reason: `It is inside ${elName(u.parent)}, which ${removedBy(`el:${u.parent}`)} removed.`, key, missing: [`el:${u.parent}`] });
    } else if (u.t === "rel") {
      const missing = endsOf(u).filter((end) => !chosen.has(`el:${end}`));
      const [end] = missing;
      if (end !== undefined) {
        conflicts.push({ label: unitLabel(u), reason: `It connects to ${elName(end)}, which ${removedBy(`el:${end}`)} removed.`, key, missing: missing.map((m) => `el:${m}`) });
      }
    } else if (u.t === "view" && u.mode === "flow") {
      const missing = [...new Set(stepsOf(u).map((id) => `rel:${id}`))].filter((k) => !chosen.has(k));
      const [first] = missing;
      if (first !== undefined && !sameUnit(base.get(key), u)) {
        conflicts.push({ label: unitLabel(u), reason: `A step uses a relationship that ${removedBy(first)} removed.`, key, missing });
      }
    }
  }
  return { units: placeMoved(chosen, ours, theirs), conflicts };
}

/** The model of merged units: views and flows list what is there, and layout of what is gone is dropped. Throws a UnitError when something is inside, or starts at, an element that is not there. */
export function modelOf(units: Units): { workspace: Workspace; sidecar: Sidecar; decisions: Decision[] } {
  const { ws, sc, decisions } = unflatten(units);
  syncViews(ws);
  syncFlows(ws);
  prune(ws, sc);
  return { workspace: ws, sidecar: sc, decisions };
}

/** The elements a relationship needs, each once: the one that holds it, and its two ends. */
export const endsOf = (u: Extract<Unit, { t: "rel" }>): string[] => [...new Set([u.owner, String(u.v.sourceId), String(u.v.destinationId)])];

/** The relationships a flow's steps use, in the order of the steps. */
export const stepsOf = (u: Extract<Unit, { t: "view" }>): string[] => ((u.v.relationships as { id: string }[] | undefined) ?? []).map((s) => String(s.id));

/** Only the place of a sticky note changed (x, y, what it is stuck to), not its text: a deletion on the other side wins. */
export function onlyPlaced(b: Extract<Unit, { t: "stk" }>, u: Unit): boolean {
  if (u.t !== "stk") return false;
  const rest = (s: Extract<Unit, { t: "stk" }>) => {
    const { x: _x, y: _y, on: _on, ...r } = s.v;
    return JSON.stringify(r);
  };
  return rest(b) === rest(u);
}

/** A sticky note changed on both sides, with no text conflict: each field group from the side that changed it, the draft's when both did. */
function mergeSticky(b: Extract<Unit, { t: "stk" }>, o: Extract<Unit, { t: "stk" }>, t: Extract<Unit, { t: "stk" }>): Unit {
  const place = (u: Extract<Unit, { t: "stk" }>) => [u.v.x, u.v.y, u.v.on ?? null].join("\u0000");
  const v = { ...t.v };
  if (b.v.text === t.v.text) v.text = o.v.text;
  if (place(b) === place(t) && place(b) !== place(o)) {
    v.x = o.v.x;
    v.y = o.v.y;
    if (o.v.on === undefined) delete v.on;
    else v.on = o.v.on;
  }
  return { ...t, v };
}

/** An element the draft moved to another parent is placed after the unit that precedes it in the
 *  draft, so it keeps its place among its new siblings (`unflatten` attaches it to its parent). */
function placeMoved(chosen: Units, ours: Units, theirs: Units): Units {
  const moved = [...chosen].flatMap(([key, u]) => {
    const o = ours.get(key);
    return u.t === "el" && o?.t === "el" && o.parent !== u.parent ? [key] : [];
  });
  if (!moved.length) return chosen;
  const theirKeys = [...theirs.keys()];
  const before = new Map(theirKeys.map((k, i) => [k, theirKeys[i - 1]]));
  // The order as links from each key to the next, null being both ends: a move costs the same in a model of any size.
  const [next, prev] = [new Map<string | null, string | null>(), new Map<string | null, string | null>()];
  const link = (a: string | null, b: string | null): void => {
    next.set(a, b);
    prev.set(b, a);
  };
  const keys = [null, ...chosen.keys(), null];
  for (let i = 1; i < keys.length; i++) link(keys[i - 1]!, keys[i]!);
  for (const key of moved) {
    const at = before.get(key);
    if (at === undefined || !chosen.has(at)) continue;
    link(prev.get(key)!, next.get(key)!);
    link(key, next.get(at)!);
    link(at, key);
  }
  const out: Units = new Map();
  for (let key = next.get(null)!; key !== null; key = next.get(key)!) out.set(key, chosen.get(key)!);
  return out;
}

function bothReason(b: Unit | undefined, o: Unit | undefined, t: Unit | undefined, n: MergeNames): string {
  if (!b) return `Added in both ${n.ours} and ${n.theirs}, differently.`;
  if (!o) return `Removed in ${n.ours}, changed in ${n.theirs}.`;
  if (!t) return `Changed in ${n.ours}, removed in ${n.theirs}.`;
  return `Changed in both ${n.ours} and ${n.theirs}, differently.`;
}

/** Keys of `ours` in order; keys only in `theirs` are placed after the key that precedes them
 *  there, so a new container lands next to its siblings rather than at the end of the model. */
function keyOrder(ours: Units, theirs: Units): string[] {
  /** Each key only in `theirs`, by the key before it there (null: it is the first). */
  const after = new Map<string | null, string>();
  let prev: string | null = null;
  for (const k of theirs.keys()) {
    if (!ours.has(k)) after.set(prev, k);
    prev = k;
  }
  const out: string[] = [];
  const follow = (key: string | null): void => {
    for (let next = after.get(key); next !== undefined; next = after.get(next)) out.push(next);
  };
  follow(null);
  for (const key of ours.keys()) {
    out.push(key);
    follow(key);
  }
  return out;
}

// ------------------------------------------------------------------ reverting units (reject, hold)

/** Units to reset to the base, and for each unit pulled in by the closure, the unit that pulled it in. */
export interface RevertSet {
  keys: Set<string>;
  because: Map<string, string>;
}

export interface ClosureOptions {
  /** Also revert flows that step over a new relationship being reverted (otherwise the step is dropped by `syncFlows`). */
  flows?: boolean;
  /** Also revert decisions whose `affects` names a new element or relationship being reverted. */
  decisions?: boolean;
}

/** The element or relationship ID a diagram key is about (`components-<id>`, `code-<id>`, ...), if any. */
const scopeOf = (diagramKey: string): string | null => parseKey(diagramKey)?.scope ?? null;

/**
 * The units of `theirs` (a draft) to reset to `base` so that resetting `seeds` leaves a consistent model.
 * Downward, for a unit the draft added (it goes away): an element's children and the relationships that
 * touch it; positions, styles, layout entries, pins, acknowledgements, marks and diagram views about an element or
 * relationship; the stored data of a view that goes, its sticky notes, acknowledgements and pin included; with
 * `flows`, flows that step over a relationship that goes; with `decisions`, decisions that name something
 * that goes. Upward, for a unit that comes back as in the base: its parent, the ends of a relationship, the
 * relationships of a flow's steps, the view of a position, the holder of an acknowledgement or a mark and what a pinned
 * diagram is about, when the draft does not have them. An object the draft removed also brings back the acknowledgements,
 * marks and pins it had: they went with it, nobody took them back. Keys in neither version are ignored.
 */
export function revertClosure(base: Units, theirs: Units, seeds: Iterable<string>, opts: ClosureOptions = {}): RevertSet {
  const keys = new Set<string>();
  const because = new Map<string, string>();
  const queue: string[] = [];
  const add = (k: string, from: string | null) => {
    if (keys.has(k) || (!base.has(k) && !theirs.has(k))) return;
    keys.add(k);
    if (from !== null) because.set(k, from);
    queue.push(k);
  };

  const children = new Map<string, string[]>();
  const relsOf = new Map<string, string[]>();
  const about = new Map<string, string[]>();
  const viewKids = new Map<string, string[]>();
  const flowsOver = new Map<string, string[]>();
  const decsAbout = new Map<string, string[]>();
  const baseSaid = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, id: string | null, k: string) => {
    if (id === null) return;
    const l = m.get(id);
    if (l) l.push(k);
    else m.set(id, [k]);
  };
  for (const [k, u] of theirs) {
    switch (u.t) {
      case "el":
        push(children, u.parent, k);
        break;
      case "rel":
        for (const e of new Set([u.owner, String(u.v.sourceId), String(u.v.destinationId)])) push(relsOf, e, k);
        break;
      case "view":
        if (u.mode === "flow") for (const s of (u.v.relationships as { id: string }[] | undefined) ?? []) push(flowsOver, String(s.id), k);
        else push(about, scopeOf(String(u.v.key)), k);
        break;
      case "vel":
      case "vrel":
        push(about, String(u.v.id), k);
        push(viewKids, u.view, k);
        break;
      case "stk":
        push(viewKids, u.view, k);
        break;
      case "ack":
        if (u.holder.startsWith("view:")) push(viewKids, u.holder.slice("view:".length), k);
        else if (u.holder !== PROJECT_HOLDER) push(about, u.holder.slice(u.holder.indexOf(":") + 1), k);
        break;
      case "seen":
        push(about, u.rel, k);
        break;
      case "lay":
        push(about, u.id, k);
        push(about, scopeOf(u.diagram), k);
        break;
      case "laymeta":
        push(about, scopeOf(u.diagram), k);
        break;
      case "style":
        push(about, u.target, k);
        break;
      case "pin":
        for (const on of pinnedOn(u.diagram)) push(on.startsWith("view:") ? viewKids : about, on.slice(on.indexOf(":") + 1), k);
        break;
      case "dec":
        for (const a of u.v.affects) push(decsAbout, a, k);
        break;
    }
  }

  for (const [k, u] of base) {
    if (u.t === "ack") push(baseSaid, u.holder, k);
    else if (u.t === "seen") push(baseSaid, `rel:${u.rel}`, k);
    else if (u.t === "pin") for (const on of pinnedOn(u.diagram)) push(baseSaid, on, k);
  }

  for (const s of seeds) add(s, null);
  while (queue.length) {
    const k = queue.shift()!;
    const b = base.get(k);
    const t = theirs.get(k);
    if (t && !b) {
      // Added in the draft: it goes away, and so does what depends on it.
      const each = (list: string[] | undefined) => list?.forEach((x) => add(x, k));
      if (t.t === "el") {
        const id = String(t.v.id);
        each(children.get(id));
        each(relsOf.get(id));
        each(about.get(id));
        if (opts.decisions) each(decsAbout.get(id));
      } else if (t.t === "rel") {
        const id = String(t.v.id);
        each(about.get(id));
        if (opts.flows) each(flowsOver.get(id));
        if (opts.decisions) each(decsAbout.get(id));
      } else if (t.t === "view") each(viewKids.get(String(t.v.key)));
    }
    if (b) {
      // Comes back as in the base: what it needs must be there too.
      const need = (key: string) => {
        if (!theirs.has(key)) add(key, k);
      };
      if (b.t === "el" && b.parent !== null) need(`el:${b.parent}`);
      else if (b.t === "rel") for (const e of new Set([b.owner, String(b.v.sourceId), String(b.v.destinationId)])) need(`el:${e}`);
      else if (b.t === "view" && b.mode === "flow") for (const s of (b.v.relationships as { id: string }[] | undefined) ?? []) need(`rel:${String(s.id)}`);
      else if (b.t === "vel" || b.t === "vrel" || b.t === "stk") need(`view:${b.view}`);
      else if (b.t === "ack" && b.holder !== PROJECT_HOLDER) need(b.holder);
      else if (b.t === "seen") need(`rel:${b.rel}`);
      else if (b.t === "pin") pinnedOn(b.diagram).forEach(need);
      if (!t) baseSaid.get(k)?.forEach((x) => add(x, k));
    }
  }
  return { keys, because };
}

/** `theirs` with the units in `keys` reset to `base`: changed ones get the base value in place, added
 *  ones are dropped, removed ones come back after the unit that precedes them in the base. */
export function revertUnits(base: Units, theirs: Units, keys: Set<string>): Units {
  const order: string[] = [];
  const value = new Map<string, Unit>();
  for (const [k, u] of theirs) {
    if (!keys.has(k)) value.set(k, u);
    else if (base.has(k)) value.set(k, base.get(k)!);
    else continue;
    order.push(k);
  }
  let prev: string | null = null;
  for (const [k, u] of base) {
    if (keys.has(k) && !theirs.has(k)) {
      const at = prev === null ? 0 : order.indexOf(prev) + 1;
      order.splice(at, 0, k);
      value.set(k, u);
    }
    if (value.has(k)) prev = k;
  }
  return new Map(order.map((k) => [k, value.get(k)!]));
}

/** Keys whose unit differs between two versions (in either). */
export function changedKeys(a: Units, b: Units): Set<string> {
  const out = new Set<string>();
  for (const [k, u] of a) if (!sameUnit(u, b.get(k))) out.add(k);
  for (const k of b.keys()) if (!a.has(k)) out.add(k);
  return out;
}
