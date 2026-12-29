/** The pure rules of the characteristics page: its rows, how they are sorted and searched, that a save moves none of them, and what a click or a key does to stars. */

import { FROM_SYSTEM, isStars, STARS_MAX, STARS_MIN, STARS_STEP, tableOrder, type TableRow, type VitalityInput } from "../../../src/shared/characteristics";
import { decisionNeedsLook } from "../../../src/shared/decisionAlerts";
import { inTheNumber } from "../../../src/shared/rules";
import type { CharacteristicDef, CharacteristicRow, CharacteristicsResponse, ElementSummary, FindingsResponse, NodeKind, ObjectTarget, Relationship } from "../types";
import { openFindings } from "./findingsText";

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

/** The columns that sort. With no sort the biggest gap is first (`byGap`). */
export type SortColumn = "part" | "name" | "target" | "rating";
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

/**
 * What the order and the filter of the rows are worked out for: they are again when one of these is another one, never when a save
 * comes back. The names of the list are part of it, since the rows of a characteristic go with its name.
 */
export const listKey = (rows: string, sort: Sort, query: string, onlyGaps: boolean): string => JSON.stringify([rows, sort, query, onlyGaps]);
/** Which rows there are to put in order. While this stays, another sort or filter works on the rows that are held, also when they cannot be loaded again. */
export const rowsKey = (version: { model: string; compare: string | null }, defs: readonly CharacteristicDef[]): string => JSON.stringify([version.model, version.compare, defs.map((d) => d.name)]);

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

/** A part and everything inside it; null for the whole model. */
export function insideOf(elements: readonly ElementSummary[], partId: string | null): ReadonlySet<string> | null {
  if (!partId) return null;
  const inside = new Set([partId]);
  const parents = new Map(elements.map((e) => [e.id, e.parentId]));
  for (const e of elements) {
    for (let at = e.parentId; at; at = parents.get(at) ?? null) {
      if (at !== partId) continue;
      inside.add(e.id);
      break;
    }
  }
  return inside;
}

export interface VitalitySources {
  elements: readonly ElementSummary[];
  relationships: readonly Pick<Relationship, "id" | "sourceId" | "destinationId">[];
  decisions: readonly (Parameters<typeof decisionNeedsLook>[0] & { date: string; affects: string[] })[];
  today: string;
  /** The findings of the version shown, as far as they are known. */
  findings: { shown: boolean; data: FindingsResponse | null; error: string | null };
  /** A static export, which may have been made without decisions, and then holds none. */
  snapshot: boolean;
}

/** What the vitality figures of a part, or of the whole model, are worked out from. What cannot be known says why. */
export function vitalityInput(from: VitalitySources, partId: string | null): VitalityInput {
  const { elements, findings } = from;
  const inside = insideOf(elements, partId);
  const has = (id: string) => !inside || inside.has(id);
  const lines = new Set(from.relationships.filter((r) => has(r.sourceId) || has(r.destinationId)).map((r) => r.id));
  const about = (t: ObjectTarget): boolean => {
    if (!inside) return true;
    if (t.type === "project") return false;
    if (t.type === "element") return inside.has(t.id);
    if (t.type === "relationship") return lines.has(t.id);
    const of = /^(context|containers|components|code|connector)-(.*)$/.exec(t.id);
    return !!of && (of[1] === "connector" ? lines.has(of[2]!) : inside.has(of[2]!));
  };

  const byId = new Map(elements.map((e) => [e.id, e]));
  const own = elements.filter((e) => has(e.id) && (e.kind === "softwareSystem" || e.kind === "container") && !e.external && !(e.kind === "container" && byId.get(e.parentId ?? "")?.external));
  const rows = elements.filter((e) => has(e.id)).flatMap((e) => e.characteristics.filter((r) => isStars(r.rating) || isStars(r.target)));
  const decisions = from.decisions.filter((d) => !inside || d.affects.some((id) => inside.has(id) || lines.has(id)));
  return {
    parts: { of: own.length, rated: own.filter((e) => e.characteristics.some((r) => isStars(r.rating))).length },
    ratingDays: rows.map((r) => r.date ?? ""),
    decisions:
      from.snapshot && !from.decisions.length
        ? { notCounted: "this snapshot holds no decisions" }
        : { days: decisions.filter((d) => d.status === "proposed" || d.status === "accepted").map((d) => d.date), needLook: decisions.filter((d) => decisionNeedsLook(d, from.today)).length },
    findings: !findings.shown
      ? { notCounted: "this snapshot holds no findings" }
      : findings.data
        ? { open: openFindings(findings.data).filter((f) => about(f.target) && inTheNumber(f)).length, partly: findings.data.notChecked.length > 0 }
        : { notCounted: findings.error ? "the findings could not be loaded" : "the findings are not known yet" },
    today: from.today,
  };
}

