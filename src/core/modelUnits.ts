/**
 * A model (workspace + sidecar) as a flat, ordered map of small **units**, one per object: an
 * element, a relationship, a view, a stored position, a tag group, a lens, a style, a layout entry.
 * Diffs and the three-way merge of drafts (`diff.ts`, `merge.ts`) compare units by key, so two
 * edits to different objects never collide.
 *
 *   ws:<key>                      workspace fields (name, description, unknown fields)
 *   model:<key>                   unknown model fields (deployment nodes, ...), kept whole
 *   el:<id>                       an element without its children and relationships
 *   rel:<id>                      a relationship (with the element that holds it)
 *   view:<key>                    a view; for diagram and flow views without the element list
 *   vel:<viewKey>:<elementId>     a stored position (or other per-view data) of one element
 *   vrel:<viewKey>:<relId>        per-view relationship data on a diagram view (rare)
 *   stk:<viewKey>:<id>            a sticky note on a diagram or flow view (stickyData.ts), taken out of the view's
 *                                 dp.stickies (left in the view when that value is not exactly as dp writes it)
 *   ack:<holder>:<finding>        an acknowledgement of a finding (ackData.ts), taken out of its holder's dp.acks (left there
 *                                 when that value is not exactly as dp writes it). The holder is `project`, `el:<id>`,
 *                                 `rel:<id>` or `view:<key>` (a diagram or flow view); one whose holder is gone goes with it
 *   seen:<relId>:<contract>       a mark that something of a contract was checked (contractData.ts), taken out of the
 *                                 relationship's dp.contract.seen (left there when that value is not exactly as dp writes it).
 *                                 It goes with its relationship, and is no change of it
 *   views:<key>                   other view lists and view configuration, kept whole
 *   sc:<key>                      sidecar fields (characteristics list, cost settings, unknown)
 *   preset:<id>                   a preset of rules that is not as by default, on or off (rulesData.ts)
 *   rule:<id>                     what was changed of one rule. Both are taken out of the sidecar's rules; a value that is not
 *                                 exactly as dp writes it stays whole, as sc:rules (`sameRulesForm` before a merge)
 *   pin:<diagram>                 a pinned diagram (HUB-03): it is there or not, so the pins of two people never conflict. Taken out of the
 *                                 sidecar's pinned; what else a file edited by hand has there stays whole, as sc:pinned
 *   tg:<name> · lens:<id> · style:<target> · lay:<diagram>:<section>:<id> · laymeta:<diagram>
 *   dec:<file>                    a decision record (decisions.ts), by file name
 *   role:<id>                     a role of architecture/roles.json (roles.ts): only when the caller passes roles (History,
 *                                 `dp diff`); never for drafts, so a merge or an apply never sees or writes a role
 *
 * Element lists of diagram and flow views are left out: `syncViews` / `syncFlows` rebuild them
 * from the model. So `unflatten` must be followed by those two (as `Project.edit` does).
 *
 * Units are built from the data as written to disk (`workspaceData` / `sidecarData`), so keys
 * and values compare the way the files do.
 */

import { deepEqual, inlineJson, isObj, type Obj } from "./util.js";
import { ackProblems, ACKS_KEY, acksStoredCanonically, readAcks, ruleOf, writeAcks, type StoredAck } from "./ackData.js";
import { contractKey, CONTRACT_SEEN_KEY, markKey, markProblems, marksStoredCanonically, storedMarks, withinMarkLimit, writeMarks, type StoredMark } from "./contractData.js";
import { readStickies, STICKIES_KEY, storedCanonically, writeStickies, type StoredSticky } from "./stickyData.js";
import { onlyFromDp, parseKey, VIEW_LIST_OF_LEVEL } from "./diagrams.js";
import { pinsData, readPins, sidecarData, toSidecar, type Sidecar } from "./designPerspectivesFile.js";
import { CHARS_KEY, firstRows, isRatingRow, ratingBy, sameStars } from "./modelEdits.js";
import { rulesFromPieces, rulesPieces, type RulesPieces } from "./rulesData.js";
import { toWorkspace, VIEW_LISTS, workspaceData, type Kind, type Workspace } from "./workspace.js";
import { withoutPerson } from "../shared/characteristics.js";
import { contractWords } from "../shared/contractText.js";
import { inlineMarkdown, inlineText, markdownBlocks } from "../shared/markdown.js";
import type { Decision } from "../shared/types.js";
import type { RoleDef } from "../shared/permissions.js";
import { isPresetId, presetDef, ruleTitle } from "../shared/rules.js";

