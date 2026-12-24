/**
 * Data access by person and by container (Wave 4, the data half of HUB-06): whose the letters C, R, U and D on each line
 * are, what a person or a container "can reach" by following lines, the matrix the Data access page (`p=access`) draws,
 * the letters in words, and the matrix as a long-form CSV table. `dp check` reads the same rules for its data access
 * warnings through `accessCheck` (src/core/findingChecks.ts), which does not build the whole matrix.
 *
 * Pure: no Node and no DOM imports, so the page, the static export and `dp check` compute the same thing from the same
 * data. The inputs are the shapes of /api/state (`elements`; `relationships`, each line's `dataAccess` as modelEdits.ts
 * `accessOf` reads it) and the hub's catalog entries (/api/catalog), or null where none is seen (`dp check`, which cannot
 * see a hub's catalog; a project outside a hub; the static export).
 *
 * The rules (the page, `dp check` and the tests rely on them):
 * - Holder. An access entry names data of one end of its line. The holder is the end that lists the data, the destination
 *   first (a service writes to a database), else the source (a pipeline reads a topic that is its line's source): the rule
 *   of src/core/catalog.ts `sharedUsage`. An end lists its own data and, for a linked copy (`catalogId`), its catalog
 *   entry's data (`assetsOf`). When neither end lists it: an end that is a linked copy whose catalog entry this view does
 *   not have (no catalog, or no such entry), the destination first, holds it, in the group "Shared data, not in this view";
 *   otherwise the destination holds it (as the hub's "unknown data" item says), in the last group, "Not listed by either end".
 * - Acting end. The letters belong to the other end of the line: the end that does not hold the data.
 * - Rows. Every person and every container. A row's start set is the person, or the container and its components.
 * - Own letters: the entries whose acting end is in the row's start set (the row's own lines).
 * - Can reach: a breadth-first walk over the stored lines, source to destination, from the start set. Entering a container
 *   or a component adds it and what is inside it; entering a software system adds only the system, so its containers'
 *   lines are not followed (draw the lines to its containers to go further). A line to a person is never followed, so a
 *   path never passes through a person. Each element is visited once, so cycles stop. A path is at most REACH_MAX_LINES
 *   (6) lines, counting the line that carries the letters, so the acting end is reached within 5. The reach letters are
 *   the entries whose acting end was reached outside the start set, whatever the row's own letters are (so a holder that
 *   calls its own reader, a topic that pushes to its consumer, reaches the reader's letters on its own data).
 * - Legacy. An old write whose letters were never chosen (`legacy: true`) gives C, U and D as legacy letters (an R joined
 *   into such an entry is not one). A cell's `legacy` letters are those that only legacy entries give, own and reach together.
 * - Examples. One per letter, own and reach apart: the first found, preferring an entry that is not legacy. Own: lines in
 *   relationship ID order. Reach: the walk's order (elements by distance; the lines leaving an element in ID order), then
 *   the acting end's entries in relationship ID order.
 * - Order. Rows: people by name, then containers by software system (internal systems first, external last; systems by
 *   name), each system's containers by name. Columns: by group (listed, shared data not in this view, not listed), then by
 *   holder name, then each holder's data as it lists them (shared catalog data first), or by data name outside "listed".
 *   Names compare with `localeCompare(…, "en")`; IDs, as plain strings, break ties.
 *
 * What the page calls: `accessMatrix(state.elements, state.relationships, catalog)` once per state, `filterAccessMatrix` for
 * its tab and filters, `accessCell` for a cell, `accessHolders` for the "Held by" choices, `accessCsv(filtered, {bom: true})`
 * for the download, `accessWords` and `ACCESS_GROUP_TITLES` / `LEGACY_WRITE_TEXT` for its words.
 */

import { toCsv, type CsvOptions } from "./csv.js";
import { DATA_ACCESS_LETTERS, type CatalogEntry, type DataAccess, type DataAsset, type DataKind, type ElementSummary, type NodeKind, type Relationship } from "./types.js";

// ------------------------------------------------------------------ inputs

/** An element as the matrix reads it: an `ElementSummary` of /api/state has these fields (`data`: its own data). */
export type AccessElement = Pick<ElementSummary, "id" | "kind" | "name" | "parentId" | "external" | "catalogId" | "data">;
/** A relationship as the matrix reads it; `dataAccess` as modelEdits.ts `accessOf` reads it. */
export type AccessRelationship = Pick<Relationship, "id" | "sourceId" | "destinationId" | "dataAccess">;
/** A catalog entry as the matrix reads it (/api/catalog). */
export type AccessCatalogEntry = Pick<CatalogEntry, "id" | "data">;

/** The element's data: the catalog element's (shared, read-only here) and its own. */
export function assetsOf(el: AccessElement | undefined, catalog: readonly AccessCatalogEntry[] | null): { shared: DataAsset[]; own: DataAsset[] } {
  if (!el) return { shared: [], own: [] };
  const entry = el.catalogId && catalog ? catalog.find((c) => c.id === el.catalogId) : undefined;
  return { shared: entry?.data ?? [], own: el.data };
}

// ------------------------------------------------------------------ letters and words

