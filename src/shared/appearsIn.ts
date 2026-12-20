/**
 * Appears in (MOD-08, Wave 27): the diagrams where an element is drawn as a box, and the diagrams where a relationship is
 * drawn as a line of its own or as part of a derived line. Pure: no Node and no DOM imports, and no call into core. It
 * mirrors the rules of src/core/diagrams.ts on the data of /api/state (`elements`, `relationships`, `diagrams`, `flows`),
 * so the element and relationship panels, the static export and the tests compute the same lists. A cross-check test
 * compares it with `compute()` for every diagram: when diagrams.ts changes what a diagram shows, change this mirror too.
 *
 * Built once per state (`appearsInIndex`): O(relationships × 7), as each relationship is tried only on the seven diagrams
 * that can draw it (rule 4), in the order of the lists. Each diagram is given its place in that order once, and an
 * element's list is sorted by it.
 *
 * The rules, with the line of src/core/diagrams.ts each comes from:
 * 1. Static diagrams (`candidateRefs` :247-255, `validRef` :90-98): the landscape; `context-S` and `containers-S` for each
 *    software system S; `components-C` for each container C.
 * 2. Boxes in scope (`mapper` :111-141, `compute` :147): every person and software system on the landscape, S on
 *    `context-S`, the containers of S on `containers-S`, the components of C on `components-C`. They are boxes there with
 *    or without a relationship.
 * 3. Ends (`mapper` :111-141): each end of a relationship is mapped to the box that stands for it, or to nothing.
 *    - The landscape and `context-S` (:112-116): the end's top-level element (its software system, or the person).
 *    - `containers-S` (:117-127): an end inside S, to the container of S that holds it (itself, for a container); S itself,
 *      to nothing; an end outside S, to its top-level element.
 *    - `components-C`, with C in the system S (:128-140): an end inside C, to the component of C that holds it; C itself,
 *      to nothing; an end elsewhere in S, to the container of S that holds it; S itself, to nothing; an end outside S, to
 *      its top-level element.
 * 4. Drawn (`compute` :155-162): a relationship is not drawn on a diagram when an end maps to nothing, when both ends map
 *    to one box, or, off the landscape, when neither end maps to a box in scope. Otherwise both mapped ends are boxes there.
 *    So only seven diagrams can draw a relationship: the landscape; the context and the containers diagrams of each end's
 *    top-level element, when it is a software system; the components diagram of each end's parent, when it is a container.
 * 5. Lines (`compute` :163-215). When both ends map to themselves, the relationship is a line of its own: `line.own` is
 *    true and `line.edgeId` is its ID (:163). Otherwise it is part of the derived line `derived:<a>-><b>` between the boxes
 *    a and b it maps to (:183-185, :198), and `line.own` is false. A derived line is dropped when an explicit relationship
 *    joins the same two boxes in the same direction (:189-192). A box drawn on a diagram maps to itself there, so that
 *    explicit relationship is any relationship from a to b, and the relationships of a dropped line are not on that
 *    diagram as any line.
 * 6. Listed only (`diagramList` :470-526): a static or connector diagram counts only when /api/state lists it in
 *    `diagrams`. Code diagrams are left out.
 * 7. Connector diagrams (src/core/connectors.ts `connectorDiagram`): `connector-<relId>`, where listed, holds the
 *    relationship's two ends as boxes and the relationship itself as its inside (its stages), not as one line. The
 *    relationship's entry has no `line`: the diagram opens on its connector panel. A stage linked to an element is a stage
 *    box, not the element's box, so the element does not appear there for it.
 * 8. Flows (src/core/flows.ts `endpoints` :105-113, `flowDiagram`): a flow's boxes are both ends of each step's
 *    relationship, and each of those relationships is a line of its own (`line.edgeId` its ID); a step whose relationship
 *    is gone is skipped. A flow whose key names a static diagram, listed or not, is not drawn (src/core/diff.ts
 *    `diagramOf` tries the static diagram first, `parseKey` :74-80 and `validRef` :90-98), and of two flows with one key
 *    only the first is.
 * 9. A relationship with an end that is not an element (validate.ts: "points to a missing element") is drawn nowhere here:
 *    core cannot draw a diagram that holds it.
 *
 * A list's order: landscape, context, container, component, connector, flow; within a level by title (`Intl.Collator`
 * "en", as `localeCompare(…, "en")`), and the key, as a plain string, breaks ties. A diagram is in a list at most once.
 * The lists are built once and shared between calls: read them, do not change them.
 */

