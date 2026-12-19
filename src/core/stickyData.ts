/**
 * Sticky notes as stored data (Wave 2, item 1): `dp.stickies` on a diagram's view, a JSON list of
 * `{id, text, x, y, on?}` (the `Sticky` type in src/shared/types.ts). This module only reads, writes, checks
 * and frees them; the edit operations (with the rules about what a note may be stuck to) are in stickies.ts.
 *
 * Positions are CANVAS units: the flow coordinates the UI draws in, the same as the `x`/`y` of a box on screen
 * and of a placed comment (src/core/comments.ts). They are not Structurizr units: element positions stored in a
 * view are canvas units x 2 (diagrams.ts SCALE), so they are halved here before use.
 *   - no `on`: stuck to the diagram; `x, y` is its place on the diagram.
 *   - `on` = an element: `x, y` is the offset from the top-left corner of that element's box.
 *   - `on` = a relationship: `x, y` is the offset from the midpoint between the centres of its two end boxes
 *     (each box taken at the default size, BOX_W x BOX_H, as the server does not know drawn sizes).
 *
 * Freeing (`freeStickies`): when the object a note is stuck to is no longer shown on the diagram (deleted,
 * moved away), the note becomes a free note at the place it was drawn (anchor + offset; when the anchor's
 * position is not known, the offset is used as the point). Notes are never deleted by freeing.
 *
 * This module imports only util.ts and shared types, so modelEdits.ts, diagrams.ts, flows.ts, modelUnits.ts and
 * validate.ts can all use it without an import cycle.
 */

import { inlineJson, isObj, roundHalfEven, type Obj } from "./util.js";
import { COMMENT_MAX, type Pt, type Sticky } from "../shared/types.js";

export const STICKIES_KEY = "dp.stickies";
/** Longest text of a sticky note: the same limit as a comment. */
export const STICKY_TEXT_MAX = COMMENT_MAX;
/** Most sticky notes on one diagram. */
export const STICKIES_PER_DIAGRAM = 100;
/** Furthest a sticky may sit from the origin (or its object), in canvas units, either direction. */
export const STICKY_POSITION_MAX = 1e6;
/** A sticky ID: "st-" and 10 hex characters when dp makes one; a fixed ID (the demo) may use lower-case letters, digits and dashes. */
export const STICKY_ID = /^st-[a-z0-9][a-z0-9-]{0,40}$/;
/** The default box size in canvas units (ui/src/canvas/layout.ts NODE_W, NODE_H). */
export const BOX_W = 225;
export const BOX_H = 120;

/** An object that keeps `dp.*` properties (a view). */
type Holder = { properties?: Record<string, string> | null };
/** A view's stored element entries: positions in Structurizr units. */
type Placed = { elements?: { id: string; x?: number | null; y?: number | null }[] };

/** A stored sticky, with any fields dp does not know kept as they are. */
export type StoredSticky = Sticky & Obj;

const KNOWN = ["id", "text", "x", "y", "on"];

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** One stored entry, or null when it is not a usable sticky. */
function entry(v: unknown): StoredSticky | null {
  if (!isObj(v)) return null;
  if (typeof v.id !== "string" || !v.id || typeof v.text !== "string" || !finite(v.x) || !finite(v.y)) return null;
  if (v.on !== undefined && (typeof v.on !== "string" || !v.on)) return null;
  return { ...v } as StoredSticky;
}

/** The stickies on a view, in stored order. Tolerant: unreadable JSON gives [], entries that are not usable and
 *  repeated IDs are left out. */
