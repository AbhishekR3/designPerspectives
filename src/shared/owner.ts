/**
 * The owner an element shows (MOD-18, Wave 27): its own owner, or else the owner of the nearest ancestor that has one.
 * Pure: no Node and no DOM imports, so the element panel, the static export, the CSV export and core compute the same
 * thing from the same data (the `elements` of /api/state).
 *
 * The rule (the panel, the CSV and the tests rely on it):
 * - Its own owner wins. The element's `owner` (the stored `dp.owner`, modelEdits.ts `elementSummary`), trimmed, when it
 *   is not empty; `from` is then null.
 * - Otherwise the nearest ancestor along `parentId` whose own trimmed owner is not empty: for a component its container,
 *   then its system; for a container its system. `from` names that ancestor.
 * - Otherwise there is no owner: `{ owner: "", from: null }`. So is it for an ID that is not in `byId`.
 * - The walk stops at an ancestor that is not in `byId`, and at an element seen before (a cycle, which only a hand-edited
 *   file could make: parents come from nesting).
 *
 * Shown only, never stored. The stored owner stays as it is wherever dp reads it (the diff, backtracking, BMO packs, the
 * export report, multi-select, `--without owners`), so changing a parent's owner changes what its children show and writes
 * nothing for them. A review of BMO's also tells the owner shown, marked as taken from the parent (`ownerWords`, modelText.ts).
 */

import type { ElementSummary } from "./types.js";

/** An element as the rule reads it: an `ElementSummary` of /api/state has these fields. */
export type OwnerElement = Pick<ElementSummary, "id" | "name" | "owner" | "parentId">;

/** The owner shown for an element, and the ancestor it comes from (null when the element's own owner is shown, or none is). */
export interface ShownOwner {
  owner: string;
  from: { id: string; name: string } | null;
}

/** A stored owner as the rule reads it: trimmed, "" when it is not text. */
const ownerText = (owner: unknown): string => (typeof owner === "string" ? owner.trim() : "");

/** The owner `id` shows: its own, else the nearest ancestor's (see the header). */
export function shownOwner(byId: ReadonlyMap<string, OwnerElement>, id: string): ShownOwner {
  const element = byId.get(id);
  if (!element) return { owner: "", from: null };
  const own = ownerText(element.owner);
  if (own) return { owner: own, from: null };
  const seen = new Set<string>([id]);
  let parentId = element.parentId;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) break;
    const owner = ownerText(parent.owner);
    if (owner) return { owner, from: { id: parent.id, name: parent.name } };
    parentId = parent.parentId;
  }
  return { owner: "", from: null };
}
