/**
 * The rules of the preset "Structure" (Wave 8), and the number of services of a system. All read the model only. What each one
 * means, its limits and the target of its findings are in the table, src/shared/rules.ts; the coupling figures are those of the
 * Metrics page (src/core/metrics.ts).
 *
 * What a rule could not judge is a reason in `notRun`, and only where it can change the answer: a model that is merely not filled in
 * yet gets none.
 */

import { decisionsUnlisted } from "../decisions.js";
import {
  DECISIONS_UNLISTED,
  decisionsUnread,
  inGroup,
  lineName,
  namingDecisions,
  notRun,
  resting,
  restingOnAll,
  withIndex,
  type Check,
  type Found,
  type NotRun,
  type ProducerResult,
  type RestsOn,
} from "../findings.js";
import { coupling } from "../metrics.js";
import { elementTags, firstRows, splitTech, storedRatings, type Index } from "../modelEdits.js";
import type { Relationship } from "../workspace.js";
import { ruleDef, type RuleId } from "../../shared/rules.js";
import { METRIC_LEVELS, type FindingEvidence, type MetricRow } from "../../shared/types.js";
import {
  boxOf,
  containerOf,
  isInside,
  isWholeSystem,
  limitOf,
  LISTED,
  listed,
  modelOrder,
  namesDatabase,
  namesOf,
  oneLine,
  plural,
  remembered,
  restingAround,
  SYMBOLS,
  symbolOf,
  technologyText,
  type RuleContext,
  wayRound,
} from "./context.js";

/** An element's name; its ID when a file edited by hand holds an empty one. */
const nameOf = (idx: Index, id: string): string => idx.elements.get(id)?.name.trim() || id;

const isPerson = (idx: Index, id: string): boolean => idx.kindOf(id) === "person";

/** The lines with both ends in the model that are not between an element and what it is inside of: such a line says nothing about who depends on whom. */
const linesOf = (idx: Index): Relationship[] =>
  [...idx.relationships.values()].filter(({ sourceId: a, destinationId: b }) => idx.elements.has(a) && idx.elements.has(b) && !isInside(idx, a, b) && !isInside(idx, b, a));

// ------------------------------------------------------------------ loops

type Edge = readonly [from: string, to: string];

interface Loop {
  /** What the finding is about. */
  target: string;
  /** The shortest way from the target back to it: each box once, the target first. */
  walk: string[];
  /** The boxes of the loop that are not on that way, in the order of the model. */
  others: string[];
  level: LoopLevel;
  /** The parts of the boxes, whose lines count for them. */
  parts: string[];
}

/**
 * Where a loop closes: with a component in it, between containers (and software systems without any), or between whole software systems.
 * It is the finding's key fact, so it ends up in people's files: a box can be the first of a loop of each level.
 */
type LoopLevel = "component" | "container" | "system";

const pairKey = (from: string, to: string): string => `${from}\u0000${to}`;

/** Each member of some loops with the number of its loop: a box is in one loop of a graph at most. */
const loopNumbers = (loops: readonly (readonly string[])[]): Map<string, number> => new Map(loops.flatMap((members, i) => members.map((id): [string, number] => [id, i])));

/** How many of the edges go from each box on the ways of the loops to the next one. */
function countSteps(edges: readonly Edge[], loops: readonly Loop[]): (from: string, to: string) => number {
  const count = new Map<string, number>();
  for (const { walk, target } of loops) walk.forEach((id, i) => count.set(pairKey(id, walk[i + 1] ?? target), 0));
  for (const [from, to] of edges) {
    const key = pairKey(from, to);
    const n = count.get(key);
    if (n !== undefined) count.set(key, n + 1);
  }
  return (from, to) => count.get(pairKey(from, to)) ?? 0;
}

/** Boxes of a loop a text names before it leaves some out. */
const WALK_SHOWN = 3;

const loopLine = oneLine((n) => plural(n, "loop of dependencies", "loops of dependencies"));

