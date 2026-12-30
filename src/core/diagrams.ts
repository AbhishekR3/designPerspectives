/**
 * Diagrams: what each C4 level shows, computed from the one model.
 *
 * A diagram's content is always derived from the model (like `include *` in Structurizr DSL),
 * so a rename or a new relationship shows up in every diagram that contains the element.
 *
 * Diagram keys (also used as Structurizr view keys where a view exists):
 *   landscape                 all people and software systems                      C1
 *   context-<systemId>        a system and everything it talks to                  C1
 *   containers-<systemId>     the containers of a system, plus what they talk to   C2
 *   components-<containerId>  the components of a container, plus what they talk to C3
 *   code-<id>                 files mapped to an element/connector, imports between them  C4
 *   connector-<relId>         the inside of one relationship: stages of a pipeline/protocol
 *   flow-<name>               a flow (Structurizr dynamic view), see flows.ts
 *
 * Relationships between lower-level elements are shown at higher levels as *derived* edges
 * (e.g. Customer -> Web Application appears as Customer -> Internet Banking System on the
 * landscape) unless an explicit relationship already joins the two shown elements.
 *
 * Positions: Structurizr renders boxes at 450x300 px; the UI draws them at 225x150. Positions
 * are stored in Structurizr units (UI value x 2) so a layout made here looks the same there.
 * Diagrams with no Structurizr view (connector, code) keep positions in the sidecar.
 */

import { codeDiagram, type CodeInput } from "./codeMap.js";
import { connectorDiagram } from "./connectors.js";
import { isObj, roundHalfEven, type Obj } from "./util.js";
import { attachmentsOf, buildIndex, CODE_KEY, conditionOf, elementSummary, endsIn, getJson, idStillValid, moveElement, relationshipSummary, STAGES_KEY, type Index } from "./modelEdits.js";
import { anchorOn, freeStickies, readStickies } from "./stickyData.js";
import { edgeLayoutData, isLineShape, readPins, setPins, styleData, type Sidecar } from "./designPerspectivesFile.js";
import { allViews, VIEW_LISTS, type Relationship, type View, type ViewList, type Workspace } from "./workspace.js";
import { edgeConditions } from "../shared/conditions.js";
import type { Crumb, Diagram, DiagramEdge, DiagramInfo, DiagramNode, DrillTarget, Pt, Sticky, Style } from "../shared/types.js";

export const SCALE = 2;
export type RefLevel = "landscape" | "context" | "container" | "component" | "code" | "connector";

const PREFIX_LEVEL: [string, RefLevel][] = [
  ["context-", "context"],
  ["containers-", "container"],
  ["components-", "component"],
  ["code-", "code"],
  ["connector-", "connector"],
];
export const VIEW_LIST_OF_LEVEL: Partial<Record<RefLevel, ViewList>> = {
  landscape: "systemLandscapeViews",
  context: "systemContextViews",
  container: "containerViews",
  component: "componentViews",
};
export const C4_OF_LEVEL: Record<string, string> = {
  landscape: "C1",
  context: "C1",
  container: "C2",
  component: "C3",
  code: "C4",
  connector: "C3",
};
export const LEVEL_PROPERTY = "dp.level";

export interface DiagramRef {
  key: string;
  level: RefLevel;
  /** element (or relationship) ID the diagram is about */
  scope: string | null;
}

/** A diagram as computed on the server, before styles and sizes are attached. */
export type RawNode = Omit<DiagramNode, "style" | "size"> & Partial<Pick<DiagramNode, "style" | "size">>;
export type RawEdge = Omit<DiagramEdge, "style" | "layout"> & Partial<Pick<DiagramEdge, "style" | "layout">>;
export type RawDiagram = Omit<Diagram, "nodes" | "edges" | "breadcrumb" | "c4" | "addable" | "lineShape" | "lineTechnology"> &
  Partial<Pick<Diagram, "breadcrumb" | "c4" | "addable">> & { nodes: RawNode[]; edges: RawEdge[] };

export function parseKey(key: string): DiagramRef | null {
  if (key === "landscape") return { key, level: "landscape", scope: null };
  for (const [prefix, level] of PREFIX_LEVEL) {
    if (key.startsWith(prefix) && key.length > prefix.length) return { key, level, scope: key.slice(prefix.length) };
  }
  return null;
}

export function keyFor(level: RefLevel, scope: string | null): string {
  if (level === "landscape") return "landscape";
  const prefix = PREFIX_LEVEL.find(([, l]) => l === level)![0];
  return `${prefix}${scope}`;
}