/** One letter of data access: create, read, update, delete. */
export type AccessLetter = "C" | "R" | "U" | "D";
const LETTERS = [...DATA_ACCESS_LETTERS] as AccessLetter[];
const READ = 1 << LETTERS.indexOf("R");
/** The letters that change data: C, U and D (an old write gives these). */
const WRITES = LETTERS.reduce((bits, l, i) => (l === "R" ? bits : bits | (1 << i)), 0);
const WORDS: Record<AccessLetter, string> = { C: "creates", R: "reads", U: "updates", D: "deletes" };

/** The letters of `ops` as bits, one per letter in DATA_ACCESS_LETTERS order; case is ignored and other characters are left out. */
function bitsOf(ops: unknown): number {
  let bits = 0;
  for (const ch of String(ops ?? "").toUpperCase()) {
    const i = DATA_ACCESS_LETTERS.indexOf(ch);
    if (i >= 0) bits |= 1 << i;
  }
  return bits;
}

/** The letters of `bits`, in the order C R U D. */
function lettersOf(bits: number): string {
  return LETTERS.filter((_, i) => bits & (1 << i)).join("");
}

/** Words joined as in a sentence: "a", "a and b", "a, b and c". */
function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/**
 * The letters in plain words, lower case and with no full stop, as BMO, `dp diff` and the page say them: "R" is "reads",
 * "CU" "creates and updates", "CRUD" "creates, reads, updates and deletes". An old write whose letters were never chosen
 * (`legacy`) is "writes, letters not chosen" ("reads and writes, letters not chosen" with an R joined to it). Letters in
 * any order or case; other characters are left out; no letters gives "".
 */
export function accessWords(ops: string, legacy?: boolean): string {
  const bits = bitsOf(ops);
  if (legacy && bits & WRITES) return `${joinWords(bits & READ ? ["reads", "writes"] : ["writes"])}, letters not chosen`;
  return joinWords(LETTERS.filter((_, i) => bits & (1 << i)).map((l) => WORDS[l]));
}

/** The letters for a table cell: "CU", "R"; an old write whose letters were never chosen is "old write" ("R, old write" with an R joined to it); "" for none. */
export function accessLetters(ops: string, legacy?: boolean): string {
  const bits = bitsOf(ops);
  if (legacy && bits & WRITES) return bits & READ ? "R, old write" : "old write";
  return lettersOf(bits);
}

/** A line's data access in one line, in the order given: "orders: CU; users: R; log: old write"; "" when it has none. */
export function accessListText(list: readonly Pick<DataAccess, "asset" | "ops" | "legacy">[]): string {
  return list.map((a) => `${a.asset}: ${accessLetters(a.ops, a.legacy)}`).join("; ");
}

// ------------------------------------------------------------------ the matrix

/** The most lines a "can reach" path has, the line that carries the letters included. */
export const REACH_MAX_LINES = 6;

/**
 * Where a column's data is: `listed` by its holder (its own data, or its catalog entry's); `shared-unavailable`, named on
 * a line to a linked copy whose catalog entry this view does not have (the data may be in the hub's catalog); `not-listed`,
 * named on a line but listed by neither end (the destination is taken as the holder).
 */
export type AccessGroup = "listed" | "shared-unavailable" | "not-listed";

/** The headings of the two groups that are not a holder's own list. */
export const ACCESS_GROUP_TITLES: Record<Exclude<AccessGroup, "listed">, string> = {
  "shared-unavailable": "Shared data, not in this view",
  "not-listed": "Not listed by either end",
};

/** The page's marker on a cell with letters that only an old write gives. */
export const LEGACY_WRITE_TEXT = "legacy write, not yet narrowed";

/** One column: one data item of one holder. */
export interface AccessColumn {
  /** Unique per column (`accessColumnKey(holderId, asset)`); the key of `AccessMatrix.cells` and `AccessEntry.columnKey`. */
  key: string;
  group: AccessGroup;
  holderId: string;
  /** The holder's name (its ID when the holder is not in the model). */
  holderName: string;
  /** null when the holder is not in the model (a line to an element that is gone). */
  holderKind: NodeKind | null;
  /** The name of the holder's parent (a container's software system, a component's container), to tell repeated names apart; null for a top-level element. */
  holderParentName: string | null;
  /** The holder is outside the modelled organisation (an external person or system, or an element inside an external system). */
  holderExternal: boolean;
  /** The holder is a linked copy of a shared catalog element (`dp.catalog`). */
  holderLinked: boolean;
  /** The data's name. */
  asset: string;
  /** Its kind (table, topic, ...) when listed; null outside "listed". */
  kind: DataKind | null;
  /** Listed and marked sensitive. */
  sensitive: boolean;
  /** Listed by the holder's catalog entry (shared data), not by the holder itself. */
  shared: boolean;
}

/** One row: a person, or a container. */
export interface AccessRow {
  id: string;
  name: string;
  kind: "person" | "container";
  /** An external person, or a container of an external software system. */
  external: boolean;
  /** A container's software system (its parent); null for a person. */
  systemId: string | null;
  systemName: string | null;
}

