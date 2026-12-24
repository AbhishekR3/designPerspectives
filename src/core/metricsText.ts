/**
 * The figures of the model as `dp metrics` prints them (COD-12, Wave 7): a text per level, or CSV. Pure: the model and its figures
 * in, text out. The words are those of `shared/metricFigures.ts`, so the command and the page say the same. Every name that comes
 * from the model is cleaned for a terminal.
 */

import { toCsv } from "../shared/csv.js";
import { COUNTED_ON, coverageNote, instabilityText } from "../shared/metricFigures.js";
import { METRIC_LEVELS, type MetricCycle, type MetricLevel, type MetricRow, type MetricsResponse } from "../shared/types.js";
import { parseKey, titleOf } from "./diagrams.js";
import type { Index } from "./modelEdits.js";
import { terminalLine } from "./util.js";

type Levels = MetricsResponse["levels"];

/** The levels asked for, in their order: one, or all of them. */
const asked = (level: MetricLevel | undefined): readonly MetricLevel[] => (level ? [level] : METRIC_LEVELS);

/** `dp metrics --json`: the figures and the examples of the levels asked for. */
export function metricsJson(m: MetricsResponse, level?: MetricLevel): string {
  const only = <T>(of: Record<MetricLevel, T>): Partial<Record<MetricLevel, T>> => Object.fromEntries(asked(level).map((l) => [l, of[l]]));
  return JSON.stringify({ levels: only(m.levels), examples: only(m.examples) }, null, 2) + "\n";
}

const nameOf = (idx: Index, id: string): string => terminalLine(idx.elements.get(id)?.name ?? id);
const parentName = (idx: Index, id: string): string => {
  const parent = idx.parentOf(id);
  return parent === null ? "" : nameOf(idx, parent);
};

const HEADING: Record<MetricLevel, string> = { system: "Systems", container: "Containers", component: "Components" };
/** The column of the element's parent; systems have none. */
const PARENT: Record<MetricLevel, string | null> = { system: null, container: "System", component: "Container" };

/** A longer cell pushes its own row out, not every row. */
const WIDTH_MAX = 60;
/** The names of a cycle that a cell of the CSV holds at most: each member's row names them, so all of them would grow with the square. The text names all, once. */
const MEMBERS_MAX = 20;

const cut = (names: readonly string[]): string => names.slice(0, MEMBERS_MAX).join(", ") + (names.length > MEMBERS_MAX ? ` and ${names.length - MEMBERS_MAX} more` : "");

/** Columns padded to the widest cell; numbers to the right. */
function table(header: readonly string[], rows: readonly (readonly string[])[], right: ReadonlySet<string>): string[] {
  const widths = header.map((h, i) =>
    Math.min(
      WIDTH_MAX,
      rows.reduce((w, row) => Math.max(w, [...row[i]!].length), h.length),
    ),
  ); // a row has a cell per column
  return [header, ...rows].map((row) =>
    row
      .map((cell, i) => {
        const gap = " ".repeat(Math.max(0, widths[i]! - [...cell].length)); // `widths` has an entry per column
        return right.has(header[i]!) ? gap + cell : cell + gap; // a row has a cell per column
      })
      .join("  ")
      .trimEnd(),
  );
}

function cycleLine(idx: Index, cycle: MetricCycle): string {
  const ref = parseKey(cycle.diagram);
  const outside = new Set(cycle.outside);
  const members = cycle.members.map((id) => {
    const other = idx.kindOf(id) === "softwareSystem" ? "another system" : "another container";
    return `${nameOf(idx, id)}${outside.has(id) ? ` (${other})` : ""}`;
  });
  return `Cycle on ${terminalLine(ref ? titleOf(idx, ref) : cycle.diagram)}: ${members.join(", ")}`;
}

/** The rows as a person reads them: those with the most lines both ways first, then by name, then by ID. */
function sorted(idx: Index, rows: readonly MetricRow[]): MetricRow[] {
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...rows].sort((a, b) => b.ca + b.ce - (a.ca + a.ce) || cmp(nameOf(idx, a.id), nameOf(idx, b.id)) || cmp(a.id, b.id));
}

/** `dp metrics` as text. */
export function metricsText(idx: Index, levels: Levels, level?: MetricLevel): string {
  const blocks = asked(level).map((l) => {
    const { rows, cycles, lines } = levels[l];
    const parent = PARENT[l];
    const header = ["Name", ...(parent ? [parent] : []), "Ca", "Ce", "I", "Lines", "Cycle"];
    const cells = sorted(idx, rows).map((r) => [
      nameOf(idx, r.id),
      ...(parent ? [parentName(idx, r.id)] : []),
      String(r.ca),
      String(r.ce),
      instabilityText(r.instability),
      String(r.lines),
      r.cycle === null ? "" : "yes",
    ]);
    const out = [HEADING[l], "", ...(cells.length ? table(header, cells, new Set(["Ca", "Ce", "I", "Lines"])) : [`No ${HEADING[l].toLowerCase()} in the model.`])];
    if (cycles.length) out.push("", ...cycles.map((c) => cycleLine(idx, c)));
    out.push("", coverageNote(lines), COUNTED_ON[l]);
    return out.join("\n");
  });
  return blocks.join("\n\n") + "\n";
}

const CSV_HEADER = ["ID", "Name", "Level", "Parent ID", "Parent", "Ca", "Ce", "Instability", "Lines", "Cycle"] as const;

/** `dp metrics --csv`: one row per element, in the order of the model. No byte order mark. */
export function metricsCsv(idx: Index, levels: Levels, level?: MetricLevel): string {
  const cycles = new Map(asked(level).flatMap((l) => levels[l].cycles.map((c): [string, string] => [c.id, cut(c.members.map((id) => nameOf(idx, id)))])));
  // Model order over all levels, not one level after another.
  const place = new Map([...idx.elements.keys()].map((id, i) => [id, i]));
  const rows = asked(level)
    .flatMap((l) => levels[l].rows.map((r) => ({ l, r })))
    .sort((a, b) => place.get(a.r.id)! - place.get(b.r.id)!); // a row's ID is an element of the model
  return toCsv(
    CSV_HEADER,
    rows.map(({ l, r }) => [
      terminalLine(r.id),
      nameOf(idx, r.id),
      l,
      terminalLine(idx.parentOf(r.id) ?? ""),
      parentName(idx, r.id),
      r.ca,
      r.ce,
      r.instability === null ? "" : r.instability.toFixed(2),
      r.lines,
      r.cycle === null ? "" : (cycles.get(r.cycle) ?? ""),
    ]),
  );
}