const ref = (level: RefLevel, scope: string | null): DiagramRef => ({ key: keyFor(level, scope), level, scope });

export function validRef(idx: Index, r: DiagramRef): boolean {
  if (r.level === "landscape") return true;
  const scope = r.scope ?? "";
  if (r.level === "connector") return idx.relationships.has(scope);
  if (r.level === "code") return idx.elements.has(scope) || idx.relationships.has(scope);
  if (!idx.elements.has(scope)) return false;
  const kind = idx.kindOf(scope);
  return ((r.level === "context" || r.level === "container") && kind === "softwareSystem") || (r.level === "component" && kind === "container");
}

export function keyIsValid(ws: Workspace, idx: Index, key: string): boolean {
  const r = parseKey(key);
  if (r && validRef(idx, r)) return true;
  return ws.views.dynamicViews.some((v) => v.key === key);
}

// --------------------------------------------------------------------------- content

/** The boxes a diagram draws by itself, with or without a line: everybody on the landscape, else what is directly inside its subject (a context diagram: the system). */
function scopeOf(idx: Index, r: DiagramRef): string[] {
  if (r.level === "landscape") return [...idx.ws.model.people.map((p) => p.id), ...idx.ws.model.softwareSystems.map((s) => s.id)];
  if (r.level === "context") return [r.scope!];
  return [...idx.childrenOf(r.scope!)];
}

/** Whether a box of a static diagram is one of `scopeOf`. */
export const inScope = (idx: Index, r: DiagramRef, box: string): boolean => (r.level === "landscape" ? true : r.level === "context" ? box === r.scope : idx.parentOf(box) === r.scope);

/**
 * The box of a static diagram that stands for an element, or null when none does (the diagram's own subject, and the system it is
 * in). The one rule by which a line of the model is lifted to a diagram: `compute`, `drawnInMap` and the metrics (metrics.ts) ask it.
 * src/shared/appearsIn.ts mirrors it for the page.
 */
export function boxOn(idx: Index, r: DiagramRef, elementId: string): string | null {
  if (r.level === "landscape" || r.level === "context") return idx.top(elementId);
  const chain = idx.ancestors(elementId);
  const top = chain[chain.length - 1]!;
  if (r.level === "container") return top !== r.scope ? top : elementId === r.scope ? null : chain[chain.length - 2]!; // the container
  // component
  const at = chain.indexOf(r.scope!);
  if (at >= 0) return at === 0 ? null : chain[at - 1]!;
  const system = idx.parentOf(r.scope!);
  return top !== system ? top : elementId === system ? null : chain[chain.length - 2]!; // a sibling container
}

/**
 * The static diagrams that can draw a line between two elements, seven at most: the landscape; the context and the container diagram
 * of the system each end is in (or is); the component diagram of the container each end is directly in. No other has an end in its
 * scope. Whether one of them does draw it is for `boxOn` to say.
 */
export function diagramsOfLine(idx: Index, sourceId: string, destinationId: string): DiagramRef[] {
  const refs = [ref("landscape", null)];
  const systems = new Set([idx.top(sourceId), idx.top(destinationId)]);
  for (const s of systems) if (idx.kindOf(s) === "softwareSystem") refs.push(ref("context", s), ref("container", s));
  const parents = new Set([idx.parentOf(sourceId), idx.parentOf(destinationId)]);
  for (const c of parents) if (c !== null && idx.kindOf(c) === "container") refs.push(ref("component", c));
  return refs;
}

/** What a diagram draws, by the lines of the model: see `drawnOn`. */
interface Drawn {
  nodes: string[];
  /** The lines that it draws as they are. */
  own: Relationship[];
  /** Those that it draws as one between two of its boxes. */
  lifted: Map<string, { a: string; b: string; ids: string[] }>;
}

/** The boxes and the lines of a static diagram. `lines`: the lines of the model that it can draw, in the order of the model. */
function drawnOn(idx: Index, r: DiagramRef, lines: Iterable<Relationship>): Drawn {
  const nodes = scopeOf(idx, r);
  const seen = new Set(nodes);
  const own: Relationship[] = [];
  const lifted: Drawn["lifted"] = new Map();
  for (const rel of lines) {
    const a = boxOn(idx, r, rel.sourceId);
    const b = boxOn(idx, r, rel.destinationId);
    if (a === null || b === null || a === b) continue;
    if (!inScope(idx, r, a) && !inScope(idx, r, b)) continue;
    for (const n of [a, b]) {
      if (!seen.has(n)) {
        seen.add(n);
        nodes.push(n);
      }
    }
    if (a === rel.sourceId && b === rel.destinationId) own.push(rel);
    else {
      const k = `${a}\u0000${b}`;
      if (!lifted.has(k)) lifted.set(k, { a, b, ids: [] });
      lifted.get(k)!.ids.push(rel.id);
    }
  }
  return { nodes, own, lifted };
}

