/**
 * The elements CSV (PRO-24, Wave 27): one row per element of the model, as text a spreadsheet opens. The Download menu of
 * the page and `dp export csv` write the same text, through the shared writer `csv.ts` (quoting, the formula rule and the
 * byte order mark are its rules; there is no second writer).
 *
 * Rows: one per element, in the order given (`/api/state` lists parents before children). An empty list gives the
 * header line alone.
 *
 * Columns, in this order:
 * 1. ID
 * 2. Name
 * 3. Type: Person, Software system, Container, Component (`KIND_WORDS`; the raw kind when it is not one of them)
 * 4. Parent ID: the parent's ID, or empty
 * 5. Parent: the parent's name, or empty (also when the parent is not in the list)
 * 6. Technology: the technologies, joined with ", "
 * 7. Owner: the owner shown (`shownOwner`: its own, else the nearest ancestor's)
 * 8. Owner inherited from: the ID of the ancestor the owner comes from; empty when the owner is the element's own, or
 *    there is none. The ID is used because names can repeat across scopes.
 * 9. Then one "Tag: <group>" column per tag group: the element's value in that group, or empty. The sidecar's groups come
 *    first, in their order; then the groups found only on elements, in plain code-unit order (never `localeCompare`,
 *    which depends on the machine).
 *
 * Why one column per tag group, and not one joined "tags" cell: the formula rule puts an apostrophe after a semicolon
 * inside a cell, so a joined cell ("group: value; group: value") would change a value that starts with "=", "+", "-" or
 * "@". In its own cell a value is changed only by the rule for a cell start, as for every other column.
 *
 * Byte-stable: the same input gives the same text. No dates, no locale, no `Intl`.
 *
 * Pure: no Node and no DOM imports.
 */

import { toCsv, type CsvCell } from "./csv.js";
import { shownOwner, type OwnerElement } from "./owner.js";
import type { ElementSummary, TagGroup } from "./types.js";

/** The words of a kind, as `dp diff` writes them. */
export const KIND_WORDS: Readonly<Record<string, string>> = { person: "Person", softwareSystem: "Software system", container: "Container", component: "Component" };

/** The header cells before the tag columns. */
export const ELEMENT_COLUMNS = ["ID", "Name", "Type", "Parent ID", "Parent", "Technology", "Owner", "Owner inherited from"] as const;

/** The tag group names, in column order: the sidecar's groups first, then the groups only elements use, in code-unit order. */
export function tagColumnNames(elements: readonly ElementSummary[], tagGroups: readonly TagGroup[]): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const g of tagGroups) {
    if (!seen.has(g.name)) {
      seen.add(g.name);
      names.push(g.name);
    }
  }
  const extra = new Set<string>();
  for (const e of elements) for (const g of Object.keys(e.tags ?? {})) if (!seen.has(g)) extra.add(g);
  return [...names, ...[...extra].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))];
}

/** The elements as CSV text. `bom`: lead with a UTF-8 byte order mark (a download for a spreadsheet). */
export function elementsCsv(elements: readonly ElementSummary[], tagGroups: readonly TagGroup[], opts: { bom?: boolean } = {}): string {
  const byId = new Map<string, OwnerElement>(elements.map((e) => [e.id, e]));
  const tags = tagColumnNames(elements, tagGroups);
  const rows: CsvCell[][] = elements.map((e) => {
    const shown = shownOwner(byId, e.id);
    const row: CsvCell[] = [
      e.id,
      e.name,
      KIND_WORDS[e.kind] ?? e.kind,
      e.parentId ?? "",
      (e.parentId ? byId.get(e.parentId)?.name : "") ?? "",
      (e.technologies ?? []).join(", "),
      shown.owner,
      shown.from?.id ?? "",
    ];
    for (const g of tags) row.push(e.tags?.[g] ?? "");
    return row;
  });
  return toCsv([...ELEMENT_COLUMNS, ...tags.map((g) => `Tag: ${g}`)], rows, { bom: opts.bom });
}
