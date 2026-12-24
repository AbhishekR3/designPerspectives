/** The words for an object of the model by its ID: an element's name, or "A → B: description" for a relationship. */

import type { ElementSummary, Relationship } from "../../../src/shared/types.js";

interface Objects {
  elements: readonly Pick<ElementSummary, "id" | "name">[];
  relationships: readonly Pick<Relationship, "id" | "sourceId" | "destinationId" | "description">[];
}

const lineName = (r: Objects["relationships"][number], name: (id: string) => string): string => `${name(r.sourceId)} → ${name(r.destinationId)}${r.description ? `: ${r.description}` : ""}`;

/** One name. null when the model has no element or relationship with that ID. For many, `objectNames` looks each up at once. */
export function objectName(state: Objects, id: string): string | null {
  const el = state.elements.find((e) => e.id === id);
  if (el) return el.name;
  const r = state.relationships.find((x) => x.id === id);
  return r ? lineName(r, (x) => state.elements.find((e) => e.id === x)?.name ?? x) : null;
}

/** `objectName` for a list: the model is gone through once, here. */
export function objectNames(state: Objects): (id: string) => string | null {
  const elements = new Map(state.elements.map((e) => [e.id, e.name]));
  const lines = new Map(state.relationships.map((r) => [r.id, r]));
  return (id) => {
    const r = lines.get(id);
    return elements.get(id) ?? (r ? lineName(r, (x) => elements.get(x) ?? x) : null);
  };
}