/** What a click on a star sets: that star, or nothing (null) where exactly it is what the part has of its own. */
export const clickedStars = (own: number | undefined, star: number): number | null => (own === star ? null : star);

/** The whole star an arrow key goes to: the next one above or below, from the last to the first and back. Unrated counts as the first. */
export function arrowStar(shown: number | undefined, up: boolean): number {
  const at = Math.min(5, Math.max(1, shown ?? 1));
  const to = up ? Math.floor(at) + 1 : Math.ceil(at) - 1;
  return to > 5 ? 1 : to < 1 ? 5 : to;
}

/**
 * Whether a number field holds text that is no number. Some browsers drop such text as it is typed: over a marked number that only
 * empties the field, which must not read as "clear it".
 */
export const noNumber = (field: { value: string; badInput: boolean }, inputType: string | undefined): boolean => field.badInput || (field.value === "" && !!inputType?.startsWith("insert"));

const PER_STAR = 1 / STARS_STEP;

/**
 * The value that a place in the row of five stars means (`StarsPick`); 0 is its left end, 1 its right end. The last third of a star
 * is the whole star, so that whole ones are easy to hit; the three quarters share the rest.
 */
export function starsAt(place: number): number {
  const at = Math.min(1, Math.max(0, place)) * STARS_MAX;
  const before = Math.min(STARS_MAX - 1, Math.floor(at));
  const inStar = at - before;
  const quarters = inStar >= 2 / 3 ? PER_STAR : 1 + Math.floor(inStar / (2 / 9));
  return Math.max(STARS_MIN, before + quarters * STARS_STEP);
}

/** What `steps` quarters up or down lead to. Unrated goes to the lowest value first, and a value between two steps to the next one. */
export function stepStars(shown: number | undefined, steps: number): number {
  if (!isStars(shown)) return STARS_MIN;
  const at = shown * PER_STAR;
  return Math.min(STARS_MAX, Math.max(STARS_MIN, ((steps > 0 ? Math.floor(at) : Math.ceil(at)) + steps) / PER_STAR));
}

/** How far the filled stars reach, as a part of the row: a quarter is a quarter of the star itself, which is 18 wide in a field of 21. */
export function filledPart(value: number | undefined): number {
  if (!isStars(value)) return 0;
  const v = Math.min(STARS_MAX, value);
  const whole = Math.floor(v);
  return (whole * 21 + (v > whole ? 1.5 + (v - whole) * 18 : 0)) / (STARS_MAX * 21);
}

/** The value of `StarsPick` in words, for a screen reader. */
export function starsText(kind: "current" | "needed", shown: number | undefined, { pending, fromSystem }: { pending: boolean; fromSystem: boolean }): string {
  if (shown === undefined) return kind === "current" ? "not rated" : "none";
  return `${shown} of ${STARS_MAX}${pending ? ", not set yet: Enter sets it" : fromSystem ? `, ${FROM_SYSTEM}` : ""}`;
}
