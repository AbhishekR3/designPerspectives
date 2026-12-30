/**
 * The neighbours of an element, for the Connections tab of its panel and the page Dependencies: each element at the other end of its lines, once, with those lines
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

const counted = (lines: readonly NeighbourLine[]): Pick<Neighbour, "direct" | "inside"> => {
  const direct = lines.filter((l) => l.via === null).length;
  return { direct, inside: lines.length - direct };
};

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
      const first = lines[0]!.direction;
      return { id: other, name: names.get(other) ?? other, lines, direction: lines.every((l) => l.direction === first) ? first : "both", ...counted(lines) };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "en") || (a.id < b.id ? -1 : 1));
}

/** What uses the element (`in`) and what it uses (`out`), each with the lines and the counts of that side only. A neighbour with lines both ways is on both. */
export function sidesOf(neighbours: readonly Neighbour[]): Record<"in" | "out", Neighbour[]> {
  const side = (direction: "in" | "out") =>
    neighbours.flatMap((n) => {
      const lines = n.lines.filter((l) => l.direction === direction);
      return lines.length ? [{ ...n, lines, direction, ...counted(lines) }] : [];
    });
  return { in: side("in"), out: side("out") };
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

// ---- the page Dependencies

/** `p=dependencies/<element>`. */
export const dependenciesPage = (id: string): string => `dependencies/${id}`;

export const SIDE: Readonly<Record<"in" | "out", string>> = { in: "What uses it", out: "What it uses" };

/** "2 lines", "1 line from a part inside Shop", or where there are both "3 lines: 1 direct, 2 to parts inside Shop". `middle`: the name of the element in the middle, because the words stand under the name of its neighbour. */
export function sideLinesSaid(side: "in" | "out", { direct, inside }: Pick<Neighbour, "direct" | "inside">, middle: string): string {
  const total = direct + inside;
  const lines = `${total} ${total === 1 ? "line" : "lines"}`;
  const ofParts = `${side === "in" ? "to" : "from"} ${inside === 1 ? "a part" : "parts"} inside ${middle}`;
  return !inside ? lines : direct ? `${lines}: ${direct} direct, ${inside} ${ofParts}` : `${lines} ${ofParts}`;
}

/** A side with nothing on it. `partial`: the role of the person has a "Cannot see" list, so dp does not say that there is nothing. */
export const emptySide = (side: "in" | "out", partial: boolean): string =>
  side === "in" ? (partial ? "Nothing that you can see uses it." : "Nothing uses it.") : partial ? "It uses nothing that you can see." : "It uses nothing.";
