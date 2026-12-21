/**
 * "Used by" on a shared resource (MOD-02, Wave 27): the elements that use an element, computed from the relationships and
 * never stored. Pure: no Node and no DOM imports, so the canvas badge, the element panel, the static export and the tests
 * compute the same thing from the same data (the `elements` and `relationships` of /api/state).
 *
 * An element has one parent. A shared resource (a library or a service that several things use) shows what it is through
 * its users, never through a second parent. The rules (the badge, the panel and the tests rely on them):
 * - Subtree. `subtreeOf(elements, id)`: the element and everything inside it, by `parentId`. It is the loop the element
 *   panel's Incoming and Outgoing lists have used (the same set, in the same order: the element, then what is inside it
 *   in the order of `elements`).
 * - Users. The users of T are the distinct sources of the relationships whose destination is T or inside T and whose
 *   source is outside T: the sources of the lines the panel lists as Incoming. A source counts as itself, not as the box a
 *   diagram draws it in, so a system and one of its own components that both call T are two users.
 * - Not counted:
 *   - a person, as source or as destination (people are not software users, and a person is never a shared resource);
 *   - a relationship between an element and its own ancestor, either way round (validate.ts reports one: "one of which
 *     contains the other"), and a relationship from an element to itself;
 *   - a relationship with an end that is not an element.
 * - Shared resource. An element with USED_BY_MIN (3) users or more: the owner's rule of 2026-12-20, three or more software
 *   users. The demo has three: Mainframe Banking System (6 users), E-mail System (3) and Monitoring Platform (3).
 *
 * `usedByIndex` walks each relationship once, from its destination up to the first ancestor that also holds its source:
 * O(relationships × depth), and the depth is at most 3 (component, container, system).
 */

import type { ElementSummary, Relationship } from "./types.js";

/** An element as the rules read it: an `ElementSummary` of /api/state has these fields. */
export type UsedByElement = Pick<ElementSummary, "id" | "kind" | "parentId">;
/** A relationship as the rules read it: a `Relationship` of /api/state has these fields. */
export type UsedByRelationship = Pick<Relationship, "sourceId" | "destinationId">;

/** The fewest users that make an element a shared resource (the canvas badge "Used by N"). */
export const USED_BY_MIN = 3;

/** The element `id` and everything inside it, by `parentId` (see the header). */
export function subtreeOf(elements: readonly Pick<ElementSummary, "id" | "parentId">[], id: string): Set<string> {
  const subtree = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const e of elements)
      if (e.parentId && subtree.has(e.parentId) && !subtree.has(e.id)) {
        subtree.add(e.id);
        grew = true;
      }
  }
  return subtree;
}

/**
 * The users of each element (see the header): target ID -> its users' IDs, distinct and sorted as plain strings. Only
 * elements with a user are keys, in the order of `elements`; read the others as `index.get(id) ?? []`.
 */
export function usedByIndex(elements: readonly UsedByElement[], relationships: readonly UsedByRelationship[]): Map<string, string[]> {
  const byId = new Map<string, UsedByElement>();
  for (const e of elements) if (!byId.has(e.id)) byId.set(e.id, e);
  // The element, then its parent, grandparent, ...: stops at a parent that is not an element, and at a cycle.
  const chain = (id: string): string[] => {
    const out = [id];
    for (let p = byId.get(id)?.parentId; p && byId.has(p) && !out.includes(p); p = byId.get(p)?.parentId) out.push(p);
    return out;
  };
  const users = new Map<string, Set<string>>();
  for (const r of relationships) {
    const source = byId.get(r.sourceId);
    const destination = byId.get(r.destinationId);
    if (!source || !destination || source.kind === "person" || destination.kind === "person") continue;
    const holdsSource = chain(source.id);
    const holdsDestination = chain(destination.id);
    // One end contains the other (or both are the same element): not a use.
    if (holdsSource.includes(destination.id) || holdsDestination.includes(source.id)) continue;
    for (const target of holdsDestination) {
      // From here up, the target holds the source too: the line comes from inside it.
      if (holdsSource.includes(target)) break;
      let set = users.get(target);
      if (!set) users.set(target, (set = new Set()));
      set.add(source.id);
    }
  }
  const index = new Map<string, string[]>();
  for (const e of elements) {
    const set = users.get(e.id);
    if (set && !index.has(e.id)) index.set(e.id, [...set].sort());
  }
  return index;
}

/** Whether the element is a shared resource: USED_BY_MIN users or more in `index` (from `usedByIndex`). */
export function isSharedResource(index: ReadonlyMap<string, readonly string[]>, id: string): boolean {
  return (index.get(id)?.length ?? 0) >= USED_BY_MIN;
}
