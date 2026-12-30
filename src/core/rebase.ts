/**
 * Updating a draft from main (Wave 18, DRF-01): the draft gets what main changed since the draft was made, and a person chooses where
 * the two do not go together. Pure: `drafts.ts` reads the three versions and writes the result.
 *
 * It is the merge an apply does (`merge3`), with the choices of the person handed to it as the side each unit takes. The rest of this
 * module says what there is to choose and what a choice means:
 *
 * - **Rows.** One per object. What hangs on an object that one side removed (its children, lines to it, steps over those lines, its
 *   diagram, the sticky notes and acknowledgements on it) is a reason on the row of the topmost removed object, not a row of its own.
 *   Work of the draft that the merge would drop without a word, because what it is on is gone in main, is such a reason too: after the
 *   update nothing would show that it was there. (An apply does not ask about it; that row is the update's alone.)
 * - **Taking the side that has an object** brings it back with what that side has in it or on it and the other side lacks, and with
 *   what it needs (its parent, the ends of a line). What the other side still has keeps the answer of the merge.
 * - **Taking the side that lacks it** takes the same things away. An element that the other side only moved into it goes back to where
 *   it was, with its other changes; decisions stop naming what goes; steps over a line that goes are dropped (`syncFlows`).
 * - **What a removal changed elsewhere** (steps of a flow over a removed line, the link of a connector stage, the tags of a removed
 *   group; `removals.ts`) is no change of its own: it is undone with the removal. Where that would be a guess, because the side also
 *   changed the flow itself, the option says what stays removed.
 * - **"Both"** keeps the changes of both sides to one object (`keepBoth.ts`), or both objects when the two sides added different ones
 *   under one ID: the draft's then gets a new ID. It is offered only when nothing about it is a guess.
 *
 * What the choices do is worked out from the three versions and the set of choices, never from their order. A choice counts only with
 * the fingerprint (`of`) of the row it was made on, which covers the object, all that its choices bring or take away and what the row
 * said of them, so a choice made before main or the draft changed is asked again, also where another choice settles its row. Boxes'
 * places, sizes and styles are left out of the lists and the fingerprint: they are never in conflict, and opening a diagram saves
 * them. What goes without a row, and is named in no option, is in the preview's `notes`.
 *
 * Words: `ours` is main and `theirs` the draft, as in `merge.ts`.
 */

import { createHash } from "node:crypto";
import { planRenumbering } from "./decisions.js";
import { parseKey, titleFor } from "./diagrams.js";
import { diffModels, type Snapshot } from "./diff.js";
import { keepBoth } from "./keepBoth.js";
import { changedKeys, DRAFT_ON_MAIN, endsOf, merge3, modelOf, onlyPlaced, stepsOf, type KeyedConflict } from "./merge.js";
import { buildIndex, CHARS_KEY, fixedIds, followEnds, getJson, hasAutoId, isRatingRow, ModelError, rewriteIds, setJson, slugify, STAGES_KEY, TAG_PREFIX, unique } from "./modelEdits.js";
import { canon, flatten, isWork, pinnedOn, PROJECT_HOLDER, sameRulesForm, sameUnit, UnitError, unitLabel, type Unit, type Units } from "./modelUnits.js";
import { afterRemovals, CHARACTERISTICS, comesBack, namesIn, withBack } from "./removals.js";
import { isObj } from "./util.js";
import { addedErrors, errors } from "./validate.js";
import type { ChangeSet, Decision, DecisionRenumber, ObjectChange, RebaseChoice, RebaseOption, RebasePreview, RebaseRename, RebaseRow, RebaseSide, Stage } from "../shared/types.js";

/** A version of the model with its decisions. */
export type Version = Snapshot & { decisions: Decision[] };

export interface RebaseInput {
  /** Main when the draft was made. */
  base: Version;
  main: Version;
  draft: Version;
  /** The decision numbers in use elsewhere (the other open drafts): no decision of the draft gets one of them. */
  numbers: Iterable<string>;
  /** The problems main and the draft have already (`loadErrors`): only a new one stops the update. */
  problems: { main: string[]; draft: string[] };
  /** The draft is an import under review, whose review names objects by their ID: none gets a new one. */
  imported: boolean;
}

export interface RebaseResult {
  preview: RebasePreview;
  /** What the draft becomes; null while something is open. */
  merged: Version | null;
}

/** Most labels in each list of an option, most notes, and most broken rules. */
const LIST_SHOWN = 20;
const NOTES_SHOWN = 50;
const RULES_SHOWN = 50;

type Side = "ours" | "theirs";
const otherSide = (s: Side): Side => (s === "ours" ? "theirs" : "ours");
const SIDE_OF: Record<Exclude<RebaseSide, "both">, Side> = { main: "ours", draft: "theirs" };
const NAME_OF: Record<Side, string> = { ours: DRAFT_ON_MAIN.ours, theirs: DRAFT_ON_MAIN.theirs };

type ElementUnit = Extract<Unit, { t: "el" }>;
const idOf = (key: string): string => key.slice(key.indexOf(":") + 1);
const isObject = (key: string): boolean => key.startsWith("el:") || key.startsWith("rel:");

/** The units a unit cannot be without. */
function needs(u: Unit): string[] {
  switch (u.t) {
    case "el":
      return u.parent === null ? [] : [`el:${u.parent}`];
    case "rel":
      return endsOf(u).map((e) => `el:${e}`);
    case "view": {
      const scope = u.mode === "diagram" ? parseKey(String(u.v.key))?.scope : null;
      return scope ? [`el:${scope}`] : [];
    }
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
    case "pin": {
      const on = pinnedOn(u.diagram);
      return on.length === 1 ? on : []; // a code diagram can be of an element or of a line: `World.needsOf` says which
    }
    default:
      return [];
  }
}

/** The units a unit is on or about: what it needs, and for layout, which `prune` drops when it fits nothing, all it may belong to. */
function about(u: Unit): string[] {
  const either = (id: string | null | undefined): string[] => (id ? [`el:${id}`, `rel:${id}`] : []);
  if (u.t === "style") return either(u.target);
  if (u.t === "laymeta") return either(parseKey(u.diagram)?.scope);
  if (u.t === "pin") return pinnedOn(u.diagram);
  if (u.t !== "lay") return needs(u);
  const ends = u.id.startsWith("derived:") ? u.id.slice("derived:".length).split("->") : [u.id];
  return [...either(parseKey(u.diagram)?.scope), ...ends.flatMap(either)];
}

/** The stages of a connector that link to an element, by name. */
function linksOf(u: Extract<Unit, { t: "rel" }>): { stage: string; to: string }[] {
  return getJson<unknown>(u.v, STAGES_KEY).flatMap((st) => (isObj(st) && typeof st.elementId === "string" ? [{ stage: String(st.name ?? ""), to: st.elementId }] : []));
}

const sha1 = (text: string): string => createHash("sha1").update(text).digest("hex");

const childFits = (child: string, parent: string): boolean => (child === "container" && parent === "softwareSystem") || (child === "component" && parent === "container");

const push = (m: Map<string, string[]>, at: string, key: string): void => {
  const list = m.get(at);
  if (list) list.push(key);
  else m.set(at, [key]);
};

// ------------------------------------------------------------------ the three versions

/** Per version: the elements in each element, the lines at each element, those with a connector stage that links to it, what is on each object, and what names it. */
interface Hanging {
  children: Map<string, string[]>;
  lines: Map<string, string[]>;
  linked: Map<string, string[]>;
  on: Map<string, string[]>;
  /** The flows with a step over a line, and how many. */
  steps: Map<string, Map<string, number>>;
  /** The decisions about an object, by its ID. */
  affecting: Map<string, string[]>;
  /** The flows and the decisions in the order of the version, which is their order in a list. */
  order: Map<string, number>;
}

/** The three versions as units, with what the rules ask of them. */
class World {
  readonly B: Units;
  readonly O: Units;
  readonly T: Units;
  private readonly maps = new Map<Units, Hanging>();
  /** The base after what each side removed. */
  private readonly without: Partial<Record<Side, Units | null>> = {};
  private readonly whole: Partial<Record<Side, Units>> = {};
  private readonly names = new Map<Unit, ReadonlySet<string>>();
  private readonly prints = new Map<string, string>();
  private readonly changed: Record<Side, Map<string, boolean>> = { ours: new Map(), theirs: new Map() };
  private merged: { units: Units; conflicts: KeyedConflict[] } | null = null;
  private conflicted: ReadonlySet<string> | null = null;

  constructor(
    base: Units,
    ours: Units,
    theirs: Units,
    private readonly before: Version,
  ) {
    [this.B, this.O, this.T] = sameRulesForm(base, ours, theirs);
  }

  of(side: Side): Units {
    return side === "ours" ? this.O : this.T;
  }

  /** The base after all that `side` removed. */
  private removed(side: Side): Units | null {
    const known = this.without[side];
    return known !== undefined ? known : (this.without[side] = afterRemovals(this.before, this.B, [this.of(side)]));
  }