/** The lines of the model for each diagram that can draw them (its key), for who needs all diagrams: to go through every line again for each of them takes seconds in a large model. */
function linesByDiagram(idx: Index): Map<string, Relationship[]> {
  const out = new Map<string, Relationship[]>();
  for (const rel of idx.relationships.values()) {
    for (const { key } of diagramsOfLine(idx, rel.sourceId, rel.destinationId)) {
      const lines = out.get(key);
      if (lines) lines.push(rel);
      else out.set(key, [rel]);
    }
  }
  return out;
}

/** Node IDs and edges shown on a diagram. `lines`: as for `drawnOn`; left out: all lines of the model. */
export function compute(idx: Index, r: DiagramRef, lines: Iterable<Relationship> = idx.relationships.values()): [string[], RawEdge[]] {
  const { nodes, own, lifted: derived } = drawnOn(idx, r, lines);
  const explicit = own.map((rel): RawEdge => {
    const summ = relationshipSummary(rel);
    return {
      id: rel.id,
      source: rel.sourceId,
      target: rel.destinationId,
      description: summ.description,
      technology: summ.technology,
      technologies: summ.technologies,
      kind: summ.kind,
      sensitivityLevel: summ.sensitivityLevel,
      hasNotes: Boolean(summ.notes),
      stageCount: summ.stages.length,
      derived: false,
      relationshipIds: [rel.id],
      detailKey: null,
      drillTargets: [],
      conditions: edgeConditions([summ.condition]),
    };
  });

  const explicitPairs = new Set(explicit.map((e) => `${e.source}\u0000${e.target}`));
  const edges = [...explicit];
  for (const [k, { a, b, ids }] of derived) {
    if (explicitPairs.has(k)) continue;
    const descs = [...new Set(ids.map((i) => idx.relationships.get(i)!.description || ""))].filter((d) => d).sort();
    const techs: string[] = [];
    for (const i of ids) for (const t of relationshipSummary(idx.relationships.get(i)!).technologies) if (!techs.includes(t)) techs.push(t);
    const sortedIds = [...ids].sort();
    edges.push({
      id: `derived:${a}->${b}`,
      source: a,
      target: b,
      description: descs.length === 1 ? descs[0]! : `${ids.length} relationships`,
      technology: techs.join(", "),
      technologies: techs,
      kind: "",
      sensitivityLevel: null,
      hasNotes: false,
      stageCount: 0,
      derived: true,
      relationshipIds: sortedIds,
      detailKey: null,
      drillTargets: [],
      // The union over the relationships behind the line, in the order of their sorted IDs.
      conditions: edgeConditions(sortedIds.map((i) => conditionOf(idx.relationships.get(i)))),
    });
  }
  return [nodes, edges];
}

export function findView(ws: Workspace, key: string): View | undefined {
  for (const list of VIEW_LISTS) {
    const v = ws.views[list].find((x) => x.key === key);
    if (v) return v;
  }
  return undefined;
}

export function positionsOf(view: View | undefined): Map<string, Pt> {
  const out = new Map<string, Pt>();
  if (!view) return out;
  for (const e of view.elements) {
    if (typeof e.x === "number" && typeof e.y === "number") out.set(e.id, { x: e.x / SCALE, y: e.y / SCALE });
  }
  return out;
}

// --------------------------------------------------------------------------- tree, titles, drilling

/** The diagram where an element is drawn as one of its own boxes. */
export function homeKey(idx: Index, elementId: string): string {
  const kind = idx.kindOf(elementId);
  if (kind === "container") return keyFor("container", idx.parentOf(elementId));
  if (kind === "component") return keyFor("component", idx.parentOf(elementId));
  return "landscape";
}

