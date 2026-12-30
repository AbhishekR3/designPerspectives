/**
 * The colours that code needs as values, once for each theme: boxes, lines, overlays, the key and downloaded pictures. The stylesheet has its own
 * in styles/tokens.css, and `tests/unit/theme.test.ts` compares the ones that are in both. Pure: which theme is on is `common/theme.ts`, and a
 * component asks with `useColours()`. The functions that work out a look take the set as a parameter, because a picture is drawn outside the page.
 *
 * The colours of the light theme are darker versions of the same hues: each is at least 3:1 against the light canvas and a white card.
 */
import type { DraftStatus } from "./common/draftStatus.js";
import type { FindingSeverity } from "../../src/shared/types.js";
import type { GapBandKey } from "../../src/shared/characteristics.js";

export const THEMES = ["dark", "light"] as const;
export type Theme = (typeof THEMES)[number];

/** A mark on a box or a line: canvas.css draws the same. */
export interface MarkLook {
  color: string;
  border: string;
  fill?: string;
  dashed?: boolean;
}
export type MarkName =
  | "subtle"
  | "cost"
  | "sens-public"
  | "sens-internal"
  | "sens-confidential"
  | "sens-restricted"
  | "changed"
  | "breaking"
  | "condition"
  | "hidden-links"
  | "variant-only"
  | "status-future"
  | "status-deprecated"
  | "status-removed";

export interface Colours {
  theme: Theme;
  /** The canvas, and what is written on it: --bg, --text, --muted, --line-strong. */
  ground: string;
  text: string;
  muted: string;
  rule: string;
  /** A box: its card, its border, the card of an external one, and its text. */
  card: string;
  cardStroke: string;
  externalCard: string;
  boxText: string;
  /** Its quietest text (the technology), as the stylesheet draws it: --box-faint. */
  boxFaint: string;
  /** The badge on a person's box, and its icon. */
  personBadge: string;
  personIcon: string;
  /** A symbol in the key and in a list: its fill and its outline. */
  symbolFill: string;
  symbolStroke: string;
  /** The icon of a box by its kind, when "Colour by kind" is off. */
  kindIcon: Record<string, string>;
  /** The accent of a kind of box (icon, and the tint of its card), when it is on. */
  kindHue: Record<string, string>;
  /** A line of no kind, and one that sums up others. */
  line: string;
  derivedLine: string;
  selected: string;
  flowCurrent: string;
  flowPast: string;
  /** The lines of the selected box, by direction (selectionFocus.ts): --line-in and --line-out. Far apart also with red-green colour blindness. */
  lineIn: string;
  lineOut: string;
  /** Lines by the kind of connection (`CONNECTION_LOOK` in lineColours.ts has the words and the patterns). */
  connection: Record<string, string>;
  /** One hue per pipeline (a connection with stages). Warm and cool hues alternate so neighbours differ. */
  pipelines: readonly string[];
  marks: Record<MarkName, MarkLook>;
  change: Record<"added" | "changed" | "inner" | "removed", string>;
  /** Status in a draft: Future has the colour of an added object, Removed that of a removed one. --status-future, --status-deprecated and --status-removed. */
  status: Record<DraftStatus, string>;
  severity: Record<FindingSeverity, string>;
  /** Weak (red) to strong (green); neighbouring ratings also differ in lightness. */
  rating: Record<number, string>;
  /** The bands of the gap overlay. They differ in lightness as well as hue, and do not read as the ratings do. */
  gap: Record<GapBandKey, string>;
  technology: readonly string[];
  /** The bands of a coupling figure: one hue in even steps of lightness, from less to more. No step is a warning. */
  metric: readonly [string, string, string, string, string];
}

