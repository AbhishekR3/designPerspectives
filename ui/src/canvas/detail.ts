/**
 * How much the boxes and lines of a diagram say, by how far it is zoomed out (Wave 38c): near, everything; in the middle, the name and the technology,
 * larger; far, only the name, as large as its box holds. Boxes and lines keep their size and their place. The stylesheet shows and hides (`data-detail`
 * on the canvas, canvas.css); the sizes that depend on a box are worked out here, once with the box, so that zooming draws no box again.
 * Pure: no React and no DOM. The borders between the levels are in ../layoutLimits.ts.
 */
import type { LayoutLimits } from "../layoutLimits.js";
import { textWidth, wrapLines } from "./labelSize.js";

export type Detail = "near" | "middle" | "far";

/** On the way back in, a level changes a little later than on the way out: at a border the diagram would else jump to and fro under a resting hand. */
const LATER = 1.06;

/** The level at a zoom, coming from the level `was`. */
export function detailAt(zoom: number, was: Detail, l: Pick<LayoutLimits, "nearFrom" | "middleFrom">): Detail {
  if (zoom >= l.nearFrom * (was === "near" ? 1 : LATER)) return "near";
  return zoom >= l.middleFrom * (was === "far" ? LATER : 1) ? "middle" : "far";
}

/** The height of a line of a name, as a share of its size: `.c4-name` in canvas.css has the same at these levels. */
const LINE = 1.15;
const MOST_LINES = 3;
/** How far a name at its size of near may reach over the room for texts, above and below together: the space between that room and the edge of a box. */
const EDGES = 16;
/** A name is a little bolder than the texts that the widths of the letters were measured with. */
const BOLD = 1.02;
/** The largest a name gets, so that a short one does not shout beside the others. */
const MIDDLE_MAX = 21;
const FAR_MAX = 34;
/** A long word stays whole down to this size. One that would have to be smaller is broken instead, as it is near, and is then no larger than the other one. */
const WHOLE_FROM = 17;
const BROKEN_MAX = 20;
/** The symbol beside a name, as a share of its size, and the gap after it (`.c4-title`). */
const SYMBOL = 1.15;
const SYMBOL_GAP = 7;
/** The second line in the middle: its largest and smallest size, its height as a share of that, and the gap above it (`.c4-content`). */
const SECOND_MAX = 14;
const SECOND_MIN = 10;
const SECOND_LINE = 1.45;
const SECOND_GAP = 4;

/** A name as it is drawn at a level: its size, how many lines it may have, and how wide its widest line is, so that the symbol stands beside its words. */
export interface NameSize {
  size: number;
  lines: number;
  width: number;
}

export interface BoxText {
  name: string;
  /** What stands under the name in the middle: the technology, or what kind of box it is. */
  second: string;
  /** The size of the name near. It is never smaller at another level, so a name that fits near is never cut. */
  size: number;
  /** A symbol stands before the name (in the middle; far there is none). */
  symbol: boolean;
  /** The room for text in the box. */
  w: number;
  h: number;
}

/** The largest size, from `least` to `most`, at which a name fits into `h` and the width that a size leaves it. */
function fitName(name: string, least: number, most: number, h: number, widthAt: (size: number) => number): NameSize & { whole: boolean } {
  const linesAt = (size: number, room = h) => Math.max(1, Math.min(MOST_LINES, Math.floor(room / (size * LINE))));
  // A line can end after a hyphen too.
  const words = name.replace(/-(?=\S)/g, "- ");
  const widest = Math.max(...words.split(/\s+/).map((word) => textWidth(word, BOLD)));
  // No size is tried at which even the bare letters take more than three lines: a very long name is measured once.
  const first = Math.min(most, Math.floor((MOST_LINES * widthAt(least)) / textWidth(name, BOLD)));
  const wrap = (size: number) => wrapLines(words, size * BOLD, widthAt(size));
  const fits = (size: number) => wrap(size).lines <= linesAt(size);
  const largest = (from: number, broken: boolean) => {
    for (let size = from; size > least; size--) if (size * LINE <= h && (broken || widest * size <= widthAt(size)) && fits(size)) return size;
    return least;
  };
  const kept = largest(first, false);
  const size = kept < WHOLE_FROM ? Math.max(kept, largest(Math.min(first, BROKEN_MAX), true)) : kept;
  const whole = size > least || (least * LINE <= h && fits(least));
  // At its size of near it gets every line that ends inside the box, and all the room when it seems too long: the letters are estimated a little wide, and it can still fit.
  return { size, lines: linesAt(size, size > least ? h : h + EDGES), width: Math.ceil(whole ? wrap(size).widest : widthAt(size)), whole };
}

/** The sizes of the texts of a box in the middle and far. `second` is null where a second line has no room beside the name: then the symbol goes too. */
export function detailSizes(t: BoxText): { middle: NameSize; second: number | null; far: NameSize } {
  const second = Math.max(SECOND_MIN, Math.min(SECOND_MAX, Math.floor(t.w / Math.max(1, textWidth(t.second, 1)))));
  const beside = (size: number) => Math.max(1, t.w - (t.symbol ? size * SYMBOL + SYMBOL_GAP : 0));
  const both = fitName(t.name, t.size, Math.max(t.size, MIDDLE_MAX), t.h - second * SECOND_LINE - SECOND_GAP, beside);
  const alone = (most: number) => fitName(t.name, t.size, Math.max(t.size, most), t.h, () => Math.max(1, t.w));
  return { middle: both.whole ? both : alone(MIDDLE_MAX), second: both.whole ? second : null, far: alone(FAR_MAX) };
}
