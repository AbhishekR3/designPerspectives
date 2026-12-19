/**
 * Edit operations for sticky notes (Wave 2, item 1): add, change and delete a note on a diagram. The data
 * (`dp.stickies` on the diagram's view, canvas units, what `on` means) is described in stickyData.ts.
 *
 * A note is stored on the view that `holderOf` gives for the diagram (a static diagram's view is made when it is not
 * stored yet), so landscape, context, container and component diagrams and flows hold notes; connector and code
 * diagrams are refused by `holderOf`. A note may be stuck to an element shown on that diagram or to an explicit
 * (not derived) relationship drawn on it; on a flow only to an element (its lines are steps).
 *
 * This module imports targets.ts and diagrams.ts, which import modelEdits.ts: modelEdits.ts must never import it.
 */

import crypto from "node:crypto";
import { compute, parseKey, VIEW_LIST_OF_LEVEL } from "./diagrams.js";
import { buildIndex, ModelError, type Index } from "./modelEdits.js";
import { holderOf } from "./targets.js";
import { clampRound, readStickies, STICKIES_KEY, STICKIES_PER_DIAGRAM, STICKY_ID, STICKY_POSITION_MAX, STICKY_TEXT_MAX, stickyProblems, writeStickies, type StoredSticky } from "./stickyData.js";
import { VIEW_LISTS, type View, type Workspace } from "./workspace.js";
import type { Sticky } from "../shared/types.js";

export interface StickyInput {
  text: unknown;
  x: unknown;
  y: unknown;
  on?: unknown;
}

export interface StickyPatch {
  text?: unknown;
  x?: unknown;
  y?: unknown;
  /** null (or "") makes it a note stuck to the diagram. */
  on?: unknown;
}

/** Internal options, never taken from a request body: a fixed ID (make-demo). */
export interface AddOptions {
  id?: string;
}

/** Text of a note: line endings made "\n", trimmed, 1 to STICKY_TEXT_MAX characters. */
export function cleanStickyText(v: unknown): string {
  if (typeof v !== "string") throw new ModelError("A sticky note needs text.");
  const text = v.replace(/\r\n?/g, "\n").trim();
  if (!text) throw new ModelError("A sticky note needs text.");
  if (text.length > STICKY_TEXT_MAX) throw new ModelError(`A sticky note is at most ${STICKY_TEXT_MAX} characters; this one is ${text.length}.`);
  return text;
}

/** One coordinate: a finite number within ±STICKY_POSITION_MAX, rounded to a whole canvas unit. */
export function cleanStickyCoord(v: unknown, name: "x" | "y"): number {
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > STICKY_POSITION_MAX) {
    throw new ModelError(`A sticky note's ${name} must be a number within ±${STICKY_POSITION_MAX}.`);
  }
  return clampRound(v);
}

/** The view that holds the diagram's notes (made when missing), and the IDs a note may be stuck to there. */
function place(ws: Workspace, idx: Index, diagramKey: string): { view: View; shown: Set<string>; isFlow: boolean } {
  const view = holderOf(ws, idx, { type: "diagram", id: diagramKey }, true) as View;
  const shown = new Set<string>();
  const r = parseKey(diagramKey);
  const isFlow = ws.views.dynamicViews.includes(view);
  if (!isFlow && r && r.level in VIEW_LIST_OF_LEVEL) {
    const [nodes, edges] = compute(idx, r);
    for (const n of nodes) shown.add(n);
    for (const e of edges) if (!e.derived) shown.add(e.id);
  } else {
    // A flow: the ends of its steps. Its lines are steps, not relationship lines, so a note is never stuck to one.
    for (const rv of view.relationships) {
      const rel = idx.relationships.get(rv.id);
      if (!rel) continue;
      shown.add(rel.sourceId);
      shown.add(rel.destinationId);
    }
  }
  const problems = stickyProblems(view.properties?.[STICKIES_KEY]);
  if (problems.length) throw new ModelError(`The sticky notes stored on this diagram cannot be used: ${problems[0]} Fix ${STICKIES_KEY} of view "${view.key}" in workspace.json first.`);
  return { view, shown, isFlow };
}

