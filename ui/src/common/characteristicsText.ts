/** The pure rules of the characteristics page: its rows, how they are sorted and searched, and that a save moves none of them. */

import { isStars, tableOrder, type TableRow } from "../../../src/shared/characteristics";
import type { CharacteristicDef, CharacteristicRow, CharacteristicsResponse, ElementSummary, NodeKind } from "../types";

export interface PageRow extends TableRow {
  /** Tells the row apart from every other: its part and its characteristic. */
  key: string;
  kind: NodeKind;
}

const keyOf = (part: string, name: string): string => `${part}\n${name}`;
const nothing = (name: string): CharacteristicRow => ({ name, gap: null, decisions: [] });
const pageRow = (el: ElementSummary, row: CharacteristicRow): PageRow => ({ ...row, key: keyOf(el.id, row.name), part: { id: el.id, name: el.name }, kind: el.kind });

/** The rows of the whole model, in the order of the answer. */
export function modelRows(data: CharacteristicsResponse, elements: ReadonlyMap<string, ElementSummary>): PageRow[] {
  return data.parts.flatMap(({ id, rows }) => {
    const el = elements.get(id);
    return el ? rows.map((row) => pageRow(el, row)) : [];
  });
}

/** One row for every characteristic of the list, also with nothing set so that it can be filled in, and for every other stored name. */
export function partRows(data: CharacteristicsResponse, el: ElementSummary, defs: readonly CharacteristicDef[]): PageRow[] {
  const stored = data.parts.find((p) => p.id === el.id)?.rows ?? [];
  const missing = defs.filter((d) => !stored.some((r) => r.name === d.name)).map((d) => nothing(d.name));
  return tableOrder([...stored, ...missing], defs).map((row) => pageRow(el, row));
}

export type SortColumn = "part" | "name" | "target" | "rating" | "gap";
export type Sort = { column: SortColumn; descending: boolean } | null;

const textColumn = (c: SortColumn): boolean => c === "part" || c === "name";

/** Pressing a header: its first direction (names from A, numbers from the highest), then the other one, then the order as opened. */
export function nextSort(sort: Sort, column: SortColumn): Sort {
  const first = !textColumn(column);
  if (sort?.column !== column) return { column, descending: first };
  return sort.descending === first ? { column, descending: !first } : null;
}

export function sortRows(rows: readonly PageRow[], sort: Sort): PageRow[] {
  if (!sort) return [...rows];
  const { column, descending } = sort;
  const turn = descending ? -1 : 1;
  return [...rows].sort((a, b) => {
    if (column === "part") return turn * a.part.name.localeCompare(b.part.name);
    if (column === "name") return turn * a.name.localeCompare(b.name);
    const [x, y] = [a[column], b[column]];
    // A row without the number is last, whichever way the column is sorted.
    if (typeof x !== "number" || typeof y !== "number") return Number(typeof x !== "number") - Number(typeof y !== "number");
    return turn * (x - y);
  });
}

/** A row that "Only gaps" keeps: stars short, or needed and not rated. */
export const hasGap = (r: Pick<CharacteristicRow, "gap" | "rating" | "target">): boolean => (r.gap !== null ? r.gap > 0 : isStars(r.target) && !isStars(r.rating));

export function matches(r: PageRow, query: string, onlyGaps: boolean): boolean {
  if (onlyGaps && !hasGap(r)) return false;
  const q = query.trim().toLowerCase();
  return !q || [r.part.name, r.name, r.note ?? ""].some((t) => t.toLowerCase().includes(q));
}

/**
 * The rows as they stand on screen: in the order worked out when the list opened (`order`, the keys), so that a save moves none. A row
 * that lost all it had stays, empty; one that is new is at the end when `keep` lets it in.
 */
export function inOrder(order: readonly string[], rows: readonly PageRow[], elements: ReadonlyMap<string, ElementSummary>, keep: (r: PageRow) => boolean): PageRow[] {
  const at = new Map(rows.map((r) => [r.key, r]));
  const held = new Set(order);
  const kept = order.flatMap((key): PageRow[] => {
    const row = at.get(key);
    if (row) return [row];
    const [id = "", name = ""] = key.split("\n");
    const el = elements.get(id);
    return el ? [pageRow(el, nothing(name))] : [];
  });
  return [...kept, ...rows.filter((r) => !held.has(r.key) && keep(r))];
}
