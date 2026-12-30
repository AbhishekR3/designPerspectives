/**
 * Which boxes have no line (the rule `c4/unconnected`): the one place that says so, for dp's own checks (`withoutLine` in
 * src/core/rules/c4.ts) and for the page, which asks `withoutLineIn` with the state it has. Pure: no Node, no DOM.
 */

import { HIDDEN_NOT_CHECKED } from "./hidingWords.js";
import type { AppState } from "./types.js";

export const NO_LINE_YET = "The model has no line yet, so no box was checked for one.";

/** Why no box of a hub's shared catalog is looked at: the same whatever is in it, a line that somebody drew there too. */
export const CATALOG_NO_LINES = "The shared catalog lists parts on their own, and the projects draw the lines, so no box was checked for one.";

/** What is said of a stored list of the model that cannot be read. `what`: what it holds, `key`: its `dp.*` key. */
export const unreadList = (what: string, key: string): string => `Some of the model's ${what} cannot be read (${key} is not a list), so the checks saw only the rest.`;

/** An element, and the one it is directly inside. */
export interface BoxAt {
  id: string;
  parentId: string | null;
}

/** A line by its two ends, and the elements that do the steps of its pipeline. An ID that is no element of the model counts for nothing. */
export interface LineAt {
  sourceId: string;
  destinationId: string;
  doneBy: readonly string[];
}

/**
 * The boxes with no line, in the order given: neither the box nor anything inside it has a line to something outside it, or does a step of a
 * pipeline.
 *
 * A line counts for each box around its one end that does not hold the other end too. So a line between two parts of a box says nothing of
 * that box, and one to itself, or between a box and what is inside it, says nothing of any. A line with an end that is gone counts for the
 * end that is there: `connection/missing-end` reports it.
 */
export function boxesWithoutLine(boxes: readonly BoxAt[], lines: Iterable<LineAt>): string[] {
  const parents = new Map(boxes.map((b) => [b.id, b.parentId]));
  /** The box and everything it is inside. */
  const around = (id: string): Set<string> => {
    const out = new Set<string>();
    for (let at: string | null = id; at !== null && parents.has(at) && !out.has(at); at = parents.get(at) ?? null) out.add(at);
    return out;
  };
  const connected = new Set<string>();
  for (const { sourceId, destinationId, doneBy } of lines) {
    const [from, to] = [around(sourceId), around(destinationId)];
    if (!from.has(destinationId) && !to.has(sourceId)) {
      for (const id of from) if (!to.has(id)) connected.add(id);
      for (const id of to) if (!from.has(id)) connected.add(id);
    }
    for (const by of doneBy) for (const id of around(by)) connected.add(id);
  }
  return boxes.flatMap(({ id }) => (connected.has(id) ? [] : [id]));
}

/** The boxes with no line, or why dp does not say which. */
export type WithoutLine = { ids: string[] } | { reason: string };

/** Who does a stage. A file edited by hand can hold anything in the list of stages, whatever the type says. */
const doerOf = (stage: unknown): string[] => (typeof stage === "object" && stage !== null && "elementId" in stage && typeof stage.elementId === "string" ? [stage.elementId] : []);

/**
 * The same for the version that the page shows, from its state, with the reasons in the order of the rule: a shared catalog, a person whose
 * role has a "Cannot see" list, a model with no line yet, and stages that cannot be read, since one of the boxes may do such a step.
 */
export function withoutLineIn({ elements, relationships, noLinesExpected, partial }: Pick<AppState, "elements" | "relationships" | "noLinesExpected" | "partial">): WithoutLine {
  if (noLinesExpected) return { reason: CATALOG_NO_LINES };
  if (partial) return { reason: HIDDEN_NOT_CHECKED };
  if (!relationships.length && elements.length) return { reason: NO_LINE_YET };
  const ids = boxesWithoutLine(
    elements,
    relationships.map((r) => ({ sourceId: r.sourceId, destinationId: r.destinationId, doneBy: r.stages.flatMap(doerOf) })),
  );
  if (ids.length && relationships.some((r) => r.stagesUnread)) return { reason: unreadList("stages", "dp.stages") };
  return { ids };
}
