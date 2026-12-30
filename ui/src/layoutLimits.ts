/**
 * The layout limits (CAN-05, Wave 32a): every screen-size number the chrome depends on, in one place, with its meaning,
 * and since Wave 38c the two zooms at which a diagram says less or more (canvas/detail.ts).
 * Pure: no imports and no window or document, so unit tests can import it. The same values reach CSS as the
 * attributes set by common/windowClasses.ts and as the --layout-* variables in styles/tokens.css (a test keeps them equal).
 */

export type LayoutLimits = {
  /** The canvas column never gets narrower than this (px); the side panels give way first. */
  canvasMin: number;
  /** A window narrower than this (px) shows no side panels. data-tiny is (max-width: this - 1). */
  tinyWindow: number;
  /** data-compact is (max-width: this - 1): the overlay tabs, the user chip and the draft strip take less room. */
  compactWindow: number;
  /** data-narrow is (max-width: this px): the hub, Decisions and backtrack layouts become one column. */
  narrowWindow: number;
  /** data-short is (max-height: this px): tighter controls and dialog padding. */
  shortWindow: number;
  /** Canvas class xs below this canvas width (px), sm from it. */
  canvasSmFrom: number;
  /** Canvas class sm below this canvas width (px), md from it. */
  canvasMdFrom: number;
  /** Canvas class md below this canvas width (px), lg from it. */
  canvasLgFrom: number;
  /** Width of the slim rail that stands in for the right panel while it is folded (px). */
  rail: number;
  /** Width of each drag handle (px). */
  resizer: number;
  /** The narrowest the sidebar can be dragged (px). */
  leftMin: number;
  /** The widest the sidebar can be dragged (px). */
  leftMax: number;
  /** The narrowest the right panel can be dragged (px). */
  rightMin: number;
  /** The widest the right panel can be dragged (px). */
  rightMax: number;
  /** The default sidebar width is clamp(min, share x window, max): the minimum (px). */
  leftDefaultMin: number;
  /** The default sidebar width: the share of the window width. */
  leftDefaultShare: number;
  /** The default sidebar width: the maximum (px). */
  leftDefaultMax: number;
  /** The default right panel width: the minimum (px). */
  rightDefaultMin: number;
  /** The default right panel width: the share of the window width. */
  rightDefaultShare: number;
  /** The default right panel width: the maximum (px). */
  rightDefaultMax: number;
  /** A diagram zoomed at least this far in is near: its boxes and lines say everything (canvas/detail.ts, `data-detail`). */
  nearFrom: number;
  /** From this zoom to `nearFrom` a box shows its name and its technology, larger; below it only its name, as large as fits, and lines have no labels. */
  middleFrom: number;
};

export type LimitKey = keyof LayoutLimits;

/** Today's values. */
export const LAYOUT_LIMITS: Readonly<LayoutLimits> = {
  canvasMin: 420,
  tinyWindow: 760,
  compactWindow: 1100,
  narrowWindow: 900,
  shortWindow: 720,
  canvasSmFrom: 560,
  canvasMdFrom: 800,
  canvasLgFrom: 1100,
  rail: 36,
  resizer: 5,
  leftMin: 180,
  leftMax: 560,
  rightMin: 240,
  rightMax: 720,
  leftDefaultMin: 250,
  leftDefaultShare: 0.195,
  leftDefaultMax: 250,
  rightDefaultMin: 320,
  rightDefaultShare: 0.25,
  rightDefaultMax: 320,
  nearFrom: 0.65,
  middleFrom: 0.4,
};

export type LimitInfo = { label: string; meaning: string; unit: "px" | "share" | "zoom"; min: number; max: number; step: number };