  /** `side` as it would be had it not removed what is in `units`. */
  private keeping(side: Side, units: Units): Units {
    const mine = this.of(side);
    if (!comesBack(this.B, mine, units)) return mine;
    const was = this.removed(side);
    const now = was && afterRemovals(this.before, this.B, [mine, units]);
    return was && now ? withBack(mine, was, now) : mine;
  }

  /** `side` as it would be had it removed nothing. */
  unremoved(side: Side): Units {
    return (this.whole[side] ??= this.keeping(side, this.B));
  }

  /** The same three versions, with each side as it would be had it not removed what is in the result `units`; null when neither changes. */
  withKept(units: Units): World | null {
    const [o, t] = [this.keeping("ours", units), this.keeping("theirs", units)];
    if (o === this.O && t === this.T) return null;
    const [ours, theirs] = [new Map(o), new Map(t)];
    // Two versions that were the same can differ now, where one side took out itself what the other only lost with a removal. Nobody
    // was asked about them, so what a person took out stays out.
    for (const [key, u] of this.O) {
      const [mine, other] = [ours.get(key), theirs.get(key)];
      if ((mine === u && other === this.T.get(key)) || !sameUnit(u, this.T.get(key)) || sameUnit(mine, other)) continue;
      const one = keepBoth(this.B.get(key), mine, other) ?? u;
      ours.set(key, one);
      theirs.set(key, one);
    }
    return new World(this.B, ours, theirs, this.before);
  }

  /** Whether `side` changed the unit, or added it. */
  changedBy(side: Side, key: string): boolean {
    const known = this.changed[side].get(key);
    if (known !== undefined) return known;
    const out = !sameUnit(this.B.get(key), this.of(side).get(key));
    this.changed[side].set(key, out);
    return out;
  }

  /** The side that alone has the unit; null when both have it, or neither. */
  only(key: string): Side | null {
    const [o, t] = [this.O.has(key), this.T.has(key)];
    return o === t ? null : o ? "ours" : "theirs";
  }

  /** The unit as a person would name it: the draft's version first. */
  any(key: string): Unit | undefined {
    return this.T.get(key) ?? this.O.get(key) ?? this.B.get(key);
  }

  /** The object with this ID as a person would name it, or the ID when no version has it. */
  name(id: string): string {
    const u = this.any(`el:${id}`) ?? this.any(`rel:${id}`);
    return u ? this.label(u) : `"${id}"`;
  }

  /** A unit as a person knows it: `unitLabel`, with the title of a diagram in place of its key. */
  label(u: Unit): string {
    const label = unitLabel(u);
    const flow = u.t === "pin" ? this.any(`view:${u.diagram}`) : undefined;
    if (flow?.t === "view" && flow.mode === "flow") return `Pinned diagram: "${String(flow.v.title || flow.v.description || flow.v.key)}"`; // as `flowTitle`
    const key = u.t === "stk" ? u.view : u.t === "pin" ? u.diagram : u.t === "view" && u.mode === "diagram" ? String(u.v.key) : u.t === "ack" && u.holder.startsWith("view:") ? idOf(u.holder) : null;
    const ref = key === null ? null : parseKey(key);
    if (!ref || !label.includes(key!)) return label;
    const of = ref.scope === null ? undefined : (this.any(`el:${ref.scope}`) ?? this.any(`rel:${ref.scope}`));
    const title = `"${titleFor(ref, of?.t === "el" ? String(of.v.name) : String((of?.t === "rel" && of.v.description) || ref.scope))}"`;
    return u.t === "view" ? `Diagram ${title}` : `${label.slice(0, label.lastIndexOf(key!))}${title}`;
  }

  /** `needs`, where a pinned code diagram has the element or the line that it is of too. */
  needsOf(u: Unit): string[] {
    return u.t === "pin" ? about(u).filter((key) => this.any(key)) : needs(u);
  }

  /** The IDs that a flow has steps over, or that a decision is about. */
  named(u: Unit | undefined): ReadonlySet<string> {
    if (!u) return new Set();
    let out = this.names.get(u);
    if (!out) this.names.set(u, (out = new Set(u.t === "dec" ? u.v.affects : u.t === "view" ? stepsOf(u) : [])));
    return out;
  }

  /** The three versions of a unit as one short text, the same exactly while none of them changes. Read once: a flow or a decision can be long and named by many rows. */
  print(key: string): string {
    let out = this.prints.get(key);
    if (out === undefined) this.prints.set(key, (out = sha1(JSON.stringify([key, ...[this.B, this.O, this.T].map((units) => canon(units.get(key) ?? null))]))));
    return out;
  }

  /** The merge without any choice. In a conflict it holds main's version. */
  plain(): { units: Units; conflicts: KeyedConflict[] } {
    return (this.merged ??= merge3(this.B, this.O, this.T, DRAFT_ON_MAIN, new Map()));
  }

  /** Units that both sides changed, or that one changed and the other removed: until a person chooses, no other choice settles them. */
  disputed(): ReadonlySet<string> {
    return (this.conflicted ??= new Set(
      this.plain()
        .conflicts.filter((c) => !c.missing.length)
        .map((c) => c.key),
    ));
  }

  /** Whether one side alone gave the object the place that `u` has: its parent, or the ends of a line. */
  movedBy(key: string, u: Unit): boolean {
    const [b, o, t, at] = [this.B.get(key), this.O.get(key), this.T.get(key), u].map((x) => (x ? canon(needs(x)) : null));
    return b !== null && at !== b && (o === b || t === b);
  }

  hanging(side: Side | "base"): Hanging {
    const units = side === "base" ? this.B : this.of(side);
    const had = this.maps.get(units);
    if (had) return had;
    const out: Hanging = { children: new Map(), lines: new Map(), linked: new Map(), on: new Map(), steps: new Map(), affecting: new Map(), order: new Map() };
    for (const [key, u] of units) {
      if (u.t === "el") {
        if (u.parent !== null) push(out.children, `el:${u.parent}`, key);
      } else if (u.t === "rel") {
        for (const n of needs(u)) push(out.lines, n, key);
        for (const id of new Set(linksOf(u).map((l) => l.to))) push(out.linked, `el:${id}`, key);
      } else if (u.t === "dec") {
        out.order.set(key, out.order.size);
        if (u.v.error === undefined) for (const id of this.named(u)) push(out.affecting, id, key);
      } else if (u.t === "view" && u.mode === "flow") {
        out.order.set(key, out.order.size);
        for (const id of stepsOf(u)) {
          const flows = out.steps.get(`rel:${id}`) ?? new Map<string, number>();
          out.steps.set(`rel:${id}`, flows.set(key, (flows.get(key) ?? 0) + 1));
        }
      } else for (const a of new Set(about(u))) push(out.on, a, key);
    }
    this.maps.set(units, out);
    return out;
  }

  /** `key` and every element inside it on `side` that the other side lacks. It stops at an element the other side has: that one is not going anywhere. */
  tree(side: Side, key: string): string[] {
    const lacks = this.of(otherSide(side));
    const { children } = this.hanging(side);
    const out = new Set([key]); // a set: see `roots`
    for (const at of out) for (const c of children.get(at) ?? []) if (!lacks.has(c)) out.add(c);
    return [...out];
  }

  /** Elements inside `key` on the side not taken that cannot be inside the version taken, because it is another kind of element: they go with it. */
  misfits(key: string, taken: Side): string[] {
    const [mine, other] = [this.of(taken).get(key), this.of(otherSide(taken)).get(key)];
    if (mine?.t !== "el" || other?.t !== "el" || mine.kind === other.kind) return [];
    const from = otherSide(taken);
    return (this.hanging(from).children.get(key) ?? []).filter((c) => this.only(c) === from).flatMap((c) => this.tree(from, c));
  }

  /**
   * The rows that something about `key`, which one side lacks, belongs to: the topmost object that side removed, or `key` itself. This
   * walk and `tree` end by themselves: a file can have elements deeper than an index looks (a component in a component), and one of
   * them with the ID of an element around it is inside itself.
   */
  roots(key: string): string[] {
    const side = this.only(key);
    const u = side && this.of(side).get(key);
    if (!side || !u) return [key];
    const lacks = this.of(otherSide(side));
    if (u.t !== "el") {
      const gone = needs(u).filter((n) => this.of(side).has(n) && !lacks.has(n));
      return gone.length ? [...new Set(gone.flatMap((n) => this.roots(n)))] : [key];
    }
    let root = key;
    const seen = new Set([key]);
    for (let at: Unit | undefined = u; at?.t === "el" && at.parent !== null;) {
      const up = `el:${at.parent}`;
      if (lacks.has(up) || seen.has(up)) break;
      seen.add(up);
      if (this.B.has(up)) root = up; // an element the side itself added was never removed: it is no row
      at = this.of(side).get(up);
    }
    return [root];
  }

