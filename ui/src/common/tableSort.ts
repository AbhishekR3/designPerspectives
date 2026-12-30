/** How a table is sorted by the headers of its columns: one rule for every page whose tables sort. Pure. */

/** Null: the order the table opens with. */
export type Sort<Column extends string> = { column: Column; descending: boolean } | null;

/** A header pressed: its first direction (text from A, numbers from the highest), then the other one, then the order as opened. */
export function nextSort<Column extends string>(sort: Sort<Column>, column: Column, isText: (column: Column) => boolean): Sort<Column> {
  const first = !isText(column);
  if (sort?.column !== column) return { column, descending: first };
  return sort.descending === first ? { column, descending: !first } : null;
}

/** How a table is sorted, for a screen reader: some do not say it when a header is pressed. `label`: the name of the column. */
export const sortSaid = (by: { label: string; descending: boolean; isText: boolean } | null): string =>
  by ? `sorted by ${by.label}, ${by.isText ? (by.descending ? "Z" : "A") : by.descending ? "highest" : "lowest"} first` : "not sorted";

const missing = (value: unknown): value is null | undefined => value === null || value === undefined;

/**
 * The rows by what `value` says of each: text by the alphabet, numbers by size. A row without one is last, whichever way the column is
 * sorted. `tie` orders the rows that are the same there; without it they keep the order they came in.
 */
export function sortedBy<Row>(rows: readonly Row[], descending: boolean, value: (row: Row) => string | number | null | undefined, tie: (a: Row, b: Row) => number = () => 0): Row[] {
  const turn = descending ? -1 : 1;
  return [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (missing(x) || missing(y)) return Number(missing(x)) - Number(missing(y)) || tie(a, b);
    const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return turn * order || tie(a, b);
  });
}
