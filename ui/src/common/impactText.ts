/** The expected impacts of a decision (MOD-14) as its page shows and edits them: in words, and as rows of a form. Pure. */

import { impactItem, listedName, readImpact, signed } from "../../../src/shared/characteristics";

/** "Scalability +1, Simplicity −0.5"; an item dp cannot read stays as it is written. */
export const impactWords = (items: readonly string[]): string =>
  items
    .map((item) => {
      const read = readImpact(item);
      return read ? `${read.name} ${signed(read.change).replace("-", "\u2212")}` : item;
    })
    .join(", ");

/** One row of the form. */
export interface ImpactRow {
  /** Tells the rows apart while they are added and removed. */
  key: number;
  /** The item as it is stored; null for a row the person added. */
  item: string | null;
  /** dp cannot use it (it cannot be read, or names nothing in the list): shown as written, and only removed. */
  asWritten: boolean;
  name: string;
  value: string;
}

export function impactRows(items: readonly string[], names: readonly string[]): ImpactRow[] {
  return items.map((item, key) => {
    const read = readImpact(item);
    const name = read ? listedName(names, read.name) : null;
    return read && name ? { key, item, asWritten: false, name, value: String(read.change) } : { key, item, asWritten: true, name: "", value: "" };
  });
}

export const newImpactRow = (rows: readonly ImpactRow[]): ImpactRow => ({ key: rows.reduce((n, r) => Math.max(n, r.key + 1), 0), item: null, asWritten: false, name: "", value: "" });

/** An added row with nothing in it. */
export const untouched = (r: ImpactRow): boolean => r.item === null && !r.name && !r.value;

/** The items to store. A row that was not changed keeps the words it had; an added row left empty is nothing. */
export function impactItems(rows: readonly ImpactRow[]): string[] {
  return rows
    .filter((r) => !untouched(r))
    .map((r) => {
      if (r.asWritten) return r.item!;
      const read = r.item === null ? null : readImpact(r.item);
      return read && read.name.toLowerCase() === r.name.toLowerCase() && String(read.change) === r.value ? r.item! : impactItem(r.name, Number(r.value));
    });
}

/** What keeps a row from being saved, in a sentence; null when nothing does. */
export function impactProblem(row: ImpactRow, rows: readonly ImpactRow[]): string | null {
  if (row.asWritten) return null;
  if (!row.name) return "Choose a characteristic.";
  if (rows.some((o) => o !== row && !o.asWritten && o.name === row.name)) return `${row.name} is there twice. Name each characteristic once.`;
  const n = Number(row.value);
  if (!row.value.trim()) return "Type the stars, from -4 to +4.";
  if (n === 0) return "0 is no change. Type the stars it should move, or remove the row.";
  return readImpact(impactItem(row.name, n)) ? null : "From -4 to +4 in steps of 0.25.";
}