import type { DiagramInfo, DiagramLevel, ElementSummary, Flow, FlowStep, Relationship } from "./types.js";

/** The level of an entry: any diagram level but code (code diagrams are left out). */
export type AppearsInLevel = Exclude<DiagramLevel, "code">;

/** One diagram an element or a relationship appears in. */
export interface AppearsIn {
  /** The diagram's key: a static diagram's, a connector diagram's (`connector-<relId>`) or a flow's. */
  key: string;
  /** Its title: the `DiagramInfo` title, or the flow's `Flow.title`. */
  title: string;
  level: AppearsInLevel;
  /**
   * A relationship on a static diagram or a flow: the line to select there, its own (`own`, `edgeId` the relationship's
   * ID) or the derived line it is part of (`edgeId` "derived:<a>-><b>"). Absent for an element, and for the relationship's
   * own connector diagram (rule 7).
   */
  line?: { edgeId: string; own: boolean };
}

/** A flow as the index reads it: a `Flow` of /api/state has these fields. */
export type AppearsInFlow = Pick<Flow, "key" | "title"> & { steps: readonly Pick<FlowStep, "relationshipId">[] };

/** What the index reads: the fields of /api/state it needs (an `AppState` has them all). */
export interface AppearsInInput {
  elements: readonly Pick<ElementSummary, "id" | "kind" | "parentId">[];
  relationships: readonly Pick<Relationship, "id" | "sourceId" | "destinationId">[];
  diagrams: readonly Pick<DiagramInfo, "key" | "level" | "title">[];
  flows: readonly AppearsInFlow[];
}

const LEVEL_ORDER: Record<AppearsInLevel, number> = { landscape: 0, context: 1, container: 2, component: 3, connector: 4, flow: 5 };

/** The levels of the static diagrams (rule 1). */
type StaticLevel = "landscape" | "context" | "container" | "component";

/** A diagram an entry can name, and its place in the order of the lists. */
interface Shown {
  key: string;
  title: string;
  level: AppearsInLevel;
  rank: number;
  /** A static diagram that can draw a relationship: its level, for rule 3; null for the others. */
  at: StaticLevel | null;
  /** S on `context-S` and `containers-S`; C on `components-C`. */
  scope: string | null;
  /** C's system on `components-C`. */
  system: string | null;
}

/** An element as the index works with it. */
interface El {
  id: string;
  kind: string;
  parentId: string | null;
  /** The element, then its parent, grandparent, ... (`Index.ancestors` in modelEdits.ts). */
  chain: El[];
  top: El;
  /** Rule 4 at this end, where listed: its top-level element's context and containers diagrams, its parent's components diagram. */
  context?: Shown;
  containers?: Shown;
  components?: Shown;
  /** The destinations of the relationships from it (rule 5). */
  explicitTo?: Set<string>;
  /** The diagrams it is a box on. */
  on: Set<Shown>;
}

/** Rule 3: the box an end is drawn as on a static diagram, or null. */
function boxOn(d: Shown, end: El): El | null {
  const { chain, top } = end;
  if (d.at === "landscape" || d.at === "context") return top;
  if (d.at === "container") return top.id === d.scope ? (end.id === d.scope ? null : chain[chain.length - 2]!) : top;
  for (let i = 0; i < chain.length; i++) if (chain[i]!.id === d.scope) return end.id === d.scope ? null : chain[i - 1]!;
  if (top.id === d.system) return end.id === d.system ? null : chain[chain.length - 2]!;
  return top;
}