/** Every static diagram that could exist, most detailed level first. */
function candidateRefs(idx: Index): DiagramRef[] {
  const refs: DiagramRef[] = [];
  const systems = idx.ws.model.softwareSystems;
  for (const s of systems) for (const c of s.containers ?? []) refs.push(ref("component", c.id));
  for (const s of systems) refs.push(ref("container", s.id));
  for (const s of systems) refs.push(ref("context", s.id));
  refs.push(ref("landscape", null));
  return refs;
}

/**
 * For each relationship, the most detailed diagram that draws it as a line of its own (or, failing that, one that shows it as part
 * of a derived line). Each is tried on the few diagrams that can draw it, not on every diagram of the model: that made opening one
 * diagram of a large model as slow as computing all of them. Of two diagrams of one level, the first in the order of the model.
 */
export function drawnInMap(idx: Index): Map<string, string> {
  const rank = new Map(candidateRefs(idx).map((r, i) => [r.key, i]));
  const pair = (a: string, b: string): string => `${a}\u0000${b}`;
  // A box stands for itself where it is drawn, so a derived line gives way (see `compute`) wherever a relationship joins its two boxes.
  const explicit = new Set([...idx.relationships.values()].map((rel) => pair(rel.sourceId, rel.destinationId)));
  const drawn = new Map<string, string>();
  for (const rel of idx.relationships.values()) {
    const refs = diagramsOfLine(idx, rel.sourceId, rel.destinationId).sort((x, y) => rank.get(x.key)! - rank.get(y.key)!);
    let derived: string | null = null;
    for (const r of refs) {
      const a = boxOn(idx, r, rel.sourceId);
      const b = boxOn(idx, r, rel.destinationId);
      if (a === null || b === null || a === b || (!inScope(idx, r, a) && !inScope(idx, r, b))) continue;
      if (a === rel.sourceId && b === rel.destinationId) {
        derived = null;
        drawn.set(rel.id, r.key);
        break;
      }
      if (derived === null && !explicit.has(pair(a, b))) derived = r.key;
    }
    if (derived !== null) drawn.set(rel.id, derived);
  }
  return drawn;
}

export function drillKey(idx: Index, elementId: string): string | null {
  const kind = idx.kindOf(elementId);
  if (kind === "softwareSystem") return keyFor("container", elementId);
  if (kind === "container") return keyFor("component", elementId);
  if (kind === "component" && getJson(idx.elements.get(elementId), CODE_KEY).length) return keyFor("code", elementId);
  return null;
}

export function parentKey(idx: Index, r: DiagramRef, drawn: Map<string, string>): string | null {
  switch (r.level) {
    case "landscape":
      return null;
    case "context":
      return "landscape";
    case "container":
      return keyFor("context", r.scope);
    case "component":
      return keyFor("container", idx.parentOf(r.scope!));
    case "connector":
      return drawn.get(r.scope!) ?? "landscape";
    case "code":
      return idx.elements.has(r.scope!) ? homeKey(idx, r.scope!) : keyFor("connector", r.scope);
  }
}

/** An end that is not in the model (a merge in git can leave such a line) has its ID for a name. */
export function relLabel(idx: Index, relId: string): string {
  const rel = idx.relationships.get(relId)!;
  const nameOf = (id: string): string => idx.elements.get(id)?.name ?? id;
  return `${nameOf(rel.sourceId)} → ${nameOf(rel.destinationId)}`;
}

export function scopeName(idx: Index, r: DiagramRef): string {
  if (r.level === "landscape") return "Landscape";
  if (r.level === "connector") return relLabel(idx, r.scope!);
  if (idx.elements.has(r.scope!)) return idx.elements.get(r.scope!)!.name;
  return relLabel(idx, r.scope!);
}

export function titleOf(idx: Index, r: DiagramRef): string {
  return titleFor(r, scopeName(idx, r));
}

/** The title of a diagram whose element or relationship has this name. */
export function titleFor(r: DiagramRef, name: string): string {
  if (r.level === "landscape") return "System landscape";
  const suffix: Record<string, string> = {
    context: "context",
    container: "containers",
    component: "components",
    code: "code",
    connector: "connector detail",
  };
  return `${name} — ${suffix[r.level]}`;
}

export function breadcrumb(idx: Index, r: DiagramRef, drawn: Map<string, string>): Crumb[] {
  const chain: DiagramRef[] = [];
  let cur: DiagramRef | null = r;
  while (cur && chain.length < 8) {
    chain.push(cur);
    const pk = parentKey(idx, cur, drawn);
    const next = pk ? parseKey(pk) : null;
    cur = next && validRef(idx, next) ? next : null;
  }
  return chain.reverse().map((c) => ({ key: c.key, label: scopeName(idx, c), level: c.level, c4: C4_OF_LEVEL[c.level] ?? "" }));
}

