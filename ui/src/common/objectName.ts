/** The words for an object of the model by its ID: an element's name, or "A → B: description" for a relationship. */

import type { ElementSummary, Relationship } from "../../../src/shared/types.js";

/** null when the model has no element or relationship with that ID. */
export function objectName(state: { elements: readonly ElementSummary[]; relationships: readonly Relationship[] }, id: string): string | null {
  const el = state.elements.find((e) => e.id === id);
  if (el) return el.name;
  const r = state.relationships.find((x) => x.id === id);
  if (!r) return null;
  const n = (x: string) => state.elements.find((e) => e.id === x)?.name ?? x;
  return `${n(r.sourceId)} → ${n(r.destinationId)}${r.description ? `: ${r.description}` : ""}`;
}
