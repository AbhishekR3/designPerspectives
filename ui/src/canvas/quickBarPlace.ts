/**
 * Where the bar of quick edits stands when a person moved it: the place of its top left corner on the canvas, in pixels of the screen. It
 * is kept in the browser, so the bar opens there again for any box, also after a reload. Pure: no React and no DOM.
 */

export interface BarPlace {
  x: number;
  y: number;
}

/** What an arrow key on the grip moves the bar by, alone and with Shift (as for a selected box). */
export const BAR_STEP = 10;
export const BAR_STEP_LARGE = 40;

/** The stored text ("120,48"), or null when there is none or it is no place. */
export function readBarPlace(raw: string | null): BarPlace | null {
  const m = /^(-?\d{1,5}),(-?\d{1,5})$/.exec(raw ?? "");
  return m && { x: Number(m[1]), y: Number(m[2]) };
}

export const writeBarPlace = (p: BarPlace): string => `${Math.round(p.x)},${Math.round(p.y)}`;

interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The nearest place where a bar of this size is whole inside `room`. Where there is no room for all of it, its left and top edge count: the grip is there. */
export function keepInside(p: BarPlace, bar: { width: number; height: number }, room: Edges): BarPlace {
  return { x: Math.max(room.left, Math.min(room.right - bar.width, p.x)), y: Math.max(room.top, Math.min(room.bottom - bar.height, p.y)) };
}

/** Whether something that lies over the canvas (the Add list, the key, the dock) covers the grip of a bar at `p`: it could not be moved away from there. */
export const gripCovered = (p: BarPlace, grip: { width: number; height: number }, over: readonly Edges[]): boolean =>
  over.some((r) => p.x < r.right && p.x + grip.width > r.left && p.y < r.bottom && p.y + grip.height > r.top);
