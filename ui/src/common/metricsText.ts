/**
 * The pure rules of model metrics on screen (Wave 7, COD-12): the overlay's bands and colours, what a box says, the table's
 * order and search, and a figure in words with the one it had before. No React, so unit tests can call it.
 */

import { FIGURES, instabilityText, type MetricFigureId } from "../../../src/shared/metricFigures.js";
import {
  METRIC_LEVELS,
  type ElementSummary,
  type LanguageCount,
  type LevelMetrics,
  type MetricBefore,
  type MetricLevel,
  type MetricRow,
  type MetricsResponse,
  type ScanCut,
} from "../../../src/shared/types.js";

export interface MetricMark {
  row: MetricRow;
  level: MetricLevel;
  /** How many members its cycle has; 0: in none. */
  cycle: number;
  /** Where the figure is counted, as "counted on the system landscape". */
  where: string;
}
/** Element ID → its figures; null while they are not known. */
export type MetricMarks = ReadonlyMap<string, MetricMark> | null;

export const countedWhere = (level: MetricLevel, parentName: string | null): string =>
  level === "system" ? "counted on the system landscape" : `counted on the ${level === "container" ? "container" : "component"} diagram of ${parentName ?? "its parent"}`;

export function metricMarks(data: MetricsResponse, elements: readonly Pick<ElementSummary, "id" | "name" | "parentId">[]): Map<string, MetricMark> {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const marks = new Map<string, MetricMark>();
  for (const level of METRIC_LEVELS) {
    const sizes = cycleSizes(data.levels[level]);
    for (const row of data.levels[level].rows) {
      const parent = byId.get(byId.get(row.id)?.parentId ?? "")?.name ?? null;
      marks.set(row.id, { row, level, cycle: row.cycle ? (sizes.get(row.cycle) ?? 0) : 0, where: countedWhere(level, parent) });
    }
  }
  return marks;
}

export const cycleSizes = (level: LevelMetrics): Map<string, number> => new Map(level.cycles.map((c) => [c.id, c.members.length]));

// ---- the overlay

export interface Band {
  key: string;
  label: string;
  color: string;
}

/** One hue in even steps of lightness, from less to more; each at least 3:1 against the canvas and a box. No step is a warning. */
const BLUES = ["#4f7ec4", "#6a98d8", "#89b1e8", "#b0ccf2", "#d9e8fc"] as const;
const band = (key: string, label: string, i: number): Band => ({ key, label, color: BLUES[i]! });

const COUNT_BANDS: readonly Band[] = [band("0", "0", 0), band("1-2", "1 to 2", 1), band("3-5", "3 to 5", 2), band("6-9", "6 to 9", 3), band("10+", "10 or more", 4)];
const INSTABILITY_BANDS: readonly Band[] = [
  band("i0", "0 to under 0.2", 0),
  band("i1", "0.2 to under 0.4", 1),
  band("i2", "0.4 to under 0.6", 2),
  band("i3", "0.6 to under 0.8", 3),
  band("i4", "0.8 to 1", 4),
];
const CYCLE_BANDS: readonly Band[] = [band("yes", "In a cycle", 3), band("no", "In no cycle", 0)];

export const metricBands = (figure: MetricFigureId): readonly Band[] => (figure === "instability" ? INSTABILITY_BANDS : figure === "cycle" ? CYCLE_BANDS : COUNT_BANDS);

const countBand = (n: number): number => (n === 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : n <= 9 ? 3 : 4);

/** The band of an element's figure; null: it has none. */
export function bandOf(figure: MetricFigureId, row: MetricRow): Band | null {
  if (figure === "cycle") return CYCLE_BANDS[row.cycle ? 0 : 1]!;
  if (figure !== "instability") return COUNT_BANDS[countBand(row[figure])]!;
  const i = row.instability;
  return i === null ? null : INSTABILITY_BANDS[i < 0.2 ? 0 : i < 0.4 ? 1 : i < 0.6 ? 2 : i < 0.8 ? 3 : 4]!;
}

/** What the box says: the value in words, so that the colour never carries it alone. */
export function chipText(figure: MetricFigureId, mark: MetricMark | undefined): string {
  if (!mark) return "Not measured";
  const { row } = mark;
  if (figure === "ca" || figure === "ce") return `${FIGURES[figure].short} ${row[figure]}`;
  if (figure === "instability") return row.instability === null ? "No lines" : `I ${instabilityText(row.instability)}`;
  return row.cycle ? "In a cycle" : "In no cycle";
}