export type Unit =
  | { t: "ws"; k: string; v: unknown }
  | { t: "model"; k: string; v: unknown }
  | { t: "el"; kind: Kind; parent: string | null; v: Obj }
  | { t: "rel"; owner: string; v: Obj }
  | { t: "view"; list: string; mode: "diagram" | "flow" | "whole"; v: Obj }
  | { t: "vel"; view: string; v: Obj }
  | { t: "vrel"; view: string; v: Obj }
  | { t: "stk"; view: string; v: StoredSticky }
  | { t: "ack"; holder: string; v: StoredAck }
  | { t: "seen"; rel: string; v: StoredMark }
  | { t: "views"; k: string; v: unknown }
  | { t: "sc"; k: string; v: unknown }
  | { t: "preset"; id: string; v: boolean }
  | { t: "rule"; id: string; v: Obj }
  | { t: "pin"; diagram: string; v: true }
  | { t: "tg"; v: Obj }
  | { t: "lens"; v: Obj }
  | { t: "style"; target: string; v: Obj }
  | { t: "lay"; diagram: string; section: string; id: string; v: unknown }
  | { t: "laymeta"; diagram: string; v: Obj }
  | { t: "dec"; v: Decision }
  | { t: "role"; v: RoleDef };

export type Units = Map<string, Unit>;

/** Units that only change how things look (not model content). */
export const isLayoutUnit = (u: Unit): boolean => u.t === "vel" || u.t === "lay" || u.t === "laymeta" || u.t === "style";

/**
 * Whether a unit is the view of a diagram as dp makes it by itself, when somebody first opens the diagram: its notes, acknowledgements and
 * places are units of their own. The one rule for that: the version of a model and what an apply is bound to (drafts.ts), the merge (merge.ts),
 * an update from main (rebase.ts) and whether somebody only opened diagrams (draftFiles.ts) all go by it.
 */
export const isBareView = (u: Unit): boolean => u.t === "view" && u.mode === "diagram" && onlyFromDp(u.v);

/** Whether a unit is a person's or an agent's work, and not what dp and the page save by themselves. */
export const isWork = (u: Unit): boolean => !isLayoutUnit(u) && !isBareView(u);

/**
 * What the pinned diagram with this key is about, as the units one of which has to be there: its element or its line (a code diagram can be
 * of either), or for any other key the flow itself. Nothing for the landscape, which is always there.
 */
export function pinnedOn(diagram: string): string[] {
  const r = parseKey(diagram);
  if (!r) return [`view:${diagram}`];
  if (r.scope === null) return [];
  const [el, rel] = [`el:${r.scope}`, `rel:${r.scope}`];
  return r.level === "code" ? [el, rel] : [r.level === "connector" ? rel : el];
}

/** JSON with sorted object keys, so equal values compare equal whatever their key order. */
export function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    isObj(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  );
}

/** What somebody typed in place of the list of pinned diagrams is an entry of that list once a pin stands beside it (`pinsData`): the same. */
const asListed = (u: Unit): Unit => (u.t === "sc" && u.k === "pinned" && !Array.isArray(u.v) ? { ...u, v: [u.v] } : u);

/** (As plain JSON first: nearly all units of two versions are the same with their keys in the same order too, and to sort the keys of a whole model takes five times as long.) */
export const sameUnit = (a: Unit | undefined, b: Unit | undefined): boolean => a === b || (a !== undefined && b !== undefined && (deepEqual(a, b) || canon(asListed(a)) === canon(asListed(b))));