/** Why a cell has a letter: one line, or one path. */
export interface AccessExample {
  /** Relationship IDs from the row to and including the line that carries the letter; one ID for the row's own line. */
  path: string[];
  /** The elements the path goes through, from the row's first hop to the acting end (IDs; names in `AccessMatrix.names`); empty for the row's own line. */
  through: string[];
  /** The element whose letter it is: the end of the last line of `path` that does not hold the data. */
  actingId: string;
  /** Only legacy entries give the letter this way (an old write, letters not chosen). */
  legacy: boolean;
}

/** One example per letter. */
export type AccessExamples = Partial<Record<AccessLetter, AccessExample>>;

/** What one row has on one data item. A cell with no letters is not stored. */
export interface AccessCell {
  /** The letters on the row's own lines, in the order C R U D; "" when none. */
  own: string;
  /** The letters of the elements the row can reach, outside its start set, whatever `own` is; "" when none. The page greys the ones not in `own`. */
  reach: string;
  /** The letters of `own` and `reach` that only legacy entries give: the page marks the cell LEGACY_WRITE_TEXT. */
  legacy: string;
  /** One example per letter of `own`: the row's own line that gives it. */
  ownExamples: AccessExamples;
  /** One example per letter of `reach`: the path to the element whose letter it is. */
  reachExamples: AccessExamples;
}

/** One access entry of one line, with its holder: what the checks of `dp check` count. */
export interface AccessEntry {
  relationshipId: string;
  asset: string;
  /** The letters, in the order C R U D; never empty. */
  ops: string;
  /** An old write whose letters were never chosen. */
  legacy: boolean;
  /** The column it is in. */
  columnKey: string;
  holderId: string;
  /** The end that does not hold the data: the letters are its. */
  actingId: string;
}

export interface AccessMatrix {
  rows: AccessRow[];
  columns: AccessColumn[];
  /** Cells with any letters, by row ID, then by column key; a missing cell has no letters. */
  cells: Map<string, Map<string, AccessCell>>;
  /** Every access entry the columns hold, in relationship ID order, then as stored. */
  entries: AccessEntry[];
  /** Every element's name, by ID (for `AccessExample.through`). */
  names: Map<string, string>;
}

/** The key of the column of `holderId`'s data `asset` (never the same for two different pairs). */
export function accessColumnKey(holderId: string, asset: string): string {
  return JSON.stringify([holderId, asset]);
}

/** The cell of a row and a column, or undefined when it has no letters. */
export function accessCell(m: AccessMatrix, rowId: string, columnKey: string): AccessCell | undefined {
  return m.cells.get(rowId)?.get(columnKey);
}

const byName = (a: string, b: string): number => a.localeCompare(b, "en");
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const GROUP_ORDER: Record<AccessGroup, number> = { listed: 0, "shared-unavailable": 1, "not-listed": 2 };

/** A data item an element lists, and whether it comes from its catalog entry. */
interface Listed {
  asset: DataAsset;
  shared: boolean;
}

/** One side (own or reach) of a cell while it is built. */
interface Side {
  all: number;
  /** Letters some entry that is not legacy gives. */
  explicit: number;
  examples: (AccessExample | undefined)[];
}

/** What every reading of the matrix works out first, once per call: the elements, what they list, the columns, the lines and their access entries. */
interface Prepared {
  /** Elements by index (the first of a repeated ID; /api/state has none). */
  els: AccessElement[];
  at: Map<string, number>;
  names: Map<string, string>;
  externalOf: (e: AccessElement | undefined) => boolean;
  /** Every column by key, in the order made: the listed data first, then data as lines name it. */
  columns: Map<string, AccessColumn>;
  /** A listed column's place in its holder's list. */
  rank: Map<string, number>;
  /** Lines in ID order, their ends as element indexes (-1 for an end not in the model), the lines leaving each element. */
  rels: AccessRelationship[];
  relSrc: Int32Array;
  relDst: Int32Array;
  out: number[][];
  /** The access entries in relationship ID order, then as stored, with each one's line, letters and legacy letters. */
  entries: AccessEntry[];
  entryLine: number[];
  entryBits: number[];
  entryLegacyBits: number[];
  /** Per element, the entries whose letters are its (it is the acting end), in entry order. */
  acting: number[][];
  descendants: (i: number) => number[];
  isPerson: boolean[];
  enters: boolean[];
}

