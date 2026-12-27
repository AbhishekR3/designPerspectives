/** Where a diagram is on screen: its origin in the canvas, and the zoom. */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

type Size = { w: number; h: number };

/** Room kept between the box and what covers the canvas. */
const PAD = 8;

/**
 * The view moved just enough that `box` (diagram coordinates) lies in the part of a canvas of `size` that nothing
 * covers. The zoom stays, unless the box is larger than that part. Null when all of the box is in it already.
 */
export function viewToShow(view: View, box: Size & { x: number; y: number }, size: Size, covered: { top: number; left: number; bottom: number; right: number }): View | null {
  const free = { left: covered.left + PAD, top: covered.top + PAD, right: size.w - covered.right - PAD, bottom: size.h - covered.bottom - PAD };
  const zoom = Math.min(view.zoom, (free.right - free.left) / box.w, (free.bottom - free.top) / box.h);
  const left = view.x + box.x * view.zoom;
  const top = view.y + box.y * view.zoom;
  const x = Math.min(Math.max(left, free.left), free.right - box.w * zoom);
  const y = Math.min(Math.max(top, free.top), free.bottom - box.h * zoom);
  return zoom === view.zoom && x === left && y === top ? null : { x: x - box.x * zoom, y: y - box.y * zoom, zoom };
}