type ElementUnit = Extract<Unit, { t: "el" }>;

/** The rating rows an element's unit holds as text; null when it has none, or a value that is no list. */
function ratingsIn(u: ElementUnit): { props: Obj; rows: unknown[] } | null {
  const props = u.v.properties;
  const raw = isObj(props) ? props[CHARS_KEY] : undefined;
  if (!isObj(props) || typeof raw !== "string") return null;
  try {
    const rows: unknown = JSON.parse(raw);
    return Array.isArray(rows) ? { props, rows } : null;
  } catch {
    return null;
  }
}

/**
 * Rating rows as two versions of an element are compared: without who set them and when, and by name. Each save writes one row, so
 * their order is that of the clicks and says nothing; rows with one name keep theirs, since the first of them counts.
 */
export function comparedRatings<T>(rows: readonly T[]): T[] {
  const nameOf = (x: T): string => (isRatingRow(x) ? x.name : "");
  return rows.map((x) => (isRatingRow(x) ? (withoutPerson([x])[0] as T) : x)).sort((a, b) => (nameOf(a) < nameOf(b) ? -1 : nameOf(a) > nameOf(b) ? 1 : 0));
}

/**
 * Whether two versions of an element differ in nothing but who set the stars of its rating rows, when (`by` and `date`, MOD-14), and
 * the order of the rows.
 * For a comparison only: both sides must have such rows, and any other difference, in the rows or elsewhere, is one.
 */
export function onlyRatersDiffer(a: Unit | undefined, b: Unit | undefined): boolean {
  if (a?.t !== "el" || b?.t !== "el") return false;
  const [ra, rb] = [ratingsIn(a), ratingsIn(b)];
  if (!ra || !rb || canon(ra.rows) === canon(rb.rows)) return false;
  const text = (u: ElementUnit, r: { props: Obj; rows: unknown[] }): string => canon({ ...u, v: { ...u.v, properties: { ...r.props, [CHARS_KEY]: comparedRatings(r.rows) } } });
  return text(a, ra) === text(b, rb);
}

/** The element `u` with who and when from `from`, on every rating row that has the same stars there. The stars, and everything else, are `u`'s. */
export function withRatersOf(u: Unit | undefined, from: Unit | undefined): Unit | undefined {
  if (u?.t !== "el" || from?.t !== "el") return u;
  const [mine, theirs] = [ratingsIn(u), ratingsIn(from)];
  if (!mine || !theirs) return u;
  const other = firstRows(theirs.rows.filter(isRatingRow));
  let changed = false;
  const rows = mine.rows.map((x) => {
    if (!isRatingRow(x)) return x;
    const row = other.get(x.name);
    if (!row || !sameStars(row, x) || (row.by === x.by && row.date === x.date)) return x;
    changed = true;
    return ratingBy(x, row);
  });
  return changed ? { ...u, v: { ...u.v, properties: { ...mine.props, [CHARS_KEY]: inlineJson(rows) } } } : u;
}

const SIDECAR_SPLIT = new Set(["tagGroups", "lenses", "styles", "layouts"]);
const LAYOUT_SECTIONS = ["sizes", "edges", "positions"];

function viewMode(list: string, v: Obj): "diagram" | "flow" | "whole" {
  if (list === "dynamicViews") return "flow";
  const r = typeof v.key === "string" ? parseKey(v.key) : null;
  // Only views whose element list `syncViews` rebuilds may drop it here.
  return r && r.level in VIEW_LIST_OF_LEVEL && VIEW_LIST_OF_LEVEL[r.level] === list ? "diagram" : "whole";
}

/** The holder of the acknowledgements of the project itself; any other holder is the unit key of the object. */
export const PROJECT_HOLDER = "project";

type Props = { properties?: Record<string, string> | null };