/** The box's value as a screen reader says it: "Ca 3" alone says nothing. */
export function chipSpoken(figure: MetricFigureId, mark: MetricMark | undefined): string {
  if (!mark) return "Not measured";
  const { ca, ce } = mark.row;
  if (figure === "ca") return `${ca} ${ca === 1 ? "depends" : "depend"} on it (Ca)`;
  if (figure === "ce") return `It depends on ${ce} (Ce)`;
  if (figure === "instability") return mark.row.instability === null ? "No instability: no lines" : `Instability ${instabilityText(mark.row.instability)}`;
  return chipText(figure, mark);
}

/** What a limit of the scan leaves out, and where the limit is set. */
export const CUT_TEXT: Readonly<Record<ScanCut, string>> = {
  "max-files": "The scan stopped at its limit of files (settings.maxFiles in architecture/import/intake.json), so the files after that are in no figure.",
  "max-depth": "Some folders lie deeper than the scan goes (settings.maxDepth in architecture/import/intake.json), so their files are in no figure.",
};

/** The legend's word for the boxes with no value. */
export const noneLabel = (figure: MetricFigureId): string => (figure === "instability" ? "No lines or not measured" : "Not measured");

export const metricLabel = (figure: MetricFigureId): string => FIGURES[figure].short;

// ---- figures in words

export const cycleText = (size: number): string => (size === 0 ? "" : size === 1 ? "Line to itself" : `Cycle of ${size}`);

/** ", was 4" after a figure that was another one in the version compared with; "" otherwise. */
export function wasText(figure: MetricFigureId, row: MetricRow, size: number, was: MetricBefore | null | undefined): string {
  if (!was) return "";
  if (figure === "cycle") {
    if (was.otherCycle) return ", was in another one";
    return was.cycle === size ? "" : `, was ${was.cycle ? cycleText(was.cycle).toLowerCase() : "in none"}`;
  }
  if (figure === "instability") return instabilityText(was.instability) === instabilityText(row.instability) ? "" : `, was ${instabilityText(was.instability)}`;
  return was[figure] === row[figure] ? "" : `, was ${was[figure]}`;
}

// ---- the table

export type SortColumn = "name" | "ca" | "ce" | "instability" | "lines" | "cycle";
/** Null: the default order, Ca + Ce highest first. */
export type Sort = { column: SortColumn; descending: boolean } | null;

/** A column's header pressed: its first direction (names A to Z, numbers highest first), then the other, then the default order. */
export function nextSort(sort: Sort, column: SortColumn): Sort {
  const first = column !== "name";
  if (sort?.column !== column) return { column, descending: first };
  return sort.descending === first ? { column, descending: !first } : null;
}

export interface TableRow {
  row: MetricRow;
  name: string;
  parent: string | null;
  cycle: number;
}

const byName = (a: TableRow, b: TableRow): number => a.name.localeCompare(b.name) || (a.row.id < b.row.id ? -1 : 1);

export function sortRows(rows: readonly TableRow[], sort: Sort): TableRow[] {
  if (!sort) return [...rows].sort((a, b) => b.row.ca + b.row.ce - (a.row.ca + a.row.ce) || byName(a, b));
  const sign = sort.descending ? -1 : 1;
  if (sort.column === "name") return [...rows].sort((a, b) => sign * byName(a, b));
  const column = sort.column;
  const value = (r: TableRow): number | null => (column === "cycle" ? r.cycle : r.row[column]);
  // What has no value is last, whichever way the column is sorted.
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1;
    return sign * (x - y) || byName(a, b);
  });
}

export const searchRows = (rows: readonly TableRow[], query: string): TableRow[] => {
  const q = query.trim().toLowerCase();
  return q ? rows.filter((r) => r.name.toLowerCase().includes(q) || !!r.parent?.toLowerCase().includes(q)) : [...rows];
};

// ---- the code scan

export const languagesText = (languages: readonly LanguageCount[]): string => languages.map((l) => `${l.language} ${l.files}`).join(", ");
/** How many members of a cycle show before the rest are asked for. */
export const MEMBERS_SHOWN = 20;

export const notReadText = (notRead: Record<string, number>): string => languagesText(Object.entries(notRead).map(([language, files]) => ({ language, files })));
export const sizeText = (bytes: number): string =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
