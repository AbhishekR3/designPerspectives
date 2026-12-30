/**
 * How a box and a line of a diagram look: fill, border, dash and text colour, worked out from the kind, the hand-set style, the overlay
 * and the step of a flow, in the colours of a theme (`Colours`, ../colours.ts). One place for the canvas (BoxesAndLines.tsx, Canvas.tsx) and for the key that explains it (common/diagramKey.ts),
 * so that the key can never show a look the diagram does not have (MOD-15). Pure: no React and no DOM.
 */
import { contrast, rgbOf, shownColour, type Colours, type MarkLook } from "../colours.js";
import type { DiagramNode, Style } from "../../../src/shared/types.js";
import type { LineFocus } from "./selectionFocus.js";

export type { MarkLook };

/** The border of a box that is external, unless one was set by hand. */
const EXTERNAL_DASH = "6 4";
/** Symbols drawn as their own outline; every other type is a card with an icon. */
export const OUTLINE_SHAPES: ReadonlySet<string> = new Set(["database", "cache", "storage", "queue", "cloud", "document", "pipeline"]);

/** Arrowheads beyond the two built into the canvas library. They take the colour of their line. */
export const CUSTOM_HEADS = ["diamond", "diamond-open", "circle", "bar"] as const;

/** How much of a box is left when it is faded: out of focus or not in the step of a flow, without a value of the overlay, of the compared version, or
 *  outside the code shown. Written in canvas.css too (`.dimmed`, `.no-value`, `.ghost`, `.outside`); a unit test compares the two. */
export const FADED = { dimmed: 0.25, noValue: 0.5, ghost: 0.5, outside: 0.7 } as const;

const COLOUR = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|[a-z]+|(?:rgb|hsl)a?\((?:[0-9 .,%/]|deg)*\))$/i;

/**
 * A stored colour, or undefined when it is not one: a hex number, a word, or rgb() and hsl() with numbers. Styles, tag values and cost bands come
 * from files that people edit by hand or get from somebody else, and `url(...)` in place of a colour would make the browser load that address, and
 * a downloaded picture hold what was there. Such a value is drawn as if none was set; the file keeps it.
 */
export function colourOf(stored: unknown): string | undefined {
  const c = typeof stored === "string" ? stored.trim() : "";
  return COLOUR.test(c) ? c : undefined;
}