export function readStickies(h: Holder | null | undefined): StoredSticky[] {
  const raw = h?.properties?.[STICKIES_KEY];
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: StoredSticky[] = [];
  const seen = new Set<string>();
  for (const v of data) {
    const s = entry(v);
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
}

/** The stored form of one sticky: known fields first in a fixed order, then unknown fields as they were. */
function stored(s: StoredSticky): Obj {
  const o: Obj = { id: s.id, text: s.text, x: s.x, y: s.y };
  if (s.on !== undefined) o.on = s.on;
  for (const [k, v] of Object.entries(s)) if (!KNOWN.includes(k) && v !== undefined) o[k] = v;
  return o;
}

/** The `dp.stickies` text for a list (the same bytes for the same list). */
export function stickiesText(list: readonly StoredSticky[]): string {
  return inlineJson(list.map(stored));
}

/** Store the list on the view; an empty list removes the key (and an empty properties map). */
export function writeStickies(h: Holder, list: readonly StoredSticky[]): void {
  const props = { ...(h.properties ?? {}) };
  if (list.length) props[STICKIES_KEY] = stickiesText(list);
  else delete props[STICKIES_KEY];
  h.properties = Object.keys(props).length ? props : null;
}

/** Whether the stored text is exactly what `writeStickies` writes for what `readStickies` reads (so it can be
 *  split into units and put back byte for byte). */
export function storedCanonically(h: Holder | null | undefined): boolean {
  const raw = h?.properties?.[STICKIES_KEY];
  return raw !== undefined && stickyProblems(raw).length === 0 && stickiesText(readStickies(h)) === raw;
}

/** What is wrong with a stored `dp.stickies` value, in plain sentences (none when it is fine). */
export function stickyProblems(raw: string | null | undefined): string[] {
  if (raw === undefined || raw === null) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return ["Its sticky notes (dp.stickies) cannot be read: the value is not JSON."];
  }
  if (!Array.isArray(data)) return ["Its sticky notes (dp.stickies) cannot be read: the value is not a list."];
  const out: string[] = [];
  if (data.length > STICKIES_PER_DIAGRAM) out.push(`It has ${data.length} sticky notes; the limit is ${STICKIES_PER_DIAGRAM}.`);
  const seen = new Set<string>();
  data.forEach((v, i) => {
    const n = `Sticky note ${i + 1}`;
    if (!isObj(v)) {
      out.push(`${n} is not an object.`);
      return;
    }
    if (typeof v.id !== "string" || !STICKY_ID.test(v.id)) out.push(`${n} has no usable ID (st- and lower-case letters, digits or dashes).`);
    else if (seen.has(v.id)) out.push(`Two sticky notes share the ID "${v.id}".`);
    else seen.add(v.id);
    if (typeof v.text !== "string" || !v.text.trim()) out.push(`${n} has no text.`);
    else if (v.text.length > STICKY_TEXT_MAX) out.push(`${n} is ${v.text.length} characters; the limit is ${STICKY_TEXT_MAX}.`);
    for (const k of ["x", "y"]) {
      if (!finite(v[k]) || Math.abs(v[k] as number) > STICKY_POSITION_MAX) out.push(`${n} has no usable ${k} (a number within ±${STICKY_POSITION_MAX}).`);
    }
    if (v.on !== undefined && (typeof v.on !== "string" || !v.on)) out.push(`${n} is stuck to something that is not an ID.`);
  });
  return out;
}

/**
 * Where objects sit on a view, for anchoring: an element's box top-left, a relationship's midpoint between the
 * centres of its end boxes (canvas units). `ends` gives a relationship's source and destination IDs (null when not a
 * relationship). Null when the view stores no position for the object (or one of a line's ends).
 */
export function anchorOn(view: Placed, ends: (id: string) => [string, string] | null): (id: string) => Pt | null {
  // Built on the first call: most views have no note to free, and this runs for every view on every edit.
  let pos: Map<string, Pt> | null = null;
  return (id) => {
    if (!pos) {
      pos = new Map();
      for (const e of view.elements ?? []) if (finite(e.x) && finite(e.y)) pos.set(e.id, { x: e.x / 2, y: e.y / 2 });
    }
    const p = pos.get(id);
    if (p) return p;
    const pair = ends(id);
    if (!pair) return null;
    const [a, b] = [pos.get(pair[0]), pos.get(pair[1])];
    if (!a || !b) return null;
    return { x: (a.x + b.x) / 2 + BOX_W / 2, y: (a.y + b.y) / 2 + BOX_H / 2 };
  };
}

/**
 * Turn every sticky whose object is not shown into a free sticky at the place it was drawn (`posOf(on)` + offset;
 * the offset alone when `posOf` gives null). Writes nothing when nothing changes, and nothing when the stored value
 * has problems (a value dp cannot read is never written over). Returns whether it changed the view.
 */
export function freeStickies(view: Holder, shown: (id: string) => boolean, posOf: (id: string) => Pt | null): boolean {
  const raw = view.properties?.[STICKIES_KEY];
  if (raw === undefined || stickyProblems(raw).length) return false;
  const list = readStickies(view);
  let changed = false;
  for (const s of list) {
    if (s.on === undefined || shown(s.on)) continue;
    const at = posOf(s.on);
    s.x = clampRound(at ? at.x + s.x : s.x);
    s.y = clampRound(at ? at.y + s.y : s.y);
    delete s.on;
    changed = true;
  }
  if (changed) writeStickies(view, list);
  return changed;
}

/** A whole canvas unit within ±STICKY_POSITION_MAX (no negative zero). */
export function clampRound(v: number): number {
  return Math.max(-STICKY_POSITION_MAX, Math.min(STICKY_POSITION_MAX, roundHalfEven(v))) + 0;
}