/** `ends`: the elements whose lines make the loop, where those lines count for what the elements are in. `made`: those lines, which its text counts. */
function loopFinding(idx: Index, { target, walk, others, level, parts }: Loop, steps: (from: string, to: string) => number, ends: readonly string[], made: readonly string[]): Found {
  const size = walk.length + others.length;
  const isLong = walk.length > WALK_SHOWN;
  const way = [...walk.slice(0, WALK_SHOWN).map((id) => nameOf(idx, id)), ...(isLong ? ["…"] : []), nameOf(idx, target)].join(" → ");
  const base: Pick<Found, "rule" | "target" | "facts" | "line"> = {
    rule: "structure/cycle",
    target: { type: "element", id: target },
    facts: [level],
    line: inGroup(loopLine, isLong || others.length ? `${way} (${size} boxes)` : way),
  };
  if (size === 1) {
    return {
      ...base,
      title: `"${nameOf(idx, target)}" has a line to itself`,
      detail: "Nothing depends on itself: take the line out, or draw it between the parts it is about.",
      evidence: [{ element: target, fact: "has a line to itself" }],
      restsOn: resting(made),
    };
  }
  let title = `The lines go round in a loop: ${way}`;
  if (others.length) title = `${size} boxes depend on each other in loops, for example ${way}`;
  else if (isLong) title = `${size} boxes depend on each other in a loop: ${way}`;
  const onWalk = walk.map((element, i): FindingEvidence => {
    const next = walk[i + 1];
    return { element, fact: `has ${plural(steps(element, next ?? target), "line")} to the ${next === undefined ? "first" : "next"} one` };
  });
  return {
    ...base,
    title,
    detail: `${others.length ? "The lines out of each of them lead to every other one" : "The lines out of each one lead back to it"}, so none can be changed, tested or released without the others. Break the loop at the line that only tells the other something: send an event there, or move what both need into a box of its own.${parts.length ? (level === "system" ? " A line of a part counts for its system here." : " A line of a component counts for its container here.") : ""}`,
    evidence: listed([...onWalk, ...others.map((element) => ({ element, fact: "in the loop too" }))]),
    involved: [...walk, ...others, ...ends],
    // Its text counts the lines, and says that the boxes have parts.
    restsOn: (hides) => hides.any(made) || (parts.length > 0 && restingOnAll(parts)(hides)),
  };
}

/**
 * Loops over the whole model, people left out, in three graphs: with the ends of each line as it is drawn, for the loops that have a
 * component in them; with every component lifted to its container, for the loops that have a container in them; and with everything
 * lifted to its software system. A box is in one loop of a graph at most, so the first box and the level name a loop. One that goes
 * through no more than a loop of a more detailed level already does is not told again.
 */
function cycles(idx: Index): ProducerResult {
  const rules = ["structure/cycle"] as const;
  const inOrder = modelOrder(idx);
  const lines = linesOf(idx).filter((r) => !isPerson(idx, r.sourceId) && !isPerson(idx, r.destinationId));
  /** The lines between what their ends stand for. A line to itself counts where it is drawn (`own`), not for what it is inside of. */
  const lift = (at: (id: string) => string | null, own: (id: string) => boolean): Edge[] =>
    lines.flatMap(({ sourceId: a, destinationId: b }): Edge[] => {
      if (a === b) return own(a) ? [[a, a]] : [];
      const [from, to] = [at(a), at(b)];
      return from === null || to === null || from === to ? [] : [[from, to]];
    });
  const isA = (kind: string) => (id: string) => idx.kindOf(id) === kind;
  const [isComponent, isContainer, isSystem] = [isA("component"), isA("container"), isA("softwareSystem")];
  const box = (id: string): string | null => boxOf(idx, id);
  const system = (id: string): string => idx.top(id);
  const levels = [
    { level: "component", edges: lines.map((r): Edge => [r.sourceId, r.destinationId]), has: isComponent, at: (id: string) => id },
    { level: "container", edges: lift(box, (id) => !isComponent(id)), has: isContainer, at: box },
    { level: "system", edges: lift(system, isSystem), has: isSystem, at: system },
  ] as const;

  const found: Found[] = [];
  /** The loops told so far, the more detailed levels first. */
  const told: string[][] = [];
  for (const { level, edges, has, at } of levels) {
    const graph = coupling(edges);
    const loops = graph.cycles.filter((c) => c.some(has));
    const numberOf = loopNumbers(loops);
    const again = new Set<number>();
    for (const members of told) {
      const through = new Map<number, number>();
      for (const id of new Set(members.map(at))) {
        const n = id === null ? undefined : numberOf.get(id);
        if (n !== undefined) through.set(n, (through.get(n) ?? 0) + 1);
      }
      // A box with a line to itself is a loop of one, whatever goes on between its parts.
      for (const [n, count] of through) if (count > 1 && count === loops[n]?.length) again.add(n);
    }
    const here = loops.filter((_, n) => !again.has(n)).map((members) => inOrder([...members]));
    const byFirst = new Map(here.map((members) => [members[0] ?? "", members]));
    const made = inOrder([...byFirst.keys()]).map((target): Loop => {
      const members = byFirst.get(target) ?? [];
      const walk = wayRound(graph.outOf, new Set(members), target);
      const onWalk = new Set(walk);
      return { target, walk, others: members.filter((id) => !onWalk.has(id)), level, parts: level === "component" ? [] : members.flatMap((id) => idx.childrenOf(id)) };
    });
    const steps = countSteps(edges, made);
    const loopOf = loopNumbers(here);
    const of = here.map(() => ({ ends: new Set<string>(), lines: [] as string[] }));
    for (const { id, sourceId, destinationId } of lines) {
      const [from, to] = [at(sourceId), at(destinationId)];
      const n = from === null ? undefined : loopOf.get(from);
      const loop = n !== undefined && to !== null && loopOf.get(to) === n ? of[n] : undefined;
      if (!loop || (from === to && sourceId !== destinationId)) continue;
      loop.lines.push(id);
      if (level !== "component" && from !== to) loop.ends.add(sourceId).add(destinationId);
    }
    for (const loop of made) {
      const { ends = [], lines: counted = [] } = of[loopOf.get(loop.target) ?? -1] ?? {};
      found.push(loopFinding(idx, loop, steps, [...ends], counted));
    }
    told.push(...here);
  }
  return { rules, found };
}

