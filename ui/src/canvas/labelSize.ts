/**
 * Estimated size of a line's label box, for placing labels before they are drawn. Calibrated against
 * the `.edge-label` styles (font 10.5px, padding 2px 7px, 1px border, max-width 180px, text clamped
 * to four lines, a technology line in 9.5px, a row of 10px badges) in the typeface dp ships, so it
 * holds on every computer. A little generous on width: no label is drawn outside its room.
 */
import { logoOf } from "../../../src/shared/logos.js";

const MAX_W = 180;
const FRAME_X = 16; // padding 7 + 7, border 1 + 1
const FRAME_Y = 6; // padding 2 + 2, border 1 + 1
const TEXT_LINES = 4;
const FONT = 10.5;
const LINE = 13.65; // 10.5px at line-height 1.3
const TECH_FONT = 9.5;
const TECH_H = 12.4;
const TECH_ICON = 13; // icon 10px + gap 3px
/** Stands for the logo before a name: `.tech-logo` in a diagram is 1.35 times as wide as the font is high, and has 0.3 behind it. A character that no text has. */
const LOGO = "\ue000";
const LOGO_WIDTH = 1.65;
const BADGE_FONT = 10;
const BADGE_FRAME = 12; // padding 5 + 5, border 1 + 1
const BADGE_ROW = 15;
const BADGE_GAP = 3;

/**
 * How wide the letters of Inter are, as a share of the size of the font: letters of about one width together, each group as wide as its widest.
 * Measured in a browser at the weights that a label uses, 400 and 500.
 */
const LETTERS: readonly (readonly [string, number])[] = [
  [" Iijl", 0.28],
  ["!',.:;\u00b7\u2019", 0.32],
  ["()/[\\]`frt|", 0.4],
  ['"*-1?^_{}\u201c\u201d', 0.53],
  ["7FJLabcdeghknopqsuvxyz", 0.62],
  ["#$&02345689BEPRSTZ", 0.67],
  ["+<=>ACDGHKNOQUVXY~", 0.78],
  ["mw", 0.9],
  ["%@MW", 1.02],
];
const WIDTH = new Map([[LOGO, LOGO_WIDTH], ...LETTERS.flatMap(([letters, w]) => [...letters].map((c) => [c, w] as const))]);
/**
 * Any other letter: about as wide as the widest of its alphabet, a Chinese or Japanese one and a star as wide as the font is high, and a little more (a
 * system can draw its own letters wider at a small size), and an emoji wider than that.
 */
const widthOf = (c: string): number => WIDTH.get(c) ?? (c < "\u0500" ? 0.78 : /\p{Emoji_Presentation}/u.test(c) ? 1.45 : 1.1);

/** The width of a text in a size of the font, on one line. */
export function textWidth(text: string, size: number): number {
  let w = 0;
  for (const c of text) w += widthOf(c);
  return w * size;
}

/**
 * How wide each letter from the space to "~" is in a mark, in thousandths of the size of the font and rounded up: Inter at the weight 500, read from
 * the font file (`unit/letter-widths.test.ts` reads it again). For the marks of a box: in the groups above a mark is up to a tenth wider than it is
 * drawn, and one that has room beside the others would be left out.
 */
const MARK_LETTERS = [
  267, 305, 495, 639, 646, 994, 654, 313, 369, 369, 521, 668, 304, 463, 304, 370, 646, 415, 617, 627, 657, 603, 630, 572, 630, 630, 304, 316, 668, 668, 668, 528, 983, 709, 657, 734, 722, 604, 590,
  748, 745, 273, 576, 688, 566, 913, 757, 767, 642, 769, 648, 646, 653, 741, 709, 1003, 701, 697, 641, 369, 370, 369, 477, 463, 337, 568, 619, 578, 619, 588, 380, 620, 602, 252, 252, 560, 252, 889,
  602, 605, 619, 619, 387, 539, 341, 602, 575, 829, 558, 576, 560, 441, 346, 441, 668,
];
/** The same for the letters of a mark. */
export function markTextWidth(text: string, size: number): number {
  let w = 0;
  for (const c of text) w += (MARK_LETTERS[c.charCodeAt(0) - 32] ?? widthOf(c) * 1000) / 1000;
  return w * size;
}

/** Technologies as a diagram writes them, with room for their logos: only to be measured. */
export const withLogos = (technologies: readonly string[]): string => technologies.map((t) => (logoOf(t) ? LOGO + t : t)).join(", ");

export interface LabelContent {
  text: string;
  technologies: string[];
  /** The visible badge texts, in order (kind, stages, sensitivity, notes, comments). */
  badges: string[];
  /** The condition chip of the line (its own row under the technology line, above the badges), when it has one. */
  chip?: string;
  /** Font size of the label text, when the line has its own (the default is 10.5). */
  fontSize?: number;
}

/** The lines needed to wrap `text` into `width` pixels, by words, breaking words that are too long, and how wide the widest of them is. */
export function wrapLines(text: string, size: number, width: number): { lines: number; widest: number } {
  const space = textWidth(" ", size);
  let lines = 0;
  let widest = 0;
  for (const para of text.split("\n")) {
    let used = 0;
    let n = 1;
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let w = textWidth(word, size);
      if (used > 0 && used + space + w <= width) used += space + w;
      else {
        if (used > 0) n++;
        while (w > width) {
          n++;
          widest = width;
          // A line of a broken word ends where the next letter has no room. In a width of less than a letter, each line still takes a part of one.
          w -= Math.max(size / 2, width - size / 2);
        }
        used = w;
      }
      widest = Math.max(widest, used);
    }
    lines += n;
  }
  return { lines: Math.max(1, lines), widest };
}

export function estimateLabelSize(c: LabelContent): { w: number; h: number } {
  const font = c.fontSize ?? FONT;
  const inner = MAX_W - FRAME_X;
  const tech = withLogos(c.technologies);
  // The sign for "technology" stands only where no logo begins the line.
  const icon = tech.startsWith(LOGO) ? 0 : TECH_ICON;
  const techW = tech ? icon + textWidth(` ${tech}`, TECH_FONT) : 0;
  const badge = (text: string) => textWidth(text, BADGE_FONT) + BADGE_FRAME;
  const badgeW = c.badges.map(badge);
  const badgesW = badgeW.reduce((s, x) => s + x, 0) + BADGE_GAP * Math.max(0, badgeW.length - 1);
  const chipW = c.chip ? Math.min(inner, badge(c.chip)) : 0;
  const w = Math.min(MAX_W, Math.ceil(Math.max(textWidth(c.text, font), techW, badgesW, chipW)) + FRAME_X);

  const lines = Math.min(TEXT_LINES, wrapLines(c.text, font, inner).lines);
  let h = FRAME_Y + lines * LINE * (font / FONT);
  if (tech) h += TECH_H * wrapLines(tech, TECH_FONT, inner - icon).lines;
  if (chipW) h += 2 + BADGE_ROW;
  if (badgeW.length) {
    let rows = 1;
    let used = 0;
    for (const b of badgeW) {
      if (used > 0 && used + BADGE_GAP + b > inner) {
        rows++;
        used = b;
      } else used += (used > 0 ? BADGE_GAP : 0) + b;
    }
    h += 2 + rows * BADGE_ROW + (rows - 1) * BADGE_GAP;
  }
  return { w, h: Math.ceil(h) };
}
