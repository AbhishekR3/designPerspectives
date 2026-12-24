/**
 * Model metrics (COD-12, Wave 7): how the parts of the model depend on each other, computed from its relationships and never
 * from code. Pure: the model in, numbers out; nothing is stored.
 *
 * Each software system, container and component is measured on the diagram where it is one of the parts: a system on the
 * landscape, a container on its system's container diagram, a component on its container's component diagram. The ends of a
 * relationship are lifted to the boxes of that diagram by the diagrams' own rule (`boxOn` in diagrams.ts), so a number is the
 * number of boxes the diagram draws a line from or to:
 *
 * - Ca, afferent coupling: the boxes with a line to it (they depend on it). A line A → B means that A depends on B.
 * - Ce, efferent coupling: the boxes it has a line to (it depends on them).
 * - Instability = Ce ÷ (Ca + Ce), null when both are 0.
 * - Cycle: a group of boxes that each get to every other one over the lines (a strongly connected component of more than one
 *   box), or a box with a line to itself. People count in Ca and Ce and are in no cycle, so no cycle runs through a person: a
 *   system that sends a user an e-mail is not one the user depends on in that sense.
 *
 * What follows from it: another software system is one box on a container or component diagram, and so one in Ca and Ce, however
 * many of its containers a line leads to; a line between an element and what it is inside of counts nowhere; a cycle over the line
 * between two other systems shows at the level of the systems, since no container diagram draws that line.
 *
 * No limits here: what is too many is for the rules (Wave 8).
 */

import { boxOn, diagramsOfLine, homeKey, inScope, type DiagramRef, type RefLevel } from "./diagrams.js";
import { buildIndex, ModelError, type Index } from "./modelEdits.js";
import type { Workspace } from "./workspace.js";
import { METRIC_LEVELS, type LevelMetrics, type MetricBefore, type MetricExample, type MetricLevel, type MetricRow, type MetricsResponse } from "../shared/types.js";

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Ce ÷ (Ca + Ce); null when nothing depends on it and it depends on nothing. */
export const instabilityOf = (ca: number, ce: number): number | null => (ca + ce === 0 ? null : ce / (ca + ce));

/** Who depends on whom, without repeats and without lines of a node to itself. */
export interface CouplingGraph {
  /** Node → the nodes that depend on it (Ca is their number). */
  into: ReadonlyMap<string, ReadonlySet<string>>;
  /** Node → the nodes it depends on (Ce is their number). */
  outOf: ReadonlyMap<string, ReadonlySet<string>>;
  /** Each cycle as its nodes by ID, the cycles by their first node. */
  cycles: string[][];
}

/**
 * The coupling of a graph: `[from, to]` says that `from` depends on `to`. An edge from a node to itself counts in no number and
 * makes a cycle of one, unless the node is in a larger one. `inCycles`: whether a node can be in a cycle (default: each can).
 * Linear in nodes and edges, but for sorting the cycles. The import's scan tab uses it for folders (src/import/scanMetrics.ts).
 */
export function coupling(edges: Iterable<readonly [from: string, to: string]>, inCycles: (node: string) => boolean = () => true): CouplingGraph {
  const into = new Map<string, Set<string>>();
  const outOf = new Map<string, Set<string>>();
  const toItself = new Set<string>();
  const put = (map: Map<string, Set<string>>, key: string, value: string): void => {
    const set = map.get(key);
    if (set) set.add(value);
    else map.set(key, new Set([value]));
  };
  for (const [from, to] of edges) {
    if (from === to) {
      if (inCycles(from)) toItself.add(from);
      continue;
    }
    put(outOf, from, to);
    put(into, to, from);
  }
  const cycles = loops(outOf, inCycles);
  const looped = new Set(cycles.flat());
  for (const node of toItself) if (!looped.has(node)) cycles.push([node]);
  for (const c of cycles) c.sort(byId);
  cycles.sort((a, b) => byId(a[0]!, b[0]!));
  return { into, outOf, cycles };
}

/**
 * The strongly connected components of more than one node (Tarjan's algorithm). Not recursive: a chain of 5,000 nodes would be
 * 5,000 calls deep.
 */
function loops(outOf: ReadonlyMap<string, ReadonlySet<string>>, counts: (node: string) => boolean): string[][] {
  const found: string[][] = [];
  const order = new Map<string, number>();
  const lowest = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const next = (node: string): Iterator<string> => (outOf.get(node) ?? new Set<string>()).values();
  for (const start of outOf.keys()) {
    if (order.has(start) || !counts(start)) continue;
    const walk: { node: string; next: Iterator<string> }[] = [];
    const enter = (node: string): void => {
      order.set(node, order.size);
      lowest.set(node, order.get(node)!);
      stack.push(node);
      onStack.add(node);
      walk.push({ node, next: next(node) });
    };
    const reaches = (node: string, n: number): void => {
      if (n < lowest.get(node)!) lowest.set(node, n);
    };
    enter(start);
    while (walk.length) {
      const at = walk[walk.length - 1]!;
      const step = at.next.next();
      if (!step.done) {
        const to = step.value;
        if (!counts(to)) continue;
        if (!order.has(to)) enter(to);
        else if (onStack.has(to)) reaches(at.node, order.get(to)!);
        continue;
      }
      walk.pop();
      if (walk.length) reaches(walk[walk.length - 1]!.node, lowest.get(at.node)!);
      if (lowest.get(at.node) !== order.get(at.node)) continue;
      const members: string[] = [];
      for (let node = ""; node !== at.node;) {
        node = stack.pop()!;
        onStack.delete(node);
        members.push(node);
      }
      if (members.length > 1) found.push(members);
    }
  }
  return found;
}