/** What the developer tuning panel shows for each limit: a label, the meaning, the unit and the slider range. */
export const LIMIT_INFO: Record<LimitKey, LimitInfo> = {
  canvasMin: { label: "Canvas minimum", meaning: "The canvas column never gets narrower; the side panels give way first", unit: "px", min: 300, max: 700, step: 10 },
  tinyWindow: { label: "Tiny window", meaning: "A narrower window shows no side panels (data-tiny is one pixel below)", unit: "px", min: 500, max: 1000, step: 10 },
  compactWindow: {
    label: "Compact window",
    meaning: "In a narrower window the overlay tabs, the user chip and the draft strip take less room (data-compact is one pixel below)",
    unit: "px",
    min: 800,
    max: 1500,
    step: 10,
  },
  narrowWindow: { label: "Narrow window", meaning: "At this width or narrower the hub, Decisions and backtrack layouts become one column", unit: "px", min: 600, max: 1200, step: 10 },
  shortWindow: { label: "Short window", meaning: "At this height or lower controls and dialog padding get tighter", unit: "px", min: 500, max: 1000, step: 10 },
  canvasSmFrom: { label: "Canvas sm from", meaning: "Canvas class xs below this width, sm from it", unit: "px", min: 300, max: 800, step: 10 },
  canvasMdFrom: { label: "Canvas md from", meaning: "Canvas class sm below this width, md from it", unit: "px", min: 500, max: 1100, step: 10 },
  canvasLgFrom: { label: "Canvas lg from", meaning: "Canvas class md below this width, lg from it", unit: "px", min: 800, max: 1500, step: 10 },
  rail: { label: "Rail", meaning: "The width of the slim rail that stands in for the right panel while it is folded", unit: "px", min: 24, max: 64, step: 2 },
  resizer: { label: "Drag handle", meaning: "The width of each drag handle", unit: "px", min: 2, max: 12, step: 1 },
  leftMin: { label: "Sidebar minimum", meaning: "The narrowest the sidebar can be dragged", unit: "px", min: 100, max: 400, step: 10 },
  leftMax: { label: "Sidebar maximum", meaning: "The widest the sidebar can be dragged", unit: "px", min: 300, max: 800, step: 10 },
  rightMin: { label: "Right panel minimum", meaning: "The narrowest the right panel can be dragged", unit: "px", min: 150, max: 500, step: 10 },
  rightMax: { label: "Right panel maximum", meaning: "The widest the right panel can be dragged", unit: "px", min: 400, max: 1000, step: 10 },
  leftDefaultMin: { label: "Sidebar default, minimum", meaning: "The default sidebar width is clamp(minimum, share x window, maximum)", unit: "px", min: 150, max: 500, step: 10 },
  leftDefaultShare: { label: "Sidebar default, share", meaning: "The share of the window width in the default sidebar width", unit: "share", min: 0.05, max: 0.4, step: 0.005 },
  leftDefaultMax: { label: "Sidebar default, maximum", meaning: "The upper end of the default sidebar width", unit: "px", min: 150, max: 600, step: 10 },
  rightDefaultMin: { label: "Right panel default, minimum", meaning: "The default right panel width is clamp(minimum, share x window, maximum)", unit: "px", min: 200, max: 600, step: 10 },
  rightDefaultShare: { label: "Right panel default, share", meaning: "The share of the window width in the default right panel width", unit: "share", min: 0.05, max: 0.5, step: 0.005 },
  rightDefaultMax: { label: "Right panel default, maximum", meaning: "The upper end of the default right panel width", unit: "px", min: 200, max: 800, step: 10 },
  nearFrom: {
    label: "Diagram near from",
    meaning: "From this zoom boxes and lines say everything; below it a box shows its name and technology, larger",
    unit: "zoom",
    min: 0.3,
    max: 1.2,
    step: 0.01,
  },
  middleFrom: { label: "Diagram middle from", meaning: "Below this zoom a box shows only its name, as large as fits, and lines have no labels", unit: "zoom", min: 0.1, max: 0.8, step: 0.01 },
};

export type WindowAttr = "data-compact" | "data-narrow" | "data-tiny" | "data-short";

/** Each attribute set on the root element, with the media query that switches it on (the strings the CSS used to carry). */
export function windowRules(l: LayoutLimits): ReadonlyArray<readonly [WindowAttr, string]> {
  return [
    ["data-compact", `(max-width: ${l.compactWindow - 1}px)`],
    ["data-narrow", `(max-width: ${l.narrowWindow}px)`],
    ["data-tiny", `(max-width: ${l.tinyWindow - 1}px)`],
    ["data-short", `(max-height: ${l.shortWindow}px)`],
  ];
}

export type CanvasClass = "xs" | "sm" | "md" | "lg";