function prepare(elements: readonly AccessElement[], relationships: readonly AccessRelationship[], catalog: readonly AccessCatalogEntry[] | null): Prepared {
  // Elements by index (the first of a repeated ID; /api/state has none).
  const els: AccessElement[] = [];
  const at = new Map<string, number>();
  for (const e of elements) {
    if (at.has(e.id)) continue;
    at.set(e.id, els.length);
    els.push(e);
  }
  const n = els.length;
  const el = (i: number): AccessElement => els[i]!;
  const names = new Map(els.map((e) => [e.id, e.name] as [string, string]));
  // Outside the organisation: the element or what it is inside (/api/state already marks a container of an external system).
  const externalOf = (e: AccessElement | undefined): boolean => {
    // At most a component's container's system: three steps up, then stop (a parent loop in a hand-made input ends too).
    for (let x = e, up = 0; x && up < 4; up++) {
      if (x.external) return true;
      x = x.parentId ? els[at.get(x.parentId) ?? -1] : undefined;
    }
    return false;
  };
  const entryOf = new Map<string, AccessCatalogEntry>();
  for (const c of catalog ?? []) if (!entryOf.has(c.id)) entryOf.set(c.id, c);
  // A linked copy whose catalog entry this view does not have: its shared data is not known here.
  const unseen = (i: number): boolean => !!el(i).catalogId && !entryOf.has(el(i).catalogId);

  // What each element lists: its catalog entry's data (shared), then its own; the first of a repeated name.
  const listing: (Map<string, Listed> | null)[] = els.map((e) => {
    const out = new Map<string, Listed>();
    const add = (list: readonly DataAsset[] | undefined, shared: boolean) => {
      for (const a of list ?? []) if (a && typeof a.name === "string" && a.name && !out.has(a.name)) out.set(a.name, { asset: a, shared });
    };
    add(e.catalogId ? entryOf.get(e.catalogId)?.data : undefined, true);
    add(e.data, false);
    return out.size ? out : null;
  });

  // Columns: every listed data item, whether a line uses it or not; the other groups as lines name them.
  const columns = new Map<string, AccessColumn>();
  const rank = new Map<string, number>();
  const addColumn = (holderId: string, asset: string, group: AccessGroup, listed?: Listed): AccessColumn => {
    const h = at.get(holderId);
    const holder = h === undefined ? undefined : el(h);
    const p = holder?.parentId ? at.get(holder.parentId) : undefined;
    const col: AccessColumn = {
      key: accessColumnKey(holderId, asset),
      group,
      holderId,
      holderName: holder?.name ?? holderId,
      holderKind: holder?.kind ?? null,
      holderParentName: p === undefined ? null : el(p).name,
      holderExternal: externalOf(holder),
      holderLinked: !!holder?.catalogId,
      asset,
      kind: listed?.asset.kind ?? null,
      sensitive: !!listed?.asset.sensitive,
      shared: !!listed?.shared,
    };
    columns.set(col.key, col);
    return col;
  };
  els.forEach((e, i) => {
    let k = 0;
    for (const [name, l] of listing[i] ?? []) rank.set(addColumn(e.id, name, "listed", l).key, k++);
  });

  // Lines in ID order: ends, the lines leaving each element (so in ID order too), and each access entry with its holder.
  const rels = [...relationships].sort((a, b) => byId(a.id, b.id));
  const relSrc = new Int32Array(rels.length);
  const relDst = new Int32Array(rels.length);
  const out: number[][] = Array.from({ length: n }, () => []);
  const entries: AccessEntry[] = [];
  const entryLine: number[] = [];
  const entryBits: number[] = [];
  const entryLegacyBits: number[] = [];
  const acting: number[][] = Array.from({ length: n }, () => []);
  rels.forEach((r, li) => {
    const s = at.get(r.sourceId) ?? -1;
    const d = at.get(r.destinationId) ?? -1;
    relSrc[li] = s;
    relDst[li] = d;
    if (s >= 0 && d >= 0) out[s]!.push(li);
    for (const a of r.dataAccess ?? []) {
      const asset = typeof a?.asset === "string" ? a.asset : "";
      const bits = bitsOf(a?.ops);
      if (!asset || !bits) continue;
      const legacyBits = a.legacy === true ? bits & WRITES : 0;
      let holderId = r.destinationId;
      let actingId = r.sourceId;
      let group: AccessGroup = "not-listed";
      if (d >= 0 && listing[d]?.has(asset)) group = "listed";
      else if (s >= 0 && listing[s]?.has(asset)) [holderId, actingId, group] = [r.sourceId, r.destinationId, "listed"];
      else if (d >= 0 && unseen(d)) group = "shared-unavailable";
      else if (s >= 0 && unseen(s)) [holderId, actingId, group] = [r.sourceId, r.destinationId, "shared-unavailable"];
      const col = columns.get(accessColumnKey(holderId, asset)) ?? addColumn(holderId, asset, group);
      const ai = at.get(actingId);
      if (ai !== undefined) acting[ai]!.push(entries.length);
      entries.push({ relationshipId: r.id, asset, ops: lettersOf(bits), legacy: legacyBits !== 0, columnKey: col.key, holderId, actingId });
      entryLine.push(li);
      entryBits.push(bits);
      entryLegacyBits.push(legacyBits);
    }
  });

  // What is inside each element (preorder, in model order), worked out once and only for the elements that need it.
  const children: number[][] = Array.from({ length: n }, () => []);
  els.forEach((e, i) => {
    const p = e.parentId ? at.get(e.parentId) : undefined;
    if (p !== undefined && p !== i) children[p]!.push(i);
  });
  const inside = new Map<number, number[]>();
  const descendants = (i: number): number[] => {
    let got = inside.get(i);
    if (got) return got;
    got = [];
    const seen = new Set<number>([i]);
    const stack = [...children[i]!].reverse();
    while (stack.length) {
      const c = stack.pop()!;
      if (seen.has(c)) continue;
      seen.add(c);
      got.push(c);
      for (let k = children[c]!.length - 1; k >= 0; k--) stack.push(children[c]![k]!);
    }
    inside.set(i, got);
    return got;
  };
  const isPerson = els.map((e) => e.kind === "person");
  const enters = els.map((e) => e.kind === "container" || e.kind === "component");
  return { els, at, names, externalOf, columns, rank, rels, relSrc, relDst, out, entries, entryLine, entryBits, entryLegacyBits, acting, descendants, isPerson, enters };
}