// ------------------------------------------------------------------ layers

interface Layer {
  /** Its place in the tag group, the top one first. */
  at: number;
  value: string;
  /** Whether it is the element's own, not the one of what it is inside of. */
  own: boolean;
}

const layerLine = oneLine((n) => `${plural(n, "line goes", "lines go")} from a lower layer up to a higher one`);

/** Lines against the order of the layers: the values of a tag group, the top layer first. */
function layers(ctx: RuleContext, idx: Index): ProducerResult {
  const rules = ["structure/layers"] as const;
  const { group: chosen } = ctx.state("structure/layers").params;
  if (typeof chosen !== "string" || !chosen) return notRun(rules, "No tag group is chosen for the layers, so no line was checked against them. Choose one on the Rules page.");
  const group = ctx.tagGroups.find((g) => g.name === chosen);
  if (!group) return notRun(rules, `The tag group of the layers, "${chosen}", is not one of this model, so no line was checked against them. Choose one on the Rules page.`);

  /** The place of each value; the first one of a name that is there twice. */
  const places = new Map(group.values.map((v, i): [string, number] => [v.name, i]).reverse());
  const known = new Map<string, Layer | null>();
  /** The layer of an element: its own value, else the one of what it is inside of. A value the group does not have is no layer. */
  const layerOf = (id: string): Layer | null => {
    const seen = known.get(id);
    if (seen !== undefined) return seen;
    const tags = elementTags(idx.el(id));
    const value = Object.hasOwn(tags, chosen) ? tags[chosen] : undefined;
    const parent = idx.parentOf(id);
    let layer: Layer | null = null;
    if (value) {
      const at = places.get(value);
      if (at !== undefined) layer = { at, value, own: true };
    } else if (parent !== null) {
      const above = layerOf(parent);
      layer = above && { ...above, own: false };
    }
    known.set(id, layer);
    return layer;
  };
  if (![...idx.elements.keys()].some((id) => layerOf(id))) return notRun(rules, `No box has a value of the tag group "${chosen}", so no line was checked against the layers.`);

  const layerFact = (layer: Layer): string => `Layer: ${layer.value}${layer.own ? "" : ", from what it is inside of"}`;
  const without = new Set<string>();
  /** The lines that were not checked for it. */
  const passed: string[] = [];
  const found: Found[] = [];
  for (const r of linesOf(idx)) {
    const [from, to] = [layerOf(r.sourceId), layerOf(r.destinationId)];
    if (!from || !to) {
      const missing = [r.sourceId, r.destinationId].filter((id) => !layerOf(id));
      // Nobody gives a person, or a system from outside, a layer: a line there is not judged, and that is no gap.
      if (missing.some((id) => isPerson(idx, id) || idx.isExternal(id))) continue;
      for (const id of missing) without.add(id);
      passed.push(r.id);
      continue;
    }
    if (from.at <= to.at) continue;
    found.push({
      rule: "structure/layers",
      target: { type: "relationship", id: r.id },
      facts: [],
      title: `The line "${lineName(idx, r)}" goes from "${from.value}" up to "${to.value}"`,
      detail: `In the tag group "${chosen}", "${to.value}" stands above "${from.value}", and a lower layer should not know a higher one. Turn the line around, or send an event.`,
      evidence: [
        { element: r.sourceId, fact: layerFact(from) },
        { element: r.destinationId, fact: layerFact(to) },
      ],
      line: inGroup(layerLine, lineName(idx, r)),
    });
  }
  if (!without.size) return { rules, found };
  const reason = `${plural(without.size, "box has", "boxes have")} no layer in the tag group "${chosen}", so lines there were not checked: ${namesOf(idx, [...without])}.`;
  return { rules, found, notRun: [{ rules, reason, restsOn: resting([...without, ...passed]) }] };
}

