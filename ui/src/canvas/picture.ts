/**
 * A picture of a diagram that leaves dp: where its title, the diagram and its key go, how the parts become one SVG file,
 * and how that file is drawn as a PNG. PictureFrame.tsx draws the title and the key, and has the whole run (`takePicture`).
 *
 * No React here, and the browser is used only in `drawPng` and `saveBlob`. The imports have a ".js" suffix because the
 * root tests (NodeNext) load this file too; Vite maps it to the .ts file.
 */

import { encodePart } from "../common/encodePart.js";
import { KEY_GROUP_TITLE, KEY_GROUPS, type KeyGroup, type KeyHead, type KeyRow, type PictureHeading } from "../common/keyTypes.js";
import type { Colours } from "../colours.js";
import { FONT_NAME } from "../fonts/parts.js";
import type { Rect } from "./makeRoom.js";
import type { Pt } from "./routing.js";

/** The typeface of the app, which a picture carries inside (`withFont`), and then the fonts of a computer, without the names that only some browsers know. */
export const PICTURE_FONT = `${FONT_NAME}, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;

/** The kinds of text in a picture. `line` is the height of one line. */
export const PICTURE_TEXT = {
  title: { size: 20, weight: 700, line: 26 },
  about: { size: 12, weight: 400, line: 17 },
  key: { size: 14, weight: 700, line: 20 },
  group: { size: 11, weight: 600, line: 20 },
  label: { size: 12, weight: 400, line: 16 },
} as const;
export type PictureTextKind = keyof typeof PICTURE_TEXT;

export const fontOf = (kind: PictureTextKind): string => `${PICTURE_TEXT[kind].weight} ${PICTURE_TEXT[kind].size}px ${PICTURE_FONT}`;

/** The width of a text in a font (a CSS font): a canvas in the browser, a stand-in in the tests. */
export type Measure = (text: string, font: string) => number;

// ---------------------------------------------------------------- what the diagram covers

/** The rectangle around everything a diagram draws: boxes, boundary and labels, and the routes of its lines, which can run far outside the boxes. */
export function joinBounds(rects: readonly Rect[], polylines: readonly (readonly Pt[])[]): Rect {
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return; // a box that was not measured yet
    x1 = Math.min(x1, x);
    y1 = Math.min(y1, y);
    x2 = Math.max(x2, x);
    y2 = Math.max(y2, y);
  };
  for (const r of rects) {
    add(r.x, r.y);
    add(r.x + r.w, r.y + r.h);
  }
  for (const line of polylines) for (const p of line) add(p.x, p.y);
  return x1 === Infinity ? { x: 0, y: 0, w: 0, h: 0 } : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

// ---------------------------------------------------------------- the plan

/** The empty edge around everything, as pictures always had. */
const PAD = 40;
/** A picture of one box is made this wide, so that its title and key can be read. */
const MIN_WIDTH = 640;
/** Between the title and the diagram, and between the diagram and the key. */
const PART_GAP = 32;
/** Between the rule above the key and the word "Key". */
const RULE_GAP = 16;
const COLUMN_MIN = 240;
const COLUMN_MAX = 300;
const COLUMN_GAP = 28;
const SAMPLE_GAP = 10;
const ROW_GAP = 6;
const GROUP_GAP = 14;
/** A group of the key up to this height is kept in one column, also where the picture has room for more columns. */
const KEEP_TOGETHER = 320;
/** Texts are taken to be this much wider than measured: a browser reads the font in the SVG, but a drawing program may take one of its own. */
const FONT_SLACK = 1.08;

/** A text in its place: `y` is the baseline of the first line. The lines put together are the whole text, so a line that ends between two words ends with a space. */
export interface PlannedText {
  kind: PictureTextKind;
  x: number;
  y: number;
  lines: string[];
}
/** A row of the key: the rectangle it takes. The sample is at its top left corner. */
export interface PlannedRow extends Rect {
  row: KeyRow;
  text: PlannedText;
}
export interface PlannedKey {
  /** The line between the diagram and the key. */
  ruleY: number;
  title: PlannedText;
  groups: { group: KeyGroup; text: PlannedText }[];
  rows: PlannedRow[];
}
export interface PicturePlan {
  width: number;
  height: number;
  /** How far the diagram is moved, from its own coordinates to those of the picture. Whole pixels, so the edges of boxes stay sharp. */
  shift: Pt;
  /** Where the diagram lies in the picture. */
  diagram: Rect;
  title: PlannedText | null;
  about: PlannedText[];
  key: PlannedKey | null;
}

/** How many of the characters from `from` on fit in a line: at least one, so that a word always goes on. */
function fitting(chars: readonly string[], from: number, fits: (s: string) => boolean): number {
  const left = chars.length - from;
  const ok = (n: number) => fits(chars.slice(from, from + n).join(""));
  let good = 1;
  let bad = 2;
  // Doubled and not halved from the end: a name of 100,000 characters is then not measured whole for each of its lines.
  while (bad <= left && ok(bad)) {
    good = bad;
    bad *= 2;
  }
  bad = Math.min(bad, left + 1);
  while (bad - good > 1) {
    const mid = (good + bad) >> 1;
    if (ok(mid)) good = mid;
    else bad = mid;
  }
  return good;
}

/** A text in lines that fit a width. A word that is too long for a line is broken, because nothing may leave the picture. */
export function wrapText(text: string, width: number, font: string, measure: Measure): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const fits = (s: string) => measure(s, font) * FONT_SLACK <= width;
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const longer = line ? `${line} ${word}` : word;
    if (fits(longer)) {
      line = longer;
      continue;
    }
    if (line) lines.push(`${line} `);
    line = word;
    if (fits(word)) continue;
    const chars = Array.from(word); // whole characters: an emoji is two code units
    let from = 0;
    for (;;) {
      const n = fitting(chars, from, fits);
      if (from + n >= chars.length) break;
      lines.push(chars.slice(from, from + n).join(""));
      from += n;
    }
    line = chars.slice(from).join("");
  }
  return [...lines, line];
}

/** The baseline that puts a line of text in the middle of a line that starts at `top`. */
const baseline = (kind: PictureTextKind, top: number): number => Math.round(top + (PICTURE_TEXT[kind].line + PICTURE_TEXT[kind].size * 0.72) / 2);

interface Block {
  group: KeyGroup;
  h: number;
  rows: { row: KeyRow; lines: string[]; h: number }[];
}
interface Spot {
  column: number;
  y: number;
}

/** Puts the groups of a key one under the other in columns of about `height`: where each group and each row starts, how many columns that takes and how high they are. */
function fillColumns(blocks: readonly Block[], height: number): { heads: Spot[]; rows: Spot[]; columns: number; height: number } {
  const heads: Spot[] = [];
  const rows: Spot[] = [];
  let column = 0;
  let end = 0;
  let highest = 0;
  for (const b of blocks) {
    let y = end ? end + GROUP_GAP : 0;
    const first = PICTURE_TEXT.group.line + (b.rows[0]?.h ?? 0);
    // On to the next column with the whole group where one holds it, and always before a heading would stand alone at the bottom.
    if (y && y + b.h > height && (b.h <= height || y + first > height)) {
      column++;
      y = 0;
    }
    heads.push({ column, y });
    y += PICTURE_TEXT.group.line;
    b.rows.forEach((r, i) => {
      if (i && y + r.h > height) {
        column++;
        y = 0;
      }
      rows.push({ column, y });
      end = y + r.h;
      highest = Math.max(highest, end);
      y = end + ROW_GAP;
    });
  }
  return { heads, rows, columns: column + 1, height: highest };
}

/** The key from `top` down: the groups in their order, in as many columns as the width holds. */
function planKey(rows: readonly KeyRow[], top: number, width: number, sample: { w: number; h: number }, measure: Measure): { key: PlannedKey; bottom: number } | null {
  if (!rows.length) return null;
  const count = Math.max(1, Math.floor((width + COLUMN_GAP) / (COLUMN_MIN + COLUMN_GAP)));
  const columnW = Math.floor(Math.min(COLUMN_MAX, (width - COLUMN_GAP * (count - 1)) / count));
  const labelX = sample.w + SAMPLE_GAP;
  const blocks = KEY_GROUPS.flatMap((group): Block[] => {
    const own = rows
      .filter((r) => r.group === group)
      .map((row) => {
        const lines = wrapText(row.label, columnW - labelX, fontOf("label"), measure);
        // The first line stands beside the middle of the sample, the others under it.
        return { row, lines, h: Math.max(sample.h, PICTURE_TEXT.label.line) + Math.max(0, lines.length - 1) * PICTURE_TEXT.label.line };
      });
    if (!own.length) return [];
    return [{ group, rows: own, h: PICTURE_TEXT.group.line + own.reduce((sum, r) => sum + r.h + ROW_GAP, -ROW_GAP) }];
  });
  const total = blocks.reduce((sum, b) => sum + b.h + GROUP_GAP, 0);
  let height = Math.max(total / count, Math.min(KEEP_TOGETHER, Math.max(...blocks.map((b) => b.h))));
  let filled = fillColumns(blocks, height);
  while (filled.columns > count) {
    height += ROW_GAP;
    filled = fillColumns(blocks, height);
  }

  const titleTop = top + RULE_GAP;
  const bodyTop = titleTop + PICTURE_TEXT.key.line + ROW_GAP;
  const place = (s: Spot | undefined): Pt => ({ x: PAD + (s?.column ?? 0) * (columnW + COLUMN_GAP), y: bodyTop + (s?.y ?? 0) });
  const key: PlannedKey = {
    ruleY: top,
    title: { kind: "key", x: PAD, y: baseline("key", titleTop), lines: ["Key"] },
    groups: blocks.map((b, i) => {
      const at = place(filled.heads[i]);
      return { group: b.group, text: { kind: "group", x: at.x, y: baseline("group", at.y), lines: [KEY_GROUP_TITLE[b.group]] } };
    }),
    rows: blocks
      .flatMap((b) => b.rows)
      .map((r, i) => {
        const at = place(filled.rows[i]);
        const text: PlannedText = { kind: "label", x: at.x + labelX, y: baseline("label", at.y + (sample.h - PICTURE_TEXT.label.line) / 2), lines: r.lines };
        return { ...at, w: columnW, h: r.h, row: r.row, text };
      }),
  };
  return { key, bottom: bodyTop + filled.height };
}

/**
 * Where everything of a picture goes. `bounds` is what the diagram draws, in its own coordinates (see joinBounds); `sample` is the size of a
 * sample of the key. With no heading ("Title and key" switched off) there is no key either: the diagram and the empty edge around it.
 */
export function planPicture(o: { bounds: Rect; heading: PictureHeading | null; rows: readonly KeyRow[]; sample: { w: number; h: number }; measure: Measure }): PicturePlan {
  const x = Math.floor(o.bounds.x);
  const y = Math.floor(o.bounds.y);
  const w = Math.ceil(o.bounds.x + o.bounds.w) - x;
  const h = Math.ceil(o.bounds.y + o.bounds.h) - y;
  const at = (left: number, top: number) => ({ shift: { x: left - x, y: top - y }, diagram: { x: left, y: top, w, h } });
  if (!o.heading) return { ...at(PAD, PAD), width: w + PAD * 2, height: h + PAD * 2, title: null, about: [], key: null };

  const width = Math.max(MIN_WIDTH, w + PAD * 2);
  const inner = width - PAD * 2;
  let top = PAD;
  const text = (kind: PictureTextKind, words: string): PlannedText | null => {
    const lines = wrapText(words, inner, fontOf(kind), o.measure);
    if (!lines.length) return null;
    const planned: PlannedText = { kind, x: PAD, y: baseline(kind, top), lines };
    top += lines.length * PICTURE_TEXT[kind].line;
    return planned;
  };
  const title = text("title", o.heading.title);
  if (title) top += 4;
  const about = o.heading.lines.flatMap((l) => text("about", l) ?? []);
  if (title || about.length) top += PART_GAP;
  const place = at(Math.round((width - w) / 2), top);
  const bottom = top + h;
  const key = planKey(o.rows, bottom + PART_GAP, inner, o.sample, o.measure);
  return { ...place, width, height: Math.ceil(key ? key.bottom : bottom) + PAD, title, about, key: key?.key ?? null };
}

// ---------------------------------------------------------------- text that XML allows

/** What a file of XML 1.0 cannot hold, also not as a reference: control characters, half an emoji (with the flag u a surrogate matches only when it stands alone), U+FFFE and U+FFFF. */
const NOT_XML = "[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\ud800-\\udfff\\ufffe\\uffff]";
const HAS_NOT_XML = new RegExp(NOT_XML, "u");
const ALL_NOT_XML = new RegExp(NOT_XML, "gu");

/** A text without the characters that no XML file can hold. One of them would make the whole picture unreadable. */
export const cleanXml = (text: string): string => (HAS_NOT_XML.test(text) ? text.replace(ALL_NOT_XML, "") : text);

/**
 * The same for every text in a plain value (lists and objects; anything else, such as a function, stays as it is, and so do the names of
 * fields). What needs no change comes back as the same object, so that React draws nothing again for it.
 */
export function cleanDeep<T>(value: T): T {
  if (typeof value === "string") return cleanXml(value) as T;
  if (Array.isArray(value)) {
    const next = value.map((v: unknown) => cleanDeep(v));
    return next.every((v, i) => Object.is(v, value[i])) ? value : (next as T);
  }
  if (value === null || typeof value !== "object") return value;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const changed = Object.entries(value).flatMap(([k, v]: [string, unknown]) => {
    const clean = cleanDeep(v);
    return Object.is(clean, v) ? [] : [[k, clean] as const];
  });
  return changed.length ? { ...value, ...Object.fromEntries(changed) } : value;
}

// ---------------------------------------------------------------- arrowheads

/** An arrowhead of dp's own in one colour. The heads "filled" and "open" are the canvas library's: it draws them inside the part that is captured. */
export interface PictureHead {
  head: Exclude<KeyHead, "filled" | "open">;
  color: string;
}

/**
 * The ID of an arrowhead in a picture. The app's own markers (MarkerDefs) take the colour of their line, which not every program that opens
 * an SVG can do, and they lie outside the part that is captured: a picture has one marker for each head and colour instead.
 */
export const pictureHeadId = (head: PictureHead["head"], color: string): string =>
  // Each other character by its code, so that two colours never share an ID.
  `dp-picture-${head}-${color
    .trim()
    .replace(/^#/, "")
    .replace(/[^a-z0-9]/gi, (c) => `_${c.charCodeAt(0).toString(16)}`)}`;

// ---------------------------------------------------------------- one SVG file

const escapeXml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The attributes of a captured part that say how it looks. A list of what stays, not of what goes: the page writes its tooltips, IDs and words for a
 * screen reader on the same elements, and a file that is sent to somebody must not hold what its picture does not show.
 */
const LOOKS = new Set(
  (
    "style xmlns x y width height d points cx cy r rx ry x1 y1 x2 y2 dx dy viewBox preserveAspectRatio overflow transform transform-origin fill fill-opacity fill-rule stroke stroke-width " +
    "stroke-opacity stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit vector-effect paint-order shape-rendering opacity display visibility color " +
    "marker-start marker-mid marker-end markerWidth markerHeight markerUnits orient refX refY clip-path clip-rule clipPathUnits mask maskUnits maskContentUnits filter filterUnits " +
    "gradientUnits gradientTransform spreadMethod offset stop-color stop-opacity fx fy patternUnits patternContentUnits patternTransform text-anchor dominant-baseline alignment-baseline " +
    "font-family font-size font-style font-weight letter-spacing textLength lengthAdjust"
  ).split(" "),
);
/** What others refer to by its ID, and what the browser does not draw where it stands. Any other ID names a part of the model. */
const REFERRED_TO = new Set(["marker", "clipPath", "mask", "linearGradient", "radialGradient", "pattern", "filter", "symbol"]);
/** The class that html-to-image gives an element with a `::before` or `::after`, which it writes as a stylesheet of its own. */
const GENERATED_CLASS = /^u[0-9a-z]{4}\d+$/;

/**
 * A text that is cut after some lines ends in "…" only when the browser reads two styles together, and each browser writes one of them in words
 * that it does not read back: Safari the number of lines ("line-clamp: 2 -webkit-legacy"), Chrome the display ("flow-root").
 */
function cutWithDots(style: string): string {
  const s = style.replace(/ line-clamp: (\d+) -webkit-legacy;/, " -webkit-line-clamp: $1;");
  return / -webkit-line-clamp: \d/.test(s) ? s.replace(" display: flow-root;", " display: -webkit-box;") : s;
}

function cleanAttribute(tag: string, whole: string, name: string, value: string): string {
  if (name === "style") return ` style="${cutWithDots(value)}"`;
  if (name === "class") {
    const own = value.split(" ").filter((c) => GENERATED_CLASS.test(c));
    return own.length ? ` class="${own.join(" ")}"` : "";
  }
  // The logo of a technology, whose address holds its whole drawing (common/logoPicture.ts), and that it is no more than its name says. No other address stays.
  if (tag === "img" && ((name === "src" && value.startsWith("data:image/svg+xml,")) || (name === "alt" && value === ""))) return whole;
  return LOOKS.has(name) || (name === "id" && REFERRED_TO.has(tag)) ? whole : "";
}

/**
 * The captured part with only what draws it. Only tags are read: the browser writes "<", ">" and a quote in a text or in a value as references, so
 * words of the model that look like an attribute or a style are never touched.
 */
const cleanCapture = (svg: string): string =>
  svg.replace(/<[^<>]*>/g, (tag) => {
    const name = /^<([^\s/>]+)/.exec(tag)?.[1];
    return name ? tag.replace(/\s([^\s="]+)="([^"]*)"/g, (whole, attribute: string, value: string) => cleanAttribute(name, whole, attribute, value)) : tag;
  });

/**
 * Puts a picture together. `capture` is the data URL of the diagram from html-to-image, as large as the whole picture; the other parts are SVG
 * markup. Text is put in and nothing is parsed, because a picture can be tens of megabytes.
 *
 * The background and the title come before the captured part and the key after it. The capture must have no background of its own, else it covers
 * the title, and in Safari the key too, which paints a captured part over what comes after it.
 *
 * To a screen reader it is a document with a name, not an image: of an image it would say the name only, and none of the texts.
 */
export function composeSvg(o: { capture: string; title: string; defs: string; before: string; after: string; colours: Pick<Colours, "ground"> }): string {
  const svg = decodeURIComponent(o.capture.slice(o.capture.indexOf(",") + 1));
  const open = svg.indexOf(">");
  const close = svg.lastIndexOf("</svg>");
  if (!svg.startsWith("<svg") || open < 0 || close < open) throw new Error("The diagram could not be captured.");
  return cleanXml(
    [
      svg.slice(0, open),
      ` role="graphics-document document"><title>${escapeXml(o.title)}</title>`,
      o.defs,
      `<rect width="100%" height="100%" fill="${o.colours.ground}"/>`,
      o.before,
      cleanCapture(svg.slice(open + 1, close)),
      o.after,
      svg.slice(close),
    ].join(""),
  );
}

/** The picture with the typeface inside it: `style` is the markup of a <style> with the rules of the font. It stands right behind the name of the picture, before the first text. */
export function withFont(svg: string, style: string): string {
  const at = svg.indexOf("</title>") + "</title>".length;
  return svg.slice(0, at) + style + svg.slice(at);
}

// ---------------------------------------------------------------- PNG

/** What the browsers can hold: the sides and the area of a canvas. */
const MAX_SIDE = 16384;
const MAX_AREA = MAX_SIDE * MAX_SIDE;
const RATIOS = [2, 1.5, 1, 0.75, 0.5, 0.25];

/** The pixels for each unit of the picture to try, sharpest first: 2, or what a canvas can hold, and then less, because a browser may give up long before its limit. */
export function ratiosToTry(width: number, height: number): number[] {
  const most = Math.min(MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)));
  const first = Math.min(RATIOS[0] ?? 1, most);
  const out = [first, ...RATIOS.filter((r) => r < first)];
  while (out.length < 3) out.push((out[out.length - 1] ?? first) / 2);
  return out;
}

/** The size of the canvas for a ratio: rounded down, so that it stays within the limits. */
export const canvasSize = (width: number, height: number, ratio: number): { w: number; h: number } => ({
  w: Math.max(1, Math.floor(width * ratio)),
  h: Math.max(1, Math.floor(height * ratio)),
});

/** The background of a picture is opaque from edge to edge, so an empty corner is a picture that was not drawn, or not to its end. */
function drawnToTheEnd(canvas: HTMLCanvasElement): boolean {
  // The two corners on a canvas of their own: reading from the large one would copy all of it.
  const probe = document.createElement("canvas");
  probe.width = 2;
  probe.height = 1;
  const ctx = probe.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  ctx.drawImage(canvas, 0, 0, 1, 1, 0, 0, 1, 1);
  ctx.drawImage(canvas, canvas.width - 1, canvas.height - 1, 1, 1, 1, 0, 1, 1);
  const { data } = ctx.getImageData(0, 0, 2, 1);
  return data[3] === 255 && data[7] === 255;
}

/** One try. Null: the browser drew nothing. It does not say so itself: a canvas that is too large just stays empty. */
async function drawAt(img: HTMLImageElement, w: number, h: number): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  try {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    if (!drawnToTheEnd(canvas)) return null;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob?.size ? blob : null;
  } catch {
    return null; // too large for this browser, which some of them say with an error
  } finally {
    canvas.width = canvas.height = 0; // Safari keeps the memory of a canvas for a while otherwise, and the next try needs it
  }
}

/**
 * Draws a picture as a PNG, twice as sharp as the screen where the browser can. Null: it could not be drawn at any size.
 * The image is loaded from a `data:` address, the only kind besides its own files that the page of a static export may load.
 */
export async function drawPng(svg: string, width: number, height: number): Promise<{ blob: Blob; ratio: number } | null> {
  const img = new Image();
  // Both are needed: `decode` can be done before the fonts inside the picture are, and its first drawing would then have no text.
  const loaded = new Promise((done, failed) => ([img.onload, img.onerror] = [done, failed]));
  img.src = `data:image/svg+xml;charset=utf-8,${encodePart(svg)}`;
  try {
    await loaded;
    await img.decode();
  } catch {
    return null;
  }
  for (const ratio of ratiosToTry(width, height)) {
    const { w, h } = canvasSize(width, height, ratio);
    const blob = await drawAt(img, w, h);
    if (blob) return { blob, ratio };
  }
  return null;
}

/** Downloads a file that the page made itself. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Not at once: a picture can be large, and Safari reads it only after the click.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
