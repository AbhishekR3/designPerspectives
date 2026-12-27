import type { AppState, DiagramInfo } from "../../../src/shared/types.js";

/** One entry of the diagram list. `empty`: it opens a containers diagram with nothing inside. */
export interface DiagramRow {
  d: DiagramInfo;
  empty: boolean;
}

/**
 * The entries of the diagram list, and how many diagrams the lens hides (`visible` says which it shows). A software
 * system with nothing inside is one entry, not a context and an empty containers diagram: its containers diagram,
 * marked "(empty)", or its context diagram where the lens shows no containers (that one has boxes and lines).
 */
export function diagramRows(state: Pick<AppState, "elements" | "diagrams">, visible: (d: DiagramInfo) => boolean): { rows: DiagramRow[]; hidden: number } {
  const emptySystems = new Set(state.elements.filter((e) => e.kind === "softwareSystem" && e.childCount === 0).map((e) => e.id));
  const rows: DiagramRow[] = [];
  let hidden = 0;
  for (const d of state.diagrams) {
    const isEmptyScope = !!d.scope && emptySystems.has(d.scope) && (d.level === "context" || d.level === "container");
    if (!isEmptyScope) {
      if (visible(d)) rows.push({ d, empty: false });
      else hidden++;
    } else if (d.level === "context") {
      const containers = state.diagrams.find((x) => x.key === `containers-${d.scope}`);
      const shown = containers && visible(containers) ? containers : visible(d) ? d : null;
      if (shown) rows.push({ d: { ...shown, depth: d.depth }, empty: shown === containers });
      else hidden++;
    }
  }
  return { rows, hidden };
}