export function textColorFor(bg: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(bg.trim());
  if (!m) return "#fff";
  const n = parseInt(m[1]!, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.4 ? "#111" : "#fff";
}

export function darken(hex: string, amount = 0.25): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  const f = (v: number) => Math.max(0, Math.round(v * (1 - amount)));
  return `#${[f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Mix `hex` into `base` (both hex colours); `t` is the share of `hex`. */
export function mix(hex: string, base: string, t: number): string {
  const a = rgbOf(hex) ?? [0, 0, 0];
  const b = rgbOf(base) ?? [0, 0, 0];
  return `#${a
    .map((v, i) =>
      Math.round(v * t + b[i]! * (1 - t))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

export function dashFor(s?: Style["strokeStyle"]): string | undefined {
  return { dashed: "8 5", dotted: "2 4", "dash-dot": "10 4 2 4", "long-dash": "16 6", solid: undefined }[s ?? "solid"];
}

/** The hue of a pipeline's stage, and how strongly it shows (stronger along the pipeline). */
export interface Accent {
  color: string;
  strength: number;
}

export interface BoxLook {
  /** What the box is drawn as: "person", the symbol, or "box". */
  type: string;
  /** The symbol has an outline of its own; false: a card with an icon. */
  outline: boolean;
  fill: string;
  stroke: string;
  strokeWidth: number;
  dash?: string;
  text: string;
  /** The colour of the icon beside the name. */
  icon?: string;
  /** The quieter text (description, type, technology, an external name) where the colours of the stylesheet, made for dp's own cards, cannot be read on this fill. */
  quiet?: string;
  /** The fill was set by hand and `quiet` belongs to it: the step of a flow leaves the fill as it is. */
  byHand?: true;
}

/** The text on a fill set by hand. In the light theme the first of these that can be read there (one always can); a fill that is no hex number cannot be measured. */
function textOnFill(fill: string, c: Colours): string {
  const read = c.theme === "light" && rgbOf(fill) ? ["#fff", "#111", "#000"].find((text) => contrast(text, fill)! >= 4.5) : undefined;
  return read ?? textColorFor(fill);
}

/** The text on a box: what was set by hand, else what can be read on its card. */
function boxText(set: string | undefined, fill: string, ownFill: boolean, c: Colours): string {
  // A text colour and a fill set by hand belong together; one chosen for dp's own card was chosen for a dark one.
  if (set) return ownFill ? set : shownColour(set, c, fill, 4.5);
  return ownFill ? textOnFill(fill, c) : c.boxText;
}

/** On a card that an overlay or a pipeline's hue colours: the quiet texts and the icon keep their own colours where they can be read, else they come nearer to the box's text. */
function onStrongFill(look: BoxLook, c: Colours): BoxLook {
  const seen = (color: string, ratio: number): boolean => (contrast(color, look.fill) ?? Infinity) >= ratio;
  const icon = look.icon && !seen(look.icon, 3) ? look.text : look.icon;
  if (seen(c.boxFaint, 4.5)) return { ...look, icon };
  const nearer = [0.6, 0.7, 0.8, 0.9].map((share) => mix(look.text, look.fill, share)).find((q) => seen(q, 4.5));
  // A text set by hand can itself be hard to read here: then the better of the two.
  return { ...look, icon, quiet: nearer ?? (seen(look.text, contrast(c.boxFaint, look.fill) ?? 0) ? look.text : undefined) };
}

/** A box's look. `colourful`: the diagram has its own colours; `overlayColor`: the colour of the box's value in the overlay (null: it has none, or no overlay is on). */
export function boxLook(
  el: Pick<DiagramNode, "kind" | "external" | "archType"> & { style?: Style },
  { colourful, accent = null, overlayColor = null }: { colourful: boolean; accent?: Accent | null; overlayColor?: string | null },
  c: Colours,
): BoxLook {
  const st = el.style ?? {};
  const ownStroke = colourOf(st.stroke);
  const own = { fill: colourOf(st.fill), stroke: ownStroke && shownColour(ownStroke, c) };
  const type = el.kind === "person" ? "person" : el.archType || "box";
  let fill = own.fill ?? (el.external ? c.externalCard : c.card);
  let stroke = own.stroke ?? c.cardStroke;
  const dash = dashFor(st.strokeStyle) ?? (el.external && !own.stroke ? EXTERNAL_DASH : undefined);
  let strokeWidth = st.strokeWidth ?? 1.2;
  if (overlayColor) {
    fill = mix(overlayColor, own.fill ?? c.card, 0.2);
    stroke = overlayColor;
    strokeWidth = Math.max(strokeWidth, 1.6);
  }
  // Colour of its own: a pipeline's hue on a stage, else a quiet tint of the kind. A fill or line colour set by hand and an overlay come first.
  const hue = colourful && !overlayColor ? (accent?.color ?? c.kindHue[el.kind] ?? null) : null;
  if (hue) {
    const k = accent ? accent.strength : 1;
    const [bgShare, lineShare] = accent ? [0.16 * k, 0.75 * k] : el.external ? [0.04, 0.35] : [0.08, 0.45];
    if (!own.fill) fill = mix(hue, fill, bgShare);
    if (!own.stroke) stroke = mix(hue, c.cardStroke, lineShare);
  }
  const ownText = colourOf(st.text);
  const text = boxText(ownText, fill, !!own.fill, c);
  const look: BoxLook = { type, outline: OUTLINE_SHAPES.has(type), fill, stroke, strokeWidth, dash, text, icon: (colourful ? c.kindHue : c.kindIcon)[el.kind] };
  if (!own.fill) return onStrongFill(look, c);
  if (c.theme !== "light") return look;
  // Most fills were chosen on the dark canvas, and dp's quiet text of the light theme is dark too: it follows the box's own text instead.
  // Where a colour is no hex number, nothing can be worked out: only a text that was chosen for this fill is taken for the quiet ones too.
  if (!rgbOf(fill)) return ownText ? { ...look, quiet: text, byHand: true } : look;
  const seen = (color: string | undefined, ratio: number): boolean => !!color && contrast(color, fill)! >= ratio;
  const quiet = rgbOf(text) && mix(text, fill, 0.8);
  return { ...look, quiet: quiet && seen(quiet, 4.5) ? quiet : text, byHand: true, icon: seen(look.icon, 3) ? look.icon : text };
}

export function edgeColor(d: { derived: boolean; style: Style; auto?: { color: string } | null }, c: Colours): string {
  const own = colourOf(d.style.stroke);
  return own ? shownColour(own, c) : (d.auto?.color ?? (d.derived ? c.derivedLine : c.line));
}

/** What the look of a line depends on (a part of `C4EdgeData`). */
export interface LineState {
  derived: boolean;
  style: Style;
  /** The colour the line has by itself, and a pattern that goes with it (`autoLine`). */
  auto?: { color: string; dash?: string; group: string } | null;
  /** The step of a flow that is played, or one before it. */
  highlight?: "current" | "past" | null;
  dimmed?: boolean;
  /** The direction from the selected box, or faded because it is not a line of that box (selectionFocus.ts). */
  focus?: LineFocus | null;
  /** Only in the compared version. */
  ghost?: boolean;
  /** Colour by change, when the Changes overlay is on. */
  changeColor?: string | null;
}

export interface LineLook {
  stroke: string;
  strokeWidth: number;
  strokeDasharray: string | undefined;
  fill: "none";
  opacity: number;
}

/** A line's look, as the style of its path: inline (not only CSS), so that a picture of the diagram keeps its lines. */
export function lineLook(d: LineState, c: Colours, selected = false): LineLook {
  let stroke = edgeColor(d, c);
  let strokeWidth = d.style.strokeWidth ?? (d.auto?.group === "pipeline" ? 2.2 : 1.6);
  let strokeDasharray: string | undefined = dashFor(d.style.strokeStyle) ?? (d.derived ? "6 5" : d.auto?.dash);
  if (d.changeColor) [stroke, strokeWidth] = [d.changeColor, Math.max(2.2, strokeWidth)];
  if (d.ghost) strokeDasharray = "3 5";
  if (d.highlight === "past") [stroke, strokeWidth] = [c.flowPast, 2];
  if (d.highlight === "current") [stroke, strokeWidth, strokeDasharray] = [c.flowCurrent, 2.6, undefined];
  if (selected) [stroke, strokeWidth] = [c.selected, Math.max(3, strokeWidth)];
  // A line of the selected box: its direction replaces its own colour; the pattern stays.
  if (d.focus && d.focus !== "faded") [stroke, strokeWidth] = [d.focus === "out" ? c.lineOut : c.lineIn, Math.max(2.2, strokeWidth + 0.4)];
  const opacity = d.dimmed ? 0.2 : d.ghost ? 0.6 : 1;
  return { stroke, strokeWidth, strokeDasharray, fill: "none", opacity: d.focus === "faded" ? Math.min(opacity, 0.3) : opacity };
}
