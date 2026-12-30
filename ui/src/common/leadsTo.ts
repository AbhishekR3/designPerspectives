/**
 * What a box leads to, for the menu of its badge: the diagram inside, and the flows, connectors, code diagrams and decisions of the element
 * or of a part inside it. Pure: no React, no DOM.
 *
 * A diagram is listed only when the version shown has it (a static export and a role's version have fewer) and the lens shows its level.
 */

import type { DiagramInfo, DiagramLevel, DiagramNode, ElementSummary, Flow, Relationship, DecisionSummary } from "../../../src/shared/types.js";

export interface LeadsToInput {
  elements: readonly Pick<ElementSummary, "id" | "parentId" | "kind" | "name">[];
  relationships: readonly Pick<Relationship, "id" | "sourceId" | "destinationId" | "stages">[];
  diagrams: readonly Pick<DiagramInfo, "key" | "level" | "scope" | "label">[];
  flows: readonly (Pick<Flow, "key" | "title"> & { steps: readonly { relationshipId: string }[] })[];
  decisions: readonly Pick<DecisionSummary, "id" | "title" | "affects">[];
}

export type LeadKind = "inside" | "flows" | "connectors" | "code" | "decisions";

/** A diagram (its key) or a decision (its ID) to go to. */
export interface Lead {
  id: string;
  name: string;
}

export interface LeadEntry {
  kind: LeadKind;
  label: string;
  /** How many are behind the entry; null where the label names the one thing, or there is nothing to count. */
  count: number | null;
  to: Lead[];
}

export type LeadsTo = (box: Pick<DiagramNode, "id" | "drillKey" | "childCount">) => LeadEntry[];

const WORDS: Record<Exclude<LeadKind, "inside">, [one: string, many: string]> = {
  flows: ["Flow", "Flows"],
  connectors: ["Connector", "Connectors"],
  code: ["Code", "Code"],
  decisions: ["Decision", "Decisions"],
};

/** Built once for a state and a lens, so that asking about a box costs a look-up and no walk through the model. */
export function leadsToIndex(input: LeadsToInput, shows: (level: DiagramLevel) => boolean): LeadsTo {
  const elements = new Map(input.elements.map((e) => [e.id, e]));
  /** For each element: what it, or a part inside it, leads to. */
  const found = { flows: new Map<string, Map<string, string>>(), connectors: new Map<string, Map<string, string>>(), code: new Map(), decisions: new Map<string, Map<string, string>>() };
  const add = (kind: keyof typeof found, elementId: string, id: string, name: string) => {
    const seen = new Set<string>();
    for (let e = elements.get(elementId); e && !seen.has(e.id); e = e.parentId ? elements.get(e.parentId) : undefined) {
      seen.add(e.id);
      let of = found[kind].get(e.id);
      if (!of) found[kind].set(e.id, (of = new Map()));
      of.set(id, name);
    }
  };

  const relationships = new Map(input.relationships.map((r) => [r.id, r]));
  const diagrams = new Map(input.diagrams.map((d) => [d.key, d]));
  const flowKeys = new Set<string>();
  for (const flow of input.flows) {
    // Of two flows with one key only the first is drawn, and a key of a static diagram opens that diagram.
    if (flowKeys.has(flow.key) || diagrams.has(flow.key) || !shows("flow")) continue;
    flowKeys.add(flow.key);
    for (const step of flow.steps) {
      const r = relationships.get(step.relationshipId);
      if (!r) continue;
      add("flows", r.sourceId, flow.key, flow.title);
      add("flows", r.destinationId, flow.key, flow.title);
    }
  }
  for (const r of input.relationships) {
    const d = r.stages.length ? diagrams.get(`connector-${r.id}`) : undefined;
    if (!d || !shows("connector")) continue;
    add("connectors", r.sourceId, d.key, d.label);
    add("connectors", r.destinationId, d.key, d.label);
  }
  for (const d of input.diagrams) {
    const of = d.level === "code" && d.scope ? elements.get(d.scope) : undefined;
    if (of?.kind === "component" && shows("code")) add("code", of.id, d.key, of.name);
  }
  for (const d of input.decisions) for (const id of d.affects) add("decisions", id, d.id, `${d.id} ${d.title}`);

  const byName = (a: Lead, b: Lead) => a.name.localeCompare(b.name, "en") || (a.id < b.id ? -1 : 1);
  // The canvas asks again for every box while one is dragged.
  const made = new WeakMap<object, LeadEntry[]>();
  return (box) => {
    const had = made.get(box);
    if (had) return had;
    const out: LeadEntry[] = [];
    made.set(box, out);
    // As a double-click has it: the lens does not take it away.
    if (box.drillKey) {
      const code = box.drillKey.startsWith("code-");
      out.push({ kind: "inside", label: code ? "Code diagram" : "Diagram inside", count: box.childCount || null, to: [{ id: box.drillKey, name: elements.get(box.id)?.name ?? box.id }] });
    }
    for (const kind of ["flows", "connectors", "code", "decisions"] as const) {
      const to = [...((found[kind].get(box.id) as Map<string, string> | undefined) ?? [])].map(([id, name]) => ({ id, name })).filter((l) => l.id !== box.drillKey);
      if (!to.length) continue;
      if (kind !== "decisions") to.sort(byName);
      const [one, many] = WORDS[kind];
      out.push({ kind, label: to.length === 1 ? `${one}: ${to[0]!.name}` : many, count: to.length === 1 ? null : to.length, to });
    }
    return out;
  };
}

/** Whether there is something besides the diagram inside, which a double-click already opens. */
export const leadsElsewhere = (entries: readonly LeadEntry[]): boolean => entries.some((e) => e.kind !== "inside");
