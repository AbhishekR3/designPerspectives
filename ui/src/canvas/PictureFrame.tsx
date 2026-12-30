import { toSvg } from "html-to-image";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { Colours } from "../colours";
import type { KeyRow, PictureHeading } from "../common/keyTypes";
import { fontReady, fontRulesFor } from "../fonts/inter";
import { KEY_SAMPLE_H, KEY_SAMPLE_W, KeySample } from "./KeySample";
import type { Rect } from "./makeRoom";
import { composeSvg, drawPng, PICTURE_FONT, PICTURE_TEXT, pictureHeadId, planPicture, withFont, type Measure, type PictureHead, type PicturePlan, type PlannedKey, type PlannedText } from "./picture";

// The title and the key of a downloaded picture, and the run that takes one. Everything is plain SVG with its colours and fonts
// written on it: a picture has no stylesheet, and no variables.

function Text({ text, fill }: { text: PlannedText; fill: string }) {
  const { size, weight, line } = PICTURE_TEXT[text.kind];
  return (
    <text x={text.x} y={text.y} fill={fill} fontFamily={PICTURE_FONT} fontSize={size} fontWeight={weight}>
      {text.lines.map((l, i) => (
        <tspan key={i} x={text.x} dy={i ? line : 0}>
          {l}
        </tspan>
      ))}
    </text>
  );
}

export function PictureTitle({ title, about, colours }: Pick<PicturePlan, "title" | "about"> & { colours: Colours }) {
  return (
    <g data-picture="title">
      {title && <Text text={title} fill={colours.text} />}
      {about.map((l, i) => (
        <Text key={i} text={l} fill={colours.muted} />
      ))}
    </g>
  );
}

export function PictureKey({ planned, width, colours }: { planned: PlannedKey; width: number; colours: Colours }) {
  return (
    <g data-picture="key">
      <path d={`M ${planned.title.x} ${planned.ruleY + 0.5} H ${width - planned.title.x}`} stroke={colours.rule} fill="none" />
      <Text text={planned.title} fill={colours.text} />
      {planned.groups.map((g) => (
        <Text key={g.group} text={g.text} fill={colours.muted} />
      ))}
      {planned.rows.map((r) => (
        <g key={r.row.id} data-key-row={r.row.id}>
          <KeySample sample={r.row.sample} x={r.x} y={r.y} colours={colours} />
          <Text text={r.text} fill={colours.text} />
        </g>
      ))}
    </g>
  );
}

/** The arrowheads of dp's own that the lines of a picture use, one marker for each head and colour: the drawings of MarkerDefs (BoxesAndLines.tsx) in fixed colours. */
export function PictureHeads({ heads, colours }: { heads: readonly PictureHead[]; colours: Colours }) {
  const each = new Map(heads.map((h) => [pictureHeadId(h.head, h.color), h]));
  return (
    <defs>
      {[...each].map(([id, { head, color }]) => {
        const diamond = head === "diamond" || head === "diamond-open";
        return (
          <marker key={id} id={id} viewBox="0 0 20 20" markerWidth={14} markerHeight={14} orient="auto-start-reverse" markerUnits="userSpaceOnUse" refX={diamond ? 19 : 17} refY={10}>
            {diamond ? (
              <path d="M1 10 L10 4 L19 10 L10 16 Z" fill={head === "diamond" ? color : colours.ground} stroke={color} strokeWidth={head === "diamond" ? 1 : 1.5} />
            ) : head === "circle" ? (
              <circle cx={10} cy={10} r={6} fill={color} stroke={color} />
            ) : (
              <path d="M17 3 L17 17" fill="none" stroke={color} strokeWidth={2.5} />
            )}
          </marker>
        );
      })}
    </defs>
  );
}

/** Components as SVG markup, one text for each. By the page's own React, because the server renderer would make the app larger. */
function markupOf(...parts: ReactNode[]): string[] {
  const holder = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const root = createRoot(holder);
  flushSync(() => root.render(parts.map((p, i) => <g key={i}>{p}</g>)));
  const xml = new XMLSerializer();
  const out = [...holder.children].map((g) => xml.serializeToString(g));
  root.unmount();
  return out;
}

