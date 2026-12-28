import type { AppState, DiagramEdge, DiagramNode } from "../../../src/shared/types.js";

/**
 * A box that only the diagram of the compared version has, while the model shown still has the element: nothing was
 * removed, the box has no line to this diagram any more.
 */
export const onlyOffDiagram = (n: Pick<DiagramNode, "id" | "ghost">, state: Pick<AppState, "elements">): boolean => !!n.ghost && state.elements.some((e) => e.id === n.id);

const known = new WeakMap<readonly { id: string }[], ReadonlySet<string>>();
/** The IDs of the relationships of an answer of the state, collected once: every line that is gone asks for them. */
function relationshipIds(state: Pick<AppState, "relationships">): ReadonlySet<string> {
  let ids = known.get(state.relationships);
  if (!ids) known.set(state.relationships, (ids = new Set(state.relationships.map((r) => r.id))));
  return ids;
}

/**
 * The same for a line of the compared version: the relationship it stands for is still there, or one of several. A line between
 * two stages, or a step of a flow, is not that relationship itself.
 */
export const lineOffDiagram = (e: Pick<DiagramEdge, "id" | "derived" | "relationshipIds">, state: Pick<AppState, "relationships">): boolean =>
  (e.derived || e.id === e.relationshipIds[0]) && e.relationshipIds.some((id) => relationshipIds(state).has(id));

/** What its chip says, in place of "Removed". */
export const OFF_DIAGRAM = "Not on this diagram";

/** The name of the value "Removed" where some of what has it only left the diagram. */
export const REMOVED_OR_OFF = "Removed or not on this diagram";

/** The name of the value "Removed" beside its count, which counts such boxes too. */
export const removedLabel = (nodes: Pick<DiagramNode, "id" | "ghost">[], state: Pick<AppState, "elements">): string => (nodes.some((n) => onlyOffDiagram(n, state)) ? REMOVED_OR_OFF : "Removed");
