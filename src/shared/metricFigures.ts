/**
 * What each figure of the Metrics page is (COD-12, Wave 7): its name, its formula, what counts, how sure it is and who gives it,
 * a worked example from the model on screen, and the classic figures that dp does not compute, with the reason. One place for the
 * words, so the page, the overlay, the panel and `dp metrics` say the same.
 *
 * Pure: no Node and no DOM imports.
 */

import type { FindingClass, MetricCycle, MetricExample, MetricRow } from "./types.js";

export const METRIC_FIGURES = ["ca", "ce", "instability", "cycle"] as const;
export type MetricFigureId = (typeof METRIC_FIGURES)[number];

/** How an overlay, a filter and a lens name a figure: `@metric:<figure>`. */
export const METRIC_OVERLAY = "@metric:";
export const isMetricFigure = (s: string): s is MetricFigureId => (METRIC_FIGURES as readonly string[]).includes(s);

export interface MetricFigure {
  id: MetricFigureId;
  /** The short name, as a table column and an overlay show it. */
  short: string;
  /** What it says, in plain words. */
  name: string;
  /** The term of the books. */
  term: string;
  formula: string;
  counts: string;
  /** How to read a high and a low one. */
  meaning: string;
  class: FindingClass;
  /** Who gives the figure. */
  by: "dp" | "BMO";
}

export const FIGURES: Readonly<Record<MetricFigureId, MetricFigure>> = {
  ca: {
    id: "ca",
    short: "Ca",
    name: "Depends on it",
    term: "Afferent coupling",
    formula: "Ca = the number of others that have a line to it",
    counts: "A line from A to B means that A depends on B. People, the parts beside it, and other systems and containers count, each once, however many lines it has.",
    meaning: "With a high one, a change to it can reach many others.",
    class: "computed",
    by: "dp",
  },
  ce: {
    id: "ce",
    short: "Ce",
    name: "It depends on",
    term: "Efferent coupling",
    formula: "Ce = the number of others that it has a line to",
    counts: "Counted like Ca, the other way round.",
    meaning: "With a high one, it can be reached by a change to many others.",
    class: "computed",
    by: "dp",
  },
  instability: {
    id: "instability",
    short: "I",
    name: "Instability",
    term: "Instability",
    formula: "I = Ce ÷ (Ca + Ce)",
    counts: "From Ca and Ce. With no line at all there is none, shown as —.",
    meaning: "0: others depend on it and it depends on nothing, so it is hard to change without touching them. 1: nothing depends on it, so it is easy to change. Neither is good or bad in itself.",
    class: "computed",
    by: "dp",
  },
  cycle: {
    id: "cycle",
    short: "Cycle",
    name: "In a cycle",
    term: "Dependency cycle",
    formula: "A group in which each one gets to every other one over the lines, or one with a line to itself",
    counts: "Systems, containers and components. No cycle runs through a person: a message to a user is not a dependency on the user.",
    meaning: "None of them can be changed, tested or released on its own with certainty.",
    class: "computed",
    by: "dp",
  },
};

/** Said with every figure of the model. */
export const coverageNote = (lines: number): string => `From ${lines} modelled ${lines === 1 ? "line" : "lines"}. A dependency that is not drawn is not counted.`;

/** Where each level is counted, so that a person can check a figure by counting boxes. */
export const COUNTED_ON: Readonly<Record<"system" | "container" | "component", string>> = {
  system: "Counted on the system landscape.",
  container: "Counted on the container diagram of its system, where another system is one box, however many of its containers a line leads to.",
  component: "Counted on the component diagram of its container, where another container or system is one box.",
};

/** Why numbers that look alike can differ. */
export const OTHER_COUNTS =
  "“Used by” on a box counts every source of a line at any level and leaves people out. The finding “Many parts depend on …” counts containers and systems one by one and leaves people out. So both can differ from Ca. The rules of the preset Structure use Ca and Ce as they are here.";

/** Classic figures that dp does not compute, and why. */
export const NOT_COMPUTED: readonly { name: string; why: string }[] = [
  { name: "Cohesion (LCOM)", why: "It needs to know which methods of a class use which fields. dp finds imports and names in code by pattern and does not read what is inside a function." },
  { name: "Complexity", why: "It counts the branches inside each function, which dp does not read." },
  { name: "Abstractness", why: "It needs to know which types are abstract and which are not. dp does not tell them apart." },
  { name: "Distance from the main sequence", why: "It is computed from abstractness." },
];

/** An instability as shown: two decimals, or — when there is none. */
export const instabilityText = (i: number | null): string => (i === null ? "—" : i.toFixed(2));

const NAMED = 5;
const names = (ids: readonly string[], nameOf: (id: string) => string): string => {
  const more = ids.length - NAMED;
  return `${ids.slice(0, NAMED).map(nameOf).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
};

/** A figure worked out on an element of the model; null when the model has nothing to show it on. */
export function workedExample(
  figure: MetricFigureId,
  at: { example: MetricExample | null; row: Pick<MetricRow, "ca" | "ce" | "instability"> | null; cycle: MetricCycle | null },
  nameOf: (id: string) => string,
): string | null {
  if (figure === "cycle")
    return at.cycle ? (at.cycle.members.length === 1 ? `${nameOf(at.cycle.members[0]!)} has a line to itself.` : `${names(at.cycle.members, nameOf)}: each gets to the others over the lines.`) : null;
  const { example, row } = at;
  if (!example || !row) return null;
  const name = nameOf(example.id);
  if (figure === "ca") return `${name}: ${names(example.dependents, nameOf)}. So Ca = ${row.ca}.`;
  if (figure === "ce") return `${name}: ${names(example.dependsOn, nameOf)}. So Ce = ${row.ce}.`;
  return `${name}: Ca ${row.ca}, Ce ${row.ce}, so I = ${row.ce} ÷ ${row.ca + row.ce} = ${instabilityText(row.instability)}.`;
}