const dark: Colours = {
  theme: "dark",
  ground: "#121417",
  text: "#e6e8eb",
  muted: "#929aa3",
  rule: "#3d424a",
  card: "#1c1f24",
  cardStroke: "#3a3f47",
  externalCard: "#17191d",
  boxText: "#e8eaed",
  boxFaint: "#8a929c",
  personBadge: "#e8eaed",
  personIcon: "#111111",
  symbolFill: "#24282e",
  symbolStroke: "#9aa3ad",
  kindIcon: { person: "#cbd5e1", softwareSystem: "#60a5fa", container: "#38bdf8", component: "#7dd3fc", stage: "#c4b5fd", file: "#86efac" },
  kindHue: { person: "#f0abfc", softwareSystem: "#60a5fa", container: "#2dd4bf", component: "#a78bfa", stage: "#c4b5fd", file: "#86efac" },
  line: "#6b727c",
  derivedLine: "#5d656f",
  selected: "#f59e0b",
  flowCurrent: "#5ee1f5",
  flowPast: "#2a7f8f",
  lineIn: "#5eead4",
  lineOut: "#d946ef",
  connection: {
    "sync-api": "#60a5fa",
    "async-message": "#c084fc",
    stream: "#22d3ee",
    "data-pipeline": "#fb923c",
    batch: "#facc15",
    "db-connection": "#4ade80",
    "file-transfer": "#f472b6",
    "cloud-service": "#2dd4bf",
    other: "#94a3b8",
  },
  pipelines: ["#fb923c", "#38bdf8", "#f472b6", "#a3e635", "#a78bfa", "#facc15", "#2dd4bf", "#f87171"],
  marks: {
    subtle: { color: "#929aa3", border: "#3d424a" },
    cost: { color: "#fde68a", border: "#5c4a17", fill: "#2a2e34" },
    "sens-public": { color: "#6ee7b7", border: "#1f5a46", fill: "#10261f" },
    "sens-internal": { color: "#7dd3fc", border: "#1e4a66", fill: "#0f2433" },
    "sens-confidential": { color: "#fcd34d", border: "#6b5420", fill: "#2c2412" },
    "sens-restricted": { color: "#fca5a5", border: "#7f1d1d", fill: "#2a1414" },
    changed: { color: "#fde68a", border: "#f59e0b", fill: "#2a2e34" },
    breaking: { color: "#fecaca", border: "#f87171", fill: "#2a2e34" },
    condition: { color: "#5ee1f5", border: "#3d424a" },
    "hidden-links": { color: "#e6e8eb", border: "#929aa3", fill: "#111316", dashed: true },
    "status-future": { color: "#22c55e", border: "#22c55e", fill: "#111316" },
    "status-deprecated": { color: "#c084fc", border: "#c084fc", fill: "#111316" },
    "status-removed": { color: "#ef4444", border: "#ef4444", fill: "#111316" },
    "variant-only": { color: "#c4cad1", border: "#f59e0b", fill: "#1a1d21", dashed: true },
  },
  status: { future: "#22c55e", deprecated: "#c084fc", removed: "#ef4444", live: "#94a3b8" },
  change: { added: "#22c55e", changed: "#f59e0b", inner: "#60a5fa", removed: "#ef4444" },
  severity: { error: "#f87171", warning: "#f59e0b", info: "#7cc4fa" },
  rating: { 1: "#ef4444", 2: "#f97316", 3: "#eab308", 4: "#84cc16", 5: "#22c55e" },
  gap: { met: "#a5f3fc", "short-1": "#38bdf8", "short-2": "#8b5cf6", "short-more": "#db2777" },
  technology: ["#38bdf8", "#a78bfa", "#f472b6", "#fb923c", "#4ade80", "#facc15", "#2dd4bf", "#f87171", "#818cf8", "#a3e635"],
  metric: ["#4f7ec4", "#6a98d8", "#89b1e8", "#b0ccf2", "#d9e8fc"],
};