// ------------------------------------------------------------------ how many depend on a box, and on how many it depends

/** The rows of the Metrics page that `isMany` picks, on every level, in the order of the model. */
function rowsWhere(ctx: RuleContext, idx: Index, isMany: (row: MetricRow) => boolean): MetricRow[] {
  const { levels } = ctx.metrics();
  const many = new Map(METRIC_LEVELS.flatMap((l) => levels[l].rows.filter(isMany)).map((row) => [row.id, row]));
  return many.size ? [...idx.elements.keys()].flatMap((id) => many.get(id) ?? []) : [];
}

/** Where the lines to a box start, or those from it end, and which lines they are: one can be at a part of the box. */
interface FarEnds {
  ends: Set<string>;
  lines: string[];
}

/**
 * What the lines to each of these boxes start at, or what those from it end at, as the lines are drawn. A box is counted with whole
 * systems beside it, and a line can be at one container of such a system: the finding is about that container too.
 */
function farEnds(idx: Index, rows: readonly MetricRow[], way: "to" | "from"): (box: string) => FarEnds {
  const none = (): FarEnds => ({ ends: new Set(), lines: [] });
  const of = new Map(rows.map((row) => [row.id, none()]));
  if (of.size)
    for (const { id, sourceId, destinationId } of linesOf(idx)) {
      const [near, far] = way === "to" ? [destinationId, sourceId] : [sourceId, destinationId];
      for (const box of idx.ancestors(near)) {
        const at = of.get(box);
        if (!at || isInside(idx, far, box)) continue;
        at.ends.add(far);
        at.lines.push(id);
      }
    }
  return (box) => of.get(box) ?? none();
}

const dependsOnIt = (element: string): FindingEvidence => ({ element, fact: "depends on it" });
const itDependsOn = (element: string): FindingEvidence => ({ element, fact: "it depends on this one" });

function manyDependents(ctx: RuleContext, idx: Index): Found[] {
  const from = limitOf(ctx, "structure/many-dependents", "from");
  const group = oneLine((n) => `${plural(n, "box has", "boxes have")} ${from} or more others that depend on ${n === 1 ? "it" : "them"}`);
  const rows = rowsWhere(ctx, idx, (row) => row.ca >= from);
  const endsTo = farEnds(idx, rows, "to");
  return rows.map(({ id, ca }): Found => {
    const { dependents } = ctx.metrics().neighbours(id);
    return {
      rule: "structure/many-dependents",
      target: { type: "element", id },
      facts: [],
      title: `${ca} boxes depend on "${nameOf(idx, id)}"`,
      detail: `These have a line to it: ${namesOf(idx, dependents)}. A change here can break every one of them, so keep it stable and well tested, or split it by who needs what. This is its Ca on the Metrics page; the limit is ${from}.`,
      evidence: listed(dependents.map(dependsOnIt)),
      involved: [...dependents, ...endsTo(id).ends],
      restsOn: resting(endsTo(id).lines),
      line: inGroup(group, `${nameOf(idx, id)} (${ca})`),
    };
  });
}

