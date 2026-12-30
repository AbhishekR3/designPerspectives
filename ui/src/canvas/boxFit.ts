/**
 * What of its texts a box shows close up (CAN-13): the room that its shape leaves, and what fits into it. Nothing in a box is cut through: a line that
 * has no room is left out whole. What gives way first is the second line of the description, then the marks that only tell more, then the rest of the
 * description. The name, the technology and the marks that warn stay as long as there is room, and "+2" counts the marks that are left out.
 * Worked out once with the box from its texts, not measured in the page. The heights are exact, because canvas.css has the same ones, and so are the
 * widths of the marks; those of the other texts are estimated a little wide (labelSize.ts). Pure: no React and no DOM.
 */
import { markTextWidth, textWidth, withLogos, wrapLines } from "./labelSize.js";

// ------------------------------------------------------------------ the room in a shape

export interface BoxRoom {
  /** The size of the room, and how far it stays from the edges of the box. */
  w: number;
  h: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** A name that stands alone may reach this much further, at the top and at the bottom. */
  spare: number;
  /** Above the room, a first line that is no wider than this has some more. */
  crown?: { w: number; h: number };
}

/** The height of half the lid of a cylinder, and of its rounded end. */
export const lidOf = (type: string, h: number): number => (type === "storage" ? Math.min(14, h * 0.1) : Math.min(16, h * 0.11));
/** Where the second ring of a cache begins at its sides. */
export const ringOf = (lid: number): number => lid + Math.max(2.5, lid * 0.45);
/** How much narrower the foot of a bucket is, at each side. */
export const taperOf = (w: number): number => Math.min(22, w * 0.1);
/** Half the width of the round end of a queue. */
export const endOf = (w: number): number => Math.min(24, w * 0.11);
/** The point of a stage of a pipeline, and the folded corner of a document. */
export const pointOf = (w: number): number => Math.min(36, w * 0.18);
export const foldOf = (w: number): number => Math.min(24, w * 0.12);

/** How far above the lower edge of its box a shape ends: the marks that stand on that edge follow it (`--foot` in canvas.css). */
export const footOf = (type: string, h: number): number => (type === "cloud" ? Math.round((h * 3) / 62) : 0);

/** Between the texts and the line that a shape is drawn with. */
const AIR = 2;
const SIDE = 12;
const EDGE = 8;
/** The badge of a person stands in the upper edge of the box. As much stays free below, so that the name stands in the middle. */
const PERSON_TOP = 16;

/** How far a round end of half the size `r` comes in, at `off` (0 to 1) of the way from its middle to its side. */
const dip = (r: number, off: number): number => r * (1 - Math.sqrt(Math.max(0, 1 - off * off)));

/** The room for texts in a shape (typeSymbols.tsx draws them): every line of a text that is in it is inside the shape. */
export function roomIn(type: string, w: number, h: number): BoxRoom {
  const room = (top: number, bottom: number, left: number, right: number, spare: number): BoxRoom => ({
    w: Math.max(1, w - left - right),
    h: Math.max(1, h - top - bottom),
    top,
    bottom,
    left,
    right,
    spare,
  });
  switch (type) {
    case "database":
    case "cache": {
      const lid = lidOf(type, h);
      const ring = type === "cache" ? ringOf(lid) : lid;
      return room(ring + lid + AIR * 2, dip(lid, 1 - (SIDE * 2) / w) + AIR, SIDE, SIDE, 1);
    }
    case "storage": {
      const [lid, taper] = [lidOf(type, h), taperOf(w)];
      return room(lid * 2 + AIR * 2, dip(lid, 1 - (AIR * 2) / Math.max(1, w - taper * 2)) + AIR, taper + AIR, taper + AIR, 1);
    }
    case "queue": {
      const end = endOf(w);
      return room(EDGE, EDGE, dip(end, 1 - (EDGE * 2) / h) + AIR * 2, end * 2 + AIR * 2, 4);
    }
    case "pipeline":
      return room(EDGE, EDGE, pointOf(w) * 0.45 + AIR * 2, pointOf(w), 4);
    case "document":
      return room(EDGE, EDGE, SIDE, foldOf(w) + AIR * 2, 4);
    case "cloud":
      return { ...room(h * 0.34, h * 0.1, w * 0.14, w * 0.14, 0), crown: { w: w * 0.57, h: h * 0.08 } };
    case "person":
      return room(PERSON_TOP, PERSON_TOP, SIDE, SIDE, 0);
    default:
      return room(EDGE, EDGE, SIDE, SIDE, 5);
  }
}

// ------------------------------------------------------------------ what fits into it

