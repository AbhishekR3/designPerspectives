/**
 * The characteristics table (MOD-14, Wave 9) of a model: the needed and the current stars of every software system, container and
 * component, what its decisions expect, and what was other in the version compared with. Pure: models and decisions in, rows out;
 * nothing is stored. The rules (inheritance, the gap, the order, how an expected impact is read) are src/shared/characteristics.ts.
 *
 * - A part has a row for each characteristic that it has a stored row for, that its system says a container needs, or that a
 *   listed decision about it expects to move.
 * - A decision is listed while it is proposed or accepted. It is about every part it names, about the two ends of a line it names,
 *   and about all that those are inside of, as the rule structure/no-decision reads it.
 * - A comparison looks at the stars, "driving" and the reason of a row, with the needed stars that count for the part: a container
 *   changes with its system. Who set a row, and when, is not compared.
 */

import { firstRows, buildIndex, ModelError, storedRatings, type Index } from "./modelEdits.js";
import { canon } from "./modelUnits.js";
import type { Workspace } from "./workspace.js";
import { gapOf, impactHalves, isStars, nameFinder, neededFor, readImpact, rowOrder } from "../shared/characteristics.js";
import type { CharacteristicBefore, CharacteristicDecision, CharacteristicDef, CharacteristicRow, CharacteristicsResponse, Decision, Rating } from "../shared/types.js";

/** A version of the model as the table reads it. `hidden`: elements that a person may not see (Wave 19), with what is inside them. */
export interface TableVersion {
  workspace: Workspace;
  /** The project's list of characteristics (the sidecar's). */
  characteristics: readonly CharacteristicDef[];
  decisions: readonly Decision[];
  hidden?: ReadonlySet<string>;
}

type Expected = CharacteristicRow["decisions"];

/** One row of a version: the part of it that is compared, and the rest. */
interface PartRow {
  values: CharacteristicBefore;
  targetFrom?: string;
  by?: string;
  date?: string;
  decisions: Expected;
}

interface VersionRows {
  idx: Index;
  /** Every part that is shown, in the order of the model, with its rows by characteristic. */
  parts: Map<string, Map<string, PartRow>>;
  /** The decisions that the rows name, in the order given. */
  decisions: Decision[];
}

type NameFinder = ReturnType<typeof nameFinder>;

const NONE: ReadonlySet<string> = new Set();
const words = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** The row of a part from its own stored row and its system's, either of which may be missing. `system`: null for a part that takes nothing from one. */
function partRow(name: string, own: Rating | undefined, system: { id: string; row: Rating } | null): PartRow {
  const needed = neededFor(name, own ? [own] : [], system && [system.row]);
  const note = words(own?.note);
  const [by, date] = [words(own?.by), words(own?.date)];
  return {
    values: { ...(isStars(own?.rating) ? { rating: own.rating } : {}), ...(needed ? { target: needed.target } : {}), ...(own?.driving ? { driving: true } : {}), ...(note ? { note } : {}) },
    ...(system && needed?.inherited ? { targetFrom: system.id } : {}),
    ...(by ? { by } : {}),
    ...(date ? { date } : {}),
    decisions: [],
  };
}

/** What a decision expects of each characteristic in the list, by its name there; items on the same one add up, and one that cannot be read or names none is left out. */
function impactsOf(d: Decision, listed: NameFinder): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of d.impacts) {
    const read = readImpact(item);
    const name = read && listed(read.name);
    if (read && name !== null) out.set(name, (out.get(name) ?? 0) + read.change);
  }
  return out;
}

function versionRows(v: TableVersion): VersionRows {
  const idx = buildIndex(v.workspace);
  const hidden = v.hidden ?? NONE;
  const shown = (id: string): boolean => idx.elements.has(id) && !(hidden.size && idx.ancestors(id).some((a) => hidden.has(a)));
  const parts = new Map<string, Map<string, PartRow>>();
  const stored = new Map<string, Map<string, Rating>>();
  for (const [id, el] of idx.elements) {
    const kind = idx.kindOf(id);
    if (kind === "person" || !shown(id)) continue;
    const own = firstRows(storedRatings(el));
    stored.set(id, own);
    // A container takes the needed stars it does not have itself from its system, which comes before it in the model.
    const systemId = kind === "container" ? idx.parentOf(id) : null;
    const system = systemId === null ? undefined : stored.get(systemId);
    const rows = new Map<string, PartRow>();
    for (const [name, row] of own) {
      const theirs = system?.get(name);
      rows.set(name, partRow(name, row, systemId !== null && theirs ? { id: systemId, row: theirs } : null));
    }
    if (systemId !== null) for (const [name, row] of system ?? []) if (!own.has(name) && isStars(row.target)) rows.set(name, partRow(name, undefined, { id: systemId, row }));
    parts.set(id, rows);
  }

  const listed = nameFinder(v.characteristics.map((c) => c.name));
  const decisions = v.decisions.filter((d) => {
    if (d.error !== undefined || (d.status !== "proposed" && d.status !== "accepted")) return false;
    const impacts = impactsOf(d, listed);
    if (!impacts.size) return false;
    const about = new Set<string>();
    for (const id of d.affects) {
      const line = idx.relationships.get(id);
      const ends = line ? [line.sourceId, line.destinationId] : [id];
      // What a person may not see is not named, and neither is a line that leads to it.
      if (ends.every(shown)) for (const end of ends) for (const part of idx.ancestors(end)) if (parts.has(part)) about.add(part);
    }
    for (const part of about) {
      const rows = parts.get(part);
      for (const [name, change] of impacts) {
        const row = rows?.get(name) ?? partRow(name, undefined, null);
        row.decisions.push({ id: d.id, file: d.file, change });
        rows?.set(name, row);
      }
    }
    return about.size > 0;
  });
  return { idx, parts, decisions };
}

