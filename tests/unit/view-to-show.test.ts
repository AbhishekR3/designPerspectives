/** A box that a person just added is brought into view when it is not (ui/src/canvas/viewToShow.ts): the view moves only as far as needed, and the zoom stays unless the box is too large. */

import { describe, expect, test } from "vitest";
import { viewToShow, type View } from "../../ui/src/canvas/viewToShow.js";

const size = { w: 860, h: 900 };
const covered = { top: 136, bottom: 90, left: 180, right: 57 };
const box = (x: number, y: number) => ({ x, y, w: 225, h: 120 });

/** The box on screen in a view, as [left, top, right, bottom]. */
const onScreen = (v: View, b: ReturnType<typeof box>) => [v.x + b.x * v.zoom, v.y + b.y * v.zoom, v.x + (b.x + b.w) * v.zoom, v.y + (b.y + b.h) * v.zoom];
const inFree = (v: View, b: ReturnType<typeof box>) => {
  const [l, t, r, bt] = onScreen(v, b) as [number, number, number, number];
  return l >= covered.left && t >= covered.top && r <= size.w - covered.right && bt <= size.h - covered.bottom;
};

describe("viewToShow", () => {
  test("a box in view already: the view does not move", () => {
    expect(viewToShow({ x: 0, y: 0, zoom: 1 }, box(300, 300), size, covered)).toBeNull();
    expect(viewToShow({ x: 50, y: 20, zoom: 0.5 }, box(500, 700), size, covered)).toBeNull();
  });

  test("a box above, under a bar, below or beside the view: moved in, with the same zoom and only as far as needed", () => {
    const view = { x: 0, y: 0, zoom: 1 };
    for (const b of [box(300, -200), box(300, 100), box(300, 800), box(-400, 300), box(900, 300), box(900, -200)]) {
      const next = viewToShow(view, b, size, covered)!;
      expect(next.zoom).toBe(1);
      expect(inFree(next, b), JSON.stringify(b)).toBe(true);
      expect(viewToShow(next, b, size, covered)).toBeNull();
    }
    // Only the side that is out of view changes.
    expect(viewToShow(view, box(300, -200), size, covered)!.x).toBe(0);
    expect(viewToShow(view, box(900, 300), size, covered)!.y).toBe(0);
  });

  test("a box larger than the free part at this zoom: the zoom goes down until it fits", () => {
    const b = { ...box(0, 0), w: 400, h: 200 };
    const next = viewToShow({ x: 300, y: 300, zoom: 2.5 }, b, size, covered)!;
    expect(next.zoom).toBeLessThan(2.5);
    expect(inFree(next, b)).toBe(true);
  });
});