/** The columns in the matrix's order (see the module header). */
function sortedColumns(p: Prepared): AccessColumn[] {
  return [...p.columns.values()].sort(
    (a, b) =>
      GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
      byName(a.holderName, b.holderName) ||
      byId(a.holderId, b.holderId) ||
      (a.group === "listed" ? (p.rank.get(a.key) ?? 0) - (p.rank.get(b.key) ?? 0) : byName(a.asset, b.asset) || byId(a.asset, b.asset)),
  );
}

/** The work a walk may still do, counted in steps: one per element visited, line looked at and entry read. */
interface StepBudget {
  left: number;
}

/**
 * The "can reach" walks of one call, on arrays shared by every walk (only what a walk touched is reset). `walk(r)` walks
 * from element `r` and its start set; after it, `queue` holds the start set (the first `startCount`), then what the walk
 * reached in the order it reached it, and `example` gives the path to an element it reached.
 */
function walker(p: Prepared) {
  const { els, relSrc, relDst, out, rels, descendants, isPerson, enters } = p;
  const el = (i: number): AccessElement => els[i]!;
  const dist = new Int32Array(els.length).fill(-1);
  const via = new Int32Array(els.length).fill(-1);
  const touched: number[] = [];
  const state = { queue: [] as number[], startCount: 0 };
  /**
   * Walk from `r`, spending `budget` (no limit without one). Returns false, part way, when the budget runs out: the
   * queue is then incomplete.
   */
  const walk = (r: number, budget?: StepBudget): boolean => {
    for (const t of touched) {
      dist[t] = -1;
      via[t] = -1;
    }
    touched.length = 0;
    const queue: number[] = [];
    state.queue = queue;
    const visit = (i: number, d: number, line: number) => {
      dist[i] = d;
      via[i] = line;
      touched.push(i);
      queue.push(i);
    };
    visit(r, 0, -1);
    if (enters[r]) for (const c of descendants(r)) if (dist[c] === -1) visit(c, 0, -1);
    state.startCount = queue.length;
    for (let q = 0; q < queue.length; q++) {
      const u = queue[q]!;
      const du = dist[u]!;
      if (budget && (budget.left -= 1 + (du < REACH_MAX_LINES - 1 ? out[u]!.length : 0)) < 0) return false;
      if (du >= REACH_MAX_LINES - 1) continue;
      for (const li of out[u]!) {
        const v = relDst[li]!;
        if (dist[v] !== -1 || isPerson[v]) continue;
        visit(v, du + 1, li);
        if (enters[v]) for (const c of descendants(v)) if (dist[c] === -1) visit(c, du + 1, li);
      }
    }
    return true;
  };
  /** The last walk's path from its row to the acting end `u` (along the walk's tree), then the line `line` that carries the letters. */
  const example = (u: number, line: number): { path: string[]; through: string[] } => {
    const lines: number[] = [];
    for (let x = u; dist[x]! > 0; x = relSrc[via[x]!]!) lines.push(via[x]!);
    lines.reverse();
    // Data held by the line's source (a topic), and the acting end reached along that very line: it is the last line already, and travelled.
    const travelled = lines[lines.length - 1] === line;
    if (!travelled) lines.push(line);
    // The elements from the first hop to the acting end: each line's destination, and the element inside a container a line leaves from.
    const through: string[] = [];
    (travelled ? lines : lines.slice(0, -1)).forEach((l, i) => {
      const from = el(relSrc[l]!).id;
      if (i > 0 && from !== through[through.length - 1]) through.push(from);
      through.push(el(relDst[l]!).id);
    });
    if (through[through.length - 1] !== el(u).id) through.push(el(u).id);
    return { path: lines.map((l) => rels[l]!.id), through };
  };
  return { walk, example, state };
}

/**
 * The matrix of people and containers by data. Adjacency, descendants and holders are computed once per call; each row is
 * one bounded walk. See the module header for the rules.
 */
