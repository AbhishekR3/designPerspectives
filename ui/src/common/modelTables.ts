/**
 * The pure rules of the page Model: its four tables as rows, what the search and the filters keep, and that a row stays where it is while
 * something in it is changed. Made from the state of the page alone, so it needs no request and works in a static export. No React.
 *
 * "No description", "No technology" and "No label" mean what the rules of C4 basics mean, and "No line" what `c4/unconnected` means: each
 * asks the function that the rule asks (src/shared/emptyFields.ts, `saysNothing`, src/shared/connected.ts).
 */

import { withoutLineIn } from "../../../src/shared/connected.js";
import { isEmpty, lineNeedsTechnology, needsCode, needsTechnology } from "../../../src/shared/emptyFields.js";
import { HIDDEN_NOT_CHECKED } from "../../../src/shared/hidingWords.js";
import { shownOwner } from "../../../src/shared/owner.js";
import { saysNothing } from "../../../src/shared/text.js";
import type { AppState, ChangeSet, ElementSummary, ObjectChange, Relationship } from "../../../src/shared/types.js";
import type { Sort } from "./tableSort.js";

// ---- the tabs and their addresses

export const MODEL_TABS = ["elements", "lines", "technologies", "flows"] as const;
export type ModelTab = (typeof MODEL_TABS)[number];

export const TAB_LABEL: Readonly<Record<ModelTab, string>> = { elements: "Elements", lines: "Lines", technologies: "Technologies", flows: "Flows" };
/** One row of the table, and several. */
export const ROW_WORD: Readonly<Record<ModelTab, readonly [one: string, many: string]>> = {
  elements: ["element", "elements"],
  lines: ["line", "lines"],
  technologies: ["technology", "technologies"],
  flows: ["flow", "flows"],
};

/** `p=model` shows the elements, `p=model/lines` the lines, and so on. */
export const modelPage = (tab: ModelTab): string => (tab === "elements" ? "model" : `model/${tab}`);
/** The tab an address names. One that dp does not know shows the elements. */
export const tabOfPage = (page: string): ModelTab => MODEL_TABS.find((t) => page === modelPage(t)) ?? "elements";

// ---- the rows

export interface ElementRow {
  id: string;
  element: ElementSummary;
  /** The name of what it is directly inside. */
  inside: string | null;
  owner: string;
  /** What the owner is taken over from; null when it is the element's own, or there is none. */
  ownerFrom: string | null;
  /** The lines that Dependencies shows for it: from it, or a part inside it, to something outside. */
  lines: number;
  /** The flows that pass it, or a part inside it. */
  flows: number;
}

export interface LineRow {
  id: string;
  line: Relationship;
  from: string;
  to: string;
  flows: number;
}

export interface TechnologyRow {
  /** The technology itself. */
  id: string;
  elements: number;
  lines: number;
}

export interface FlowRow {
  id: string;
  title: string;
  description: string;
  steps: number;
  /** How many elements its steps start or end at. */
  parts: number;
  /** Their names, for the search. */
  names: string[];
}

const add = (counts: Map<string, number>, id: string): void => void counts.set(id, (counts.get(id) ?? 0) + 1);

/** The rows of the elements, in the order of the model. Lines and flows are counted in one pass over each. */
export function elementRows({ elements, relationships, flows }: Pick<AppState, "elements" | "relationships" | "flows">): ElementRow[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const around = new Map<string, readonly string[]>();
  /** The element and everything it is inside. */
  const aroundOf = (id: string): readonly string[] => {
    let out = around.get(id);
    if (!out) {
      const found: string[] = [];
      for (let at: string | null = id; at !== null && byId.has(at) && !found.includes(at); at = byId.get(at)!.parentId) found.push(at);
      around.set(id, (out = found));
    }
    return out;
  };
  const lines = new Map<string, number>();
  for (const r of relationships) {
    const [from, to] = [aroundOf(r.sourceId), aroundOf(r.destinationId)];
    for (const id of from) if (!to.includes(id)) add(lines, id);
    for (const id of to) if (!from.includes(id)) add(lines, id);
  }
  const ends = new Map(relationships.map((r) => [r.id, r]));
  const passed = new Map<string, number>();
  for (const flow of flows) {
    const on = new Set<string>();
    for (const step of flow.steps) {
      const r = ends.get(step.relationshipId);
      if (r) for (const end of [r.sourceId, r.destinationId]) for (const id of aroundOf(end)) on.add(id);
    }
    for (const id of on) add(passed, id);
  }
  return elements.map((element) => {
    const { owner, from } = shownOwner(byId, element.id);
    const inside = element.parentId ? (byId.get(element.parentId)?.name ?? null) : null;
    return { id: element.id, element, inside, owner, ownerFrom: from?.name ?? null, lines: lines.get(element.id) ?? 0, flows: passed.get(element.id) ?? 0 };
  });
}

