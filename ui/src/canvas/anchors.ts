/**
 * Where a note is anchored on screen (REC-02, REC-03): the helpers that sticky notes and placed comments share.
 *
 * Positions are canvas units (flow coordinates). A note stuck to a box is drawn at the box's top-left corner plus its
 * offset; a note stuck to a line at the midpoint between the centres of the line's two end boxes plus its offset. For
 * lines this is the same rule the server uses when it frees a note (src/core/stickyData.ts): every box is taken at the
 * default size (BOX_W x BOX_H), not at its drawn size, so a note freed because its line left the diagram lands where
 * it was drawn. (The box's own top-left is exact, for boxes the drawn size does not matter.)
 *
 * Pure: the caller builds an `AnchorSpace` from the nodes React Flow holds (so a box being dragged is followed live).
 */

import type { Diagram, DiagramEdge, CommentThread, Pt } from "../types";

/** The default box size in canvas units, as on the server. */
export const BOX_W = 225;
export const BOX_H = 120;
/** How far outside a box (canvas units) a drop still counts as on it. */
export const NEAR_BOX = 12;
/** How far from a line (canvas units) a drop still counts as on it. */
export const NEAR_LINE = 14;

export interface AnchorBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface AnchorLine {
  id: string;
  source: string;
  target: string;
}
export interface AnchorSpace {
  boxes: Map<string, AnchorBox>;
  lines: Map<string, AnchorLine>;
}

export interface AnchorPick {
  id: string;
  kind: "box" | "line";
  /** The anchor point of the picked object: a box's top-left corner, a line's midpoint. */
  point: Pt;
}

/** A line a note may be stuck to: a relationship's own line (not derived, not a file or stage line) on a diagram that is not a flow. */
export function stickableLine(e: DiagramEdge, diagram: Pick<Diagram, "level">): boolean {
  return !e.derived && !e.ghost && !e.id.startsWith("file:") && !e.id.startsWith("conn:") && diagram.level !== "flow";
}

/** A diagram that can hold sticky notes (connector and code diagrams cannot). */
export const canHoldStickies = (diagram: Pick<Diagram, "level"> | null | undefined): boolean => !!diagram && diagram.level !== "connector" && diagram.level !== "code";

export function lineAnchorEdges(diagram: Diagram): AnchorLine[] {
  return diagram.edges.filter((e) => stickableLine(e, diagram)).map((e) => ({ id: e.id, source: e.source, target: e.target }));
}

/** The point an object anchors notes at, or null when it is not in the space. */
export function anchorPoint(space: AnchorSpace, id: string): Pt | null {
  const b = space.boxes.get(id);
  if (b) return { x: b.x, y: b.y };
  const l = space.lines.get(id);
  if (!l) return null;
  const s = space.boxes.get(l.source);
  const t = space.boxes.get(l.target);
  if (!s || !t) return null;
  return { x: (s.x + t.x) / 2 + BOX_W / 2, y: (s.y + t.y) / 2 + BOX_H / 2 };
}

/** The point of a note: the object's anchor point plus the offset, or the offset itself when there is no such object. */
export function pointOf(space: AnchorSpace, on: string | undefined, at: Pt): Pt {
  const base = on ? anchorPoint(space, on) : null;
  return base ? { x: base.x + at.x, y: base.y + at.y } : at;
}

const distToSegment = (p: Pt, a: Pt, b: Pt) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

/**
 * The box under or near a point (the smallest when boxes lie inside each other), else the line near it, else null.
 * A line is near when the point is close to the straight segment between its end boxes' centres or to its midpoint.
 */
export function pickAnchor(space: AnchorSpace, p: Pt): AnchorPick | null {
  let best: AnchorBox | null = null;
  for (const b of space.boxes.values()) {
    if (p.x < b.x - NEAR_BOX || p.x > b.x + b.w + NEAR_BOX || p.y < b.y - NEAR_BOX || p.y > b.y + b.h + NEAR_BOX) continue;
    if (!best || b.w * b.h < best.w * best.h) best = b;
  }
  if (best) return { id: best.id, kind: "box", point: { x: best.x, y: best.y } };
  let line: AnchorPick | null = null;
  let bestD = Infinity;
  for (const l of space.lines.values()) {
    const s = space.boxes.get(l.source);
    const t = space.boxes.get(l.target);
    const mid = anchorPoint(space, l.id);
    if (!s || !t || !mid) continue;
    const d = Math.min(distToSegment(p, { x: s.x + BOX_W / 2, y: s.y + BOX_H / 2 }, { x: t.x + BOX_W / 2, y: t.y + BOX_H / 2 }), Math.hypot(p.x - mid.x, p.y - mid.y) - 30);
    if (d <= NEAR_LINE && d < bestD) {
      bestD = d;
      line = { id: l.id, kind: "line", point: mid };
    }
  }
  return line;
}

/** What to store for a note drawn with its top-left at `pos` and dropped with the pointer at `pointer`: stuck to what is there, or free. */
export function dropTarget(space: AnchorSpace, pos: Pt, pointer: Pt): { on: string | null; x: number; y: number } {
  const pick = pickAnchor(space, pointer);
  const r = (n: number) => Math.round(n);
  return pick ? { on: pick.id, x: r(pos.x - pick.point.x), y: r(pos.y - pick.point.y) } : { on: null, x: r(pos.x), y: r(pos.y) };
}

/** A sticky made from a placed comment: its anchor when that object can hold it on this diagram, else its point. Null when the comment has no place. */
export function commentToSticky(t: Pick<CommentThread, "position" | "anchor">, diagram: Diagram): { x: number; y: number; on?: string } | null {
  const a = t.anchor;
  if (a && (diagram.nodes.some((n) => n.id === a.id && !n.ghost) || diagram.edges.some((e) => e.id === a.id && stickableLine(e, diagram)))) {
    return { on: a.id, x: Math.round(a.dx), y: Math.round(a.dy) };
  }
  return t.position ? { x: Math.round(t.position.x), y: Math.round(t.position.y) } : null;
}