function manyDependencies(ctx: RuleContext, idx: Index): Found[] {
  const from = limitOf(ctx, "structure/many-dependencies", "from");
  const group = oneLine((n) => `${plural(n, "box depends", "boxes depend")} on ${from} or more others`);
  const rows = rowsWhere(ctx, idx, (row) => row.ce >= from);
  const endsFrom = farEnds(idx, rows, "from");
  return rows.map(({ id, ce }): Found => {
    const { dependsOn } = ctx.metrics().neighbours(id);
    return {
      rule: "structure/many-dependencies",
      target: { type: "element", id },
      facts: [],
      title: `"${nameOf(idx, id)}" depends on ${ce} boxes`,
      detail: `It has a line to these: ${namesOf(idx, dependsOn)}. A change or an outage of any of them can reach it. See whether it does too much: split it, or let one box stand between. This is its Ce on the Metrics page; the limit is ${from}.`,
      evidence: listed(dependsOn.map(itDependsOn)),
      involved: [...dependsOn, ...endsFrom(id).ends],
      restsOn: resting(endsFrom(id).lines),
      line: inGroup(group, `${nameOf(idx, id)} (${ce})`),
    };
  });
}

function godComponents(ctx: RuleContext, idx: Index): Found[] {
  const dependents = limitOf(ctx, "structure/god-component", "dependents");
  const dependencies = limitOf(ctx, "structure/god-component", "dependencies");
  const group = oneLine((n) => `${plural(n, "box is", "boxes are")} in the middle of many others`);
  const rows = rowsWhere(ctx, idx, (row) => row.ca >= dependents && row.ce >= dependencies);
  const [endsTo, endsFrom] = [farEnds(idx, rows, "to"), farEnds(idx, rows, "from")];
  return rows.map(({ id, ca, ce }): Found => {
    const near = ctx.metrics().neighbours(id);
    /** Half of the rows for each side, and what the other side leaves over. */
    const rowsBeside = (other: number): number => Math.max(LISTED / 2, LISTED - other);
    return {
      rule: "structure/god-component",
      target: { type: "element", id },
      facts: [],
      title: `${ca} boxes depend on "${nameOf(idx, id)}", and it depends on ${ce}`,
      detail: `These have a line to it: ${namesOf(idx, near.dependents)}. It has a line to these: ${namesOf(idx, near.dependsOn)}. Many need it, so it is hard to change, and it needs many, so it has to change often. See whether it does several jobs, and give each one a box of its own. The limits are ${dependents} and ${dependencies}.`,
      evidence: [...listed(near.dependents.map(dependsOnIt), rowsBeside(ce)), ...listed(near.dependsOn.map(itDependsOn), rowsBeside(ca))],
      involved: [...near.dependents, ...near.dependsOn, ...endsTo(id).ends, ...endsFrom(id).ends],
      restsOn: resting([...endsTo(id).lines, ...endsFrom(id).lines]),
      line: inGroup(group, `${nameOf(idx, id)} (${ca} and ${ce})`),
    };
  });
}

// ------------------------------------------------------------------ front ends and databases

/** A word in the name of a technology that runs with the user. For a container without a symbol only: with one, the symbol counts. */
const RUNS_WITH_THE_USER: ReadonlySet<string> = new Set(["angular", "react", "vue", "svelte", "html", "ios", "android", "swiftui", "flutter", "xamarin", "blazor"]);

const frontEndLine = oneLine((n) => `${plural(n, "line goes", "lines go")} from a front end straight to a database`);

