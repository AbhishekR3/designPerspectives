/**
 * Which lines and boxes stand out while exactly one box is selected: the box, the boxes a drawn line joins it to, and the direction of
 * each of its lines. Everything else is faded. It is the app's own mark, so it is never in a picture and has no row in the key of the
 * diagram. Pure: no React and no DOM.
 */

/** A line of the selected box points at it ("in"), starts there ("out"), or both (a line from the box to itself). Any other line is faded. */
export type LineFocus = "in" | "out" | "both" | "faded";

export interface FocusLine {
  id: string;
  source: string;
  target: string;
  /** The arrowhead is drawn at the start only, so the line points at its source. */
  backwards?: boolean;
}

export interface SelectionFocus {
  /** The selected box and its neighbours. */
  near: ReadonlySet<string>;
  lines: ReadonlyMap<string, LineFocus>;
}

/**
 * `lines` and `boxes` are those that are drawn (not what a filter hides). Null when there is no focus: the selection is not one box, the
 * box is not drawn, or it has no drawn line.
 */
export function selectionFocus(lines: readonly FocusLine[], boxes: ReadonlySet<string>, selection: { type: string; id?: string } | null): SelectionFocus | null {
  const box = selection?.type === "node" ? selection.id : undefined;
  if (box === undefined || !boxes.has(box) || !lines.some((l) => l.source === box || l.target === box)) return null;
  const near = new Set([box]);
  const of = new Map<string, LineFocus>();
  for (const l of lines) {
    const [from, to] = l.backwards ? [l.target, l.source] : [l.source, l.target];
    if (from !== box && to !== box) {
      of.set(l.id, "faded");
      continue;
    }
    near.add(from).add(to);
    of.set(l.id, from === to ? "both" : to === box ? "in" : "out");
  }
  return { near, lines: of };
}