export function accessMatrix(elements: readonly AccessElement[], relationships: readonly AccessRelationship[], catalog: readonly AccessCatalogEntry[] | null): AccessMatrix {
  const p = prepare(elements, relationships, catalog);
  const { els, names, rels, entries, entryLine, entryBits, entryLegacyBits, acting } = p;

  // Rows.
  const rows: AccessRow[] = [];
  const rowIndex: number[] = [];
  els.forEach((e, i) => {
    if (e.kind !== "person" && e.kind !== "container") return;
    const parent = e.kind === "container" && e.parentId ? e.parentId : null;
    rows.push({ id: e.id, name: e.name, kind: e.kind, external: p.externalOf(e), systemId: parent, systemName: parent ? (names.get(parent) ?? parent) : null });
    rowIndex.push(i);
  });

  // One walk per row.
  const w = walker(p);
  const cells = new Map<string, Map<string, AccessCell>>();
  const blank = (): Side => ({ all: 0, explicit: 0, examples: [] });
  rows.forEach((row, ri) => {
    w.walk(rowIndex[ri]!);
    const { queue, startCount } = w.state;
    const built = new Map<string, { own: Side; reach: Side }>();
    const take = (e: number, side: "own" | "reach", example: () => { path: string[]; through: string[] }) => {
      const entry = entries[e]!;
      let b = built.get(entry.columnKey);
      if (!b) built.set(entry.columnKey, (b = { own: blank(), reach: blank() }));
      const s = b[side];
      const bits = entryBits[e]!;
      const legacyBits = entryLegacyBits[e]!;
      s.all |= bits;
      s.explicit |= bits & ~legacyBits;
      let base: { path: string[]; through: string[] } | undefined;
      for (let k = 0; k < LETTERS.length; k++) {
        if (!(bits & (1 << k))) continue;
        const legacy = (legacyBits & (1 << k)) !== 0;
        const had = s.examples[k];
        if (had && !(had.legacy && !legacy)) continue;
        base ??= example();
        s.examples[k] = { path: base.path, through: base.through, actingId: entry.actingId, legacy };
      }
    };
    // Own: the start set's entries, in relationship ID order (entries are numbered in that order).
    const own = queue.slice(0, startCount).flatMap((u) => acting[u]!);
    own.sort((a, b) => a - b);
    for (const e of own) take(e, "own", () => ({ path: [rels[entryLine[e]!]!.id], through: [] }));
    // Reach: the entries of each element the walk reached, in the order it reached them.
    for (let q = startCount; q < queue.length; q++) {
      const u = queue[q]!;
      for (const e of acting[u]!) take(e, "reach", () => w.example(u, entryLine[e]!));
    }

    if (!built.size) return;
    const mine = new Map<string, AccessCell>();
    for (const [key, b] of built) {
      const explicit = b.own.explicit | b.reach.explicit;
      mine.set(key, {
        own: lettersOf(b.own.all),
        reach: lettersOf(b.reach.all),
        legacy: lettersOf((b.own.all | b.reach.all) & ~explicit),
        ownExamples: examplesOf(b.own),
        reachExamples: examplesOf(b.reach),
      });
    }
    cells.set(row.id, mine);
  });

  rows.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "person" ? -1 : 1;
    if (a.kind === "person") return byName(a.name, b.name) || byId(a.id, b.id);
    return Number(a.external) - Number(b.external) || byName(a.systemName ?? "", b.systemName ?? "") || byId(a.systemId ?? "", b.systemId ?? "") || byName(a.name, b.name) || byId(a.id, b.id);
  });
  return { rows, columns: sortedColumns(p), cells, entries, names };
}

function examplesOf(s: Side): AccessExamples {
  const out: AccessExamples = {};
  LETTERS.forEach((l, k) => {
    const x = s.examples[k];
    if (x) out[l] = x;
  });
  return out;
}

// ------------------------------------------------------------------ what dp check reads

/** The most people `accessCheck` names for one data item; the others are counted. */
export const ACCESS_CHECK_NAMED = 5;
/**
 * The most steps the people's walks of `accessCheck` take together: one per element a walk visits, per line it looks at
 * and per deleting entry it reads. For example, people who each reach one gateway, n services and the n databases the
 * services delete from take 5n + 3 steps each: 1,000 such people over 1,000 services take 5,003,000 steps and are
 * checked; 1,500 over 1,500 would take 11,254,500, and the check is skipped. The entries that read sensitive data count
 * too when those are asked for (`reads`), and only the answer about reading is lost when it is they that pass the budget.
 */
export const ACCESS_CHECK_STEPS = 10_000_000;

/** One person who can do one thing (delete, or read) with a data item, and how. */
export interface AccessPerson {
  id: string;
  name: string;
  /** The surest way: their own line with chosen letters, then a path with chosen letters, then an old write (own line first). */
  example: AccessExample;
  /** `example` is the person's own line; otherwise a path they can reach. */
  own: boolean;
  /** Only old writes, whose letters were never chosen, give the person D on it (`AccessCell.legacy` holds D). Never so for R: an old write says nothing about reading. */
  legacy: boolean;
}

/** A sensitive data item that people can delete, or read. */
export interface AccessPeople {
  columnKey: string;
  /** How many people can, on their own line or through what they can reach. */
  count: number;
  /** The first of them in the matrix's row order (people by name), at most `named` (ACCESS_CHECK_NAMED). */
  people: AccessPerson[];
}

/** The size of a model whose walks pass the budget of steps. */
export interface AccessTooLarge {
  people: number;
  elements: number;
  lines: number;
  maxSteps: number;
}

export interface AccessCheck {
  /** The matrix's columns, entries and names, in its order. */
  columns: AccessColumn[];
  entries: AccessEntry[];
  names: Map<string, string>;
  /** Each listed sensitive data item that some person can delete (D, own or reach), in column order; empty when skipped. */
  deletes: AccessPeople[];
  /** Set when the people's walks would pass `maxSteps`: who can delete what was then not worked out. */
  skipped: AccessTooLarge | null;
  /** The same for who can read (R); empty when skipped, and when nobody asked for it (`opts.reads`). */
  reads: AccessPeople[];
  readsSkipped: AccessTooLarge | null;
}