  /** The rows a conflict is a reason on. */
  rowsOf(c: KeyedConflict): string[] {
    const missing = c.missing.filter((m) => this.only(m) !== null);
    return missing.length ? [...new Set(missing.flatMap((m) => this.roots(m)))] : this.roots(c.key);
  }
}

// ------------------------------------------------------------------ what the choices mean

/** The choices on rows, as the side to take or, for "both" of one object, the unit. */
type Chosen = ReadonlyMap<string, Side | Unit>;

interface Settled {
  /** Whose version each unit takes that the merge is not asked about. */
  sides: Map<string, Side | "none" | Unit>;
  /** What goes because of the choices, the objects chosen on included. */
  gone: Set<string>;
}

/** The side each unit takes for a set of choices. Everything is worked out from the versions and the set. */
function settle(w: World, chosen: Chosen): Settled {
  const plain = w.plain();
  const disputed = w.disputed();
  const gone = new Set<string>();
  /** What comes back with what is on it, and what comes back only because something chosen cannot be without it. */
  const back = new Set<string>();
  const needed = new Set<string>();
  /** Units that go back to the place the other version has them in. */
  const placed = new Map<string, Unit>();
  /** The unit as it will be. A choice on an object comes first, so it wins over what another choice does to it. */
  const here = (key: string): Unit | undefined => {
    if (placed.has(key)) return placed.get(key);
    const side = chosen.get(key);
    if (side !== undefined) return typeof side === "string" ? w.of(side).get(key) : side;
    if (gone.has(key)) return undefined;
    return back.has(key) || needed.has(key) ? (w.O.get(key) ?? w.T.get(key)) : plain.units.get(key);
  };
  const goes = (key: string): boolean => (gone.has(key) || chosen.has(key)) && !here(key);

  for (const [key, side] of chosen) {
    if (typeof side !== "string") continue;
    const has = w.only(key);
    if (has) for (const k of key.startsWith("el:") ? w.tree(has, key) : [key]) (side === has ? back : gone).add(k);
    else for (const k of w.misfits(key, side)) gone.add(k);
  }

  // Upward: what is taken cannot be without its parent, its ends or its diagram.
  const queue = [...chosen.keys(), ...back];
  for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
    const u = here(key);
    for (const n of u ? needs(u) : []) {
      if (here(n) || chosen.has(n) || gone.has(n) || disputed.has(n) || w.only(n) === null) continue;
      needed.add(n);
      queue.push(n);
    }
  }

  const sides = new Map<string, Side | "none" | Unit>(chosen);
  const settleAs = (key: string): void => {
    if (!chosen.has(key)) sides.set(key, gone.has(key) ? "none" : (w.only(key) ?? "ours"));
  };
  for (const key of [...gone, ...back, ...needed]) settleAs(key);
  /** A unit that is on something: it goes with it, and comes back with it once all that it needs is there. */
  const follow = (key: string): void => {
    if (chosen.has(key) || gone.has(key) || back.has(key)) return;
    const side = w.only(key);
    const u = here(key) ?? (side && w.of(side).get(key));
    if (!u) return;
    const on = w.needsOf(u);
    if (on.some(goes)) gone.add(key);
    else if (!side || !(!here(key) || disputed.has(key)) || !on.every(here)) return;
    else if (about(u).some((a) => back.has(a))) back.add(key);
    // What comes back only because it is needed has its diagram as dp drew it, the places on it, which is where its boxes stood, and its pin.
    else if ((!isWork(u) || u.t === "pin") && about(u).some((a) => needed.has(a))) needed.add(key);
    else return;
    settleAs(key);
  };
  const each = (...kinds: Unit["t"][]): string[] => [...new Set([...w.O.keys(), ...w.T.keys()])].filter((k) => kinds.includes(w.any(k)!.t));

  // An element whose parent goes, or becomes another kind of element, but which the other version has elsewhere, goes back there and
  // keeps its other changes. Not while it is in dispute, nor when a person chose it where both sides moved it to a place of their own,
  // or where only the other side moved it away: then the two choices contradict each other.
  const canGoBack = (key: string): boolean => {
    const u = here(key);
    return !!u && (chosen.has(key) ? w.movedBy(key, u) : !disputed.has(key));
  };
  const elements = each("el").filter(canGoBack);
  for (let more = true; more;) {
    more = false;
    for (const key of elements) {
      const u = here(key);
      if (u?.t !== "el" || u.parent === null || placed.has(key)) continue;
      const up = `el:${u.parent}`;
      const parent = here(up);
      if (parent?.t === "el" ? childFits(u.kind, parent.kind) || !(chosen.has(up) || placed.has(up)) : !goes(up)) continue;
      const there = [w.O.get(key), w.T.get(key)].find((x): x is ElementUnit => {
        if (x?.t !== "el" || x.parent === null || x.parent === u.parent) return false;
        const p = here(`el:${x.parent}`);
        return p?.t === "el" && childFits(x.kind, p.kind);
      });
      if (!there) continue;
      placed.set(key, { ...u, kind: there.kind, parent: there.parent, v: u.kind === there.kind ? u.v : { ...u.v, tags: there.v.tags } });
      more = true;
    }
  }
  // A line that the other version has between other elements does the same.
  for (const key of each("rel")) {
    const u = here(key);
    const there = u?.t === "rel" && canGoBack(key) && needs(u).some(goes) ? [w.O.get(key), w.T.get(key)].find((x) => x?.t === "rel" && needs(x).every(here)) : undefined;
    if (u?.t === "rel" && there?.t === "rel") placed.set(key, { ...u, owner: there.owner, v: { ...u.v, sourceId: there.v.sourceId, destinationId: there.v.destinationId } });
    else follow(key);
  }
  for (const [key, u] of placed) sides.set(key, u);
  for (const key of each("view")) follow(key);
  for (const key of each("vel", "vrel", "stk", "ack", "seen", "style", "lay", "laymeta", "pin")) follow(key);

  // Decisions stop naming what goes, unless the version without it names it all the same (removing an object leaves its decisions alone).
  for (const key of each("dec")) {
    const u = here(key);
    if (u?.t !== "dec" || u.v.error !== undefined || (disputed.has(key) && !chosen.has(key))) continue;
    const affects = u.v.affects.filter((id) => !noLongerNamed(w, key, id, gone));
    if (affects.length < u.v.affects.length) sides.set(key, { ...u, v: { ...u.v, affects } });
  }
  return { sides, gone };
}

/** Whether the decision `key` stops naming the object `id`, which is among those that go. */
function noLongerNamed(w: World, key: string, id: string, gone: ReadonlySet<string>): boolean {
  const what = [`el:${id}`, `rel:${id}`].find((k) => gone.has(k));
  if (what === undefined) return false;
  const has = w.only(what);
  const there = has && w.of(otherSide(has)).get(key);
  return !(there && there.t === "dec" && w.named(there).has(id));
}

/** Work that is not in the merged units because what it is on is not. `rows`: the rows it is a reason on; none when it is only told (`notes`). */
interface Lost {
  key: string;
  rows: string[];
  reason: string;
}

/**
 * The work of the draft that is lost, and of main the work on a diagram itself (a title, attached files). A sticky note or an
 * acknowledgement that main put on what the draft removed is told and not asked about: an apply takes it away as well. So is a pin of
 * either side: it goes with its diagram. That a contract was checked for a line that is gone is no loss: nobody reads the contract
 * there any more.
 */
function lostWork(w: World, units: Units, gone: ReadonlySet<string>): Lost[] {
  const memo = new Map<string, string | null>();
  /** The nearest thing missing under `key`; null when all of it is there. */
  const missing = (key: string, u: Unit | undefined): string | null => {
    if (!u) return key;
    const known = memo.get(key);
    if (known !== undefined) return known;
    memo.set(key, null);
    let out: string | null = null;
    for (const n of needs(u)) out ??= missing(n, units.get(n));
    memo.set(key, out);
    return out;
  };
  const out: Lost[] = [];
  const work: [Side, string, Unit][] = [];
  for (const side of ["theirs", "ours"] as const) for (const [key, u] of w.of(side)) if (["stk", "ack", "vrel", "view", "pin"].includes(u.t)) work.push([side, key, u]);
  for (const [by, key, t] of work) {
    if (!isWork(t)) continue;
    const [b, o] = [w.B.get(key), w.of(otherSide(by)).get(key)];
    if (sameUnit(b, t) || sameUnit(o, t) || (b?.t === "stk" && onlyPlaced(b, t))) continue;
    let under: string | null = null;
    for (const n of w.needsOf(t)) under ??= missing(n, units.get(n));
    if (under === null || gone.has(key) || gone.has(under) || (by === "ours" && w.only(under) === null)) continue;
    const rows = w.roots(under);
    const top = w.any(rows[0]!);
    const side = w.only(rows[0]!);
    out.push({
      key,
      rows: t.t !== "pin" && (by === "theirs" || t.t === "view") ? rows : [],
      reason: `${by === "ours" ? "Main" : "The draft"} ${b ? "changed" : "added"} it, and it goes with ${top ? w.label(top) : under}${side ? `, which ${NAME_OF[otherSide(side)]} removed` : ""}.`,
    });
  }
  return out;
}

