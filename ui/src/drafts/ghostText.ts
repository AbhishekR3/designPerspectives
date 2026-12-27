import type { AppState, DiagramNode } from "../../../src/shared/types.js";

/**
 * A box that only the diagram of the compared version has, while the model shown still has the element: nothing was
 * removed, the box has no line to this diagram any more.
 */
export const onlyOffDiagram = (n: Pick<DiagramNode, "id" | "ghost">, state: Pick<AppState, "elements">): boolean => !!n.ghost && state.elements.some((e) => e.id === n.id);

/** What its chip says, in place of "Removed". */
export const OFF_DIAGRAM = "Not on this diagram";

/** The name of the value "Removed" beside its count, which counts such boxes too. */
export const removedLabel = (nodes: Pick<DiagramNode, "id" | "ghost">[], state: Pick<AppState, "elements">): string =>
  nodes.some((n) => onlyOffDiagram(n, state)) ? "Removed or not on this diagram" : "Removed";