/** The heights of the lines, as in canvas.css: of the name, the description and the kind as a share of their size, of a mark and of the gaps in pixels. */
const NAME_LINE = 1.2;
const DESC_LINE = 1.3;
const KIND_LINE = 1.25;
const MORE_SIZE = 10;
const MARK_H = 14;
const GAP = 4;
const NAME_LINES = 3;
const DESC_LINES = 2;
/** The name is bolder than the texts that the widths of the letters were measured with. */
const BOLD = 1.02;
/** Beside the words of a mark: its padding and its border, with a hair more for what the browser does between two letters, and an icon with its gap. */
const MARK_SIZE = 10;
const MARK_FRAME = 10.1;
const MARK_ICON = 13;
/** The gap between the symbol and the name. */
const SYMBOL_GAP = 7;

/** The width of the technologies on one line, each with its logo where it has one, for letters of size 1. */
export const techWidth = (technologies: readonly string[]): number => textWidth(withLogos(technologies), 1);

/** The sizes of the texts of a box whose name has this size. */
export const descSize = (name: number): number => Math.max(10, name - 4);
export const kindSize = (name: number): number => Math.max(9, name - 5);

export type MarkId = "cost" | "characteristics" | "sensitive" | "usage" | "usedBy" | "notes" | "tradeoffs" | "contract" | "code";
/** The marks that warn. Every other one only tells more, and gives way in this order. */
const WARNS: readonly MarkId[] = ["sensitive", "contract"];
const GIVES_WAY: readonly MarkId[] = ["notes", "code", "usage", "usedBy", "tradeoffs", "characteristics", "cost"];

export interface BoxTexts {
  name: string;
  /** The size of the name. */
  size: number;
  /** A symbol stands before the name. */
  symbol: boolean;
  description: string;
  /** There is one more line under the description: the element of a stage, the lines of a file. */
  more: boolean;
  /** What kind of box it is, and its technologies (none: the line has only the kind). */
  kind: string;
  technologies: readonly string[];
  /** Its marks in the order in which they are drawn. `icon`: it has one beside its words. */
  marks: readonly { id: MarkId; text: string; icon?: boolean }[];
}

export interface BoxFit {
  nameLines: number;
  /** The width of the widest line of a name of several lines, so that the symbol stands beside its words. */
  nameWidth: number | null;
  /** How many lines of the description are shown. */
  descLines: number;
  more: boolean;
  /** The line with the kind and the technologies; `kindWord`: the kind has room beside the technologies. */
  kind: boolean;
  kindWord: boolean;
  /** The marks that are shown and those that "+2" stands for. */
  marks: MarkId[];
  left: MarkId[];
  rows: number;
  /** There is no room for a row of marks: they stand on the lower edge of the box, those that warn as their icon. */
  onEdge: boolean;
  /** The room around the texts. */
  top: number;
  bottom: number;
  sideLeft: number;
  sideRight: number;
}

const markWidth = (m: { text: string; icon?: boolean }): number => markTextWidth(m.text, MARK_SIZE) + MARK_FRAME + (m.icon ? MARK_ICON : 0);
/**
 * The most that a mark may take, for one with a letter whose width is only estimated (labelSize.ts): an emoji can be wider. Such a mark then ends in dots,
 * and pushes none that warns into a row that is not there.
 */
export const mostOfMark = (m: { text: string; icon?: boolean }): number | undefined => (/^[ -~]*$/.test(m.text) ? undefined : markWidth(m));
/** "+4": never more than one digit, and 4 is the widest. */
const COUNT_W = markWidth({ text: "+4" });

/** How many rows things of these widths take, side by side. */
function rowsOf(widths: readonly number[], room: number): number {
  let rows = 0;
  let used = Infinity;
  for (const width of widths) {
    const w = Math.min(width, room);
    if (used + GAP + w > room) [rows, used] = [rows + 1, w];
    else used += GAP + w;
  }
  return rows;
}

/** The badge "3" in the upper left corner of a box with something inside: how far its icon and its number reach from there. */
export const cornerOf = (inside: number): { w: number; h: number } => ({ w: 24 + textWidth(String(inside), MARK_SIZE), h: 22 });

/** `corner`: what stands in the upper left corner. A wide name that would begin under it begins below it. */
export function boxFit(t: BoxTexts, room: BoxRoom, corner?: { w: number; h: number }): BoxFit {
  const { fit, x, y } = fitInto(t, room);
  if (!corner || x >= corner.w || y >= corner.h) return fit;
  const lower = fitInto(t, { ...room, top: corner.h, h: Math.max(1, room.top + room.h - corner.h), crown: undefined }).fit;
  // Not at the price of the technology.
  return fit.kind && !lower.kind ? fit : lower;
}