// ------------------------------------------------------------------ what a choice brings and drops

interface Effects {
  brings: string[];
  drops: string[];
  /** The units that the labels are about, for the fingerprint. */
  touched: string[];
}

/** What taking `side` for the row `key` does beside the object itself. `unit`: the version taken, when it is neither side's own. */
function effects(w: World, key: string, side: Side, unit?: Unit): Effects {
  const own = effectsOn(w, key, side, unit);
  const again = unit ? null : regained(w, key, side);
  return again ? together(own, again) : own;
}

const together = (a: Effects, b: Effects): Effects => ({ brings: [...a.brings, ...b.brings], drops: [...a.drops, ...b.drops], touched: [...a.touched, ...b.touched] });

function effectsOn(w: World, key: string, side: Side, unit: Unit | undefined): Effects {
  const has = w.only(key);
  if (has) return withIt(w, has, key.startsWith("el:") ? w.tree(has, key) : [key], key, side === has);
  const out: Effects = { brings: [], drops: [], touched: [] };
  const plain = w.plain().units;
  const add = (x: Unit | undefined): void => {
    for (const n of x ? needs(x) : []) {
      if (plain.has(n) || out.touched.includes(n) || w.only(n) === null) continue;
      out.touched.push(n);
      out.brings.push(w.label(w.any(n)!));
      add(w.any(n));
    }
  };
  add(unit ?? w.of(side).get(key));
  const other = otherSide(side);
  const misfits = unit ? [] : w.misfits(key, side);
  if (misfits.length) {
    const { drops, touched } = withIt(w, other, misfits, null, false);
    out.drops.push(...drops);
    out.touched.push(...touched);
  }
  const mine = w.of(side).get(key);
  for (const k of unit ? [] : (w.hanging(other).children.get(key) ?? [])) {
    const u = w.of(other).get(k);
    const back = mine?.t === "el" && u?.t === "el" && w.of(side).has(k) && !childFits(u.kind, mine.kind) ? goesBack(w, other, k) : null;
    if (back === null) continue;
    out.drops.push(back);
    out.touched.push(k);
  }
  return out;
}

/** Where the object `key` goes back to when its place on the side `has` goes, in words; null when that is no change. */
function goesBack(w: World, has: Side, key: string): string | null {
  const L = w.of(otherSide(has));
  const now = w.plain().units.get(key);
  const back = needs(L.get(key)!);
  const at = (u: Unit): boolean => canon(needs(u)) === canon(back);
  const u = w.of(has).get(key)!;
  if (at(u) || (w.disputed().has(key) ? !w.movedBy(key, u) : now && at(now))) return null;
  const names = back.map((n) => L.get(n)).flatMap((x) => (x ? [w.label(x)] : []));
  const there = key.startsWith("rel:") ? (names.length === 2 ? `between ${names.join(" and ")}` : "") : (names[0] ?? "");
  return `${w.label(u)} goes back to ${there || "where it was"}`;
}

/** What comes back (`taken`) or goes with the units `inside`, which only the side `has` has. `self`: the one that is the row itself. */
function withIt(w: World, has: Side, inside: readonly string[], self: string | null, taken: boolean): Effects {
  const brings: string[] = [];
  const drops: string[] = [];
  const touched: string[] = [];
  const H = w.of(has);
  const L = w.of(otherSide(has));
  /** What that side changed comes first: that is the work a person would miss. */
  const list = (keys: readonly string[], say: (k: string) => string): void => {
    const mine = (k: string): boolean => w.changedBy(has, k);
    for (const k of [...keys.filter(mine), ...keys.filter((k) => !mine(k))]) {
      touched.push(k);
      (taken ? brings : drops).push(say(k));
    }
  };

  const { lines, on } = w.hanging(has);
  const all = new Set(inside);
  const objects = inside.filter((k) => k !== self);
  const added = (k: string): boolean => {
    if (all.has(k) || L.has(k)) return false;
    all.add(k);
    return true;
  };
  for (const el of inside) for (const r of lines.get(el) ?? []) if (added(r)) objects.push(r);
  const rest: string[] = [];
  const queue = [...all];
  for (let i = 0; i < queue.length; i++) {
    for (const k of on.get(queue[i]!) ?? []) {
      if (!added(k)) continue;
      queue.push(k);
      if (isWork(H.get(k)!)) rest.push(k);
    }
  }
  const say = (k: string): string => {
    const u = H.get(k)!;
    const label = w.label(u);
    if (!taken || u.t !== "rel") return label;
    const far = needs(u).filter((n) => !all.has(n) && !L.has(n));
    return far.length ? `${label} (only when ${far.map((n) => w.label(H.get(n) ?? u)).join(" and ")} comes back too)` : label;
  };
  // A pin is the least of what goes: it stands last, so that a long list that is cut names the rest first.
  const isPin = (k: string): boolean => H.get(k)?.t === "pin";
  const pins = rest.filter(isPin);
  list([...objects, ...rest.filter((k) => !isPin(k))], say);
  if (taken) return together(together({ brings, drops, touched }, undoneWith(w, has, all)), { brings: pins.map(say), drops: [], touched: pins });

  // Taking the side without it: what was moved into it or connected to it, the steps over its lines, the stages that link to it, and the decisions that name what goes.
  const elsewhere = new Set(inside.flatMap((el) => [...(w.hanging(has).children.get(el) ?? []), ...(lines.get(el) ?? [])]).filter((k) => L.has(k)));
  for (const k of elsewhere) {
    const back = goesBack(w, has, k);
    if (back !== null) list([k], () => back);
  }
  for (const el of all) {
    for (const k of w.hanging(has).linked.get(el) ?? []) {
      const u = H.get(k);
      if (u?.t === "rel" && !all.has(k)) for (const l of linksOf(u)) if (`el:${l.to}` === el) list([k], () => linkWords(w, u, l));
    }
  }
  const { steps, affecting, order } = w.hanging(has);
  const flows = new Map<string, number>();
  const decisions = new Map<string, string[]>();
  for (const k of all) {
    for (const [flow, n] of steps.get(k) ?? []) flows.set(flow, (flows.get(flow) ?? 0) + n);
    if (isObject(k)) for (const d of affecting.get(idOf(k)) ?? []) push(decisions, d, idOf(k));
  }
  for (const k of sorted([...flows.keys(), ...decisions.keys()], order)) {
    const n = flows.get(k);
    // Of a flow that the other side removed whole, only the work of this side is told.
    if (n !== undefined && (L.has(k) || w.changedBy(has, k))) list([k], () => stepWords(w, H.get(k)!, n));
    const names = (decisions.get(k) ?? []).filter((id) => noLongerNamed(w, k, id, all));
    if (names.length) list([k], () => `${w.label(H.get(k)!)} no longer names ${names.map((id) => nameIn(w, H, id)).join(", ")}`);
  }
  list(pins, say);
  return { brings, drops, touched };
}

const sorted = (keys: readonly string[], order: ReadonlyMap<string, number>): string[] => [...keys].sort((a, b) => order.get(a)! - order.get(b)!);

const stepWords = (w: World, flow: Unit, n: number): string => `${n === 1 ? "A step" : `${n} steps`} of ${w.label(flow)}`;
const linkWords = (w: World, rel: Unit, { stage, to }: { stage: string; to: string }): string => `The link of stage "${stage}" of ${w.label(rel)} to ${w.name(to)}`;

/**
 * When what `side` lost with a removal is on its version `u` again. `own`: the other side's version, which brings the rest back, and
 * `there`: whether it has it. Null when it has not, and nobody is asked about `u`: what that side took out itself stays out.
 */
function comesBackOn(w: World, side: Side, key: string, u: Unit, own: Unit | undefined, there: boolean): string | null {
  if (!own) return ` (only when ${w.label(u)} stays)`;
  if (there) return "";
  return w.disputed().has(key) ? ` (only when you choose ${NAME_OF[side]}'s version of ${w.label(u)})` : null;
}

/**
 * What the side without the objects `all`, which come back, changed elsewhere by removing them: the steps over their lines and the links
 * of connector stages to them. It comes back with them, or stays removed where that side also changed the flow or the stages itself.
 */