/** Rule 2's scope as rule 4 tests a box: S on `context-S`; a container of S on `containers-S`; a component of C on `components-C`. */
const inScope = (d: Shown, box: El): boolean => (d.at === "context" ? box.id === d.scope : box.parentId === d.scope);

const entry = (d: Shown, line?: AppearsIn["line"]): AppearsIn => (line ? { key: d.key, title: d.title, level: d.level, line } : { key: d.key, title: d.title, level: d.level });

/** Rules 4 and 5: a relationship from `s` to `t` on one static diagram. */
function draw(d: Shown, s: El, t: El, relId: string, out: AppearsIn[]): void {
  const a = boxOn(d, s);
  const b = boxOn(d, t);
  if (a === null || b === null || a === b) return;
  if (d.at !== "landscape" && !inScope(d, a) && !inScope(d, b)) return;
  a.on.add(d);
  b.on.add(d);
  if (a === s && b === t) out.push(entry(d, { edgeId: relId, own: true }));
  else if (!a.explicitTo?.has(b.id)) out.push(entry(d, { edgeId: `derived:${a.id}->${b.id}`, own: false }));
}

/** `draw` on the diagrams of one level that the two ends name (one when they name the same), in the order of the lists. */
function drawBoth(x: Shown | undefined, y: Shown | undefined, s: El, t: El, relId: string, out: AppearsIn[]): void {
  if (x && y && y.rank < x.rank) [x, y] = [y, x];
  if (x) draw(x, s, t, relId, out);
  if (y && y !== x) draw(y, s, t, relId, out);
}

