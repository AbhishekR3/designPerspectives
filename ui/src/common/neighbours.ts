/**
 * The neighbours of an element, for the Connections tab of its panel: each element at the other end of its lines, once, with those lines
 * and their counts, and the words for them. Pure: no React, no DOM.
 *
 * The lines are those with one end in the element or in a part inside it and the other end outside. A line between two of its own parts
 * is within the element and counts for nobody. The neighbour is the element at the other end itself, never the box that holds it, so a
 * system and one of its components are two neighbours.
 */

import { subtreeOf } from "../../../src/shared/usedBy.js";
import type { ElementSummary, Relationship } from "../../../src/shared/types.js";

export type Direction = "in" | "out" | "both";

export interface NeighbourLine {
  relationship: Relationship;
  direction: "in" | "out";
  /** The part inside the element that the line ends at, or null when it ends at the element itself. */
  via: string | null;
}

export interface Neighbour {
  id: string;
  name: string;
  /** The incoming lines first, then the outgoing ones, each in the order of the model. */
  lines: NeighbourLine[];
  direction: Direction;
  /** Lines that end at the element itself. */
  direct: number;
  /** Lines that end at a part inside it. */
  inside: number;
}

/** By name, so that the order does not change when a line is added or edited. */
export function neighboursOf(elements: readonly Pick<ElementSummary, "id" | "parentId" | "name">[], relationships: readonly Relationship[], id: string): Neighbour[] {
  const subtree = subtreeOf(elements, id);
  const names = new Map(elements.map((e) => [e.id, e.name]));
  const found = new Map<string, NeighbourLine[]>();
  for (const direction of ["in", "out"] as const)
    for (const relationship of relationships) {
      const [own, other] = direction === "in" ? [relationship.destinationId, relationship.sourceId] : [relationship.sourceId, relationship.destinationId];
      if (!subtree.has(own) || subtree.has(other)) continue;
      let lines = found.get(other);
      if (!lines) found.set(other, (lines = []));
      lines.push({ relationship, direction, via: own === id ? null : own });
    }
  return [...found]
    .map(([other, lines]): Neighbour => {
      const direct = lines.filter((l) => l.via === null).length;
      const first = lines[0]!.direction;
      return { id: other, name: names.get(other) ?? other, lines, direction: lines.every((l) => l.direction === first) ? first : "both", direct, inside: lines.length - direct };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "en") || (a.id < b.id ? -1 : 1));
}

/** The sign stands beside the word, so that a direction is never told by the sign or a colour alone. */
export const DIRECTION: Record<Direction, { sign: string; word: string }> = {
  in: { sign: "←", word: "in" },
  out: { sign: "→", word: "out" },
  both: { sign: "↔", word: "both ways" },
};

/** "2 direct, 3 from parts inside"; what is 0 is left out, and so is the count of a single line, which the row shows itself. */
export const linesSaid = ({ direct, inside }: Pick<Neighbour, "direct" | "inside">): string =>
  direct + inside < 2 ? "" : [direct && `${direct} direct`, inside && `${inside} from parts inside`].filter(Boolean).join(", ");

export const neighboursSaid = (n: number): string => `${n} ${n === 1 ? "neighbour" : "neighbours"}`;

/** What the Appears in tab counts: diagrams, flows, decisions, sticky notes and checklist items. */
export const placesSaid = (n: number): string => `${n} ${n === 1 ? "place" : "places"}`;