// ---------------------------------------------------------------- the model

const NONE: ReadonlySet<string> = new Set();
const LEVEL_OF: Partial<Record<string, MetricLevel>> = { softwareSystem: "system", container: "container", component: "component" };
/** The diagrams the elements of a level are parts of. A context diagram measures nothing: it is a piece of the landscape. */
const MEASURED: Partial<Record<RefLevel, MetricLevel>> = { landscape: "system", container: "container", component: "component" };

export type ModelMetrics = Pick<MetricsResponse, "levels" | "examples">;

/** The figures with who is behind them. Not for an answer of the API: `modelMetrics` is. */
export interface MeasuredModel extends ModelMetrics {
  /** The boxes counted in the Ca (`dependents`) and the Ce (`dependsOn`) of an element, in the order of the model. */
  neighbours: (id: string) => { dependents: string[]; dependsOn: string[] };
}

/** The figures of a model, as the API answers them: `measureModel` without who is behind them. */
export function modelMetrics(idx: Index, opts: { hidden?: ReadonlySet<string> } = {}): ModelMetrics {
  const { levels, examples } = measureModel(idx, opts);
  return { levels, examples };
}

/**
 * The figures of every software system, container and component. `hidden`: elements that a person may not see (Wave 19), with what
 * is inside them: they have no figures, and a line with such an end counts for nobody, so no figure tells of it.
 *
 * A line with an end that is not in the model counts nowhere. A line from an element to itself, which dp refuses to make but a file
 * can hold, is a cycle of one. The work grows with the elements and the lines: each line is looked at on the few diagrams that can draw it.
 */
export function measureModel(idx: Index, opts: { hidden?: ReadonlySet<string> } = {}): MeasuredModel {
  const hidden = opts.hidden ?? NONE;
  const shown = (id: string): boolean => idx.elements.has(id) && !(hidden.size && idx.ancestors(id).some((a) => hidden.has(a)));
  const person = (id: string): boolean => idx.kindOf(id) === "person";

  /** What the lines join on each diagram that measures something, by its key. */
  const drawings = new Map<string, { ref: DiagramRef; pairs: Map<string, [from: string, to: string]> }>();
  /** Element → how many relationships its figures come from. */
  const linesOf = new Map<string, number>();
  const counted: Record<MetricLevel, number> = { system: 0, container: 0, component: 0 };
  const count = (id: string) => linesOf.set(id, (linesOf.get(id) ?? 0) + 1);

  for (const rel of idx.relationships.values()) {
    const { sourceId, destinationId } = rel;
    if (!shown(sourceId) || !shown(destinationId)) continue;
    const levels = new Set<MetricLevel>();
    for (const ref of diagramsOfLine(idx, sourceId, destinationId)) {
      const level = MEASURED[ref.level];
      if (!level) continue;
      const a = boxOn(idx, ref, sourceId);
      const b = boxOn(idx, ref, destinationId);
      if (a === null || b === null) continue;
      // Both ends in one box: a line inside it, which counts for nobody here, unless the box itself is both ends.
      if (a === b && !(sourceId === destinationId && a === sourceId && inScope(idx, ref, a))) continue;
      const parts = [...new Set([a, b])].filter((box) => inScope(idx, ref, box) && !person(box)); // a line between two people measures nothing
      if (!parts.length) continue;
      const drawing = drawings.get(ref.key) ?? { ref, pairs: new Map<string, [string, string]>() };
      drawings.set(ref.key, drawing);
      drawing.pairs.set(`${a}\u0000${b}`, [a, b]);
      parts.forEach(count);
      levels.add(level);
    }
    for (const l of levels) counted[l]++;
  }

  const levels = Object.fromEntries(METRIC_LEVELS.map((l): [MetricLevel, LevelMetrics] => [l, { lines: counted[l], rows: [], cycles: [] }])) as Record<MetricLevel, LevelMetrics>;
  const graphs = new Map<string, CouplingGraph>();
  const cycleOf = new Map<string, string>();
  for (const { ref, pairs } of [...drawings.values()].sort((x, y) => byId(x.ref.key, y.ref.key))) {
    const graph = coupling(pairs.values(), (id) => !person(id));
    graphs.set(ref.key, graph);
    for (const members of graph.cycles) {
      const id = `${ref.key}:${members[0]!}`;
      const outside = members.filter((m) => !inScope(idx, ref, m));
      levels[MEASURED[ref.level]!].cycles.push({ id, diagram: ref.key, members, outside });
      for (const m of members) if (inScope(idx, ref, m)) cycleOf.set(m, id);
    }
  }

  const place = new Map([...idx.elements.keys()].map((id, i) => [id, i]));
  const inOrder = (ids: ReadonlySet<string> | undefined): string[] => [...(ids ?? [])].sort((a, b) => place.get(a)! - place.get(b)!);
  const best: Partial<Record<MetricLevel, MetricRow>> = {};
  for (const id of idx.elements.keys()) {
    const level = LEVEL_OF[idx.kindOf(id)];
    if (!level || !shown(id)) continue;
    const graph = graphs.get(homeKey(idx, id));
    const ca = graph?.into.get(id)?.size ?? 0;
    const ce = graph?.outOf.get(id)?.size ?? 0;
    const row: MetricRow = { id, ca, ce, instability: instabilityOf(ca, ce), lines: linesOf.get(id) ?? 0, cycle: cycleOf.get(id) ?? null };
    levels[level].rows.push(row);
    const top = best[level];
    if (ca && ce && (!top || ca + ce > top.ca + top.ce)) best[level] = row;
  }
  const neighbours: MeasuredModel["neighbours"] = (id) => {
    const graph = idx.elements.has(id) ? graphs.get(homeKey(idx, id)) : undefined;
    return { dependents: inOrder(graph?.into.get(id)), dependsOn: inOrder(graph?.outOf.get(id)) };
  };
  const example = (row: MetricRow | undefined): MetricExample | null => (row ? { id: row.id, ...neighbours(row.id) } : null);
  return { neighbours, levels, examples: { system: example(best.system), container: example(best.container), component: example(best.component) } };
}