function browserMeasure(): Measure {
  const ctx = document.createElement("canvas").getContext("2d");
  return (text, font) => {
    if (!ctx) return text.length * 8; // no canvas: a guess that is rather too wide
    ctx.font = font;
    return ctx.measureText(text).width;
  };
}

/**
 * The styles that are copied into a picture: what the page works out for an element, but for four things.
 * - The shape of corners stays out. Safari writes the radius and the shape together in one property (`corner`) that it cannot read back itself,
 *   and every box of the picture would have square corners. The app sets no shape of corners.
 * - The app's own properties (`--space-2`) stay out: what they say is in the others already.
 * - The size of the text is asked for as "Font-Size", which is the same to a browser. html-to-image makes a "font-size" up to a pixel smaller, and
 *   the lines of a text would break in other places than on the screen.
 * - Safari does not list the number of lines after which a text is cut.
 */
const copiedStyles = (): string[] => [
  ...[...getComputedStyle(document.documentElement)].filter((name) => !/^(corner-|--)/.test(name)).map((name) => (name === "font-size" ? "Font-Size" : name)),
  "-webkit-line-clamp",
];

/** What stands for the rest of a text: wider than what is left of any line, and never broken, so that nothing of it moves up into the last line that is drawn. */
const BLANKS = "\u00a0".repeat(200);
/** Where a line breaks inside a word: a place to break that takes no room. After a space it would keep the space, which the end of a line drops. */
const breakAfter = (drawn: string): string => (/\S$/.test(drawn) ? "\u200b" : "");

/**
 * Where the part of a text begins that is not drawn, because an element cuts it: the length of the text when all of it is.
 * `lines`: the element cuts between two lines. Otherwise it can go through one, whose upper part is drawn.
 */
function drawnLength(text: Text, box: DOMRect, lines: boolean): number {
  const rest = document.createRange();
  rest.setEnd(text, text.length);
  const gone = (from: number) => {
    rest.setStart(text, from);
    return [...rest.getClientRects()].every((r) => (lines ? (r.top + r.bottom) / 2 : r.top) >= box.bottom || r.left >= box.right || r.right <= box.left);
  };
  let [shown, cut] = [0, text.length];
  while (shown < cut) {
    const mid = (shown + cut) >> 1;
    if (gone(mid)) cut = mid;
    else shown = mid + 1;
  }
  // The space at the end of a line is not drawn, but the line breaks there. And an emoji is not cut in half.
  while (/[\s\udc00-\udfff]/.test(text.data.charAt(cut))) cut++;
  return cut;
}

type Size = Pick<CSSStyleDeclaration, "width" | "height">;

/** Takes the empty `style` away that an element had not. It is read first: a browser writes the attribute only when somebody asks for it, and would write it again. */
function dropStyle(el: HTMLElement): void {
  if (el.getAttribute("style") === "") el.removeAttribute("style");
}

/** The element around a text that has a size of its own (one in the middle of a line has none). */
function sizedAround(text: Text, within: HTMLElement): HTMLElement | null {
  let el = text.parentElement;
  while (el && el !== within && getComputedStyle(el).width === "auto") el = el.parentElement;
  return el === within ? null : el;
}

/**
 * A long text ends in "…" on the screen, but the element holds all of it, and so would the file. While the picture is taken, blanks stand where the
 * text goes on, so that the browser still cuts it in the same place. A box also cuts what it has no room for, such as its last marks: a text of which
 * nothing is drawn is taken out, and its element keeps its size, so that nothing moves up into view. Returns what puts all of it back. The page does
 * not draw in between: the browser copies the diagram without a break.
 */