/** Element types the canvas can create on this diagram. */
export function addableKinds(r: DiagramRef): string[] {
  if (r.level === "landscape" || r.level === "context") return ["person", "softwareSystem"];
  if (r.level === "container") return ["container", "person", "softwareSystem"];
  if (r.level === "component") return ["component", "person", "softwareSystem"];
  if (r.level === "connector") return ["stage"];
  return [];
}

/** The addable kinds that only show on this diagram when created together with a relationship to
 *  an element drawn in scope here (the system on a context diagram, a container or component inside
 *  the boundary on a container or component diagram): a person or software system sits at the top
 *  level, and these diagrams show only the scope's insides plus what is connected to them. */
export function connectRequiredKinds(r: DiagramRef): string[] {
  if (r.level === "context" || r.level === "container" || r.level === "component") return ["person", "softwareSystem"];
  return [];
}

// --------------------------------------------------------------------------- diagram payload

/** What every diagram of a version is drawn from. Who draws several of them makes it once: on a large model it takes longer than the drawing. */
export interface DrawnFrom {
  readonly idx: Index;
  /** `drawnInMap`, worked out when it is first asked for. */
  readonly drawn: Map<string, string>;
}

export function drawnFrom(ws: Workspace): DrawnFrom {
  const idx = buildIndex(ws);
  let drawn: Map<string, string> | undefined;
  return {
    idx,
    get drawn() {
      return (drawn ??= drawnInMap(idx));
    },
  };
}

export function diagram(ws: Workspace, key: string, sidecar?: Sidecar | null, codeRoot?: CodeInput, from: DrawnFrom = drawnFrom(ws)): Diagram | null {
  const { idx } = from;
  const r = parseKey(key);
  if (!r || !validRef(idx, r)) return null;
  const { drawn } = from;
  let d: RawDiagram;
  if (r.level === "connector") d = connectorDiagram(idx, r);
  else if (r.level === "code") d = codeDiagram(idx, r, codeRoot ?? null);
  else d = staticDiagram(ws, idx, r, drawn);
  d.breadcrumb = breadcrumb(idx, r, drawn);
  d.c4 = C4_OF_LEVEL[r.level] ?? "";
  d.addable = addableKinds(r);
  d.connectRequired = connectRequiredKinds(r);
  return decorate(d, sidecar ?? null);
}

function staticDiagram(ws: Workspace, idx: Index, r: DiagramRef, drawn: Map<string, string>): RawDiagram {
  const [nodeIds, edges] = compute(idx, r);
  const pos = positionsOf(findView(ws, r.key));
  const scopeSet = new Set(scopeOf(idx, r));
  const nodes: RawNode[] = nodeIds.map((n) => ({
    ...elementSummary(idx, n),
    inScope: scopeSet.has(n),
    position: pos.get(n) ?? null,
    drillKey: drillKey(idx, n),
  }));
  for (const e of edges) {
    if (e.derived) {
      e.detailKey = null;
      e.drillTargets = drillTargets(idx, e.relationshipIds, drawn);
    } else {
      e.detailKey = keyFor("connector", e.id);
      e.drillTargets = [];
    }
  }
  const boundary = r.level === "container" || r.level === "component" ? { id: r.scope!, name: idx.elements.get(r.scope!)!.name, kind: idx.kindOf(r.scope!) } : null;
  const d: RawDiagram = { key: r.key, level: r.level, scope: r.scope, title: titleOf(idx, r), boundary, nodes, edges };
  const view = findView(ws, r.key);
  const stickies = stickiesOf(view);
  if (stickies.length) d.stickies = stickies;
  const attachments = attachmentsOf(view);
  if (attachments.length) d.attachments = attachments;
  return d;
}

function drillTargets(idx: Index, relIds: string[], drawn: Map<string, string>): DrillTarget[] {
  const out: DrillTarget[] = [];
  for (const rid of relIds) {
    const key = drawn.get(rid);
    const r = key ? parseKey(key) : null;
    if (!key || !r) continue;
    out.push({
      relationshipId: rid,
      key,
      title: titleOf(idx, r),
      label: relLabel(idx, rid),
      description: idx.relationships.get(rid)!.description || "",
    });
  }
  return out;
}