/** Lines from what runs with the user to a database, both known by their symbols. */
function frontendDatabase(idx: Index): ProducerResult {
  const rules = ["structure/frontend-database"] as const;
  const lines = linesOf(idx);
  const isFront = (symbol: string): boolean => symbol === "web" || symbol === "mobile";
  const symbols = new Map([...idx.elements.keys()].map((id) => [id, symbolOf(idx, id)]));
  /** An end of a line: the box it stands for, its container if it has one, its own symbol and the one of its container. */
  const endAt = (id: string) => {
    const container = containerOf(idx, id);
    return { id, box: boxOf(idx, id), container, own: symbols.get(id) ?? "", around: (container === id ? "" : symbols.get(container ?? "")) ?? "" };
  };
  const says = (end: { id: string; own: string }, symbol: string): FindingEvidence => {
    const label = SYMBOLS.get(symbol) ?? symbol;
    return { element: end.id, fact: end.own === symbol ? `symbol: ${label}` : `part of a container with the symbol ${label}` };
  };

  /** The containers a person has a line to, and those that have a line to something else: asked of one that names neither its symbol nor its technology. */
  const [used, calling] = [new Set<string>(), new Set<string>()];
  for (const { sourceId, destinationId } of lines) {
    const [from, to] = [containerOf(idx, sourceId), containerOf(idx, destinationId)];
    if (to !== null && isPerson(idx, sourceId)) used.add(to);
    if (from !== null && from !== to) calling.add(from);
  }
  /** Whether a container without a symbol can be a database: its technology names one, or it has none and calls nobody. */
  const maybeDatabase = remembered((container) => (splitTech(idx.el(container).technology).length ? namesDatabase(idx, container) : !calling.has(container)));
  /** Whether one can be a front end: its technology names one, or it has none and a person uses it. */
  const maybeFront = remembered((container) => {
    const technologies = splitTech(idx.el(container).technology);
    if (!technologies.length) return used.has(container);
    return technologies.flatMap((t) => t.toLowerCase().split(/[^a-z0-9]+/)).some((word) => RUNS_WITH_THE_USER.has(word));
  });
  /** Whether a whole system has a container that is a database, by its symbol or, without one, by its technology. */
  const hasDatabase = remembered((system) => isWholeSystem(idx, system) && idx.childrenOf(system).some((c) => symbols.get(c) === "database" || (!symbols.get(c) && namesDatabase(idx, c))));

  const found: Found[] = [];
  const unclear = new Set<string>();
  /** The whole systems with a database in them that a front end has a line to. */
  const atSystem = new Set<string>();
  /** The lines from a front end to those systems. */
  const intoSystems: string[] = [];
  for (const r of lines) {
    const [from, to] = [endAt(r.sourceId), endAt(r.destinationId)];
    if (from.box === null || from.box === to.box) continue; // what a front end keeps within itself is its own
    const front = [from.own, from.around].find(isFront);
    const arrives = to.own || to.around;
    if (front !== undefined && arrives === "database") {
      found.push({
        rule: "structure/frontend-database",
        target: { type: "relationship", id: r.id },
        facts: [],
        title: `The line "${lineName(idx, r)}" goes from a front end straight to a database`,
        detail: `What runs with the user cannot keep a password or a rule: anybody can read the first and skip the second. Put a service between, which checks who asks and what they may see. If the front end runs on a server, give ${from.own === front ? "it" : "its container"} the symbol ${SYMBOLS.get("service") ?? "service"}.`,
        evidence: [says(from, front), says(to, arrives)],
        line: inGroup(frontEndLine, lineName(idx, r)),
      });
    } else if (front !== undefined) {
      if (arrives) continue;
      if (to.container !== null && maybeDatabase(to.container)) {
        unclear.add(to.container);
      }
      if (hasDatabase(to.id)) {
        atSystem.add(to.id);
        intoSystems.push(r.id);
      }
    } else if (arrives === "database" && !from.own && !from.around && from.container !== null && maybeFront(from.container)) {
      unclear.add(from.container);
    }
  }
  const open: NotRun[] = [];
  if (unclear.size)
    open.push({
      rules,
      reason: `${plural(unclear.size, "container has", "containers have")} no symbol, so dP cannot tell whether a line there goes from a front end to a database: ${namesOf(idx, [...unclear])}.`,
      // Whether one can be a front end or a database is told by who has a line to it, and by whether it calls somebody.
      restsOn: restingAround(idx, unclear),
    });
  if (atSystem.size)
    open.push({
      rules,
      reason: `A front end has a line to ${plural(atSystem.size, "whole software system")} with a database inside, and the model does not say which container it goes to: ${namesOf(idx, [...atSystem])}. Draw the line at the container.`,
      // The database that a system is said to have inside is one of its containers.
      restsOn: resting([...intoSystems, ...[...atSystem].flatMap((id) => [id, ...idx.childrenOf(id)])]),
    });
  return { rules, found, notRun: open };
}

// ------------------------------------------------------------------ names

const isUpper = (c: string): boolean => c !== c.toLowerCase();
const isLower = (c: string): boolean => c !== c.toUpperCase();
const isDigit = (c: string): boolean => c >= "0" && c <= "9";

/** Whether a word starts at `at`: at the start of the name, after what is no letter and no digit, or at a capital as in "OrderManager" and "PDFProcessor". */
function startsWord(name: string, at: number): boolean {
  const before = name.charAt(at - 1);
  if (!isUpper(before) && !isLower(before) && !isDigit(before)) return true;
  return isUpper(name.charAt(at)) && (!isUpper(before) || isLower(name.charAt(at + 1)));
}