/** Take the acknowledgements out of `o` (an object of `workspaceData`, made for this split: only `o` itself is changed) when they are stored as dp writes them (`readable`: when dp can read them); its empty properties go too. */
function takeAcks(o: Obj, readable = false): StoredAck[] {
  if (!(readable ? ackProblems((o as Props).properties?.[ACKS_KEY]).length === 0 : acksStoredCanonically(o as Props))) return [];
  const list = readAcks(o as Props);
  if (!list.length) return [];
  const { [ACKS_KEY]: _acks, ...others } = o.properties as Record<string, string>;
  if (Object.keys(others).length) o.properties = others;
  else delete o.properties;
  return list;
}

/** Put acknowledgements back on their holder. A value still there (not as dp writes it) keeps what it holds, and is left alone when it cannot be read. */
function putAcks(o: Props, list: readonly StoredAck[]): void {
  const raw = o.properties?.[ACKS_KEY];
  if (raw !== undefined && ackProblems(raw).length) return;
  const had = readAcks(o);
  const named = new Set(list.map((a) => a.finding));
  writeAcks(o, [...had.filter((a) => !named.has(a.finding)), ...list]);
}

/** The same for the marks of a relationship. */
function takeMarks(r: Obj, readable = false): StoredMark[] {
  if (!(readable ? markProblems((r as Props).properties?.[CONTRACT_SEEN_KEY]).length === 0 : marksStoredCanonically(r as Props))) return [];
  const list = storedMarks(r as Props);
  if (!list.length) return [];
  const { [CONTRACT_SEEN_KEY]: _marks, ...others } = r.properties as Record<string, string>;
  if (Object.keys(others).length) r.properties = others;
  else delete r.properties;
  return list;
}

/** Put marks back on their relationship, as `putAcks` does. Two sides that checked different things can come to more than the limit together: the newest stay, since a mark must never stop a merge. */
function putMarks(r: Props, list: readonly StoredMark[]): void {
  if (markProblems(r.properties?.[CONTRACT_SEEN_KEY]).length) return;
  const named = new Set(list.map(contractKey));
  writeMarks(r, withinMarkLimit([...storedMarks(r).filter((m) => !named.has(contractKey(m))), ...list]));
}

const onlyId = (o: Obj) => Object.keys(o).every((k) => k === "id");

/**
 * The units of a model. `opts.toCompare` is for a comparison that is only shown (diff.ts), never put back: acknowledgements
 * typed into the file by hand are units too, so a review names them as acknowledgements and not as "Other data". So are marks.
 */