/** Attach styles, box sizes and edge geometry from the sidecar. */
export function decorate(d: RawDiagram, sidecar: Sidecar | null): Diagram {
  const layout = sidecar?.layouts[d.key];
  for (const n of d.nodes) {
    const style = sidecar?.styles[n.id];
    n.style = (style ? styleData(style) : {}) as Style;
    const size = layout?.sizes[n.id];
    n.size = size ? { w: size.w, h: size.h } : null;
    if (!n.position && layout?.positions[n.id]) {
      const p = layout.positions[n.id]!;
      n.position = { x: p.x, y: p.y };
    }
  }
  for (const e of d.edges) {
    const style = sidecar?.styles[e.id];
    e.style = (style ? styleData(style) : {}) as Style;
    // A code line whose file was guessed (dashed) or is not known (dotted) looks different until a style says otherwise.
    if (e.codeEnd && e.codeEnd !== "set" && !e.style.strokeStyle) e.style = { ...e.style, strokeStyle: e.codeEnd === "guessed" ? "dashed" : "dotted" };
    const lay = layout?.edges[e.id];
    e.layout = lay ? edgeLayoutData(lay) : {};
  }
  return { ...d, lineShape: isLineShape(layout?.lineShape) ? layout.lineShape : null, lineTechnology: layout?.lineTechnology !== false } as Diagram;
}

// --------------------------------------------------------------------------- diagram list

/** Diagrams kept as Structurizr views: the landscape, every system with containers, every
 *  container with components, and any such diagram that already has a stored view (i.e. was
 *  opened and laid out). Other diagrams are still reachable by drilling down. */
export function diagramRefs(idx: Index): DiagramRef[] {
  const refs = [ref("landscape", null)];
  for (const s of idx.ws.model.softwareSystems) {
    if (s.containers?.length) {
      refs.push(ref("context", s.id));
      refs.push(ref("container", s.id));
    }
    for (const c of s.containers ?? []) if (c.components?.length) refs.push(ref("component", c.id));
  }
  const have = new Set(refs.map((r) => r.key));
  for (const v of allViews(idx.ws)) {
    const r = parseKey(v.key);
    if (r && !have.has(r.key) && r.level in VIEW_LIST_OF_LEVEL && validRef(idx, r)) {
      refs.push(r);
      have.add(r.key);
    }
  }
  return refs;
}

/** The sidebar tree: C1 landscape and contexts, C2 containers, C3 components, C4 code.
 *  Every software system is listed with its context and containers diagrams (the one that opens
 *  when the system is double-clicked), even before it has containers; only those stored as views
 *  (`diagramRefs`) are written to the workspace. */