const light: Colours = {
  theme: "light",
  ground: "#f3f4f6",
  text: "#1b1f24",
  muted: "#59616b",
  rule: "#b4bac3",
  card: "#ffffff",
  cardStroke: "#aeb5bf",
  externalCard: "#eceef1",
  boxText: "#1b1f24",
  boxFaint: "#646d78",
  personBadge: "#475569",
  personIcon: "#ffffff",
  symbolFill: "#ffffff",
  symbolStroke: "#6b7480",
  kindIcon: { person: "#475569", softwareSystem: "#2563eb", container: "#0369a1", component: "#0284c7", stage: "#7c3aed", file: "#15803d" },
  kindHue: { person: "#a21caf", softwareSystem: "#2563eb", container: "#0f766e", component: "#6d28d9", stage: "#7c3aed", file: "#15803d" },
  line: "#6f7782",
  derivedLine: "#7f8894",
  selected: "#a84c08",
  flowCurrent: "#0e7490",
  flowPast: "#438c9e",
  lineIn: "#047857",
  lineOut: "#c026d3",
  connection: {
    "sync-api": "#2563eb",
    "async-message": "#9333ea",
    stream: "#0884a3",
    "data-pipeline": "#c2410c",
    batch: "#a16207",
    "db-connection": "#15803d",
    "file-transfer": "#be185d",
    "cloud-service": "#0f766e",
    other: "#64748b",
  },
  pipelines: ["#c2410c", "#0369a1", "#be185d", "#4d7c0f", "#6d28d9", "#a16207", "#0f766e", "#dc2626"],
  marks: {
    subtle: { color: "#59616b", border: "#b4bac3" },
    cost: { color: "#7a4d00", border: "#d9b45f", fill: "#eceef1" },
    "sens-public": { color: "#04684b", border: "#8fcdb5", fill: "#e2f5ed" },
    "sens-internal": { color: "#075985", border: "#93c5e4", fill: "#e1f0fa" },
    "sens-confidential": { color: "#7a4d00", border: "#dcb14c", fill: "#fdf3d8" },
    "sens-restricted": { color: "#a11616", border: "#d97777", fill: "#fdeaea" },
    changed: { color: "#7a4d00", border: "#a84c08", fill: "#eceef1" },
    breaking: { color: "#991b1b", border: "#c81e1e", fill: "#eceef1" },
    condition: { color: "#0e7490", border: "#b4bac3" },
    "hidden-links": { color: "#1b1f24", border: "#59616b", fill: "#ffffff", dashed: true },
    "status-future": { color: "#15803d", border: "#15803d", fill: "#ffffff" },
    "status-deprecated": { color: "#7e22ce", border: "#7e22ce", fill: "#ffffff" },
    "status-removed": { color: "#dc2626", border: "#dc2626", fill: "#ffffff" },
    "variant-only": { color: "#3b424c", border: "#a84c08", fill: "#ffffff", dashed: true },
  },
  status: { future: "#15803d", deprecated: "#7e22ce", removed: "#dc2626", live: "#64748b" },
  change: { added: "#15803d", changed: "#a84c08", inner: "#2563eb", removed: "#dc2626" },
  severity: { error: "#c81e1e", warning: "#a84c08", info: "#0b62b8" },
  rating: { 1: "#b91c1c", 2: "#e25507", 3: "#8f6400", 4: "#5b8c0c", 5: "#166534" },
  gap: { met: "#0884a3", "short-1": "#2563eb", "short-2": "#7c3aed", "short-more": "#9d174d" },
  technology: ["#0369a1", "#7c3aed", "#be185d", "#c2410c", "#15803d", "#8f6400", "#0f766e", "#dc2626", "#4338ca", "#4d7c0f"],
  metric: ["#5b8ad0", "#4474bd", "#335da0", "#22457e", "#122c57"],
};

export const COLOURS: Readonly<Record<Theme, Colours>> = { dark, light };

// ---- how well a colour shows on another

/** Red, green and blue from 0 to 255; null: not a colour written as a hex number. */
export function rgbOf(c: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? [...m[1]!].map((x) => x + x).join("") : m[1]!;
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const hexOf = (rgb: readonly number[]): string => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** The relative luminance of WCAG 2: 0 for black, 1 for white. */
function luminance(rgb: readonly number[]): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast of two hex colours, from 1 to 21; null when one of them is no hex number. */
export function contrast(a: string, b: string): number | null {
  const [x, y] = [rgbOf(a), rgbOf(b)];
  if (!x || !y) return null;
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `color`, made darker step by step until it reaches the contrast `ratio` on `on` (a light colour). A colour written as a word or as rgb() stays: only hex numbers are worked out. */
export function visibleOn(color: string, on: string, ratio: number): string {
  const rgb = rgbOf(color);
  if (!rgb || contrast(color, on)! >= ratio) return color;
  for (let keep = 0.95; keep > 0; keep -= 0.05) {
    const darker = hexOf(rgb.map((v) => v * keep));
    if (contrast(darker, on)! >= ratio) return darker;
  }
  return "#000000";
}

/**
 * A colour that a person chose (a tag, a cost band, a border set by hand) as it is drawn on the diagram. Most were chosen on the dark canvas, so on
 * the light one a colour that would hardly be seen is drawn darker. What is stored never changes, and in the dark theme it is drawn as it is.
 */
export const shownColour = (stored: string, c: Colours, on: string = c.ground, ratio = 3): string => (c.theme === "light" ? visibleOn(stored, on, ratio) : stored);
