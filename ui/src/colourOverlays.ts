/**
 * Overlays colour objects by one attribute: a tag group, an architecture characteristic (rating
 * 1-5), monthly cost (by band), technology, the findings dp has about them, a coupling figure, changes against another version of the model, or the status in a draft. Filters focus on (dim everything else) or hide the
 * objects that have one value of an overlay.
 */
import { CHAR_OVERLAY, GAP_BANDS, GAP_OVERLAY, gapBand, gapOf, gapText, neededFor, noGapText, overlayCharacteristic } from "../../src/shared/characteristics.js";
import { colourOf } from "./canvas/looks.js";
import { COLOURS, shownColour, type Colours } from "./colours.js";
import { SEVERITIES, SEVERITY_WORD, type FindingMark } from "./common/findingsText.js";
import { isMetricFigure, METRIC_OVERLAY, type MetricFigureId } from "../../src/shared/metricFigures.js";
import { DRAFT_STATUSES, inDraft, STATUS_WORD, statusOf } from "./common/draftStatus.js";
import { bandOf, chipSpoken, chipText, metricBands, metricLabel, noneLabel, type MetricMarks } from "./common/metricsText.js";
import type { AppState, CostSettings, Diagram, DiagramNode, ElementSummary, TagGroup } from "../../src/shared/types.js";

export type OverlaySpec =
  | { kind: "tag"; name: string }
  | { kind: "char"; name: string }
  | { kind: "gap"; name: string }
  | { kind: "cost" }
  | { kind: "tech" }
  | { kind: "findings" }
  | { kind: "metric"; name: MetricFigureId }
  | { kind: "changes" } // added / changed / removed, when a compared version is shown
  | { kind: "status" }; // Live / Future / Deprecated / Removed, while a draft is shown

/** A value of an overlay as shown in the legend: `key` identifies it in filters. */
export interface OverlayItem {
  key: string;
  label: string;
  /** Empty: what is stored is no colour (`colourOf`), and nothing is drawn in it. */
  color: string;
}

export interface Filter {
  spec: string; // encoded OverlaySpec
  key: string; // OverlayItem.key, or NONE
  label: string;
  mode: "focus" | "hide";
}

export const NONE = "__none";

/** The nearest whole rating, 1 to 5, for display and colour only (the stored value is never changed). */
export const nearestRating = (r: number) => Math.min(5, Math.max(1, Math.round(r)));

/** A stored rating that counts as rated: a finite number of at least 1 (anything else shows as not rated). */
export const isRated = (r: unknown): r is number => typeof r === "number" && Number.isFinite(r) && r >= 1;

/** Lens defaults and filters store overlays as strings: a tag group name, "@cost", "@tech", "@findings", "@status", "@metric:<figure>", "@char:<name>" or "@gap:<name>". */
export function encodeSpec(s: OverlaySpec): string {
  if (s.kind === "tag") return s.name;
  if (s.kind === "char") return `${CHAR_OVERLAY}${s.name}`;
  if (s.kind === "gap") return `${GAP_OVERLAY}${s.name}`;
  if (s.kind === "metric") return `${METRIC_OVERLAY}${s.name}`;
  return `@${s.kind}`;
}
export function decodeSpec(v: string | null | undefined): OverlaySpec | null {
  if (!v) return null;
  if (v === "@cost") return { kind: "cost" };
  if (v === "@tech") return { kind: "tech" };
  if (v === "@changes") return { kind: "changes" };
  if (v === "@findings") return { kind: "findings" };
  if (v === "@status") return { kind: "status" };
  if (v.startsWith(METRIC_OVERLAY)) {
    const name = v.slice(METRIC_OVERLAY.length);
    return isMetricFigure(name) ? { kind: "metric", name } : null;
  }
  const rated = overlayCharacteristic(v);
  if (rated) return { kind: rated.prefix === GAP_OVERLAY ? "gap" : "char", name: rated.name };
  if (v.startsWith("@work:")) return null; // an overlay of the removed linked-work feature, from an old lens: no overlay
  return { kind: "tag", name: v };
}
export const sameSpec = (a: OverlaySpec | null, b: OverlaySpec | null) => !!a && !!b && encodeSpec(a) === encodeSpec(b);

