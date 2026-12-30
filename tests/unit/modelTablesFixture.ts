/** What the page Model is made from, for its tests: the state of a model as the server sends it, small states by hand, models at random from a seed, and a second, simple way to count lines and flows. */

import { listFlows } from "../../src/core/flows.js";
import { buildIndex, CODE_KEY, elementSummary, OWNER_KEY, relationshipSummary, STAGES_KEY } from "../../src/core/modelEdits.js";
import { toWorkspace, type Workspace } from "../../src/core/workspace.js";
import type { AppState, ElementSummary, Flow, Relationship } from "../../src/shared/types.js";

export type PageState = Pick<AppState, "elements" | "relationships" | "flows" | "partial" | "noLinesExpected" | "compare">;

/** The parts of `GET /api/state` that the tables and their filters read, made by the functions that the server makes them with. */
export function pageState(ws: Workspace, more: Partial<PageState> = {}): PageState {
  const idx = buildIndex(ws);
  return {
    elements: [...idx.elements.keys()].map((id) => elementSummary(idx, id)),
    relationships: [...idx.relationships.values()].map(relationshipSummary),
    flows: listFlows(ws),
    compare: null,
    ...more,
  };
}

// ------------------------------------------------------------------ states by hand

/** An element with only what a test says of it. */
export const part = (id: string, parentId: string | null = null, more: Partial<ElementSummary> = {}): ElementSummary =>
  ({
    id,
    parentId,
    name: id.toUpperCase(),
    kind: parentId ? "container" : "softwareSystem",
    description: "Does a thing.",
    technology: "",
    technologies: [],
    owner: "",
    codePaths: [],
    external: false,
    ...more,
  }) as ElementSummary;

export const line = (sourceId: string, destinationId: string, more: Partial<Relationship> = {}): Relationship =>
  ({ id: `${sourceId}--${destinationId}`, sourceId, destinationId, description: "Asks", technology: "", technologies: [], stages: [], ...more }) as Relationship;

export const flow = (key: string, ...over: string[]): Flow =>
  ({ key, title: key.toUpperCase(), description: "", scope: null, warnings: [], steps: over.map((relationshipId) => ({ relationshipId })) }) as unknown as Flow;

// ------------------------------------------------------------------ the second calculation

/** The ID of an element and of all it is inside, by going up through the state. */
export function chainOf(state: PageState, id: string): string[] {
  const out: string[] = [];
  for (let at = state.elements.find((e) => e.id === id); at && !out.includes(at.id); at = state.elements.find((e) => e.id === at!.parentId)) out.push(at.id);
  return out;
}

/** How many lines have exactly one end in the element, itself or a part inside it: the slow way, one element after the other. */
export function linesOf(state: PageState, id: string): number {
  const within = (end: string): boolean => chainOf(state, end).includes(id);
  return state.relationships.filter((r) => within(r.sourceId) !== within(r.destinationId)).length;
}

/** How many flows have a step that starts or ends in the element. */
export function flowsOf(state: PageState, id: string): number {
  const ends = (relationshipId: string): string[] => state.relationships.filter((r) => r.id === relationshipId).flatMap((r) => [r.sourceId, r.destinationId]);
  return state.flows.filter((f) => f.steps.some((s) => ends(s.relationshipId).some((end) => chainOf(state, end).includes(id)))).length;
}

// ------------------------------------------------------------------ models at random

/** Random numbers from a seed, the same on every computer (mulberry32). */
export function dice(seed: number): (n: number) => number {
  let a = seed;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

const TEXTS = [undefined, "", " ", "\n\t", "\u00a0", "TBD", "Does a thing", "0"];
const TECHNOLOGIES = [undefined, "", "  ", "TBD", "Go", "Go, SQL", " SQL ,Go, Go"];
const LABELS = [undefined, "", "  ", "Uses", " uses ", "Uses 2", "\tUSES 7 ", "Uses it", "Uses two", "Asks", "Reads"];
const OWNERS = [undefined, undefined, "", "  ", "Team A", " Team B "];
/** IDs that a plain object has something under already. */
const ODD_IDS = ["constructor", "__proto__", "toString", "10"];
/** Stages that are no list: which boxes do a step is not known then. */
const BROKEN_STAGES = '{"elementId":"e1"}';

type Json = Record<string, unknown>;

/**
 * Up to 3 people and 4 systems with containers and components, some of others, some mapped to code; up to 20 lines, some to nowhere, some
 * inside one box or to the box itself, some with steps that a box does; up to 4 flows, some with one key and some over lines that are gone.
 */
export function randomModel(seed: number): Workspace {
  const roll = dice(seed);
  const one = <T>(list: readonly T[]): T => list[roll(list.length)]!;
  const some = (max: number, make: () => Json): Json[] => Array.from({ length: roll(max + 1) }, make);
  const odd = roll(3) === 0 ? [...ODD_IDS] : [];
  const all: Json[] = [];
  const box = (more: Json = {}): Json => {
    const id = (roll(3) === 0 && odd.splice(roll(odd.length), 1)[0]) || `e${all.length + 1}`;
    const owner = one(OWNERS);
    const properties = { ...(owner === undefined ? {} : { [OWNER_KEY]: owner }), ...(roll(3) ? {} : { [CODE_KEY]: JSON.stringify(roll(3) ? ["src/a"] : []) }) };
    const made = { id, name: `<${id}>`, description: one(TEXTS), technology: one(TECHNOLOGIES), relationships: [] as Json[], properties, ...more };
    all.push(made);
    return made;
  };
  const people = some(3, () => box());
  const softwareSystems = some(4, () => {
    const system = box(roll(3) ? {} : { location: "External" });
    system.containers = some(4, () => {
      const container = box();
      container.components = some(3, () => box());
      return container;
    });
    return system;
  });
  const lines: string[] = [];
  const stage = (): Json => ({ id: "st", name: "Step", ...(roll(4) ? { elementId: roll(6) ? one(all).id : "gone" } : {}) });
  for (let i = all.length ? roll(21) : 0; i > 0; i--) {
    const stages = roll(5) ? {} : { properties: { [STAGES_KEY]: roll(20) ? JSON.stringify(some(2, stage)) : BROKEN_STAGES } };
    (one(all).relationships as Json[]).push({ id: `l${i}`, destinationId: roll(8) ? one(all).id : "nowhere", description: one(LABELS), technology: one(TECHNOLOGIES), ...stages });
    lines.push(`l${i}`);
  }
  for (const e of all) for (const l of e.relationships as Json[]) l.sourceId = e.id;
  const step = (): Json => ({ id: roll(8) && lines.length ? one(lines) : "gone", order: String(roll(6)) });
  const dynamicViews = some(4, () => ({ key: `flow-${roll(6)}`, title: "Flow", elements: [], relationships: some(5, step) }));
  return toWorkspace({ name: "Random", model: { people, softwareSystems }, views: { dynamicViews } });
}

/** The first `n` random models, each with the state that the page gets of it. */
export const randomStates = (n: number): { seed: number; ws: Workspace; state: PageState }[] =>
  Array.from({ length: n }, (_, i) => {
    const ws = randomModel(i + 1);
    return { seed: i + 1, ws, state: pageState(ws) };
  });