export function flatten(ws: Workspace, sc: Sidecar, decisions: Decision[] = [], roles?: readonly RoleDef[], opts: { toCompare?: boolean } = {}): Units {
  const out: Units = new Map();
  const w = workspaceData(ws);
  // Acknowledgements and marks come after the views, in the order of their holders, so they never stand between two elements.
  const onHolders: [string, Unit][] = [];
  const addAcks = (holder: string, list: readonly StoredAck[]) => {
    for (const a of list) onHolders.push([`ack:${holder}:${a.finding}`, { t: "ack", holder, v: a }]);
  };
  addAcks(PROJECT_HOLDER, takeAcks(w, opts.toCompare));
  for (const [k, v] of Object.entries(w)) if (k !== "model" && k !== "views") out.set(`ws:${k}`, { t: "ws", k, v });

  const model = (w.model ?? {}) as Obj;
  for (const [k, v] of Object.entries(model)) if (k !== "people" && k !== "softwareSystems") out.set(`model:${k}`, { t: "model", k, v });
  const rels: [string, Unit][] = [];
  const addEl = (e: Obj, kind: Kind, parent: string | null) => {
    const { relationships, containers, components, ...rest } = e;
    addAcks(`el:${String(e.id)}`, takeAcks(rest, opts.toCompare));
    out.set(`el:${String(e.id)}`, { t: "el", kind, parent, v: rest });
    for (const r of (relationships as Obj[] | undefined) ?? []) {
      for (const m of takeMarks(r, opts.toCompare)) onHolders.push([markKey(String(r.id), m), { t: "seen", rel: String(r.id), v: m }]);
      addAcks(`rel:${String(r.id)}`, takeAcks(r, opts.toCompare));
      rels.push([`rel:${String(r.id)}`, { t: "rel", owner: String(e.id), v: r }]);
    }
    for (const c of (containers as Obj[] | undefined) ?? []) addEl(c, "container", String(e.id));
    for (const c of (components as Obj[] | undefined) ?? []) addEl(c, "component", String(e.id));
  };
  for (const p of (model.people as Obj[] | undefined) ?? []) addEl(p, "person", null);
  for (const s of (model.softwareSystems as Obj[] | undefined) ?? []) addEl(s, "softwareSystem", null);
  for (const [k, u] of rels) out.set(k, u);

  const views = (w.views ?? {}) as Obj;
  for (const [list, value] of Object.entries(views)) {
    if (!(VIEW_LISTS as readonly string[]).includes(list)) {
      out.set(`views:${list}`, { t: "views", k: list, v: value });
      continue;
    }
    for (const view of value as Obj[]) {
      const key = String(view.key);
      const mode = viewMode(list, view);
      if (mode === "whole") {
        out.set(`view:${key}`, { t: "view", list, mode, v: view });
        continue;
      }
      const { elements, relationships, ...rest } = view;
      addAcks(`view:${key}`, takeAcks(rest, opts.toCompare));
      const props = rest.properties as Record<string, string> | undefined;
      const stickies = storedCanonically({ properties: props }) ? readStickies({ properties: props }) : [];
      if (stickies.length) {
        const others = { ...props };
        delete others[STICKIES_KEY];
        if (Object.keys(others).length) rest.properties = others;
        else delete rest.properties;
      }
      const v: Obj = mode === "flow" ? { ...rest, relationships: relationships ?? [] } : rest;
      out.set(`view:${key}`, { t: "view", list, mode, v });
      for (const st of stickies) out.set(`stk:${key}:${st.id}`, { t: "stk", view: key, v: st });
      for (const e of (elements as Obj[] | undefined) ?? []) {
        if (!onlyId(e)) out.set(`vel:${key}:${String(e.id)}`, { t: "vel", view: key, v: e });
      }
      if (mode === "diagram") {
        for (const r of (relationships as Obj[] | undefined) ?? []) {
          if (!onlyId(r)) out.set(`vrel:${key}:${String(r.id)}`, { t: "vrel", view: key, v: r });
        }
      }
    }
  }
  for (const [k, u] of onHolders) out.set(k, u);

  const s = sidecarData(sc);
  for (const [k, v] of Object.entries(s)) {
    const pieces = k === "rules" ? rulesPieces(v) : null;
    if (k === "pinned") {
      const { keys, other } = readPins({ pinned: v });
      for (const diagram of keys) out.set(`pin:${diagram}`, { t: "pin", diagram, v: true });
      if (other !== undefined) out.set("sc:pinned", { t: "sc", k, v: other });
    } else if (pieces) {
      for (const [id, on] of pieces.presets) out.set(`preset:${id}`, { t: "preset", id, v: on });
      for (const [id, o] of pieces.overrides) out.set(`rule:${id}`, { t: "rule", id, v: o });
    } else if (!SIDECAR_SPLIT.has(k)) out.set(`sc:${k}`, { t: "sc", k, v });
  }
  for (const g of (s.tagGroups as Obj[] | undefined) ?? []) out.set(`tg:${String(g.name)}`, { t: "tg", v: g });
  for (const l of (s.lenses as Obj[] | undefined) ?? []) out.set(`lens:${String(l.id)}`, { t: "lens", v: l });
  for (const [target, v] of Object.entries((s.styles as Obj | undefined) ?? {})) out.set(`style:${target}`, { t: "style", target, v: v as Obj });
  for (const [diagram, lay] of Object.entries((s.layouts as Obj | undefined) ?? {})) {
    const { sizes, edges, positions, ...meta } = lay as Obj;
    if (Object.keys(meta).length) out.set(`laymeta:${diagram}`, { t: "laymeta", diagram, v: meta });
    const sections: Obj = { sizes, edges, positions };
    for (const section of LAYOUT_SECTIONS) {
      for (const [id, v] of Object.entries((sections[section] as Obj | undefined) ?? {})) {
        out.set(`lay:${diagram}:${section}:${id}`, { t: "lay", diagram, section, id, v });
      }
    }
  }
  for (const d of decisions) out.set(`dec:${d.file}`, { t: "dec", v: d });
  for (const r of roles ?? []) out.set(`role:${r.id}`, { t: "role", v: r });
  return out;
}