/** Who has one letter on each sensitive data item, gathered while the people are walked one after the other. */
function gather(p: Prepared, letter: AccessLetter, named: number) {
  const { els, rels, entries, entryLine, entryBits, entryLegacyBits } = p;
  const bit = 1 << LETTERS.indexOf(letter);
  // The data it is about (listed, sensitive, with the letter on an entry) and, per acting element, the entries with the letter.
  const columnOf = new Map<string, number>();
  const entryColumn = new Int32Array(entries.length).fill(-1);
  const having: number[][] = els.map(() => []);
  entries.forEach((e, k) => {
    if (!(entryBits[k]! & bit) || !p.columns.get(e.columnKey)?.sensitive) return;
    const ai = p.at.get(e.actingId);
    if (ai === undefined) return;
    let c = columnOf.get(e.columnKey);
    if (c === undefined) columnOf.set(e.columnKey, (c = columnOf.size));
    entryColumn[k] = c;
    having[ai]!.push(k);
  });

  // Per data item: how many people, and the first `named`. Per walk: the first own and the first reach entry that have the
  // letter, one that is not legacy before one that is (the matrix's examples), and the element the reach entry acts from.
  const n = columnOf.size;
  const count = new Int32Array(n);
  const found: AccessPerson[][] = Array.from({ length: n }, () => []);
  const seenBy = new Int32Array(n).fill(-1);
  const ownBest = new Int32Array(n);
  const reachBest = new Int32Array(n);
  const reachFrom = new Int32Array(n);
  const isLegacy = (k: number): boolean => (entryLegacyBits[k]! & bit) !== 0;
  const better = (had: number, k: number): boolean => had < 0 || (isLegacy(had) && !isLegacy(k));

  /** Take in the walk just made from the person `r` (their number is `pi`); gives back the steps it took, one per entry read of what they reach. */
  const take = (pi: number, r: number, w: ReturnType<typeof walker>): number => {
    const { queue, startCount } = w.state;
    const cols: number[] = [];
    const consider = (k: number, from: number) => {
      const c = entryColumn[k]!;
      if (seenBy[c] !== pi) {
        seenBy[c] = pi;
        ownBest[c] = -1;
        reachBest[c] = -1;
        cols.push(c);
      }
      if (from < 0) {
        if (better(ownBest[c]!, k)) ownBest[c] = k;
      } else if (better(reachBest[c]!, k)) {
        reachBest[c] = k;
        reachFrom[c] = from;
      }
    };
    // Own: the start set's entries in entry order; reach: each element the walk reached, in the order it reached them.
    const own = queue.slice(0, startCount).flatMap((u) => having[u]!);
    own.sort((a, b) => a - b);
    for (const k of own) consider(k, -1);
    let steps = 0;
    for (let q = startCount; q < queue.length; q++) {
      const u = queue[q]!;
      for (const k of having[u]!) consider(k, u);
      steps += having[u]!.length;
    }
    for (const c of cols) {
      count[c]!++;
      if (found[c]!.length >= named) continue;
      const o = ownBest[c]!;
      const re = reachBest[c]!;
      const ownChosen = o >= 0 && !isLegacy(o);
      const reachChosen = re >= 0 && !isLegacy(re);
      const useOwn = ownChosen || (!reachChosen && o >= 0);
      const k = useOwn ? o : re;
      const base = useOwn ? { path: [rels[entryLine[k]!]!.id], through: [] } : w.example(reachFrom[c]!, entryLine[k]!);
      found[c]!.push({
        id: els[r]!.id,
        name: els[r]!.name,
        example: { path: base.path, through: base.through, actingId: entries[k]!.actingId, legacy: isLegacy(k) },
        own: useOwn,
        legacy: !ownChosen && !reachChosen,
      });
    }
    return steps;
  };

  const result = (columns: readonly AccessColumn[]): AccessPeople[] =>
    columns.flatMap((col) => {
      const c = columnOf.get(col.key);
      return c !== undefined && count[c]! > 0 ? [{ columnKey: col.key, count: count[c]!, people: found[c]! }] : [];
    });
  return { any: n > 0, take, result };
}

/**
 * What the data access checks of `dp check` read (src/core/findingChecks.ts, src/core/rules/data.ts), without the whole
 * matrix, whose size grows with people times data: the columns and the entries, and for each sensitive data item that an
 * entry deletes, the people who can delete it, exactly as the matrix's cells say (own and reach letters, the surest
 * example, the legacy letters); with `reads`, the people who can read each one too, from the same walks. Only people's
 * walks are taken, and only the entries that delete (or read) sensitive listed data are read. Each data item names at
 * most `named` people (the rest are counted), so the result grows with the model, not with people times data. The walks
 * spend at most `maxSteps`; past that `skipped` says so and `deletes` is empty, so a model too large for the check gives
 * one line instead of running out of time or memory. Asking for `reads` changes nothing about `deletes` and `skipped`.
 */