const trapLine = oneLine((n) => `${plural(n, "name ends", "names end")} in a word that says little`);

function entityTraps(ctx: RuleContext, idx: Index): ProducerResult {
  const rules = ["structure/entity-trap"] as const;
  const { words } = ctx.state("structure/entity-trap").params;
  /** The endings in lower case by their length: a name is compared once per length, however many words the list has. */
  const endings = new Map<number, Set<string>>();
  for (const word of Array.isArray(words) ? words.map((w) => w.trim()) : []) {
    if (word) endings.set(word.length, (endings.get(word.length) ?? new Set<string>()).add(word.toLowerCase()));
  }
  if (!endings.size) return notRun(rules, "This project's list of endings is empty, so there was nothing to look for.");
  const found = [...idx.elements].flatMap(([id, el]): Found[] => {
    if (containerOf(idx, id) === null) return [];
    const name = el.name.trim();
    let ending = "";
    for (const [length, set] of endings) {
      const at = name.length - length;
      if (length > ending.length && at >= 0 && set.has(name.slice(at).toLowerCase()) && startsWord(name, at)) ending = name.slice(at);
    }
    if (!ending) return [];
    return [
      {
        rule: "structure/entity-trap",
        target: { type: "element", id },
        facts: [],
        title: `The name "${name}" ends in "${ending}"`,
        detail: `"${ending}" does not say what it does, and such a box easily collects all that touches one kind of record. Name it by its job, for example "Accepts orders", and see whether it is one job. If a framework asks for the name, take the word off the list of this rule.`,
        evidence: [{ element: id, fact: `ends in "${ending}"` }],
        line: inGroup(trapLine, name),
      },
    ];
  });
  return { rules, found };
}

// ------------------------------------------------------------------ decisions

const undecidedLine = oneLine((n) => `${plural(n, "container has", "containers have")} no decision behind ${n === 1 ? "it" : "them"}`);

/**
 * Containers of your own that no decision is about. A decision counts while it is proposed or accepted: a rejected or deprecated one
 * is behind nothing, and one that was replaced counts through what took its place, by what that one says it is about.
 */
function withoutDecision(ctx: RuleContext, idx: Index): ProducerResult {
  const rules = ["structure/no-decision"] as const;
  const containers = [...idx.elements.keys()].filter((id) => idx.kindOf(id) === "container" && !idx.isExternal(id));
  if (!containers.length) return { rules, found: [] };
  if (ctx.decisionsDir !== undefined && decisionsUnlisted(ctx.decisionsDir)) return notRun(rules, DECISIONS_UNLISTED);
  if (!ctx.decisions.length) return notRun(rules, ctx.noDecisions ?? `${ruleDef("decisions").means.replace(/\.$/, "")}, so there is none to look for behind a container.`);
  const unread = ctx.decisions.filter((d) => d.error !== undefined).map((d) => d.file);
  if (unread.length === ctx.decisions.length) return notRun(rules, decisionsUnread(unread), namingDecisions(unread));

  const decided = new Set<string | null>();
  for (const d of ctx.decisions) {
    if (d.error !== undefined || (d.status !== "proposed" && d.status !== "accepted")) continue;
    for (const id of d.affects) {
      const r = idx.relationships.get(id);
      for (const about of r ? [r.sourceId, r.destinationId] : [id]) decided.add(containerOf(idx, about));
    }
  }
  /** With no decision at all the rule is silent, so what it finds says that there is one. */
  const restsOn: RestsOn = (hides) => ctx.decisions.every((d) => hides.decision(d.file));
  const found = containers
    .filter((id) => !decided.has(id))
    .map((id): Found => ({
      rule: "structure/no-decision",
      target: { type: "element", id },
      facts: [],
      title: `No decision is about "${nameOf(idx, id)}"`,
      detail:
        "Nor is one about a part of it, or about a line at one of them. Write down why it runs on its own and why with this technology, or name it in the decision that says so. Only proposed and accepted decisions count.",
      evidence: [{ element: id, fact: `technology: ${technologyText(splitTech(idx.el(id).technology)) || "not said"}` }],
      restsOn,
      line: inGroup(undecidedLine, nameOf(idx, id)),
    }));
  return { rules, found, ...(unread.length ? { notRun: [{ rules, reason: decisionsUnread(unread), restsOn: namingDecisions(unread) }] } : {}) };
}