/** The elements of `now` whose figures are others in `then`, in the order of `now`: a cycle counts as another one when it has other members. */
export function changedFigures(now: ModelMetrics, then: ModelMetrics): { id: string; was: MetricBefore | null }[] {
  /** A number for each set of members, the same in both versions, so that the rows of a long cycle do not each compare its members. */
  const groups = new Map<string, number>();
  const groupOf = (members: readonly string[]): number => {
    const key = members.join("\u0000");
    return groups.get(key) ?? groups.set(key, groups.size).size - 1;
  };
  const figures = (m: ModelMetrics): Map<string, { is: MetricBefore; group: number | null }> => {
    const out = new Map<string, { is: MetricBefore; group: number | null }>();
    for (const level of METRIC_LEVELS) {
      const { rows, cycles } = m.levels[level];
      const cycleOf = new Map(cycles.map((c) => [c.id, { size: c.members.length, group: groupOf(c.members) }]));
      for (const r of rows) {
        const cycle = r.cycle === null ? undefined : cycleOf.get(r.cycle);
        out.set(r.id, { is: { ca: r.ca, ce: r.ce, instability: r.instability, cycle: cycle?.size ?? 0 }, group: cycle?.group ?? null });
      }
    }
    return out;
  };
  const before = figures(then);
  return [...figures(now)].flatMap(([id, { is, group }]): { id: string; was: MetricBefore | null }[] => {
    const old = before.get(id);
    if (!old) return [{ id, was: null }];
    const was = old.is;
    if (was.ca === is.ca && was.ce === is.ce && old.group === group) return [];
    return [{ id, was: was.cycle && was.cycle === is.cycle && old.group !== group ? { ...was, otherCycle: true } : was }];
  });
}

/** The figures of a model that cannot be measured. */
export const NO_METRICS: ModelMetrics = {
  levels: { system: { lines: 0, rows: [], cycles: [] }, container: { lines: 0, rows: [], cycles: [] }, component: { lines: 0, rows: [], cycles: [] } },
  examples: { system: null, container: null, component: null },
};

/**
 * The answer of `GET /api/metrics` and of `dp metrics`: the figures of a version, and what was other in the version it is compared
 * with. Two objects that share an ID make a model that cannot be measured: then `problem` says so. `hidden` of each version is its own.
 */
export function metricsResponse(
  shown: { workspace: Workspace; hidden?: ReadonlySet<string> },
  compared?: { workspace: Workspace; title: string; hidden?: ReadonlySet<string> } | null,
): MetricsResponse {
  const measure = (at: { workspace: Workspace; hidden?: ReadonlySet<string> }): ModelMetrics | string => {
    try {
      return modelMetrics(buildIndex(at.workspace), { hidden: at.hidden });
    } catch (e) {
      if (e instanceof ModelError) return e.message;
      throw e;
    }
  };
  const now = measure(shown);
  if (typeof now === "string") return { ...NO_METRICS, before: null, problem: `The model cannot be measured until this is fixed: ${now}` };
  if (!compared) return { ...now, before: null };
  const then = measure(compared);
  if (typeof then === "string") return { ...now, before: null, problem: `The version compared with cannot be measured: ${then}` };
  return { ...now, before: { title: compared.title, changed: changedFigures(now, then) } };
}