export function accessCheck(
  elements: readonly AccessElement[],
  relationships: readonly AccessRelationship[],
  catalog: readonly AccessCatalogEntry[] | null,
  opts: { named?: number; maxSteps?: number; reads?: boolean } = {},
): AccessCheck {
  const named = opts.named ?? ACCESS_CHECK_NAMED;
  const maxSteps = opts.maxSteps ?? ACCESS_CHECK_STEPS;
  const p = prepare(elements, relationships, catalog);
  const { els, rels, entries } = p;
  const columns = sortedColumns(p);
  const deleting = gather(p, "D", named);
  const reading = opts.reads ? gather(p, "R", named) : null;

  // People in the matrix's row order: by name, IDs breaking ties.
  const people = els
    .map((_, i) => i)
    .filter((i) => p.isPerson[i])
    .sort((a, b) => byName(els[a]!.name, els[b]!.name) || byId(els[a]!.id, els[b]!.id));
  const tooLarge: AccessTooLarge = { people: people.length, elements: els.length, lines: rels.length, maxSteps };

  // What still fits: the walks and the deleting entries spend the budget, the reading entries only what those leave of it.
  let deletesFit = true;
  let readsFit = true;
  const budget: StepBudget = { left: maxSteps };
  let readSteps = 0;
  const w = walker(p);
  for (let pi = 0; pi < people.length && (deleting.any || (reading?.any && readsFit)); pi++) {
    const r = people[pi]!;
    if (!w.walk(r, budget) || (budget.left -= deleting.take(pi, r, w)) < 0) {
      deletesFit = false;
      readsFit = false;
      break;
    }
    if (!reading?.any || !readsFit) continue;
    readSteps += reading.take(pi, r, w);
    readsFit = budget.left >= readSteps;
  }
  const deletesSkipped = deleting.any && !deletesFit;
  const readsSkipped = !!reading?.any && !readsFit;
  return {
    columns,
    entries,
    names: p.names,
    deletes: deletesSkipped ? [] : deleting.result(columns),
    skipped: deletesSkipped ? tooLarge : null,
    reads: reading && !readsSkipped ? reading.result(columns) : [],
    readsSkipped: readsSkipped ? tooLarge : null,
  };
}

// ------------------------------------------------------------------ the page's filters

export interface AccessFilter {
  /** Only people, or only containers (the page's tabs). */
  rowKind?: "person" | "container";
  /** Only data marked sensitive. */
  sensitiveOnly?: boolean;
  /** Only the data of this holder. */
  holderId?: string | null;
}

/** The part of the matrix the filters show (rows, columns, their cells and entries), in the same order. */
export function filterAccessMatrix(m: AccessMatrix, f: AccessFilter): AccessMatrix {
  const rows = m.rows.filter((r) => !f.rowKind || r.kind === f.rowKind);
  const columns = m.columns.filter((c) => (!f.sensitiveOnly || c.sensitive) && (!f.holderId || c.holderId === f.holderId));
  const keep = new Set(columns.map((c) => c.key));
  const cells = new Map<string, Map<string, AccessCell>>();
  for (const r of rows) {
    const kept = [...(m.cells.get(r.id) ?? [])].filter(([k]) => keep.has(k));
    if (kept.length) cells.set(r.id, new Map(kept));
  }
  return { rows, columns, cells, entries: m.entries.filter((e) => keep.has(e.columnKey)), names: m.names };
}

/** The holders of the matrix's columns, once each, in column order: the page's "Held by" choices. */
export function accessHolders(m: AccessMatrix): { id: string; name: string; parentName: string | null }[] {
  const seen = new Set<string>();
  const out: { id: string; name: string; parentName: string | null }[] = [];
  for (const c of m.columns) {
    if (seen.has(c.holderId)) continue;
    seen.add(c.holderId);
    out.push({ id: c.holderId, name: c.holderName, parentName: c.holderParentName });
  }
  return out;
}

// ------------------------------------------------------------------ CSV

/** The columns of the matrix's CSV: the long form, one line per row and data item. */
export const ACCESS_CSV_HEADER = ["Row type", "Row ID", "Row", "Held by ID", "Held by", "Data", "Sensitive", "Own letters", "Can reach", "Legacy write"] as const;

/**
 * The matrix as the long-form table: one line per row and data item that has any letters, rows first, then columns, in
 * the matrix's order (pass `filterAccessMatrix`'s result for what the page shows). Row type "Person" or "Container";
 * Sensitive "yes" or empty; Own letters and Can reach as `AccessCell.own` and `.reach`; Legacy write "yes" when some
 * letter only an old write gives (`AccessCell.legacy`), else empty.
 */
export function accessCsvRows(m: AccessMatrix): string[][] {
  const out: string[][] = [];
  for (const r of m.rows) {
    const mine = m.cells.get(r.id);
    if (!mine) continue;
    for (const c of m.columns) {
      const cell = mine.get(c.key);
      if (!cell || (!cell.own && !cell.reach)) continue;
      out.push([r.kind === "person" ? "Person" : "Container", r.id, r.name, c.holderId, c.holderName, c.asset, c.sensitive ? "yes" : "", cell.own, cell.reach, cell.legacy ? "yes" : ""]);
    }
  }
  return out;
}

/** The CSV text of `accessCsvRows` (src/shared/csv.ts `toCsv`); the page's download asks for `bom: true`. */
export function accessCsv(m: AccessMatrix, opts: CsvOptions = {}): string {
  return toCsv(ACCESS_CSV_HEADER, accessCsvRows(m), opts);
}