/** The canvas class (data-cw) for a canvas width. */
export function canvasClass(w: number, l: LayoutLimits): CanvasClass {
  return w < l.canvasSmFrom ? "xs" : w < l.canvasMdFrom ? "sm" : w < l.canvasLgFrom ? "md" : "lg";
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** CSS clamp(min, value, max), as the --layout-* variables compute it: the minimum wins when it is above the maximum. */
const cssClamp = (min: number, value: number, max: number) => Math.max(min, Math.min(value, max));

/** A panel's default width: clamp(default min, share x window, default max), then held inside the drag bounds. */
export function defaultPanelWidth(side: "left" | "right", vw: number, l: LayoutLimits): number {
  if (side === "left") return clamp(cssClamp(l.leftDefaultMin, l.leftDefaultShare * vw, l.leftDefaultMax), l.leftMin, l.leftMax);
  return clamp(cssClamp(l.rightDefaultMin, l.rightDefaultShare * vw, l.rightDefaultMax), l.rightMin, l.rightMax);
}

/** A panel width read from storage: a number other than 0 is held inside the drag bounds; 0, NaN or nothing is no choice (null: the default rule applies). */
export function storedPanelWidth(raw: string | null, side: "left" | "right", l: LayoutLimits): number | null {
  const n = Number(raw);
  if (!n) return null;
  return side === "left" ? clamp(n, l.leftMin, l.leftMax) : clamp(n, l.rightMin, l.rightMax);
}

export type PanelLayoutInput = { vw: number; leftPref: boolean; rightPref: boolean; leftWant: number | null; rightWant: number | null };
export type PanelLayoutResult = { leftOpen: boolean; rightOpen: boolean; left: number; right: number; fitsBoth: boolean; gridTemplateColumns: string };

/**
 * What is shown: the wish, limited by the window. The canvas keeps canvasMin px; the right panel gives way first, then the sidebar.
 * A wish is held inside the drag bounds first: the app only makes wishes inside them, but the development tuner can move the bounds.
 */
export function panelLayout(input: PanelLayoutInput, l: LayoutLimits): PanelLayoutResult {
  const { vw } = input;
  const leftWant = clamp(input.leftWant ?? defaultPanelWidth("left", vw, l), l.leftMin, l.leftMax);
  const rightWant = clamp(input.rightWant ?? defaultPanelWidth("right", vw, l), l.rightMin, l.rightMax);
  const tiny = vw < l.tinyWindow;
  const room = (leftOpen: boolean, rightOpen: boolean) => vw - l.canvasMin - (leftOpen ? l.resizer : 0) - (rightOpen ? l.resizer : 0);
  const fitsBoth = room(true, true) >= l.leftMin + l.rightMin;
  let leftOpen = !tiny && input.leftPref;
  let rightOpen = !tiny && input.rightPref;
  if (leftOpen && rightOpen && !fitsBoth) rightOpen = false;
  let left = leftOpen ? leftWant : 0;
  let right = rightOpen ? rightWant : l.rail;
  let over = left + right - room(leftOpen, rightOpen);
  if (over > 0 && rightOpen) {
    const cut = Math.min(over, right - l.rightMin);
    right -= cut;
    over -= cut;
  }
  if (over > 0 && leftOpen) left -= Math.min(over, Math.max(0, left - l.leftMin));
  if (leftOpen && left < l.leftMin) leftOpen = false;
  const gridTemplateColumns = `${leftOpen ? `${left}px ${l.resizer}px` : "0 0"} minmax(0, 1fr) ${rightOpen ? `${l.resizer}px ${right}px` : `0 ${l.rail}px`}`;
  return { leftOpen, rightOpen, left, right, fitsBoth, gridTemplateColumns };
}

const pct = (share: number) => Math.round(share * 10000) / 100;

/** The variables the CSS reads (the .app grid before the inline style applies). */
export function layoutCssVars(l: LayoutLimits): { "--layout-left-default": string; "--layout-right-default": string; "--layout-resizer": string } {
  return {
    "--layout-left-default": `clamp(${l.leftDefaultMin}px, ${pct(l.leftDefaultShare)}vw, ${l.leftDefaultMax}px)`,
    "--layout-right-default": `clamp(${l.rightDefaultMin}px, ${pct(l.rightDefaultShare)}vw, ${l.rightDefaultMax}px)`,
    "--layout-resizer": `${l.resizer}px`,
  };
}