function cutTexts(viewport: HTMLElement): () => void {
  /** How much of a text is drawn, and what stands for the rest. */
  const cut = new Map<Text, { n: number; rest: string }>();
  const sized = new Map<HTMLElement, { bare: boolean; was: Size; size: Size }>();
  // A box comes before what is in it.
  for (const el of viewport.querySelectorAll<HTMLElement>("*")) {
    // Asked first, because it is quick: something in it is larger than the element.
    if (!(el instanceof HTMLElement) || (el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)) continue;
    const style = getComputedStyle(el);
    const lines = style.textOverflow === "ellipsis" || /^\d/.test(style.webkitLineClamp);
    if (!lines && !el.classList.contains("c4-content")) continue;
    const box = el.getBoundingClientRect();
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let blanks = BLANKS;
    while (texts.nextNode()) {
      const text = texts.currentNode as Text;
      const length = drawnLength(text, box, lines);
      // Of a text that is cut, a space before the first word is nothing.
      const n = length === text.length || text.data.slice(0, length).trim() ? length : 0;
      if (n >= Math.min(text.length, cut.get(text)?.n ?? Infinity)) continue;
      const around = !lines && n === 0 ? sizedAround(text, el) : null;
      if (around && !sized.has(around)) {
        const { width, height } = getComputedStyle(around);
        sized.set(around, { bare: !around.hasAttribute("style"), was: { width: around.style.width, height: around.style.height }, size: { width, height } });
      }
      cut.set(text, { n, rest: around ? "" : blanks });
      if (lines) blanks = "";
    }
  }
  for (const [el, { size }] of sized) Object.assign(el.style, size);
  const texts = [...cut].map(([text, { n, rest }]) => {
    const drawn = text.data.slice(0, n);
    return { text, whole: text.data, short: `${drawn}${breakAfter(drawn)}${rest}` };
  });
  for (const t of texts) t.text.data = t.short;
  return () => {
    for (const t of texts) if (t.text.data === t.short) t.text.data = t.whole;
    // Not by writing the attribute: the page policy of a static export does not let a page do that.
    for (const [el, { bare, was }] of sized) {
      Object.assign(el.style, was);
      if (bare) dropStyle(el);
    }
  };
}

/**
 * The logos that stand where an element around them cuts its text, so that nothing of the name behind them is drawn. The file must not say either
 * which technology that is.
 */
function cutLogos(viewport: HTMLElement): ReadonlySet<HTMLElement> {
  const cut = new Set<HTMLElement>();
  for (const logo of viewport.querySelectorAll<HTMLElement>(".tech-logo")) {
    const at = logo.getBoundingClientRect();
    for (let el = logo.parentElement; el && el !== viewport; el = el.parentElement) {
      if (el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth) continue;
      const { overflow, textOverflow } = getComputedStyle(el);
      if (overflow === "visible" && textOverflow !== "ellipsis") continue;
      const box = el.getBoundingClientRect();
      // The "…" takes about as much room as the logo has: with less than that behind it, no name follows.
      const right = textOverflow === "ellipsis" ? box.right - at.width : box.right;
      if (at.right > right || at.top >= box.bottom || at.right <= box.left) cut.add(logo);
    }
  }
  return cut;
}

/** A text of one line, or an element that would cut its text and has room for all of it, with what a picture needs of its style and what it has of its own. */
interface Held {
  el: HTMLElement;
  bare: boolean;
  was: Partial<CSSStyleDeclaration>;
  now: Partial<CSSStyleDeclaration>;
}

/**
 * The file holds every width as this browser worked it out, which is exactly the width of the text. Another browser measures a text a hair wider, and
 * would move the last word of a name down, out of sight, or end a price in "…". While the picture is taken, a text that has one line on the screen is
 * told to stay on it, and an element that shows all of its text is told not to write "…". Returns what puts it back, as `cutTexts` does.
 */
function holdTexts(viewport: HTMLElement): () => void {
  const held: Held[] = [];
  const range = document.createRange();
  for (const el of viewport.querySelectorAll<HTMLElement>("*")) {
    if (!(el instanceof HTMLElement) || ![...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue?.trim())) continue;
    const style = getComputedStyle(el);
    const now: Partial<CSSStyleDeclaration> = {};
    range.selectNodeContents(el);
    const lines = [...range.getClientRects()].filter((r) => r.width > 0);
    // Two lines that lie close together share a few pixels, so the middle counts.
    if (style.whiteSpace === "normal" && Math.max(...lines.map((r) => r.top)) < Math.min(...lines.map((r) => (r.top + r.bottom) / 2))) now.whiteSpace = "nowrap";
    if (style.textOverflow === "ellipsis" && el.scrollWidth <= el.clientWidth) now.textOverflow = "clip";
    if (Object.keys(now).length) held.push({ el, now, bare: !el.hasAttribute("style"), was: { whiteSpace: el.style.whiteSpace, textOverflow: el.style.textOverflow } });
  }
  for (const { el, now } of held) Object.assign(el.style, now);
  return () => {
    for (const { el, bare, was } of held) {
      Object.assign(el.style, was);
      if (bare) dropStyle(el);
    }
  };
}