/** `findingsKnown`, `metricsKnown`: false while those of the version shown are not there (and always in an export without them). */
export function specExists(s: OverlaySpec, state: AppState, visibleGroups: TagGroup[], findingsKnown = true, metricsKnown = true): boolean {
  if (s.kind === "findings") return findingsKnown;
  if (s.kind === "metric") return metricsKnown;
  if (s.kind === "tag") return visibleGroups.some((g) => g.name === s.name);
  if (s.kind === "char" || s.kind === "gap") return state.characteristics.some((c) => c.name === s.name);
  if (s.kind === "changes") return state.compare !== null;
  if (s.kind === "status") return inDraft(state);
  return true;
}

export const CHANGE_LABEL: Record<string, string> = { added: "Added", changed: "Changed", inner: "Changed inside", removed: "Removed" };
const CHANGE_ORDER = ["added", "changed", "inner", "removed"] as const;

/** The colour of a kind of change; null: no kind that dp knows. */
export const changeColour = (change: string | undefined, c: Colours): string | null => (c.change as Record<string, string>)[change ?? ""] ?? null;

/** A stored colour of a tag value or a cost band as it is drawn; null: what is stored is no colour. */
const valueColour = (stored: unknown, c: Colours): string | null => {
  const own = colourOf(stored);
  return own ? shownColour(own, c) : null;
};

export function specLabel(s: OverlaySpec): string {
  if (s.kind === "cost") return "Cost";
  if (s.kind === "changes") return "Changes";
  if (s.kind === "tech") return "Technology";
  if (s.kind === "status") return "Status";
  if (s.kind === "findings") return "Findings";
  if (s.kind === "metric") return metricLabel(s.name);
  if (s.kind === "gap") return `${s.name} gap`;
  return s.name;
}

/** What the boxes without a value are called beside the values of an overlay, in the dock and in the key. */
export function noValueLabel(s: OverlaySpec): string {
  if (s.kind === "char") return "Not rated";
  if (s.kind === "gap") return "Not rated, or none needed";
  if (s.kind === "cost") return "No cost";
  if (s.kind === "changes") return "Unchanged";
  if (s.kind === "findings") return "No finding";
  if (s.kind === "status") return "Not in this draft";
  if (s.kind === "metric") return noneLabel(s.name);
  return "No value";
}

export function formatMoney(v: number, currency: string): string {
  const digits = v >= 100 || Number.isInteger(v) ? 0 : 2;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: digits,
      minimumFractionDigits: 0,
      notation: v >= 10000 ? "compact" : "standard",
    }).format(v);
  } catch {
    return `${v.toFixed(digits)} ${currency}`;
  }
}

export function costBand(v: number, cs: CostSettings) {
  return cs.bands.find((b) => b.max === null || v <= b.max) ?? cs.bands[cs.bands.length - 1]!;
}

export function bandRange(i: number, cs: CostSettings): string {
  const b = cs.bands[i]!;
  const prev = i > 0 ? cs.bands[i - 1]!.max : null;
  const f = (v: number) => formatMoney(v, cs.currency);
  if (b.max === 0) return f(0);
  if (b.max === null) return prev === null ? "any" : `over ${f(prev)}`;
  return prev === null ? `up to ${f(b.max)}` : `${f(prev)}–${f(b.max)}`;
}

/** Whether an element has any cost recorded on it or inside it. */
const hasCost = (el: ElementSummary) => el.cost.length > 0 || el.costRollup > 0;

