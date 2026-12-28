/**
 * How a box and a line of a diagram look: fill, border, dash and text colour, worked out from the kind, the hand-set style, the overlay
 * and the step of a flow. One place for the canvas (BoxesAndLines.tsx, Canvas.tsx) and for the key that explains it (common/diagramKey.ts),
 * so that the key can never show a look the diagram does not have (MOD-15). Pure: no React and no DOM.
 */
import { KIND_HUE } from "../lineColours.js";
import type { DiagramNode, Style } from "../../../src/shared/types.js";

// Accent colour per C4 kind (icon colour on the dark cards).
export const KIND_COLOR: Record<string, string> = {
  person: "#cbd5e1",
  softwareSystem: "#60a5fa",
  container: "#38bdf8",
  component: "#7dd3fc",
  stage: "#c4b5fd",
  file: "#86efac",
};
export const CARD_FILL = "#1c1f24";
export const CARD_STROKE = "#3a3f47";
export const EXTERNAL_FILL = "#17191d";
/** The border of a box that is external, unless one was set by hand. */
const EXTERNAL_DASH = "6 4";
/** Symbols drawn as their own outline; every other type is a card with an icon. */
export const OUTLINE_SHAPES: ReadonlySet<string> = new Set(["database", "cache", "storage", "queue", "cloud", "document", "pipeline"]);

/** Arrowheads beyond the two built into the canvas library. They take the colour of their line. */
export const CUSTOM_HEADS = ["diamond", "diamond-open", "circle", "bar"] as const;

export const FLOW_CURRENT = "#5ee1f5";
export const FLOW_PAST = "#2a7f8f";

/** How much of a box is left when it is faded: out of focus or not in the step of a flow, without a value of the overlay, of the compared version, or
 *  outside the code shown. Written in canvas.css too (`.dimmed`, `.no-value`, `.ghost`, `.outside`); a unit test compares the two. */
export const FADED = { dimmed: 0.25, noValue: 0.5, ghost: 0.5, outside: 0.7 } as const;

export interface MarkLook {
  color: string;
  border: string;
  fill?: string;
  dashed?: boolean;
}
/** The marks on boxes and lines as canvas.css draws them, in plain colours: a downloaded picture has no stylesheet. A unit test compares the two. */
export const MARK_LOOK = {
  subtle: { color: "#8b929b", border: "#3d424a" },
  cost: { color: "#fde68a", border: "#5c4a17", fill: "#2a2e34" },
  "sens-public": { color: "#6ee7b7", border: "#1f5a46", fill: "#10261f" },
  "sens-internal": { color: "#7dd3fc", border: "#1e4a66", fill: "#0f2433" },
  "sens-confidential": { color: "#fcd34d", border: "#6b5420", fill: "#2c2412" },
  "sens-restricted": { color: "#fca5a5", border: "#7f1d1d", fill: "#2a1414" },
  changed: { color: "#fde68a", border: "#f59e0b", fill: "#2a2e34" },
  breaking: { color: "#fecaca", border: "#f87171", fill: "#2a2e34" },
  condition: { color: "#5ee1f5", border: "#3d424a" },
  "hidden-links": { color: "#e6e8eb", border: "#8b929b", fill: "#111316", dashed: true },
  "variant-only": { color: "#c4cad1", border: "#f59e0b", fill: "#1a1d21", dashed: true },
} satisfies Record<string, MarkLook>;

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

/** Mix `hex` into `base` (both #rrggbb); `t` is the share of `hex`. */
export function mix(hex: string, base: string, t: number): string {
  const p = (h: string) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
    const n = m ? parseInt(m[1]!, 16) : 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const a = p(hex);
  const b = p(base);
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
}

/** A box's look. `colourful`: the diagram has its own colours; `overlayColor`: the colour of the box's value in the overlay (null: it has none, or no overlay is on). */
export function boxLook(
  el: Pick<DiagramNode, "kind" | "external" | "archType"> & { style?: Style },
  { colourful, accent = null, overlayColor = null }: { colourful: boolean; accent?: Accent | null; overlayColor?: string | null },
): BoxLook {
  const st = el.style ?? {};
  const own = { fill: colourOf(st.fill), stroke: colourOf(st.stroke) };
  const type = el.kind === "person" ? "person" : el.archType || "box";
  let fill = own.fill ?? (el.external ? EXTERNAL_FILL : CARD_FILL);
  let stroke = own.stroke ?? CARD_STROKE;
  const dash = dashFor(st.strokeStyle) ?? (el.external && !own.stroke ? EXTERNAL_DASH : undefined);
  let strokeWidth = st.strokeWidth ?? 1.2;
  if (overlayColor) {
    fill = mix(overlayColor, own.fill ?? CARD_FILL, 0.2);
    stroke = overlayColor;
    strokeWidth = Math.max(strokeWidth, 1.6);
  }
  // Colour of its own: a pipeline's hue on a stage, else a quiet tint of the kind. A fill or line colour set by hand and an overlay come first.
  const hue = colourful && !overlayColor ? (accent?.color ?? KIND_HUE[el.kind] ?? null) : null;
  if (hue) {
    const k = accent ? accent.strength : 1;
    const [bgShare, lineShare] = accent ? [0.16 * k, 0.75 * k] : el.external ? [0.04, 0.35] : [0.08, 0.45];
    if (!own.fill) fill = mix(hue, fill, bgShare);
    if (!own.stroke) stroke = mix(hue, CARD_STROKE, lineShare);
  }
  const text = colourOf(st.text) ?? (own.fill && !overlayColor ? textColorFor(fill) : "#e8eaed");
  return { type, outline: OUTLINE_SHAPES.has(type), fill, stroke, strokeWidth, dash, text, icon: (colourful ? KIND_HUE : KIND_COLOR)[el.kind] };
}

export function edgeColor(d: { derived: boolean; style: Style; auto?: { color: string } | null }): string {
  return colourOf(d.style.stroke) ?? d.auto?.color ?? (d.derived ? "#4f565f" : "#6b727c");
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
export function lineLook(d: LineState, selected = false): LineLook {
  let stroke = edgeColor(d);
  let strokeWidth = d.style.strokeWidth ?? (d.auto?.group === "pipeline" ? 2.2 : 1.6);
  let strokeDasharray: string | undefined = dashFor(d.style.strokeStyle) ?? (d.derived ? "6 5" : d.auto?.dash);
  if (d.changeColor) [stroke, strokeWidth] = [d.changeColor, Math.max(2.2, strokeWidth)];
  if (d.ghost) strokeDasharray = "3 5";
  if (d.highlight === "past") [stroke, strokeWidth] = [FLOW_PAST, 2];
  if (d.highlight === "current") [stroke, strokeWidth, strokeDasharray] = [FLOW_CURRENT, 2.6, undefined];
  if (selected) [stroke, strokeWidth] = ["#f59e0b", Math.max(3, strokeWidth)];
  return { stroke, strokeWidth, strokeDasharray, fill: "none", opacity: d.dimmed ? 0.2 : d.ghost ? 0.6 : 1 };
}