export interface PictureRequest {
  /** The part of the page that holds the diagram (`.react-flow__viewport`). It must have no background. */
  viewport: HTMLElement;
  /** What the diagram draws, in its own coordinates (joinBounds). */
  bounds: Rect;
  /** Null: "Title and key" is switched off, and the rows are not drawn either. */
  heading: PictureHeading | null;
  rows: readonly KeyRow[];
  /** The arrowheads of dp's own on the lines, whose markers must have the IDs of `pictureHeadId` while the picture is taken. */
  heads: readonly PictureHead[];
  /** The name of the picture for a screen reader when it has no heading. */
  fallbackTitle: string;
  /** The colours of the theme the diagram is drawn in: what is made here matches what is captured. */
  colours: Colours;
  /** What of the diagram goes into the picture. Not asked about anything inside an <svg>, which is copied whole. */
  keep: (el: HTMLElement) => boolean;
}

/** A picture as SVG text, with its size. */
export interface Picture {
  svg: string;
  width: number;
  height: number;
}

/** Waits for the font of the title and the key, whose lines are planned by their width. To call before a picture is taken: it can take a moment, and the page may change in it. */
export const pictureFont = (frame: Pick<PictureRequest, "heading" | "rows"> | null): Promise<void> =>
  fontReady([frame?.heading?.title, ...(frame?.heading?.lines ?? []), ...(frame?.rows ?? []).map((r) => r.label)].join(" "));

/** Takes a picture of the diagram as it is on the page now. */
export async function takePicture(o: PictureRequest): Promise<Picture> {
  const plan = planPicture({ bounds: o.bounds, heading: o.heading, rows: o.rows, sample: { w: KEY_SAMPLE_W, h: KEY_SAMPLE_H }, measure: browserMeasure() });
  const { width, height, shift } = plan;
  // As large as the whole picture and moved to its place inside it: Safari misplaces a captured part that is put into another SVG.
  const hiddenLogos = cutLogos(o.viewport);
  const freeTexts = holdTexts(o.viewport);
  const wholeTexts = cutTexts(o.viewport);
  const capture = await toSvg(o.viewport, {
    width,
    height,
    style: { width: `${width}px`, height: `${height}px`, transform: `translate(${shift.x}px, ${shift.y}px) scale(1)` },
    includeStyleProperties: copiedStyles(),
    skipFonts: true, // It would look for them in the stylesheets, and the app's is not there: `withFont` puts it in.
    filter: (el) => o.keep(el) && !hiddenLogos.has(el),
  }).finally(() => {
    wholeTexts();
    freeTexts();
  });
  const [defs = "", before = "", after = ""] = markupOf(
    <PictureHeads heads={o.heads} colours={o.colours} />,
    <PictureTitle title={plan.title} about={plan.about} colours={o.colours} />,
    plan.key && <PictureKey planned={plan.key} width={width} colours={o.colours} />,
  );
  const svg = composeSvg({ capture, title: o.heading?.title ?? o.fallbackTitle, defs, before, after, colours: o.colours });
  const [font = ""] = markupOf(<style>{await fontRulesFor(svg)}</style>);
  return { svg: withFont(svg, font), width, height };
}

/** The file of a picture, with the pixels for each unit of it. Null: the browser could not draw the PNG at any size, and an SVG is the way out. */
export async function pictureFile({ svg, width, height }: Picture, format: "svg" | "png"): Promise<{ blob: Blob; ratio: number } | null> {
  return format === "png" ? drawPng(svg, width, height) : { blob: new Blob([svg], { type: "image/svg+xml;charset=utf-8" }), ratio: 1 };
}