/** The key of the rules settings when they are one unit. */
const RULES_UNIT = "sc:rules";

/** The pieces of the rules settings among these units. */
function rulesIn(units: Units): RulesPieces {
  const pieces: RulesPieces = { presets: [], overrides: [] };
  for (const u of units.values()) {
    if (u.t === "preset") pieces.presets.push([u.id, u.v]);
    else if (u.t === "rule") pieces.overrides.push([u.id, u.v]);
  }
  return pieces;
}

/**
 * The same versions with their rules settings in one form: when a version has them whole (sc:rules, not as dp writes them), the
 * others get them whole too. A merge then sees one value on each side. Piece by piece, a rule changed on one side and the same
 * rule inside the other side's whole value would be two units that never meet, and one of the changes would be lost in silence.
 */
export function sameRulesForm(base: Units, ours: Units, theirs: Units): [base: Units, ours: Units, theirs: Units] {
  if (![base, ours, theirs].some((units) => units.has(RULES_UNIT))) return [base, ours, theirs];
  return [withRulesWhole(base), withRulesWhole(ours), withRulesWhole(theirs)];
}

function withRulesWhole(units: Units): Units {
  const whole = units.has(RULES_UNIT) ? undefined : rulesFromPieces(rulesIn(units));
  if (!whole) return units; // whole already, or nothing was changed of the rules
  const out: Units = new Map([...units].filter(([, u]) => u.t !== "preset" && u.t !== "rule"));
  return out.set(RULES_UNIT, { t: "sc", k: "rules", v: whole });
}

export class UnitError extends Error {}

/** Rebuild the workspace and sidecar from units (in map order). Run `syncViews` and `syncFlows`
 *  on the result before using it: view element lists are not stored in units. */