/** The index of a state: `appearsIn(id)` gives the diagrams the element or relationship `id` appears in (see the header). */
export function appearsInIndex(input: AppearsInInput): (id: string) => AppearsIn[] {
  const { elements, relationships, diagrams, flows } = input;

  const els = new Map<string, El>();
  for (const e of elements) {
    if (els.has(e.id)) continue;
    const el: El = { id: e.id, kind: e.kind, parentId: e.parentId, chain: [], top: undefined as unknown as El, on: new Set() };
    el.top = el;
    els.set(e.id, el);
  }
  for (const el of els.values()) {
    el.chain.push(el);
    for (let p = el.parentId ? els.get(el.parentId) : undefined; p && !el.chain.includes(p); p = p.parentId ? els.get(p.parentId) : undefined) el.chain.push(p);
    el.top = el.chain[el.chain.length - 1]!;
  }
  const rels = new Map<string, Pick<Relationship, "id" | "sourceId" | "destinationId">>();
  for (const r of relationships) if (!rels.has(r.id)) rels.set(r.id, r);

  // ---- the diagrams an entry can name (rules 6, 7 and 8), and their order

  const shown = new Map<string, Shown>();
  const connectorOf = new Map<string, Shown>();
  for (const d of diagrams) {
    if (d.level === "code" || shown.has(d.key)) continue;
    const s: Shown = { key: d.key, title: d.title, level: d.level, rank: 0, at: null, scope: null, system: null };
    shown.set(d.key, s);
    if (d.level === "connector" && d.key.startsWith("connector-")) connectorOf.set(d.key.slice("connector-".length), s);
  }
  // A key that names a static diagram (diagrams.ts `parseKey` :74-80 and `validRef` :90-98, connector and code included).
  const kindIs = (kind: string) => (id: string) => els.get(id)?.kind === kind;
  const scopeTests: [string, (scope: string) => boolean][] = [
    ["context-", kindIs("softwareSystem")],
    ["containers-", kindIs("softwareSystem")],
    ["components-", kindIs("container")],
    ["code-", (scope) => els.has(scope) || rels.has(scope)],
    ["connector-", (scope) => rels.has(scope)],
  ];
  const namesStaticDiagram = (key: string): boolean => {
    if (key === "landscape") return true;
    for (const [prefix, valid] of scopeTests) if (key.startsWith(prefix) && key.length > prefix.length) return valid(key.slice(prefix.length));
    return false;
  };
  const flowKeys = new Set<string>();
  const drawnFlows: { flow: AppearsInFlow; d: Shown }[] = [];
  for (const flow of flows) {
    if (flowKeys.has(flow.key)) continue;
    flowKeys.add(flow.key);
    if (namesStaticDiagram(flow.key) || shown.has(flow.key)) continue;
    const d: Shown = { key: flow.key, title: flow.title, level: "flow", rank: 0, at: null, scope: null, system: null };
    shown.set(flow.key, d);
    drawnFlows.push({ flow, d });
  }
  const collator = new Intl.Collator("en");
  [...shown.values()].sort((x, y) => LEVEL_ORDER[x.level] - LEVEL_ORDER[y.level] || collator.compare(x.title, y.title) || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0)).forEach((d, i) => (d.rank = i));

  // ---- rules 2 and 4: the static diagrams at each element, and its boxes in scope

  const staticAt = (key: string, at: StaticLevel, scope: string | null): Shown | undefined => {
    const d = shown.get(key);
    if (!d || d.level !== at) return undefined;
    d.at = at;
    d.scope = scope;
    d.system = at === "component" && scope !== null ? (els.get(scope)?.parentId ?? null) : null;
    return d;
  };
  const landscape = staticAt("landscape", "landscape", null);
  for (const el of els.values()) {
    if (el.top.kind === "softwareSystem") {
      el.context = staticAt(`context-${el.top.id}`, "context", el.top.id);
      el.containers = staticAt(`containers-${el.top.id}`, "container", el.top.id);
    }
    const parent = el.chain[1];
    if (parent?.kind === "container") el.components = staticAt(`components-${parent.id}`, "component", parent.id);
    if (el.kind === "person" || el.kind === "softwareSystem") {
      if (landscape) el.on.add(landscape);
      if (el.kind === "softwareSystem" && el.context) el.on.add(el.context);
    } else if (parent?.kind === "softwareSystem" && el.containers) el.on.add(el.containers);
    else if (parent?.kind === "container" && el.components) el.on.add(el.components);
  }

  // ---- rules 4, 5, 7 and 9: each relationship on the diagrams that can draw it, in the order of the lists

  for (const r of rels.values()) {
    const s = els.get(r.sourceId);
    if (s) (s.explicitTo ??= new Set()).add(r.destinationId);
  }
  const byRelationship = new Map<string, AppearsIn[]>();
  for (const r of rels.values()) {
    const out: AppearsIn[] = [];
    byRelationship.set(r.id, out);
    const s = els.get(r.sourceId);
    const t = els.get(r.destinationId);
    if (!s || !t) continue;
    if (landscape) draw(landscape, s, t, r.id, out);
    drawBoth(s.context, t.context, s, t, r.id, out);
    drawBoth(s.containers, t.containers, s, t, r.id, out);
    drawBoth(s.components, t.components, s, t, r.id, out);
    const connector = connectorOf.get(r.id);
    if (connector) {
      s.on.add(connector);
      t.on.add(connector);
      out.push(entry(connector));
    }
  }

  // ---- rule 8: flows, in the order of the lists

  drawnFlows.sort((x, y) => x.d.rank - y.d.rank);
  for (const { flow, d } of drawnFlows) {
    const done = new Set<string>();
    for (const step of flow.steps) {
      const r = rels.get(step.relationshipId);
      const s = r && els.get(r.sourceId);
      const t = r && els.get(r.destinationId);
      if (!r || !s || !t || done.has(r.id)) continue;
      done.add(r.id);
      s.on.add(d);
      t.on.add(d);
      byRelationship.get(r.id)!.push(entry(d, { edgeId: r.id, own: true }));
    }
  }

  const byElement = new Map<string, AppearsIn[]>();
  for (const el of els.values())
    byElement.set(
      el.id,
      [...el.on].sort((x, y) => x.rank - y.rank).map((d) => entry(d)),
    );
  // An element's list first: an element and a relationship never share an ID in a model dp wrote.
  return (id: string) => byElement.get(id) ?? byRelationship.get(id) ?? [];
}