export function lineRows({ elements, relationships, flows }: Pick<AppState, "elements" | "relationships" | "flows">): LineRow[] {
  const names = new Map(elements.map((e) => [e.id, e.name]));
  const passed = new Map<string, number>();
  for (const flow of flows) for (const id of new Set(flow.steps.map((s) => s.relationshipId))) add(passed, id);
  return relationships.map((line) => ({
    id: line.id,
    line,
    from: names.get(line.sourceId) ?? line.sourceId,
    to: names.get(line.destinationId) ?? line.destinationId,
    flows: passed.get(line.id) ?? 0,
  }));
}

/** The technologies that an element or a line has, the most used first. */
export function technologyRows({ elements, relationships }: Pick<AppState, "elements" | "relationships">): TechnologyRow[] {
  const rows = new Map<string, TechnologyRow>();
  const count = (technologies: readonly string[], what: "elements" | "lines") => {
    for (const id of new Set(technologies)) {
      let row = rows.get(id);
      if (!row) rows.set(id, (row = { id, elements: 0, lines: 0 }));
      row[what]++;
    }
  };
  for (const e of elements) count(e.technologies, "elements");
  for (const r of relationships) count(r.technologies, "lines");
  return [...rows.values()].sort((a, b) => b.elements + b.lines - (a.elements + a.lines) || a.id.localeCompare(b.id));
}

/** Of two flows with one key only the first can be opened. */
export function flowRows({ elements, relationships, flows }: Pick<AppState, "elements" | "relationships" | "flows">): FlowRow[] {
  const names = new Map(elements.map((e) => [e.id, e.name]));
  const ends = new Map(relationships.map((r) => [r.id, r]));
  const rows = new Map<string, FlowRow>();
  for (const flow of flows) {
    if (rows.has(flow.key)) continue;
    const parts = new Set<string>();
    for (const step of flow.steps) {
      const r = ends.get(step.relationshipId);
      if (r) parts.add(r.sourceId).add(r.destinationId);
    }
    rows.set(flow.key, { id: flow.key, title: flow.title, description: flow.description, steps: flow.steps.length, parts: parts.size, names: [...parts].map((id) => names.get(id) ?? id) });
  }
  return [...rows.values()];
}

// ---- the filters

export type FilterId = "label" | "description" | "technology" | "code" | "line" | "flow" | "changed";

export interface TableFilter {
  id: FilterId;
  label: string;
  /** Which rows it keeps, in a sentence. */
  title: string;
  ids: ReadonlySet<string>;
}

/** The filters that a table has, and one sentence for those that dp cannot answer here. */
export interface Filters {
  filters: TableFilter[];
  note: string | null;
}

type FilterState = Pick<AppState, "elements" | "relationships" | "flows" | "noLinesExpected" | "partial" | "compare">;

function filterOf<Row extends { id: string }>(id: FilterId, label: string, title: string, rows: readonly Row[], keeps: (row: Row) => boolean): TableFilter {
  return { id, label, title, ids: new Set(rows.flatMap((r) => (keeps(r) ? [r.id] : []))) };
}

/** What was added or changed since the version compared with. What was removed has no row. Null when nothing is compared. */
function changed(state: FilterState, changes: readonly ObjectChange[] | undefined): TableFilter | null {
  if (!state.compare || !changes) return null;
  const { against, title } = state.compare;
  const what = against === "base" ? "Changed in this draft" : `Changed, compared with ${title.replace(/^Main model/, "the main model")}`;
  return { id: "changed", label: what, title: "Added or changed", ids: new Set(changes.flatMap((c) => (c.change === "removed" ? [] : [c.id]))) };
}

/**
 * A person whose role has a "Cannot see" list gets neither "No line" nor "In no flow": dp would say it of a box that has a hidden one. In a
 * model with no flow at all every part is in none, which is nothing to look for.
 */
const flowsKnown = (state: FilterState): boolean => !state.partial && state.flows.length > 0;

export function elementFilters(state: FilterState, rows: readonly ElementRow[], changes: ChangeSet | null): Filters {
  const alone = withoutLineIn(state);
  const since = changed(state, changes?.elements);
  return {
    filters: [
      filterOf("description", "No description", "Elements with no description", rows, (r) => isEmpty(r.element.description)),
      filterOf("technology", "No technology", "Containers and components with no technology", rows, (r) => needsTechnology(r.element.kind) && isEmpty(r.element.technology)),
      filterOf("code", "No code path", "Containers and components of your own that are not mapped to code", rows, ({ element: e }) => needsCode(e.kind, e.external) && !e.codePaths.length),
      ...("ids" in alone ? [{ id: "line" as const, label: "No line", title: "Elements with no line to anything outside them", ids: new Set(alone.ids) }] : []),
      ...(flowsKnown(state) ? [filterOf("flow", "In no flow", "Elements that no flow passes, nor a part inside them", rows, (r) => !r.flows)] : []),
      ...(since ? [since] : []),
    ],
    note: "reason" in alone ? alone.reason : null,
  };
}