export function unflatten(units: Units): { ws: Workspace; sc: Sidecar; decisions: Decision[] } {
  const top: Obj = {};
  const model: Obj = { people: [], softwareSystems: [] };
  const views: Obj = {};
  for (const l of VIEW_LISTS) views[l] = [];
  const els = new Map<string, Obj>();
  const viewObjs = new Map<string, { o: Obj; mode: string }>();
  const stickies = new Map<Obj, StoredSticky[]>();
  const acks = new Map<string, StoredAck[]>();
  const marks = new Map<string, StoredMark[]>();
  const rels = new Map<string, Obj>();
  const sc: Obj = {};
  const tagGroups: Obj[] = [];
  const lenses: Obj[] = [];
  const styles: Obj = {};
  const layouts: Record<string, Obj> = {};
  const layout = (d: string) => (layouts[d] ??= { sizes: {}, edges: {}, positions: {} });
  const decisions: Decision[] = [];
  const pins: string[] = [];
  // Elements and relationships are put in place after all elements exist, so a unit may come
  // before its parent (a merged draft that moved an element to a parent listed later).
  const elUnits: [Extract<Unit, { t: "el" }>, Obj][] = [];
  const relUnits: Extract<Unit, { t: "rel" }>[] = [];

  for (const u of units.values()) {
    switch (u.t) {
      case "ws":
        top[u.k] = u.v;
        break;
      case "model":
        model[u.k] = u.v;
        break;
      case "el": {
        const o: Obj = { ...structuredClone(u.v), relationships: [] };
        if (u.kind === "softwareSystem") o.containers = [];
        if (u.kind === "container") o.components = [];
        els.set(String(u.v.id), o);
        elUnits.push([u, o]);
        break;
      }
      case "rel":
        relUnits.push(u);
        break;
      case "view": {
        const o = structuredClone(u.v);
        if (u.mode !== "whole") {
          o.elements = [];
          if (u.mode === "diagram") o.relationships = [];
        }
        viewObjs.set(String(u.v.key), { o, mode: u.mode });
        ((views[u.list] ??= []) as Obj[]).push(o);
        break;
      }
      case "vel":
      case "vrel": {
        const view = viewObjs.get(u.view);
        if (!view) break; // the view is gone; its positions go with it
        (view.o[u.t === "vel" ? "elements" : "relationships"] as Obj[]).push(structuredClone(u.v));
        break;
      }
      case "stk": {
        const view = viewObjs.get(u.view);
        if (!view) break; // the view is gone; its notes go with it
        const list = stickies.get(view.o) ?? [];
        list.push(structuredClone(u.v));
        stickies.set(view.o, list);
        break;
      }
      case "ack": {
        const list = acks.get(u.holder);
        if (list) list.push(structuredClone(u.v));
        else acks.set(u.holder, [structuredClone(u.v)]);
        break;
      }
      case "seen":
        marks.set(u.rel, [...(marks.get(u.rel) ?? []), structuredClone(u.v)]);
        break;
      case "views":
        views[u.k] = u.v;
        break;
      case "sc":
        sc[u.k] = u.v;
        break;
      case "preset":
      case "rule":
        break; // put together below: one value holds them all
      case "pin":
        pins.push(u.diagram);
        break;
      case "tg":
        tagGroups.push(u.v);
        break;
      case "lens":
        lenses.push(u.v);
        break;
      case "style":
        styles[u.target] = u.v;
        break;
      case "lay":
        (layout(u.diagram)[u.section] as Obj)[u.id] = u.v;
        break;
      case "laymeta":
        Object.assign(layout(u.diagram), u.v);
        break;
      case "dec":
        decisions.push(structuredClone(u.v));
        break;
      case "role":
        break; // roles are never rebuilt from units: they are not part of a draft (roles.ts)
    }
  }
  for (const [o, list] of stickies) writeStickies(o as { properties?: Record<string, string> | null }, list);
  for (const [u, o] of elUnits) {
    if (u.parent === null) (model[u.kind === "person" ? "people" : "softwareSystems"] as Obj[]).push(o);
    else {
      const p = els.get(u.parent);
      if (!p) throw new UnitError(`"${String(u.v.name)}" is inside an element that does not exist (${u.parent}).`);
      const inside = p[u.kind === "container" ? "containers" : "components"] as Obj[] | undefined;
      // One side made the element around it another kind of element: in a merge both can be good models by themselves.
      if (!inside) throw new UnitError(`"${String(u.v.name)}" is a ${u.kind} inside "${String(p.name)}", which is now another kind of element and cannot hold it.`);
      inside.push(o);
    }
  }
  for (const u of relUnits) {
    const owner = els.get(u.owner);
    if (!owner) throw new UnitError(`Relationship "${String(u.v.id)}" belongs to an element that does not exist (${u.owner}).`);
    const r = structuredClone(u.v);
    rels.set(String(r.id), r);
    (owner.relationships as Obj[]).push(r);
  }
  for (const [id, list] of marks) {
    const r = rels.get(id);
    if (r) putMarks(r, list); // the relationship is gone: what was checked for it goes with it
  }
  for (const [holder, list] of acks) {
    const id = holder.slice(holder.indexOf(":") + 1);
    const o = holder === PROJECT_HOLDER ? top : holder.startsWith("el:") ? els.get(id) : holder.startsWith("rel:") ? rels.get(id) : viewObjs.get(id)?.o;
    if (o) putAcks(o as Props, list); // the holder is gone: what was said about it goes with it
  }
  const pieces = rulesIn(units);
  const rules = rulesFromPieces(pieces, sc.rules);
  if ((pieces.presets.length || pieces.overrides.length) && rules) sc.rules = rules;
  if (pins.length) sc.pinned = pinsData({ keys: pins, other: sc.pinned });
  const ws = toWorkspace(structuredClone({ ...top, model, views }));
  const sidecar = toSidecar(structuredClone({ ...sc, tagGroups, lenses, styles, layouts }));
  decisions.sort((a, b) => a.file.localeCompare(b.file));
  return { ws, sc: sidecar, decisions };
}