export function techColors(diagram: Diagram, c: Colours): Map<string, string> {
  const counts = new Map<string, number>();
  for (const n of diagram.nodes) for (const t of n.technologies ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return new Map(sorted.map(([t], i) => [t, c.technology[i % c.technology.length]!]));
}

export function legendItems(s: OverlaySpec, state: AppState, diagram: Diagram, c: Colours): OverlayItem[] {
  if (s.kind === "tag") return (state.tagGroups.find((g) => g.name === s.name)?.values ?? []).map((v) => ({ key: v.name, label: v.name, color: valueColour(v.color, c) ?? "" }));
  if (s.kind === "char") return [5, 4, 3, 2, 1].map((r) => ({ key: String(r), label: `${r}/5`, color: c.rating[r]! }));
  if (s.kind === "metric") return metricBands(s.name).map((b) => ({ key: b.key, label: b.label, color: c.metric[b.step] }));
  if (s.kind === "gap") return GAP_BANDS.map((b) => ({ key: b.key, label: b.label, color: c.gap[b.key] }));
  if (s.kind === "findings") return SEVERITIES.map((v) => ({ key: v, label: SEVERITY_WORD[v], color: c.severity[v] }));
  if (s.kind === "cost") return state.costSettings.bands.map((b) => ({ key: b.name, label: b.name, color: valueColour(b.color, c) ?? "" }));
  if (s.kind === "status") return DRAFT_STATUSES.map((k) => ({ key: k, label: STATUS_WORD[k], color: c.status[k] }));
  if (s.kind === "changes") return CHANGE_ORDER.map((k) => ({ key: k, label: CHANGE_LABEL[k]!, color: c.change[k] }));
  return [...techColors(diagram, c).entries()].map(([t, color]) => ({ key: t, label: t, color }));
}

export interface NodeOverlay {
  key: string | null; // null: the element has no value
  chip: string; // text shown on the element
  color: string | null;
  /** The words of the box's tooltip, when they say more than the chip. */
  title?: string;
  /** What a screen reader says instead of the chip, when the chip is short. */
  spoken?: string;
}

const indexes = new WeakMap<ElementSummary[], Map<string, ElementSummary>>();
/** The model's elements by ID, built once for each answer of the state: an overlay is worked out box by box. */
function elementsById(state: AppState): Map<string, ElementSummary> {
  let byId = indexes.get(state.elements);
  if (!byId) indexes.set(state.elements, (byId = new Map(state.elements.map((e) => [e.id, e]))));
  return byId;
}

/** The marks of the findings overlay (`findingMarks`), or null while the findings are not known. */
export type FindingMarks = ReadonlyMap<string, FindingMark> | null;

export function overlayOf(
  s: OverlaySpec,
  el: ElementSummary & { change?: DiagramNode["change"]; ghost?: boolean },
  state: AppState,
  techs: Map<string, string>,
  c: Colours,
  marks: FindingMarks = null,
  metrics: MetricMarks = null,
): NodeOverlay {
  if (s.kind === "metric") {
    const m = el.kind === "person" ? undefined : metrics?.get(el.id);
    const chip = chipText(s.name, m);
    const band = m ? bandOf(s.name, m.row) : null;
    return { key: band?.key ?? null, chip, color: band ? c.metric[band.step] : null, title: m ? `${chip}, ${m.where}` : chip, spoken: chipSpoken(s.name, m) };
  }
  if (s.kind === "findings") {
    const m = marks?.get(el.id);
    return m ? { key: m.severity, chip: `${SEVERITY_WORD[m.severity]}${m.inside ? " inside" : ""}`, color: c.severity[m.severity] } : { key: null, chip: "No finding", color: null };
  }
  if (s.kind === "changes") {
    return el.change ? { key: el.change, chip: CHANGE_LABEL[el.change]!, color: changeColour(el.change, c) } : { key: null, chip: "Unchanged", color: null };
  }
  if (s.kind === "status") {
    const status = statusOf(el, state);
    return status ? { key: status, chip: STATUS_WORD[status], color: c.status[status] } : { key: null, chip: "Not in this draft", color: null };
  }
  if (s.kind === "tag") {
    const v = el.tags[s.name] ?? null;
    const color = state.tagGroups.find((g) => g.name === s.name)?.values.find((x) => x.name === v)?.color;
    return { key: v, chip: v ?? "No value", color: valueColour(color, c) };
  }
  if (s.kind === "char") {
    const r = (el.characteristics ?? []).find((x) => x.name === s.name)?.rating;
    if (!isRated(r)) return { key: null, chip: "Not rated", color: null };
    const whole = nearestRating(r);
    const exact = Number.isInteger(r) ? "" : ` ${r}`;
    return { key: String(whole), chip: `${"★".repeat(whole)}${"☆".repeat(5 - whole)}${exact}`, color: c.rating[whole]! };
  }
  if (s.kind === "gap") {
    const byId = elementsById(state);
    const own = byId.get(el.id) ?? el;
    // Only a container without needed stars of its own takes its system's.
    const system = own.kind === "container" ? (byId.get(own.parentId ?? "")?.characteristics ?? null) : null;
    const rating = (el.characteristics ?? []).find((x) => x.name === s.name)?.rating;
    const target = neededFor(s.name, el.characteristics ?? [], system)?.target;
    const gap = gapOf(rating, target);
    const band = gapBand(gap);
    const chip = band ? gapText(gap) : noGapText(rating, target);
    return { key: band, chip, color: band ? c.gap[band] : null, title: chip, spoken: `${s.name} gap: ${chip}` };
  }
  if (s.kind === "cost") {
    if (!hasCost(el)) return { key: null, chip: "No cost", color: null };
    const b = costBand(el.costRollup, state.costSettings);
    return { key: b.name, chip: `${formatMoney(el.costRollup, state.costSettings.currency)}/mo`, color: valueColour(b.color, c) };
  }
  const t = (el.technologies ?? []).find((x) => techs.has(x));
  return t ? { key: t, chip: el.technologies.join(", "), color: techs.get(t)! } : { key: null, chip: "No technology", color: null };
}

/** For a caller that reads the key of a value and never its colour: which value an element has is the same in both themes. */
const KEYS_ONLY = COLOURS.dark;

/** Elements of a diagram an overlay applies to (stages and files have no such data). */
export const overlayable = (d: Diagram) => d.nodes.filter((n) => n.kind !== "stage" && n.kind !== "file");

/** Whether what a filter goes by is there: the findings and the figures load on their own, after the diagram. */
export function filterKnown(f: Filter, marks: FindingMarks = null, metrics: MetricMarks = null): boolean {
  const s = decodeSpec(f.spec);
  return !!s && (s.kind !== "findings" || !!marks) && (s.kind !== "metric" || !!metrics);
}

export function matchesFilter(
  f: Filter,
  el: ElementSummary & { change?: DiagramNode["change"]; ghost?: boolean },
  state: AppState,
  techs: Map<string, string>,
  marks: FindingMarks = null,
  metrics: MetricMarks = null,
): boolean {
  const s = decodeSpec(f.spec);
  // Not known is not "No finding": nothing is focused or hidden by it until the findings are there.
  if (!s || !filterKnown(f, marks, metrics)) return false;
  if (s.kind === "tech") return f.key === NONE ? !(el.technologies ?? []).length : (el.technologies ?? []).includes(f.key);
  const ov = overlayOf(s, el, state, techs, KEYS_ONLY, marks, metrics);
  return f.key === NONE ? ov.key === null : ov.key === f.key;
}

export function counts(s: OverlaySpec, d: Diagram, state: AppState, techs: Map<string, string>, marks: FindingMarks = null, metrics: MetricMarks = null): { byKey: Map<string, number>; none: number } {
  const byKey = new Map<string, number>();
  let none = 0;
  for (const n of overlayable(d)) {
    if (s.kind === "tech") {
      if (!(n.technologies ?? []).length) none++;
      for (const t of n.technologies ?? []) byKey.set(t, (byKey.get(t) ?? 0) + 1);
      continue;
    }
    const k = overlayOf(s, n, state, techs, KEYS_ONLY, marks, metrics).key;
    if (k === null) none++;
    else byKey.set(k, (byKey.get(k) ?? 0) + 1);
  }
  return { byKey, none };
}