// ------------------------------------------------------------------ services

function tooManyServices(ctx: RuleContext, idx: Index): ProducerResult {
  const rules = ["structure/too-many-services"] as const;
  const from = limitOf(ctx, "structure/too-many-services", "from");
  const found: Found[] = [];
  const unclear: string[] = [];
  for (const id of idx.elements.keys()) {
    if (idx.kindOf(id) !== "softwareSystem") continue;
    const symbols = idx.childrenOf(id).map((c) => ({ id: c, symbol: symbolOf(idx, c) }));
    const services = symbols.filter((c) => c.symbol === "service").map((c) => c.id);
    if (services.length < from) {
      if (services.length + symbols.filter((c) => !c.symbol).length >= from) unclear.push(id);
      continue;
    }
    const title = `"${nameOf(idx, id)}" has ${services.length} services`;
    found.push({
      rule: "structure/too-many-services",
      target: { type: "element", id },
      facts: [],
      title,
      detail: `They are ${namesOf(idx, services)}. Each one is deployed, watched and secured on its own, and that work grows with every service. See which ones always change together, and make one of them. A container counts by its symbol, ${SYMBOLS.get("service") ?? "service"}; the limit is ${from}.`,
      evidence: listed(services.map((element) => ({ element, fact: "a service" }))),
      involved: services,
      line: `${title}: ${namesOf(idx, services)}. The limit is ${from}.`,
    });
  }
  if (!unclear.length) return { rules, found };
  const [may, their] = unclear.length === 1 ? ["1 software system may have", "its"] : [`${unclear.length} software systems may have`, "their"];
  const reason = `${may} ${from} services or more, but too many of ${their} containers have no symbol to tell: ${namesOf(idx, unclear)}.`;
  return { rules, found, notRun: [{ rules, reason, restsOn: resting(unclear.flatMap((id) => [id, ...idx.childrenOf(id)])) }] };
}

// ------------------------------------------------------------------ driving characteristics

/** A part with `from` or more driving characteristics of its own. A person is not a part that is designed. */
function manyDriving(ctx: RuleContext, idx: Index): Found[] {
  const rule = "structure/many-driving";
  const from = limitOf(ctx, rule, "from");
  return [...idx.elements].flatMap(([id, el]): Found[] => {
    if (isPerson(idx, id)) return [];
    const driving = [...firstRows(storedRatings(el)).values()].flatMap((r) => (r.driving ? [r.name] : []));
    if (driving.length < from) return [];
    const names = driving.slice(0, LISTED).join(", ") + (driving.length > LISTED ? ` and ${driving.length - LISTED} more` : "");
    const title = `"${nameOf(idx, id)}" has ${driving.length} driving characteristics`;
    return [
      {
        rule,
        target: { type: "element", id },
        facts: [],
        title,
        detail: `They are ${names}. When everything is the most important, nothing is, and the usual advice is about seven at most. Keep those that would change the design, and take the mark off the others. The limit is ${from}.`,
        evidence: [{ element: id, fact: `driving: ${names}` }],
        line: `${title}: ${names}. The limit is ${from}.`,
      },
    ];
  });
}

// ------------------------------------------------------------------ the checks

/** The checks of the preset, in the order `dp check` prints them. */
export function structureChecks(ctx: RuleContext): Check[] {
  const check = (rule: RuleId, look: (idx: Index) => ProducerResult): Check => withIndex(ctx.index, [rule], look);
  const finds = (rule: RuleId, look: (idx: Index) => Found[]): Check => check(rule, (idx) => ({ rules: [rule], found: look(idx) }));
  return [
    check("structure/cycle", cycles),
    check("structure/layers", (idx) => layers(ctx, idx)),
    finds("structure/many-dependents", (idx) => manyDependents(ctx, idx)),
    finds("structure/many-dependencies", (idx) => manyDependencies(ctx, idx)),
    finds("structure/god-component", (idx) => godComponents(ctx, idx)),
    check("structure/frontend-database", frontendDatabase),
    check("structure/entity-trap", (idx) => entityTraps(ctx, idx)),
    check("structure/no-decision", (idx) => withoutDecision(ctx, idx)),
    check("structure/too-many-services", (idx) => tooManyServices(ctx, idx)),
    finds("structure/many-driving", (idx) => manyDriving(ctx, idx)),
  ];
}