const saysSomething = (v: CharacteristicBefore): boolean => Object.keys(v).length > 0;
const sameValues = (a: CharacteristicBefore, b: CharacteristicBefore): boolean => a.rating === b.rating && a.target === b.target && a.driving === b.driving && a.note === b.note;

/** The rows of a part of the version shown. `then`: its rows in the version compared with, or null when nothing is compared. */
function rowsOf(now: ReadonlyMap<string, PartRow>, then: ReadonlyMap<string, PartRow> | null, order: ReturnType<typeof rowOrder>): CharacteristicRow[] {
  const nothing: CharacteristicBefore = {};
  const out = [...now].map(([name, row]): CharacteristicRow => {
    const { rating, target, driving, note } = row.values;
    const old = then?.get(name)?.values ?? nothing;
    return {
      name,
      ...(rating !== undefined ? { rating } : {}),
      ...(target !== undefined ? { target } : {}),
      ...(row.targetFrom !== undefined ? { targetFrom: row.targetFrom } : {}),
      gap: gapOf(rating, target),
      ...(driving ? { driving } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(row.by !== undefined ? { by: row.by } : {}),
      ...(row.date !== undefined ? { date: row.date } : {}),
      decisions: row.decisions,
      ...(then && !sameValues(row.values, old) ? { was: saysSomething(old) ? old : null } : {}),
    };
  });
  for (const [name, old] of then ?? []) if (!now.has(name) && saysSomething(old.values)) out.push({ name, gap: null, decisions: [], was: old.values });
  return order(out);
}

/**
 * Whether a decision expects the same in both versions: the same status, about the same parts, and the same changes. A
 * characteristic that was renamed is the same one: its old name is not in the new list, and its new name was not in the old one.
 */
function expectsTheSame(a: Decision, listedA: NameFinder, b: Decision, listedB: NameFinder): boolean {
  if (a.status !== b.status || canon(a.affects) !== canon(b.affects) || a.impacts.length !== b.impacts.length) return false;
  return a.impacts.every((item, i) => {
    const other = b.impacts[i]!;
    if (item === other) return true;
    const [x, y] = [impactHalves(item), impactHalves(other)];
    return !!x && !!y && readImpact(item)?.change === readImpact(other)?.change && listedB(x.name) === null && listedA(y.name) === null;
  });
}

/** The answer when there is no table. */
const NO_TABLE: CharacteristicsResponse = { parts: [], decisions: [], before: null };

/**
 * The answer of `GET /api/characteristics`: the table of a version, and what was other in the version it is compared with. Two
 * objects that share an ID make a model with no table: then `problem` says so. `hidden` of each version is its own.
 */
export function characteristicsResponse(shown: TableVersion, compared?: (TableVersion & { title: string }) | null): CharacteristicsResponse {
  const read = (v: TableVersion): VersionRows | string => {
    try {
      return versionRows(v);
    } catch (e) {
      if (e instanceof ModelError) return e.message;
      throw e;
    }
  };
  const now = read(shown);
  if (typeof now === "string") return { ...NO_TABLE, problem: `There is no table until this is fixed in the model: ${now}` };
  const other = compared ? read(compared) : null;
  const then = typeof other === "string" ? null : other;

  const order = rowOrder(shown.characteristics);
  const parts = [...now.parts].flatMap(([id, rows]) => {
    const all = rowsOf(rows, then && (then.parts.get(id) ?? new Map<string, PartRow>()), order);
    return all.length ? [{ id, rows: all }] : [];
  });
  const old = then && compared ? { byFile: new Map(compared.decisions.map((d) => [d.file, d])), listed: nameFinder(compared.characteristics.map((c) => c.name)) } : null;
  const listed = nameFinder(shown.characteristics.map((c) => c.name));
  /** Its change is still to come, or is part of what this version brings: it is not in the other version, or expects something else there. */
  const expected = (d: Decision): boolean => {
    if (d.status === "proposed" || !old) return d.status === "proposed";
    const was = old.byFile.get(d.file);
    return !was || !expectsTheSame(was, old.listed, d, listed);
  };
  const decisions = now.decisions.map((d): CharacteristicDecision => ({ id: d.id, file: d.file, title: d.title, status: d.status, expected: expected(d) }));
  if (typeof other === "string") return { parts, decisions, before: null, problem: `The version compared with has no table: ${other}` };
  if (!then || !compared) return { parts, decisions, before: null };
  const gone = [...then.parts].flatMap(([id, rows]) => (now.idx.elements.has(id) || ![...rows.values()].some((r) => saysSomething(r.values)) ? [] : [{ id, name: then.idx.el(id).name }]));
  return { parts, decisions, before: { title: compared.title, gone } };
}