export function diagramList(ws: Workspace, from: DrawnFrom = drawnFrom(ws)): DiagramInfo[] {
  const { idx, drawn } = from;
  const refs = new Map<string, DiagramRef>();
  const put = (r: DiagramRef) => refs.set(r.key, r);
  put(ref("landscape", null));
  for (const s of idx.ws.model.softwareSystems) {
    put(ref("context", s.id));
    put(ref("container", s.id));
  }
  for (const r of diagramRefs(idx)) put(r);
  // Code diagrams for mapped elements; connector details for connectors with stages or code.
  for (const [elId, el] of idx.elements) if (getJson(el, CODE_KEY).length) put(ref("code", elId));
  for (const [rid, rel] of idx.relationships) {
    if (getJson(rel, STAGES_KEY).length || getJson(rel, CODE_KEY).length) put(ref("connector", rid));
    if (getJson(rel, CODE_KEY).length) put(ref("code", rid));
  }
  // Make sure every diagram's parent is in the list too.
  let changed = true;
  while (changed) {
    changed = false;
    for (const r of [...refs.values()]) {
      const pk = parentKey(idx, r, drawn);
      if (pk && !refs.has(pk)) {
        const pref = parseKey(pk);
        if (pref && validRef(idx, pref)) {
          refs.set(pk, pref);
          changed = true;
        }
      }
    }
  }
  const children = new Map<string | null, DiagramRef[]>();
  for (const r of refs.values()) {
    const pk = parentKey(idx, r, drawn);
    if (!children.has(pk)) children.set(pk, []);
    children.get(pk)!.push(r);
  }
  const out: DiagramInfo[] = [];
  const walk = (pk: string | null, depth: number) => {
    for (const r of children.get(pk) ?? []) {
      out.push({
        key: r.key,
        level: r.level,
        scope: r.scope,
        title: titleOf(idx, r),
        label: scopeName(idx, r),
        parentKey: pk,
        c4: C4_OF_LEVEL[r.level] ?? "",
        depth,
      });
      walk(r.key, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

// --------------------------------------------------------------------------- Structurizr views

/** The view of a diagram as dp makes it, for one that has none stored. */
function viewFor(r: DiagramRef, title: string): View {
  const v: View = { key: r.key, description: title, properties: { [LEVEL_PROPERTY]: r.level }, elements: [], relationships: [] };
  if (r.level === "context" || r.level === "container") v.softwareSystemId = r.scope;
  else if (r.level === "component") v.containerId = r.scope;
  return v;
}

export function ensureView(ws: Workspace, idx: Index, r: DiagramRef): View {
  const existing = findView(ws, r.key);
  if (existing) return existing;
  const v = viewFor(r, titleOf(idx, r));
  ws.views[VIEW_LIST_OF_LEVEL[r.level]!].push(v);
  return v;
}

/**
 * Whether a view holds nothing but what dp gives it by itself (`viewFor`, `renumber`), which it does when somebody only opens the diagram.
 * What the diagram shows does not count: `syncViews` lists that anew. Its title may hold the name that its element had then.
 */
export function onlyFromDp(view: Obj): boolean {
  const r = parseKey(String(view.key));
  if (!r || !(r.level in VIEW_LIST_OF_LEVEL)) return false;
  const { order: _order, description, properties, elements: _elements, relationships: _relationships, ...rest } = view;
  const own = viewFor(r, "");
  const within = (a: Obj, b: Obj): boolean => Object.keys(a).every((k) => a[k] === b[k]);
  return within(rest, own) && (!isObj(properties) || within(properties, own.properties ?? {})) && (!description || String(description).endsWith(titleFor(r, "")));
}

export class UnknownDiagram extends Error {}

/** Store UI positions (UI units) for elements on a diagram or flow. */
export function setPositions(ws: Workspace, key: string, positions: Record<string, Pt>): void {
  const idx = buildIndex(ws);
  const r = parseKey(key);
  let view: View | undefined;
  if (r && r.level in VIEW_LIST_OF_LEVEL && validRef(idx, r)) view = ensureView(ws, idx, r);
  else {
    view = findView(ws, key);
    if (!view) throw new UnknownDiagram(key);
  }
  const byId = new Map(view.elements.map((e) => [e.id, e]));
  for (const [elementId, p] of Object.entries(positions)) {
    if (!idx.elements.has(elementId)) continue;
    let ev = byId.get(elementId);
    if (!ev) {
      ev = { id: elementId };
      view.elements.push(ev);
      byId.set(elementId, ev);
    }
    ev.x = roundHalfEven(p.x * SCALE);
    ev.y = roundHalfEven(p.y * SCALE);
  }
}

/** The sticky notes of a view as the API sends them (known fields only). */
export function stickiesOf(view: View | undefined): Sticky[] {
  return readStickies(view).map((s) => (s.on === undefined ? { id: s.id, text: s.text, x: s.x, y: s.y } : { id: s.id, text: s.text, x: s.x, y: s.y, on: s.on }));
}

/** Make every designPerspectives view list exactly the elements and explicit relationships its
 *  diagram shows, so Structurizr renders the same content. Keeps stored positions. A sticky note stuck to
 *  something the diagram no longer shows becomes a free note where it was drawn (stickyData.ts). */
export function syncViews(ws: Workspace): void {
  const idx = buildIndex(ws);
  const ends = endsIn(idx);
  const lines = linesByDiagram(idx);
  for (const r of diagramRefs(idx)) {
    const view = ensureView(ws, idx, r);
    const { nodes, own } = drawnOn(idx, r, lines.get(r.key) ?? []);
    if (view.properties) {
      const shown = new Set([...nodes, ...own.map((e) => e.id)]);
      freeStickies(view, (id) => shown.has(id), anchorOn(view, ends));
    }
    const old = new Map(view.elements.map((e) => [e.id, e]));
    view.elements = nodes.map((n) => old.get(n) ?? { id: n });
    const oldRels = new Map(view.relationships.map((x) => [x.id, x]));
    view.relationships = own.map((e) => oldRels.get(e.id) ?? { id: e.id });
  }
  renumber(ws);
}

/** Give views without an `order` the next free number (Structurizr shows views in this order). */
function renumber(ws: Workspace): void {
  let n = 0;
  for (const v of allViews(ws)) if (typeof v.order === "number" && v.order > n) n = v.order;
  for (const list of VIEW_LISTS) {
    for (const v of ws.views[list]) {
      if (v.order === null || v.order === undefined) v.order = ++n;
    }
  }
}

/** Drop sidecar entries (styles, layouts, pins) that refer to things that no longer exist. */
export function prune(ws: Workspace, sidecar: Sidecar): void {
  const idx = buildIndex(ws);
  const keep = <T>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([k]) => idStillValid(idx, k)));
  sidecar.styles = keep(sidecar.styles);
  const layouts: Sidecar["layouts"] = {};
  for (const [key, lay] of Object.entries(sidecar.layouts)) {
    if (!keyIsValid(ws, idx, key)) continue;
    lay.sizes = keep(lay.sizes);
    lay.positions = keep(lay.positions);
    lay.edges = keep(lay.edges);
    layouts[key] = lay;
  }
  sidecar.layouts = layouts;
  if (sidecar.pinned !== undefined)
    setPins(
      sidecar,
      readPins(sidecar).keys.filter((key) => keyIsValid(ws, idx, key)),
    );
}

// --------------------------------------------------------------------------- moving an element

/** Where elements and lines are drawn on a static diagram: node ID -> in scope?, and the line IDs. */
type Placement = Map<string, { nodes: Map<string, boolean>; edges: Set<string> }>;

/** Static diagrams that keep layout data (a stored view or a sidecar layout). */
function laidOutRefs(ws: Workspace, idx: Index, sc: Sidecar): DiagramRef[] {
  const keys = new Set([...allViews(ws).map((v) => v.key), ...Object.keys(sc.layouts)]);
  const out: DiagramRef[] = [];
  for (const k of keys) {
    const r = parseKey(k);
    if (r && r.level in VIEW_LIST_OF_LEVEL && validRef(idx, r)) out.push(r);
  }
  return out;
}

function placement(ws: Workspace, sc: Sidecar): Placement {
  const idx = buildIndex(ws);
  const out: Placement = new Map();
  const lines = linesByDiagram(idx);
  for (const r of laidOutRefs(ws, idx, sc)) {
    const [nodeIds, edges] = compute(idx, r, lines.get(r.key) ?? []);
    const scope = new Set(scopeOf(idx, r));
    out.set(r.key, { nodes: new Map(nodeIds.map((n) => [n, scope.has(n)])), edges: new Set(edges.map((e) => e.id)) });
  }
  return out;
}

/**
 * Move an element to another parent (`ops.moveElement`) and forget layout that no longer fits:
 * on every laid-out diagram, a box that is no longer drawn there, or is now drawn on the other side
 * of the boundary (a container that moved out of the system becomes an outside box), loses its
 * stored position and size; a line that is no longer drawn loses its stored shape. `syncViews` (run
 * after every edit) then drops view entries of elements a diagram no longer shows. Nothing else
 * refers to an element's place: its ID, relationships, styles, flows and connector stages stay.
 */
export function moveWithLayout(ws: Workspace, sc: Sidecar, elementId: string, parentId: string): void {
  const before = placement(ws, sc);
  moveElement(ws, elementId, parentId);
  const after = placement(ws, sc);
  const moved = (key: string, id: string) => {
    const a = before.get(key)?.nodes.get(id);
    return a !== undefined && a !== after.get(key)?.nodes.get(id);
  };
  const ends = endsIn(buildIndex(ws));
  for (const list of VIEW_LISTS) {
    for (const v of ws.views[list]) {
      if (!before.has(v.key)) continue;
      // Notes on a box that leaves this diagram become free notes while its old position is still known.
      const now = after.get(v.key);
      if (v.properties) freeStickies(v, (id) => Boolean(now && (now.nodes.has(id) || now.edges.has(id))), anchorOn(v, ends));
      for (const e of v.elements) {
        if (moved(v.key, e.id)) {
          delete e.x;
          delete e.y;
        }
      }
    }
  }
  for (const [key, lay] of Object.entries(sc.layouts)) {
    if (!before.has(key)) continue;
    for (const id of Object.keys(lay.sizes)) if (moved(key, id)) delete lay.sizes[id];
    for (const id of Object.keys(lay.positions)) if (moved(key, id)) delete lay.positions[id];
    const was = before.get(key)!.edges;
    const now = after.get(key)?.edges ?? new Set<string>();
    for (const id of Object.keys(lay.edges)) if (was.has(id) && !now.has(id)) delete lay.edges[id];
  }
}