function undoneWith(w: World, has: Side, all: ReadonlySet<string>): Effects {
  const out: Effects = { brings: [], drops: [], touched: [] };
  const lacks = otherSide(has);
  const [H, L, base] = [w.of(has), w.of(lacks), w.hanging("base")];
  const flows = new Map<string, string[]>();
  for (const line of all) for (const k of base.steps.get(line)?.keys() ?? []) push(flows, k, line);
  // A line whose other end stays removed does not come back yet: nothing is promised of it.
  const sure = (line: string): boolean => needs(H.get(line)!).every((n) => all.has(n) || L.has(n));
  for (const k of sorted([...flows.keys()], base.order)) {
    const u = L.get(k);
    if (u?.t !== "view") continue;
    out.touched.push(k);
    const own = H.get(k);
    const whole = w.named(w.unremoved(lacks).get(k));
    const over = (lines: readonly string[]): number => lines.reduce((n, line) => n + base.steps.get(line)!.get(k)!, 0);
    for (const there of [true, false]) {
      const when = comesBackOn(w, lacks, k, u, own, there);
      const those = when === null ? [] : flows.get(k)!.filter((line) => (!own || w.named(own).has(idOf(line))) === there);
      const n = over(those);
      if (!n) continue;
      if (those.some((line) => whole.has(idOf(line)))) {
        const again = over(those.filter(sure));
        if (again) out.brings.push(stepWords(w, u, again) + when);
      } else if (there) out.drops.push(`${stepWords(w, u, n)} ${n === 1 ? "stays" : "stay"} removed${own && w.disputed().has(k) ? `, unless you choose ${NAME_OF[has]}'s version of the flow` : ""}`);
    }
  }
  for (const el of all) {
    for (const k of base.linked.get(el) ?? []) {
      const [b, u] = [w.B.get(k), L.get(k)];
      if (b?.t !== "rel" || u?.t !== "rel") continue;
      out.touched.push(k);
      const [own, whole] = [H.get(k), w.unremoved(lacks).get(k)];
      const there = own?.t === "rel" && linksOf(own).some((l) => `el:${l.to}` === el);
      const when = comesBackOn(w, lacks, k, u, own, there);
      const back = whole?.t === "rel" && linksOf(whole).some((l) => `el:${l.to}` === el);
      if (when === null || (!back && own && !there)) continue;
      for (const l of linksOf(b)) if (`el:${l.to}` === el) (back ? out.brings : out.drops).push(`${linkWords(w, u, l)}${back ? when : " stays removed"}`);
    }
  }
  return out;
}

/** The tags or ratings that elements have again when `side`'s version of a tag group or of the list of characteristics is taken: the other side took them off with the group, the value or the entry. */
function regained(w: World, key: string, side: Side): Effects | null {
  if (!key.startsWith("tg:") && key !== CHARACTERISTICS) return null;
  const lacks = otherSide(side);
  const [mine, theirs] = [new Set(namesIn(w.of(side).get(key))), new Set(namesIn(w.of(lacks).get(key)))];
  const names = new Set(namesIn(w.B.get(key)).filter((n) => mine.has(n) && !theirs.has(n)));
  if (!names.size) return null;
  const group = key === CHARACTERISTICS ? null : idOf(key);
  const on = (u: Unit | undefined): string[] => {
    if (u?.t !== "el") return [];
    if (group === null) return getJson<unknown>(u.v, CHARS_KEY).flatMap((r) => (isRatingRow(r) ? [r.name] : []));
    const value = isObj(u.v.properties) ? u.v.properties[TAG_PREFIX + group] : undefined;
    return typeof value === "string" ? [value] : [];
  };
  const out: Effects = { brings: [], drops: [], touched: [] };
  for (const [k, b] of w.B) {
    const u = b.t === "el" ? w.of(lacks).get(k) : undefined;
    if (!u) continue;
    const own = w.of(side).get(k);
    const [has, still] = [new Set(on(u)), new Set(on(own ?? b))];
    const gone = on(b).filter((n) => names.has(n) && !has.has(n));
    if (!gone.length) continue;
    out.touched.push(k);
    const whole = new Set(on(w.unremoved(lacks).get(k)));
    for (const n of gone) {
      const what = group === null ? `The rating of "${n}" on ${w.label(u)}` : `The tag "${n}" on ${w.label(u)}`;
      const when = comesBackOn(w, lacks, k, u, own, still.has(n));
      if (whole.has(n)) out.brings.push(...(when === null ? [] : [what + when]));
      else if (still.has(n)) out.drops.push(`${what} stays removed`);
    }
  }
  return out;
}

const nameIn = (w: World, units: Units, id: string): string => {
  const u = units.get(`el:${id}`) ?? units.get(`rel:${id}`);
  return u ? w.label(u) : `"${id}"`;
};

const option = (take: RebaseSide, { brings, drops }: Pick<Effects, "brings" | "drops">, newId?: string): RebaseOption => ({
  take,
  brings: brings.slice(0, LIST_SHOWN),
  bringsMore: Math.max(0, brings.length - LIST_SHOWN),
  drops: drops.slice(0, LIST_SHOWN),
  dropsMore: Math.max(0, drops.length - LIST_SHOWN),
  ...(newId === undefined ? {} : { newId }),
});

// ------------------------------------------------------------------ two objects under one ID

/** The objects that main and the draft both added under one ID, differently, and what keeping both means. */
class Twins {
  /** The new ID, or for a decision the new number, that the draft's object would get, by row. */
  readonly newId = new Map<string, string>();
  private readonly taken = new Set<string>();
  private fixed: Set<string> | null = null;
  /** Where main has an element of which name, and a line of which description between what. */
  private readonly places = new Set<string>();

  constructor(
    private readonly w: World,
    private readonly draft: Version,
    numbers: Iterable<string>,
    main: Version,
  ) {
    // Those that are the same on both sides too: inside an object that is kept twice they are two different ones.
    const both = [...w.T.keys()].filter((k) => !w.B.has(k) && w.O.has(k)).sort();
    for (const units of [w.B, w.O, w.T]) for (const k of units.keys()) if (isObject(k)) this.taken.add(idOf(k));
    for (const u of w.O.values()) if (u.t === "el" || u.t === "rel") this.places.add(placeOf(u, (id) => id));
    // Worked out for all of them at once, chosen or not, so the ID shown is the ID given.
    for (const k of both.filter((x) => x.startsWith("el:"))) this.give(k, slugify(String((w.T.get(k) as ElementUnit).v.name)));
    for (const k of both.filter((x) => x.startsWith("rel:"))) {
      const u = w.T.get(k);
      if (u?.t === "rel") this.give(k, hasAutoId(relOf(u)) ? `${String(u.v.sourceId)}--${String(u.v.destinationId)}` : idOf(k));
    }
    let n = Math.max(0, ...[...main.decisions.map((d) => d.id), ...draft.decisions.map((d) => d.id), ...numbers].map((x) => Number(x) || 0));
    for (const k of both) if (k.startsWith("dec:") && !sameUnit(w.O.get(k), w.T.get(k))) this.newId.set(k, String(++n).padStart(4, "0"));
  }

  private give(key: string, wanted: string): void {
    const id = unique(wanted, this.taken);
    this.taken.add(id);
    this.newId.set(key, id);
  }

  /** The lines of the draft whose ID is made from an end that gets a new ID, so theirs changes with it. */
  private following(elements: ReadonlySet<string>): Extract<Unit, { t: "rel" }>[] {
    const lines = this.w.hanging("theirs").lines;
    const keys = new Set([...elements].flatMap((k) => lines.get(k) ?? []));
    return [...keys].sort().flatMap((k) => {
      const u = this.w.T.get(k);
      return u?.t === "rel" && hasAutoId(relOf(u)) ? [u] : [];
    });
  }

  /** Every ID that changes when both are kept for `keys`, old to new. The same whatever the order of the choices. */
  ids(keys: Iterable<string>): Map<string, string> {
    const chosen = [...keys].filter(isObject).sort();
    const elements = new Set(chosen.filter((k) => k.startsWith("el:")));
    const ids = new Map([...elements].map((k) => [idOf(k), this.newId.get(k)!]));
    followEnds(this.following(elements).map(relOf), ids, new Set(this.taken));
    for (const k of chosen) if (!elements.has(k) && !ids.has(idOf(k))) ids.set(idOf(k), this.newId.get(k)!);
    return ids;
  }

  /** Whether both can be kept for `key`, where `ids` are the IDs that change with those kept already (`ids()`): nothing dp does not know names the old ID, and no model rule is broken. */
  offered(key: string, ids: ReadonlyMap<string, string>): boolean {
    if (!this.newId.has(key)) return false;
    if (key.startsWith("dec:")) return true;
    const fixed = (this.fixed ??= fixedIds(this.draft.workspace, this.draft.sidecar));
    if (fixed.has(idOf(key))) return false;
    if (key.startsWith("el:") && this.following(new Set([key])).some((u) => fixed.has(String(u.v.id)))) return false;
    const t = this.w.T.get(key);
    // What a new ID of its own changes is not where it is: only that of its parent or its ends can.
    return (t?.t === "el" || t?.t === "rel") && !this.places.has(placeOf(t, (id) => ids.get(id) ?? id));
  }
}

/** What two elements in one parent, or two lines between the same elements, may not have in common. */
const placeOf = (u: Extract<Unit, { t: "el" | "rel" }>, now: (id: string) => string): string =>
  JSON.stringify(u.t === "el" ? [u.parent === null ? null : now(u.parent), u.v.name] : [now(String(u.v.sourceId)), now(String(u.v.destinationId)), String(u.v.description ?? "")]);

const relOf = (u: Extract<Unit, { t: "rel" }>) => ({ id: String(u.v.id), sourceId: String(u.v.sourceId), destinationId: String(u.v.destinationId) });

/** The draft with the IDs in `ids` changed. Only decisions the draft wrote or changed can mean the draft's object: one it left alone means main's. Null when an old ID is still named by something dp does not know. */
function withNewIds(draft: Version, base: Version, ids: ReadonlyMap<string, string>): Version | null {
  if (!ids.size) return draft;
  const workspace = structuredClone(draft.workspace);
  const sidecar = structuredClone(draft.sidecar);
  if (!rewriteIds(workspace, sidecar, ids)) return null;
  const before = new Map(base.decisions.map((d) => [d.file, canon(d)]));
  const decisions = draft.decisions.map((d) =>
    d.error !== undefined || before.get(d.file) === canon(d) || !d.affects.some((a) => ids.has(a)) ? d : { ...d, affects: d.affects.map((a) => ids.get(a) ?? a) },
  );
  return { workspace, sidecar, decisions };
}

// ------------------------------------------------------------------ the plan

/** A version and its units. */
type Read = { version: Version; units: Units };
const read = (version: Version): Read => ({ version, units: flatten(version.workspace, version.sidecar, version.decisions) });

/** The three versions, with what dp fills in by itself made comparable. */
function worldOf(base: Read, main: Read, draft: Read): World {
  const [B, O, T] = [new Map(base.units), new Map(main.units), new Map(draft.units)];
  // The list of characteristics is not in the file while it is dp's own: a version without it has that list, not none.
  if ([B, O, T].some((units) => units.has(CHARACTERISTICS))) {
    const fill = (units: Units, { version }: Read): void => {
      if (!units.has(CHARACTERISTICS)) units.set(CHARACTERISTICS, { t: "sc", k: "characteristics", v: structuredClone(version.sidecar.characteristics) });
    };
    fill(B, base);
    fill(O, main);
    fill(T, draft);
  }
  // A diagram first drawn on both sides can differ in what dp gave it, its number and its title, which is nobody's work.
  for (const [key, t] of T) {
    const o = O.get(key);
    const ref = parseKey(idOf(key));
    if (t.t !== "view" || t.mode !== "diagram" || o?.t !== "view" || !ref || B.has(key)) continue;
    const ofPeople = ({ v }: typeof t): string => canon({ ...v, order: 0, ...(String(v.description).endsWith(titleFor(ref, "")) ? { description: "" } : {}) });
    if (ofPeople(o) === ofPeople(t)) T.set(key, o);
  }
  return new World(B, O, T, base.version);
}

/** The merge with a set of choices, and what still stands in its way. */
interface Attempt {
  world: World;
  units: Units;
  /** What goes because of the choices. */
  gone: ReadonlySet<string>;
  /** What goes and is asked about in no row, a sentence each. */
  told: string[];
  /** IDs of the draft's objects that change, and the new numbers of its decisions by file, through "both". */
  ids: ReadonlyMap<string, string>;
  numbers: ReadonlyMap<string, string>;
  /** Rows nobody has chosen on, with their reasons. */
  open: Map<string, string[]>;
  /** Choices that do not hold together with the others, and why. */
  clash: Map<string, string>;
}

/** A row, and the versions it was found in: its options and its fingerprint are worked out from them. */
interface Found {
  world: World;
  reasons: string[];
  /** What can be chosen, none when there is nothing to choose. "both" of two objects under one ID is not among them: it depends on the other choices. */
  options: RebaseOption[];
  of: string;
}

const STALE = "Main, the draft or another choice changed since you chose. Look at it again.";
const NOT_BOTH = "Both cannot be kept here. Choose one of them.";
const SETTLED = "This is settled: you keep both of something it belongs to, so each has its own.";
const ADVICE_RULE = "Change it in the draft, then update again.";
const ADVICE_LOOSE = "It names something that neither main nor the draft has. Take that out in the draft, then update again.";

/** The rows and, once nothing is open, the draft as it would be, for a set of choices. Throws a ModelError for a choice about something that neither side changed. */
export function planRebase(input: RebaseInput, choices: readonly RebaseChoice[]): RebaseResult {
  const { base, main } = input;
  // A file that dp did not write can have an ID twice. Units are kept by their ID, so one of the two would be left out, and an element
  // that holds one with its own ID would be inside itself: refused (ModelError) before anything is worked out.
  for (const v of [base, main, input.draft]) buildIndex(v.workspace);
  // Decisions the draft added under a number main has used since get new numbers first, as in an apply.
  const plan = planRenumbering(base.decisions, main.decisions, input.draft.decisions, input.numbers);
  const draft: Version = { ...input.draft, decisions: plan.decisions };
  const [atBase, atMain] = [read(base), read(main)];
  const first = worldOf(atBase, atMain, read(draft));
  const twins = input.imported ? null : new Twins(first, draft, input.numbers, main);
  const isTwin = (key: string): boolean => !!twins?.newId.has(key);

  const wanted = new Map<string, RebaseChoice>();
  for (const c of choices) {
    if (wanted.has(c.key)) throw new ModelError(`There is more than one choice for "${c.key}".`);
    wanted.set(c.key, c);
  }
  /**
   * The choices in use, and those that cannot be used, with the reason. A row whose choice is refused is asked again, also where another
   * choice settles it by now: what the person chose, with all that it brings, would otherwise be dropped without a word. Only a choice
   * that is `SETTLED` is not: there is nothing the person could choose in its place.
   */
  const inUse = new Map<string, RebaseSide>();
  const refused = new Map<string, string>();
  const refuse = (key: string, why: string): void => {
    inUse.delete(key);
    refused.set(key, why);
  };
  const askAgain = (key: string): boolean => refused.has(key) && refused.get(key) !== SETTLED;
  /** Choices on rows where nothing can be chosen (any more). */
  const idle = new Set<string>();

  /** The rows of two objects under one ID that are both kept, and every ID that changes with that. */
  const keptTwice = (): { twinKeys: string[]; ids: Map<string, string> } => {
    const twinKeys = [...inUse].filter(([k, take]) => take === "both" && isTwin(k)).map(([k]) => k);
    return { twinKeys, ids: twins?.ids(twinKeys) ?? new Map<string, string>() };
  };

  /** The merge with the choices in use; null when one of them had to be refused, so that it is made again without it. */
  const attempt = (): Attempt | null => {
    const { twinKeys, ids } = keptTwice();
    const cannot = twinKeys.filter((k) => !twins?.offered(k, ids));
    for (const k of cannot) refuse(k, NOT_BOTH);
    if (cannot.length) return null;
    const numbers = new Map(twinKeys.filter((k) => k.startsWith("dec:")).map((k) => [idOf(k), twins!.newId.get(k)!]));
    let world = first;
    if (twinKeys.length) {
      const { decisions } = planRenumbering(base.decisions, main.decisions, input.draft.decisions, input.numbers, numbers);
      const renamed = withNewIds({ ...draft, decisions }, base, ids);
      if (!renamed) for (const k of twinKeys) refuse(k, NOT_BOTH);
      if (!renamed) return null;
      world = worldOf(atBase, atMain, read(renamed));
    }

    const chosen = new Map<string, Side | Unit>();
    const twice = new Set(twinKeys);
    /** What has another key in the draft now, with the object it belongs to: main's and the draft's are two different things. */
    const apart = (key: string): boolean => (isObject(key) ? ids.has(idOf(key)) : first.T.has(key) && !world.T.has(key));
    let whole = true;
    for (const [key, take] of inUse) {
      if (twice.has(key)) continue;
      const unit = take === "both" ? oneOf(world, key) : SIDE_OF[take];
      if (unit && !apart(key)) chosen.set(key, unit);
      else {
        refuse(key, apart(key) ? SETTLED : NOT_BOTH);
        whole = false;
      }
    }
    if (!whole) return null;
    const result = mergeWith(world, chosen, ids, numbers);
    for (const key of twinKeys.filter(isObject)) {
      const [mine, theirs] = [key, `${key.slice(0, key.indexOf(":") + 1)}${ids.get(idOf(key))}`].map((k) => result.units.has(k));
      if (!mine || !theirs) result.clash.set(key, `${mine ? "The draft's" : "Main's"} one ${key.startsWith("el:") ? "is inside" : "connects to"} something that goes, so both cannot be kept.`);
    }
    return result;
  };

  const rows = new Map<string, Found>();
  const record = ({ world, open }: Attempt): void => {
    for (const [key, reasons] of open) {
      if (rows.has(key)) continue;
      const [ours, theirs] = [effects(world, key, "ours"), effects(world, key, "theirs")];
      const options: RebaseOption[] = [];
      if (canChoose(world, key)) {
        const one = oneOf(world, key);
        options.push(option("draft", theirs), option("main", ours), ...(one ? [option("both", effects(world, key, "ours", one))] : []));
      }
      const shown = JSON.stringify([options, twins?.newId.get(key) ?? null]);
      rows.set(key, { world, reasons, options, of: fingerprint(world, key, [...ours.touched, ...theirs.touched], shown) });
    }
  };
  let now = mergeWith(first, new Map(), new Map(), new Map());
  record(now);
  const atFirst = [...rows.keys()];
  // A row can appear only because of a choice, so a choice on such a row is taken up once those before it are.
  for (;;) {
    let more = false;
    for (const [key, c] of wanted) {
      const row = rows.get(key);
      if (!row || inUse.has(key) || refused.has(key) || idle.has(key)) continue;
      more = true;
      if (!row.options.length) idle.add(key);
      else if (c.of !== row.of) refuse(key, STALE);
      else inUse.set(key, c.take);
    }
    if (!more) break;
    let next: Attempt | null = null;
    while (!next) next = attempt();
    now = next;
    record(now);
  }
  // What a choice called for can go when that choice changes, and the choices made there with it: that is said, not refused.
  const unused = [...wanted.keys()].filter((k) => !rows.has(k) || idle.has(k)).sort();
  const unknown = unused.find((k) => !rows.has(k) && [first.O, first.T].every((side) => sameUnit(first.B.get(k), side.get(k))) && (first.B.has(k) || !twins?.newId.size)); // it may be a new ID of "both"
  if (unknown !== undefined) throw new ModelError(`There is nothing to choose for "${unknown}": neither main nor the draft changed it.`);

  const drift = { main: diffModels(base, main, "base"), draft: diffModels(base, draft, "base") };
  const changed = { main: byUnit(drift.main, first.B, first.O), draft: byUnit(drift.draft, first.B, first.T) };
  /** The fields that main's and the draft's version of a unit differ in: worked out only when both sides added something. */
  let between: Map<string, ObjectChange> | null = null;
  const sideOf = (key: string, side: "main" | "draft"): ObjectChange | null => {
    const own = changed[side].get(key) ?? null;
    if (changed.main.get(key)?.change !== "added" || changed.draft.get(key)?.change !== "added") return own;
    between ??= byUnit(diffModels(main, draft, "base"), first.O, first.T);
    const fields = between.get(key)?.fields.map((f) => ({ ...f, before: null, after: side === "main" ? f.before : f.after }));
    return own && fields ? { ...own, fields } : own;
  };
  const { ids: newIds } = keptTwice();
  const keys = new Set([...atFirst, ...now.open.keys(), ...now.clash.keys(), ...[...wanted.keys()].filter((k) => rows.has(k) && !idle.has(k))]);
  const shown = inOrder(keys, [first.O, first.T, first.B, now.world.T]).map((key): RebaseRow => {
    const { world, reasons, of } = rows.get(key)!;
    // What could be put together when the row was found cannot always be with the other choices, which can give an object a new ID.
    const options = rows.get(key)!.options.filter((o) => o.take !== "both" || world === now.world || oneOf(now.world, key) !== null);
    if (options.length && !options.some((o) => o.take === "both") && refused.get(key) !== NOT_BOTH && twins?.offered(key, newIds)) {
      options.push(option("both", { brings: [], drops: [] }, twins.newId.get(key)));
    }
    const clash = now.clash.get(key);
    const problem = clash === undefined ? refused.get(key) : `This does not go together with another choice. ${clash}`;
    return {
      key,
      label: world.label(world.any(key)!),
      reasons,
      main: sideOf(key, "main"),
      draft: sideOf(key, "draft"),
      options,
      of,
      taken: clash === undefined ? (inUse.get(key) ?? null) : null,
      open: clash !== undefined || now.open.has(key) || askAgain(key),
      ...(problem === undefined ? {} : { problem }),
      ...(options.length ? {} : { advice: ADVICE_LOOSE }),
    };
  });

  let merged: Version | null = null;
  let notes: string[] = [];
  if (!shown.some((r) => r.open)) {
    const built = build(now, input.problems);
    if ("problems" in built) shown.push(...atMost(built.problems, RULES_SHOWN).map(ruleRow));
    else {
      merged = built.model;
      notes = [...now.told, ...built.told, ...oneOfTwo(now), ...namesGone(now)];
    }
  }
  const { summary } = drift.main;
  const numbered = draft.decisions.flatMap((d) => (now.numbers.has(d.file) ? [{ from: d.id, to: now.numbers.get(d.file)!, title: d.title }] : []));
  const preview: RebasePreview = {
    behind: summary.added + summary.changed + summary.removed,
    mainChanged: changedKeys(atBase.units, atMain.units).size > 0,
    rows: shown,
    open: shown.filter((r) => r.open).length,
    changes: merged && diffModels(main, merged, "main"),
    notes: atMost(notes, NOTES_SHOWN),
    renumbered: [...plan.renumbered, ...numbered] satisfies DecisionRenumber[],
    unused,
    renamed: [...now.ids].map(([from, to]): RebaseRename => ({ from, to, label: nameIn(first, first.T, from) })),
  };
  return { preview, merged };
}

const atMost = (sentences: string[], n: number): string[] => (sentences.length > n ? [...sentences.slice(0, n), `And ${sentences.length - n} more like these.`] : sentences);

/** The changes of both sides to one unit, in one; null when that would be a guess. */
const oneOf = (w: World, key: string): Unit | null => keepBoth(w.B.get(key), w.O.get(key), w.T.get(key));

/** Whether main and the draft differ about the unit at all. Where they do not, it is in conflict because both name something that is nowhere. */
const canChoose = (w: World, key: string): boolean => !sameUnit(w.O.get(key), w.T.get(key));

/** The merge of the versions in `world` with the choices. What a choice brings back is not only itself: what its removal changed elsewhere is undone as well, so the merge is made once more from the versions without that. */
function mergeWith(world: World, chosen: Chosen, ids: ReadonlyMap<string, string>, numbers: ReadonlyMap<string, string>): Attempt {
  const once = mergeOnce(world, chosen, ids, numbers);
  const kept = chosen.size || ids.size ? world.withKept(once.units) : null;
  if (!kept) return once;
  const again = new Map([...chosen].map(([key, side]) => [key, typeof side === "string" ? side : (keepBoth(kept.B.get(key), kept.O.get(key), kept.T.get(key)) ?? side)]));
  return { ...mergeOnce(kept, again, ids, numbers), world };
}

function mergeOnce(world: World, chosen: Chosen, ids: ReadonlyMap<string, string>, numbers: ReadonlyMap<string, string>): Attempt {
  const { sides, gone } = settle(world, chosen);
  const { units, conflicts } = merge3(world.B, world.O, world.T, DRAFT_ON_MAIN, sides);
  const open = new Map<string, string[]>();
  const clash = new Map<string, string>();
  const said = new Set<string>();
  const say = (key: string, rows: readonly string[], reason: string): void => {
    const text = (row: string): string => (row === key ? reason : `${world.label(world.any(key)!)}: ${reason}`);
    const undecided = rows.filter((r) => !chosen.has(r));
    for (const row of undecided) {
      const sentence = text(row);
      if (said.has(`${row}\n${sentence}`)) continue;
      said.add(`${row}\n${sentence}`);
      push(open, row, sentence);
    }
    if (undecided.length) return;
    // All it depends on is chosen, and it still does not fit: one of the choices cannot hold.
    const row = chosen.has(key) ? key : rows[0]!;
    if (!clash.has(row)) clash.set(row, text(row));
  };
  for (const c of [...conflicts, ...looseSteps(world, units, chosen)]) {
    // A step over a line that a choice takes away goes with it (`syncFlows`): that is decided.
    const missing = c.key.startsWith("view:") ? c.missing.filter((m) => !gone.has(m)) : c.missing;
    if (missing.length || !c.missing.length) say(c.key, world.rowsOf({ ...c, missing }), c.reason);
  }
  const told: string[] = [];
  for (const l of lostWork(world, units, gone)) {
    if (l.rows.length) say(l.key, l.rows, l.reason);
    else told.push(`${world.label(world.any(l.key)!)}: ${l.reason}`);
  }
  // This also stops two elements inside each other, which three good versions can give (main makes the system A a container of B, the
  // draft makes B one of A): in a circle, not every element can be of the kind that the next one holds.
  for (const [key, u] of units) {
    const up = u.t === "el" && u.parent !== null ? `el:${u.parent}` : null;
    const parent = up === null ? undefined : units.get(up);
    if (u.t !== "el" || up === null || parent?.t !== "el" || childFits(u.kind, parent.kind)) continue;
    const ours = world.O.get(up);
    say(
      key,
      [up],
      `It is inside "${String(parent.v.name)}", which ${NAME_OF[ours?.t === "el" && ours.kind === parent.kind ? "ours" : "theirs"]} made a ${parent.kind === "softwareSystem" ? "software system" : parent.kind}.`,
    );
  }
  for (const [key, side] of chosen) {
    const there = typeof side !== "string" || world.of(side).has(key);
    if (units.has(key) !== there && !clash.has(key)) clash.set(key, there ? "What it belongs to goes." : "Something that stays needs it.");
  }
  return { world, units, gone, told, ids, numbers, open, clash };
}

/** A flow that somebody took: its steps over lines that are not there. `merge3` says so only of a flow that differs from the base. */
function looseSteps(w: World, units: Units, chosen: Chosen): KeyedConflict[] {
  return [...chosen.keys()].flatMap((key) => {
    const u = units.get(key);
    if (u?.t !== "view" || u.mode !== "flow" || !sameUnit(w.B.get(key), u)) return [];
    const missing = [...new Set(stepsOf(u).map((id) => `rel:${id}`))].filter((k) => !units.has(k));
    return missing.length ? [{ key, missing, label: unitLabel(u), reason: `A step uses a relationship that ${NAME_OF[otherSide(w.only(missing[0]!) ?? "theirs")]} removed.` }] : [];
  });
}

/** What the fingerprint of a row covers: the object, everything its choices bring or take away, and what the options say (`shown`), which names other objects too. */
function fingerprint(w: World, key: string, touched: readonly string[], shown: string): string {
  const units = [...new Set([key, ...touched])].sort().map((k) => w.print(k));
  return sha1([...units, shown].join("\n"));
}

/** The change of each unit in a comparison of `before` with `after`. */
function byUnit(cs: ChangeSet, before: Units, after: Units): Map<string, ObjectChange> {
  const out = new Map<string, ObjectChange>();
  for (const c of cs.elements) out.set(`el:${c.id}`, c);
  for (const c of cs.relationships) out.set(`rel:${c.id}`, c);
  for (const c of cs.flows) out.set(`view:${c.id}`, c);
  for (const c of [...cs.settings, ...cs.marks]) out.set(c.id, c); // its ID is the unit key
  for (const c of cs.stickies) out.set(`stk:${c.homeKey ?? ""}:${c.id}`, c);
  // A decision is reported by its number and an acknowledgement by its finding; their units are kept by file and by holder.
  const [decisions, acks] = [cs.decisions, cs.acks].map((list) => new Map(list.map((c) => [c.type === "decision" ? c.name : c.id, c])));
  for (const units of [before, after]) {
    for (const [key, u] of units) {
      const c = u.t === "dec" ? decisions!.get(`${u.v.id} ${u.v.title}`) : u.t === "ack" ? acks!.get(u.v.finding) : undefined;
      if (c) out.set(key, c);
    }
  }
  return out;
}

/** Keys in the order of the first version that has each. */
function inOrder(keys: ReadonlySet<string>, versions: readonly Units[]): string[] {
  const out = new Set<string>();
  for (const units of versions) for (const k of units.keys()) if (keys.has(k)) out.add(k);
  return [...out];
}

const ruleRow = (reason: string): RebaseRow => ({ key: "", label: "Model rule", reasons: [reason], main: null, draft: null, options: [], of: "", taken: null, open: true, advice: ADVICE_RULE });

/** One finding acknowledged on both sides, each with a reason of its own: main's stands, as in an apply. */
function oneOfTwo({ world: w, units }: Attempt): string[] {
  const out: string[] = [];
  for (const [key, t] of w.T) {
    const o = t.t === "ack" ? w.O.get(key) : undefined;
    if (t.t !== "ack" || o?.t !== "ack" || !units.has(key) || t.v.reason === o.v.reason || [o, t].some((u) => sameUnit(w.B.get(key), u))) continue;
    out.push(`${w.label(t)}: main and the draft both have one, and main's stays.`);
  }
  return out;
}

/** Decisions that the draft wrote or changed and that name something main removed: they keep the name, as after any delete. */
function namesGone({ world: w, units }: Attempt): string[] {
  const there = (all: Units, id: string): boolean => all.has(`el:${id}`) || all.has(`rel:${id}`);
  return [...units].flatMap(([key, u]) => {
    if (u.t !== "dec" || u.v.error !== undefined || sameUnit(w.O.get(key), u)) return [];
    const gone = u.v.affects.filter((id) => !there(units, id) && !there(w.O, id) && there(w.T, id));
    return gone.length ? [`${w.label(u)} still names ${gone.map((id) => w.name(id)).join(", ")}, which main removed.`] : [];
  });
}

/** The merged units as a model, or the rules it breaks that neither main nor the draft broke already. `told`: what went on the way without being asked about, a sentence each. */
function build({ units, world, gone }: Attempt, problems: RebaseInput["problems"]): { model: Version; told: string[] } | { problems: string[] } {
  for (const u of units.values()) {
    const parent = u.t === "el" && u.parent !== null ? units.get(`el:${u.parent}`) : undefined;
    if (u.t === "el" && parent?.t === "el" && !childFits(u.kind, parent.kind)) return { problems: [`${unitLabel(u)} cannot be inside ${unitLabel(parent)}.`] };
  }
  let model: Version;
  const stages = withoutLooseStages(units, world, gone);
  try {
    model = modelOf(ownNoteIds(withoutLooseViews(stages.units, world), world.O));
  } catch (e) {
    if (e instanceof UnitError || e instanceof ModelError) return { problems: [e.message] };
    throw e;
  }
  const had = new Set(problems.draft);
  const added = addedErrors(problems.main, errors(model.workspace, model.sidecar, model.decisions)).filter((e) => !had.has(e));
  return added.length ? { problems: added } : { model, told: stages.told };
}

/**
 * A diagram that one side alone drew of an element that is not there goes, and so does a place on a diagram of what is not there: nothing
 * else would take them away, and a person could not, because the draft has no such diagram. One with work on it is asked about (`lostWork`).
 */
function withoutLooseViews(units: Units, w: World): Units {
  const drawn = (u: Unit): boolean => u.t === "vel" || u.t === "vrel" || (u.t === "view" && u.mode === "diagram");
  return new Map([...units].filter(([, u]) => !drawn(u) || !needs(u).some((n) => !units.has(n) && w.only(n) !== null)));
}

/**
 * Sticky notes have IDs of their own across the model. Where main gave an element a new ID and the draft's version of it comes back,
 * its notes are there twice: those that main does not have get a new ID, the same one each time it is worked out.
 */
function ownNoteIds(units: Units, main: Units): Units {
  const there = (u: Unit): u is Extract<Unit, { t: "stk" }> => u.t === "stk" && units.has(`view:${u.view}`);
  const used = new Set<string>();
  for (const [key, u] of units) if (there(u) && main.has(key)) used.add(String(u.v.id));
  const out: Units = new Map();
  for (const [key, u] of units) {
    if (!there(u) || main.has(key)) {
      out.set(key, u);
      continue;
    }
    let id = String(u.v.id);
    for (let n = 0; used.has(id); n++) id = `st-${createHash("sha1").update(`${key}:${n}`).digest("hex").slice(0, 10)}`;
    used.add(id);
    out.set(`stk:${u.view}:${id}`, id === u.v.id ? u : { ...u, v: { ...u.v, id } });
  }
  return out;
}

/**
 * Connector stages linked to an element that is not there lose the link and keep their name, as when an element is deleted. A link that
 * is as loose in main is left alone. `told`: the links that went although no choice (`gone`) took their element away.
 */
function withoutLooseStages(units: Units, w: World, gone: ReadonlySet<string>): { units: Units; told: string[] } {
  const main = w.O;
  const out = new Map(units);
  const told: string[] = [];
  for (const [key, u] of units) {
    if (u.t !== "rel") continue;
    const asInMain = sameUnit(u, main.get(key));
    const loose = (st: unknown): boolean => isObj(st) && typeof st.elementId === "string" && !units.has(`el:${st.elementId}`) && !(asInMain && !main.has(`el:${st.elementId}`));
    const stages = getJson<Stage>(u.v, STAGES_KEY);
    if (!stages.some(loose)) continue;
    for (const { stage, to } of linksOf(u)) {
      if (units.has(`el:${to}`) || gone.has(`el:${to}`)) continue;
      const side = w.only(`el:${to}`);
      told.push(`Stage "${stage}" of ${w.label(u)} no longer links to ${w.name(to)}, which ${side ? `${NAME_OF[otherSide(side)]} removed` : "is not there"}.`);
    }
    const v = structuredClone(u.v);
    setJson(
      v,
      STAGES_KEY,
      stages.map((st) => {
        if (!loose(st)) return st;
        const { elementId: _gone, ...rest } = st;
        return rest;
      }),
    );
    out.set(key, { ...u, v });
  }
  return { units: out, told };
}
