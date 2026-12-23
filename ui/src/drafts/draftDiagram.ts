/** The diagram to open an import draft at (COD-17), pure. */

import type { ChangeSet, ObjectChange } from "../../../src/shared/types.js";

/** The one that shows most of what the draft adds: its objects, else its lines, else what it changes. Null: it does neither. */
export function draftDiagram(changes: Pick<ChangeSet, "elements" | "relationships">): string | null {
  const { elements, relationships } = changes;
  const of = (list: readonly ObjectChange[], change: ObjectChange["change"]) => list.flatMap((c) => (c.change === change && c.homeKey ? [c.homeKey] : []));
  for (const keys of [of(elements, "added"), of(relationships, "added"), [...of(elements, "changed"), ...of(relationships, "changed")]]) {
    const times = new Map<string, number>();
    for (const k of keys) times.set(k, (times.get(k) ?? 0) + 1);
    // The first of several with as many: the order of the model.
    const most = [...times].reduce<[string, number] | null>((a, b) => (a && a[1] >= b[1] ? a : b), null);
    if (most) return most[0];
  }
  return null;
}
