/**
 * The model object a target names: the project (the workspace), an element, a relationship, a flow (its
 * dynamic view) or a diagram (its Structurizr view). Per-object data that any of these can hold is stored as
 * `dp.*` properties on the object `holderOf` returns.
 *
 * A diagram needs a stored view, so only landscape, context, container and component diagrams and flows hold
 * data; connector and code diagrams are computed and have no view of their own.
 *
 * This lives outside modelEdits.ts because it needs the diagram keys, and diagrams.ts imports modelEdits.ts:
 * modelEdits.ts must never import this module (that would be an import cycle).
 */

import { ensureView, findView, parseKey, validRef, VIEW_LIST_OF_LEVEL } from "./diagrams.js";
import { ModelError, type Index } from "./modelEdits.js";
import type { Workspace } from "./workspace.js";
import type { ObjectTarget } from "../shared/types.js";

/** An object that keeps `dp.*` properties. */
export type Holder = { properties?: Record<string, string> | null };

/** The object whose properties hold the target's data. With `create`, a diagram's view is made when it is
 *  not stored yet (a diagram never laid out). Throws a ModelError for a target the model does not have. */
export function holderOf(ws: Workspace, idx: Index, t: ObjectTarget, create: boolean): Holder | null {
  if (t.type === "project") return ws;
  if (t.type === "element") {
    const el = idx.elements.get(t.id);
    if (!el) throw new ModelError(`No element with ID "${t.id}".`);
    return el;
  }
  if (t.type === "relationship") {
    const r = idx.relationships.get(t.id);
    if (!r) throw new ModelError(`No relationship with ID "${t.id}".`);
    return r;
  }
  const flow = ws.views.dynamicViews.find((v) => v.key === t.id);
  if (flow) return flow;
  const r = parseKey(t.id);
  if (!r || !validRef(idx, r)) throw new ModelError(`No diagram "${t.id}" in this model.`);
  if (!(r.level in VIEW_LIST_OF_LEVEL)) {
    throw new ModelError(
      r.level === "connector"
        ? "A connector diagram cannot hold data of its own: use the relationship instead."
        : "A code diagram cannot hold data of its own: use the element or relationship instead.",
    );
  }
  return findView(ws, t.id) ?? (create ? ensureView(ws, idx, r) : null);
}

/**
 * The IDs of the elements a target is about: the element itself, the two ends of a relationship, the element (or the ends of the
 * relationship) a diagram or a flow is about; none for the project, or for a target the model does not have. What has to keep an
 * element out of sight (`hidden` in findings.ts) asks this.
 */
export function elementsOfTarget(ws: Workspace, idx: Index, t: ObjectTarget): string[] {
  const ends = (id: string): string[] => {
    const r = idx.relationships.get(id);
    return r ? [r.sourceId, r.destinationId] : [];
  };
  if (t.type === "project") return [];
  if (t.type === "element") return [t.id];
  if (t.type === "relationship") return ends(t.id);
  const scope = parseKey(t.id)?.scope ?? ws.views.dynamicViews.find((v) => v.key === t.id)?.elementId;
  if (!scope) return [];
  return idx.elements.has(scope) ? [scope] : ends(scope);
}