/** A short human label for a unit, used in conflict lists. */
export function unitLabel(u: Unit): string {
  const KIND: Record<string, string> = { person: "Person", softwareSystem: "Software system", container: "Container", component: "Component" };
  switch (u.t) {
    case "ws":
      return `Workspace ${u.k}`;
    case "model":
      return `Model data "${u.k}"`;
    case "el":
      return `${KIND[u.kind]} "${String(u.v.name)}"`;
    case "rel":
      return `Relationship "${String(u.v.description ?? "") || String(u.v.id)}"`;
    case "view":
      return u.mode === "flow" ? `Flow "${String(u.v.title ?? u.v.key)}"` : `View "${String(u.v.key)}"`;
    case "vel":
      return `Position of "${String(u.v.id)}" on ${u.view}`;
    case "vrel":
      return `Line "${String(u.v.id)}" on ${u.view}`;
    case "stk":
      return `Sticky note "${stickyExcerpt(u.v.text)}" on ${u.view}`;
    case "ack": {
      const id = u.holder.slice(u.holder.indexOf(":") + 1);
      return `Acknowledgement of "${ruleTitle(ruleOf(u.v.finding))}" on ${u.holder === PROJECT_HOLDER ? "the project" : u.holder.startsWith("view:") ? id : `"${id}"`}`;
    }
    case "seen":
      return `Contract check of ${contractWords(u.v)} on "${u.rel}"`;
    case "views":
      return `View settings "${u.k}"`;
    case "sc":
      return u.k === "characteristics" ? "Characteristics list" : u.k === "cost" ? "Cost settings" : u.k === "rules" ? "Rules and presets" : u.k === "pinned" ? "Pinned diagrams" : `Setting "${u.k}"`;
    case "preset":
      return `Preset "${isPresetId(u.id) ? presetDef(u.id).title : u.id}"`;
    case "rule":
      return `Rule "${ruleTitle(u.id)}"`;
    case "pin":
      return `Pinned diagram: ${u.diagram}`;
    case "tg":
      return `Tag group "${String(u.v.name)}"`;
    case "lens":
      return `Lens "${String(u.v.name)}"`;
    case "style":
      return `Style of "${u.target}"`;
    case "lay":
      return `Layout of "${u.id}" on ${u.diagram}`;
    case "laymeta":
      return `Layout of ${u.diagram}`;
    case "dec":
      return `Decision ${u.v.id} "${u.v.title}"`;
    case "role":
      return `Role "${u.v.name}"`;
  }
}

/** The start of a sticky note's text for labels: as it reads, without its Markdown marks (they go before the cut, which could leave half a mark), one line, at most 40 characters. */
export function stickyExcerpt(text: string): string {
  const words = markdownBlocks(text).flatMap((b) => (b.type === "code" ? [b.text] : (b.type === "ul" || b.type === "ol" ? b.items : [b.text]).map((t) => inlineText(inlineMarkdown(t)))));
  const one = words.join(" ").replace(/\s+/g, " ").trim();
  // A picture without a description, for example.
  if (!one && text.trim()) return "(no text)";
  return one.length > 40 ? `${one.slice(0, 39)}…` : one;
}