/** What fits, and where the symbol or the name begins. */
function fitInto(t: BoxTexts, room: BoxRoom): { fit: BoxFit; x: number; y: number } {
  const symbol = t.symbol ? t.size + 2 : 0;
  const beside = Math.max(1, room.w - (symbol ? symbol + SYMBOL_GAP : 0));
  // A line can end after a hyphen too.
  const name = wrapLines(t.name.replace(/-(?=\S)/g, "- "), t.size * BOLD, beside);
  const nameNeeds = Math.min(NAME_LINES, name.lines);
  const nameHigh = (lines: number) => Math.max(symbol, lines * t.size * NAME_LINE);

  const desc = descSize(t.size);
  // No more of a long description than two lines can hold, and its breaks are spaces on the page.
  const words = t.description.slice(0, Math.ceil((room.w * DESC_LINES * 5) / desc) + 100).replace(/\s+/g, " ");
  const descNeeds = words.trim() ? Math.min(DESC_LINES, wrapLines(words, desc, room.w).lines) : 0;

  const crown = room.crown && name.widest + (symbol ? symbol + SYMBOL_GAP : 0) <= room.crown.w ? room.crown.h : 0;
  const h = room.h + crown;
  const kindH = kindSize(t.size) * KIND_LINE + GAP;
  /** With the name and the kind: how high these lines of the description, the one more line and these rows of marks are, and whether they are inside the room. */
  const high = (lines: number, more: boolean, rows: number) =>
    nameHigh(nameNeeds) + kindH + (lines ? lines * desc * DESC_LINE + GAP : 0) + (more ? MORE_SIZE * KIND_LINE + GAP : 0) + rows * (MARK_H + GAP);
  const fits = (lines: number, more: boolean, rows: number) => high(lines, more, rows) <= h + 0.01;

  const width = new Map(t.marks.map((m) => [m.id, markWidth(m)]));
  const ids = t.marks.map((m) => m.id);
  const allRows = rowsOf([...width.values()], room.w);
  /** The marks that fit into these rows beside "+2": those that warn, then the others from the one that gives way last. Null: not even those that warn. */
  const pick = (rows: number): MarkId[] | null => {
    const kept = new Set(ids.filter((id) => WARNS.includes(id)));
    const shown = () => ids.filter((id) => kept.has(id));
    const inRows = () => rowsOf([...shown().map((id) => width.get(id)!), COUNT_W], room.w) <= rows;
    if (!inRows()) return null;
    for (const id of [...GIVES_WAY].reverse()) {
      if (!width.has(id)) continue;
      kept.add(id);
      if (!inRows()) kept.delete(id);
    }
    return shown();
  };

  const nameWidth = nameNeeds > 1 && name.lines <= nameNeeds ? Math.min(beside, Math.ceil(name.widest) + 1) : null;
  const kindWord = !t.technologies.length || (textWidth(`${t.kind} · `, 1) + techWidth(t.technologies)) * kindSize(t.size) <= room.w;
  const x = room.left + (room.w - Math.min(room.w, (nameWidth ?? Math.min(beside, name.widest)) + (symbol ? symbol + SYMBOL_GAP : 0))) / 2;
  const made = (o: Partial<BoxFit>) => {
    const marks = o.marks ?? ids;
    const fit: BoxFit = {
      nameLines: nameNeeds,
      nameWidth,
      descLines: 0,
      more: false,
      kind: true,
      kindWord,
      rows: 0,
      onEdge: false,
      top: room.top - crown,
      bottom: room.bottom,
      sideLeft: room.left,
      sideRight: room.right,
      ...o,
      marks,
      left: ids.filter((id) => !marks.includes(id)),
    };
    return { fit, x, y: fit.top + Math.max(0, h - high(fit.descLines, fit.more, fit.rows)) / 2 };
  };

  for (const more of t.more ? [true, false] : [false])
    for (let lines = descNeeds; lines >= 0; lines--) {
      if (fits(lines, more, allRows)) return made({ descLines: lines, more, rows: allRows });
      // Only the second line of the description gives way before a mark does.
      if (lines === DESC_LINES || !ids.length) continue;
      let rows = allRows;
      while (rows > 0 && !fits(lines, more, rows)) rows--;
      const marks = rows > 0 ? pick(rows) : null;
      if (marks) return made({ descLines: lines, more, rows, marks });
    }

  // No row of marks has room: those that warn stand on the edge.
  const warning = ids.filter((id) => WARNS.includes(id));
  const edge = { marks: warning, onEdge: ids.length > 0 };
  for (const more of t.more ? [true, false] : [false]) for (let lines = descNeeds; lines >= 0; lines--) if (fits(lines, more, 0)) return made({ ...edge, descLines: lines, more });

  // Only the name, as many of its lines as end inside the box.
  const most = Math.max(1, Math.min(nameNeeds, Math.floor((h + room.spare * 2 + 0.01) / (t.size * NAME_LINE))));
  const over = Math.max(0, (nameHigh(most) - h) / 2);
  return made({
    ...edge,
    kind: false,
    nameLines: most,
    nameWidth: most < nameNeeds ? null : nameWidth,
    top: Math.max(0, room.top - crown - over),
    bottom: Math.max(0, room.bottom - over),
  });
}