function cleanOn(idx: Index, { shown, isFlow }: { shown: Set<string>; isFlow: boolean }, v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new ModelError("A sticky note is stuck to an element or relationship by its ID.");
  if (!idx.elements.has(v) && !idx.relationships.has(v)) throw new ModelError(`No element or relationship with ID "${v}".`);
  if (isFlow && !idx.elements.has(v)) throw new ModelError("On a flow a sticky note can be stuck to a box, not to a line.");
  if (!shown.has(v)) {
    throw new ModelError(
      idx.elements.has(v)
        ? `"${idx.elements.get(v)!.name}" is not shown on this diagram, so a sticky note cannot be stuck to it here.`
        : "That relationship is not drawn on this diagram as a line of its own, so a sticky note cannot be stuck to it here.",
    );
  }
  return v;
}

/** Every sticky ID in the model (all diagrams). */
function takenIds(ws: Workspace): Set<string> {
  const out = new Set<string>();
  for (const list of VIEW_LISTS) for (const v of ws.views[list]) for (const s of readStickies(v)) out.add(s.id);
  return out;
}

function newId(taken: Set<string>): string {
  for (;;) {
    const id = `st-${crypto.randomBytes(5).toString("hex")}`;
    if (!taken.has(id)) return id;
  }
}

/** Add a note to a diagram; returns its ID. */
export function addSticky(ws: Workspace, diagramKey: string, input: StickyInput, opts: AddOptions = {}): string {
  const idx = buildIndex(ws);
  const at = place(ws, idx, diagramKey);
  const { view } = at;
  const list = readStickies(view);
  if (list.length >= STICKIES_PER_DIAGRAM) throw new ModelError(`A diagram holds at most ${STICKIES_PER_DIAGRAM} sticky notes. Delete one first.`);
  const text = cleanStickyText(input.text);
  const x = cleanStickyCoord(input.x, "x");
  const y = cleanStickyCoord(input.y, "y");
  const on = cleanOn(idx, at, input.on);
  const taken = takenIds(ws);
  let id: string;
  if (opts.id !== undefined) {
    if (!STICKY_ID.test(opts.id)) throw new ModelError(`"${opts.id}" is not a usable sticky note ID.`);
    if (taken.has(opts.id)) throw new ModelError(`The sticky note ID "${opts.id}" is already used.`);
    id = opts.id;
  } else id = newId(taken);
  const s: StoredSticky = { id, text, x, y };
  if (on !== undefined) s.on = on;
  list.push(s);
  writeStickies(view, list);
  return id;
}

function find(list: StoredSticky[], id: string): StoredSticky {
  const s = list.find((x) => x.id === id);
  if (!s) throw new ModelError("That sticky note is not on this diagram. It may have been deleted.");
  return s;
}

/** Change a note's text, place or what it is stuck to. With a new `on` the caller sends the new offset too. */
export function updateSticky(ws: Workspace, diagramKey: string, id: string, patch: StickyPatch): Sticky {
  const idx = buildIndex(ws);
  const at = place(ws, idx, diagramKey);
  const { view } = at;
  const list = readStickies(view);
  const s = find(list, id);
  if (patch.text !== undefined) s.text = cleanStickyText(patch.text);
  if (patch.x !== undefined) s.x = cleanStickyCoord(patch.x, "x");
  if (patch.y !== undefined) s.y = cleanStickyCoord(patch.y, "y");
  if (patch.on !== undefined) {
    const on = cleanOn(idx, at, patch.on);
    if (on === undefined) delete s.on;
    else s.on = on;
  }
  writeStickies(view, list);
  const out: Sticky = { id: s.id, text: s.text, x: s.x, y: s.y };
  if (s.on !== undefined) out.on = s.on;
  return out;
}

/** Delete a note. */
export function deleteSticky(ws: Workspace, diagramKey: string, id: string): void {
  const idx = buildIndex(ws);
  const { view } = place(ws, idx, diagramKey);
  const list = readStickies(view);
  find(list, id);
  writeStickies(
    view,
    list.filter((x) => x.id !== id),
  );
}