export function lineFilters(state: FilterState, rows: readonly LineRow[], changes: ChangeSet | null): Filters {
  const byId = new Map(state.elements.map((e) => [e.id, e]));
  const since = changed(state, changes?.relationships);
  return {
    filters: [
      filterOf("label", "No label", 'Lines with no label, or only "Uses"', rows, (r) => saysNothing(r.line.description)),
      filterOf("technology", "No technology", "Lines from one container to another with no technology", rows, (r) => isEmpty(r.line.technology) && lineNeedsTechnology(r.line, (id) => byId.get(id))),
      ...(flowsKnown(state) ? [filterOf("flow", "In no flow", "Lines that no flow uses", rows, (r) => !r.flows)] : []),
      ...(since ? [since] : []),
    ],
    note: state.partial ? HIDDEN_NOT_CHECKED : null,
  };
}

// ---- how a table is looked at, and which rows it shows

/** What a person set in one table: kept for each tab, so that another tab and back changes nothing. */
export interface View {
  query: string;
  sort: Sort<string>;
  on: readonly FilterId[];
  /** Only what has this technology. */
  technology: string | null;
  /** "Show all" was pressed. */
  all: boolean;
}
export const FRESH_VIEW: View = { query: "", sort: null, on: [], technology: null, all: false };
export type Views = Readonly<Record<ModelTab, View>>;
export const FRESH_VIEWS: Views = { elements: FRESH_VIEW, lines: FRESH_VIEW, technologies: FRESH_VIEW, flows: FRESH_VIEW };

/** Whether one of the texts of a row holds what is searched for. */
export function found(query: string, texts: readonly (string | null)[]): boolean {
  const q = query.trim().toLowerCase();
  return !q || texts.some((t) => t?.toLowerCase().includes(q));
}

/** The place of a row. Its key stays when the part gets another ID, so that the row on screen, and the focus in it, stays too. */
interface Slot {
  key: string;
  id: string;
}

/** Which rows stand where. It is worked out when the table is sorted, searched or filtered (`of`), and never by a save. */
export interface Order {
  of: string;
  slots: readonly Slot[];
  /** Every part there was at the last look, shown or not. */
  known: ReadonlySet<string>;
  /** Worked out while a save was on its way: a press that leaves a field saves it and sorts in one go. Worked out once more when the save is in. */
  early: boolean;
}

export const orderOf = (of: string, shown: readonly { id: string }[], all: readonly { id: string }[], early = false): Order => ({
  of,
  slots: shown.map(({ id }) => ({ key: id, id })),
  known: new Set(all.map((r) => r.id)),
  early,
});

/**
 * The same order after a change of the model. One part gone and one new in the same change is the same part: the first name of a new box
 * makes its ID readable. The place of a part that is gone is kept for an undo.
 */
export function followed(order: Order, rows: readonly { id: string }[]): Order {
  const now = new Set(rows.map((r) => r.id));
  const fresh = rows.filter((r) => !order.known.has(r.id));
  const gone = [...order.known].filter((id) => !now.has(id));
  if (!fresh.length && !gone.length) return order;
  const same = fresh.length === 1 && gone.length === 1 ? order.slots.find((s) => s.id === gone[0]) : undefined;
  const id = fresh[0]?.id;
  // A part that went before can have had this ID: its place goes, so that no part has two.
  const slots = same ? order.slots.flatMap((s) => (s === same ? [{ ...s, id: id! }] : s.id === id ? [] : [s])) : order.slots;
  return { ...order, slots, known: now };
}

/** The rows as they stand on screen. One that the filter would not keep any more stays; one that is new, or that it keeps now, is at the end. */
export function placed<Row extends { id: string }>(order: Order, rows: readonly Row[], keeps: (row: Row) => boolean): { key: string; row: Row }[] {
  const at = new Map(rows.map((r) => [r.id, r]));
  const held = new Set(order.slots.map((s) => s.id));
  // A part that got another ID keeps its key, so a new part with its old ID needs one of its own.
  const keys = new Set(order.slots.map((s) => s.key));
  const keyOf = (id: string): string => {
    let key = id;
    while (keys.has(key)) key += "+";
    keys.add(key);
    return key;
  };
  return [
    ...order.slots.flatMap(({ key, id }) => {
      const row = at.get(id);
      return row ? [{ key, row }] : [];
    }),
    ...rows.filter((r) => !held.has(r.id) && keeps(r)).map((row) => ({ key: keyOf(row.id), row })),
  ];
}

// ---- an empty table

const HOW: Readonly<Record<ModelTab, string>> = {
  elements: "Add a person or a software system on the landscape.",
  lines: "Draw a line from one box to another on a diagram.",
  technologies: "Write what a container or a line is built with under Technology.",
  flows: "Choose New flow under Flows, above a diagram.",
};

/** Why a table has no row at all, and what to do next. `partial`: others may see some. */
export const emptyTable = (tab: ModelTab, partial: boolean): { title: string; next: string } => ({
  title: `No ${ROW_WORD[tab][1]} ${partial ? "that you can see" : "in this model"}`,
  next: HOW[tab],
});
