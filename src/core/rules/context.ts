/** What the rules of src/core/rules/ get to look at, and the words they share (MOD-20, Wave 8). Imports core and shared code, and the list of known services (src/import/knownServices.ts), which imports nothing but shared code. */

import { lineName, restingOnAll, type Hides, type LineGroup, type RestsOn, type StateOf } from "../findings.js";
import { measureModel, NO_METRICS, type MeasuredModel } from "../metrics.js";
import { ACCESS_KEY, accessOf, ARCH_KEY, ARCH_TYPES, CATALOG_KEY, DATA_KEY, getJson, getProps, splitTech, type Index } from "../modelEdits.js";
import type { Relationship, Workspace } from "../workspace.js";
import { storeType } from "../../import/knownServices.js";
import { accessCheck, accessWords, type AccessCheck, type AccessColumn, type AccessElement, type AccessEntry } from "../../shared/dataAccess.js";
import { kindOfLine } from "../../shared/lineKinds.js";
import type { RuleId } from "../../shared/rules.js";
import type { DataAsset, Decision, FindingEvidence, TagGroup } from "../../shared/types.js";

/** Something to look at, or why it is not looked at: a sentence for people, with no absolute path. */
export type OrProblem<T> = T | { problem: string };

/** The files of the code import (`architecture/import/`), which belong to the main model: for the rules about its form, scan, levels and review. */
export interface ReviewFiles {
  /** The project folder (the one that holds `architecture/`). */
  root: string;
  /** The model folder of main (`architecture/`), where the import reviews are kept. */
  modelDir: string;
  /** The IDs of the drafts there are. */
  draftIds: string[];
}

export interface RuleContext {
  /** The version of the model that is checked. */
  workspace: Workspace;
  /** Its index; null when two of its objects share an ID: a rule that needs one then says so. */
  index: Index | null;
  decisions: readonly Decision[];
  /** The folder on disk the decisions were read from (none for a git version), to know a folder dp cannot list from an empty one. */
  decisionsDir?: string;
  /** Why an empty list of decisions says nothing here (an export can leave them out). */
  noDecisions?: string;
  /** Why no box is expected to have a line here (a hub's shared catalog, `CATALOG_NO_LINES` in c4.ts). */
  noLinesExpected?: string;
  review: OrProblem<ReviewFiles>;
  /** The tag groups of the version, each with its values in order. */
  tagGroups: readonly TagGroup[];
  /** The coupling figures (metrics.ts) and who is behind them, worked out once, when the first rule asks. Needs `index`. */
  metrics: () => MeasuredModel;
  /** What the lines say about data, worked out once, when the first check asks; null when no line names any. Needs `index`. */
  access: () => AccessFacts | null;
  /** The same for a rule that looks at what holds data too: with no letters on any line it has the data that the elements list, and no entry. Needs `index`. */
  held: () => AccessFacts;
  /** Whether a rule is on, and its limits. */
  state: StateOf;
  /** For a person whose role has a "Cannot see" list, what that hides. Only for a rule that asks whether there is any at all; what a finding tells of is left out by `finish` (findings.ts). */
  hides?: Hides | null;
}

/** What the data access checks read (src/core/findingChecks.ts, data.ts), from one walk of the people. */
export interface AccessFacts extends AccessCheck {
  elements: readonly AccessElement[];
}

/**
 * The lines' data letters, as the Data access page has them, without the hub's catalog, which a check cannot see. Null when no line
 * names data: a large model without any stays fast. `reads`: also who can read sensitive data, which only the rule about it needs.
 * `always`: also when no line names data. `without`: as if what a reader may not see were not in the model.
 * Reads only the fields that say something about data, so another one that a hand edit broke stops nothing here.
 */
export function accessFacts(idx: Index, opts: { maxSteps?: number; reads?: boolean; always?: boolean; without?: Hides } = {}): AccessFacts | null {
  const { without } = opts;
  const seen = <T>(all: ReadonlyMap<string, T>): [string, T][] => (without ? [...all].filter(([id]) => !without.any([id])) : [...all]);
  const lines = seen(idx.relationships).map(([, r]) => ({
    id: r.id,
    sourceId: r.sourceId,
    destinationId: r.destinationId,
    dataAccess: r.properties?.[ACCESS_KEY] === undefined ? [] : accessOf(r),
  }));
  if (!opts.always && !lines.some((r) => r.dataAccess.length)) return null;
  const elements = seen(idx.elements).map(([id, el]): AccessElement => ({
    id,
    kind: idx.kindOf(id),
    name: el.name,
    parentId: idx.parentOf(id),
    external: idx.isExternal(id),
    catalogId: el.properties?.[CATALOG_KEY] ?? "",
    data: getJson<DataAsset>(el, DATA_KEY),
  }));
  return { ...accessCheck(elements, lines, null, opts), elements };
}

/**
 * How many people can delete (or read) each sensitive piece of data in the part of the model a reader may see, by the key of the data. A
 * check names the first few and counts the rest: its number tells nothing hidden when this one is the same. Worked out once for a reader,
 * when the first finding asks.
 */
export function peopleInSight(idx: Index, letter: "deletes" | "reads"): (hides: Hides) => ReadonlyMap<string, number> {
  let last: { hides: Hides; count: ReadonlyMap<string, number> } | null = null;
  return (hides) => {
    if (last?.hides !== hides) last = { hides, count: new Map(accessFacts(idx, { reads: letter === "reads", without: hides })?.[letter].map((d) => [d.columnKey, d.count])) };
    return last.count;
  };
}

const NO_DATA: AccessFacts = { ...accessCheck([], [], null), elements: [] };
const NOT_MEASURED: MeasuredModel = { ...NO_METRICS, neighbours: () => ({ dependents: [], dependsOn: [] }) };

/** What the rules get to look at, with the figures and the data access worked out when a rule first asks for them. */
export function ruleContext(given: Omit<RuleContext, "metrics" | "access" | "held">): RuleContext {
  const { index } = given;
  const access = once(() => (index ? accessFacts(index, { reads: given.state("data/sensitive-readers").on }) : null));
  return { ...given, metrics: once(() => (index ? measureModel(index) : NOT_MEASURED)), access, held: once(() => access() ?? (index && accessFacts(index, { always: true })) ?? NO_DATA) };
}

/** `make`, called at most once, when its result is first asked for. */
function once<T>(make: () => T): () => T {
  let made: { value: T } | null = null;
  return () => (made ??= { value: make() }).value;
}

/** Names a text shows before it counts the rest. */
const SHOWN = 3;

/** "1 line", "3 lines". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "A, B, C and 9 more". */
export const firstNames = (names: readonly string[]): string => `${names.slice(0, SHOWN).join(", ")}${names.length > SHOWN ? ` and ${names.length - SHOWN} more` : ""}`;

/** `firstNames` of elements and relationships, by their IDs. */
export function namesOf(idx: Index, ids: readonly string[]): string {
  const name = (id: string): string => {
    const r = idx.relationships.get(id);
    return idx.elements.get(id)?.name ?? (r ? lineName(idx, r) : id);
  };
  return firstNames([...ids.slice(0, SHOWN).map(name), ...ids.slice(SHOWN)]);
}

/**
 * `RestsOn` of a text about these boxes that says something of the lines there, or of what is inside: a line that is hidden, or a part, is
 * enough. For a text whose own lines are not at hand.
 */
export const restingAround =
  (idx: Index, ids: Iterable<string>): RestsOn =>
  (hides) => {
    const boxes = new Set(ids);
    if (hides.any(boxes)) return true;
    const isThere = (id: string): boolean => idx.elements.has(id) && idx.ancestors(id).some((a) => boxes.has(a));
    for (const id of idx.elements.keys()) if (hides.any([id]) && isThere(id)) return true;
    for (const r of idx.relationships.values()) if (hides.any([r.id]) && (isThere(r.sourceId) || isThere(r.destinationId))) return true;
    return false;
  };

/** `RestsOn` of a text that is there only because some line has data letters: with none that is seen, the rule would say something else. */
export const restingOnLetters = (facts: AccessFacts): RestsOn => restingOnAll(new Set(facts.entries.map((e) => e.relationshipId)));

/** One line of `dp check` for all findings of a rule, each given by its name: how many, the first ones, and where the rest are. */
export const oneLine = (says: (n: number) => string): LineGroup<string> => ({
  lines: (open) => [`${says(open.length)}: ${firstNames(open)}.${open.length > SHOWN ? " The Findings page and `dp check --json` list them all." : ""}`],
});

/** A limit of a rule that is a number: the team's, or dp's own. */
export function limitOf(ctx: Pick<RuleContext, "state">, rule: RuleId, param: string): number {
  const value = ctx.state(rule).params[param];
  if (typeof value !== "number") throw new Error(`The rule "${rule}" has no number "${param}" in the table.`);
  return value;
}

/** Rows of evidence one list of a finding shows before it counts the rest. */
export const LISTED = 20;

/** The first rows of a list, and how many more there are. */
export const listed = (rows: readonly FindingEvidence[], most = LISTED): FindingEvidence[] => (rows.length > most ? [...rows.slice(0, most), { fact: `and ${rows.length - most} more` }] : [...rows]);

/** The container an element is or is directly in; null for a person, a software system and what is not in the model. */
export function containerOf(idx: Index, id: string): string | null {
  const kind = idx.elements.has(id) ? idx.kindOf(id) : null;
  return kind === "container" ? id : kind === "component" ? idx.parentOf(id) : null;
}

/** The name of an element; its ID when it is not in the model. */
export const nameIn = (idx: Index, id: string): string => idx.elements.get(id)?.name ?? id;

/** Whether an element, or the container a component is in, is a copy of an entry of the hub's catalog: who else uses it is not in this model. */
export const isLinked = (idx: Index, id: string): boolean => [id, containerOf(idx, id) ?? id].some((x) => !!idx.elements.get(x)?.properties?.[CATALOG_KEY]);

/** Whether the first element is inside the second. */
export function isInside(idx: Index, id: string, outer: string): boolean {
  let at = idx.parentOf(id);
  while (at !== null && at !== outer) at = idx.parentOf(at);
  return at !== null;
}

// ------------------------------------------------------------------ boxes and data, for data.ts, runtime.ts and security.ts

/**
 * The box an end of a line stands for where containers are compared: the container it is or is in, or a software system that has no
 * containers. Null for a person, for a system with containers (which of them is meant is not said, and their own lines say it),
 * and for what is not in the model.
 */
export function boxOf(idx: Index, id: string): string | null {
  if (!idx.elements.has(id)) return null;
  return containerOf(idx, id) ?? (isWholeSystem(idx, id) || idx.kindOf(id) !== "softwareSystem" ? null : id);
}

/** Whether it is a software system whose containers the model has: a line to it does not say which of them it leads to. */
export const isWholeSystem = (idx: Index, id: string): boolean => idx.elements.has(id) && idx.kindOf(id) === "softwareSystem" && idx.childrenOf(id).length > 0;

/** "3 containers", "1 software system", or "4 containers and software systems" when there are both. */
export function countBoxes(idx: Index, boxes: readonly string[]): string {
  const systems = boxes.filter((id) => idx.kindOf(id) === "softwareSystem").length;
  if (!systems) return plural(boxes.length, "container");
  return systems === boxes.length ? plural(systems, "software system") : `${boxes.length} containers and software systems`;
}

/** The element with this symbol (`dp.archType`) that an end of a line is about: itself, or the container that a component is in. A system stands only for itself: what is inside it has symbols of its own. */
export function withSymbol(idx: Index, id: string, symbol: string): string | null {
  const has = (x: string | null): x is string => x !== null && idx.elements.get(x)?.properties?.[ARCH_KEY] === symbol;
  if (has(id)) return id;
  const container = containerOf(idx, id);
  return has(container) ? container : null;
}

/** The symbols that say what a box is, with their labels: not the plain box. */
export const SYMBOLS: ReadonlyMap<string, string> = new Map(ARCH_TYPES.filter(([id]) => id !== "box"));

/** The symbol of an element; "" for none, the plain box, and one dp does not know. */
export function symbolOf(idx: Index, id: string): string {
  const own: unknown = getProps(idx.el(id))[ARCH_KEY];
  return typeof own === "string" && SYMBOLS.has(own) ? own : "";
}

/** Whether the first technology of an element is the name of a queue or a message broker. */
export const namesQueue = (idx: Index, id: string): boolean => storeType(splitTech(idx.el(id).technology).slice(0, 1)) === "queue";

/** Whether the first technology of an element is the name of a database. */
export function namesDatabase(idx: Index, id: string): boolean {
  const [technology] = splitTech(idx.el(id).technology);
  if (technology === undefined) return false;
  return (storeType([technology]) ?? (kindOfLine("", [technology]) === "db-connection" ? "database" : "")) === "database";
}

/** Sorts IDs as the model has their elements, in place. */
export function modelOrder(idx: Index): (ids: string[]) => string[] {
  const place = new Map([...idx.elements.keys()].map((id, i) => [id, i]));
  return (ids) => ids.sort((a, b) => (place.get(a) ?? place.size) - (place.get(b) ?? place.size));
}

/** `key` of each item, with the items that have it, in the order they come; an item whose key is null is left out. */
export function groupBy<T>(items: Iterable<T>, key: (item: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

/** The data that the elements of the model hold, or that lines say they hold: by element in the model's order, each one's as it lists it. */
export function dataInOrder(idx: Index, facts: AccessFacts): AccessColumn[] {
  const of = groupBy(facts.columns, (c) => c.holderId);
  return [...idx.elements.keys()].flatMap((id) => of.get(id) ?? []);
}

/** The shortest way from `start` over nodes of `members` back to it, `start` first and not again at the end. */
export function wayRound(next: ReadonlyMap<string, ReadonlySet<string>>, members: ReadonlySet<string>, start: string): string[] {
  const cameFrom = new Map<string, string>();
  const queue = [start];
  for (const at of queue) {
    for (const to of next.get(at) ?? []) {
      if (to === start) {
        const way = [at];
        for (let back = cameFrom.get(at); back !== undefined; back = cameFrom.get(back)) way.push(back);
        return way.reverse();
      }
      if (!members.has(to) || cameFrom.has(to)) continue;
      cameFrom.set(to, at);
      queue.push(to);
    }
  }
  return [start]; // it leads to itself
}

/** The label of a line as evidence shows it; one that is no text, which only a file edited by hand holds, is not shown. */
export function labelOf(r: Pick<Relationship, "description">): string {
  const label = typeof r.description === "string" ? r.description.trim() : "";
  return label ? `"${label}"` : "with no label";
}

/** Characters of a technology that a text shows before it is cut: a real name is far shorter. */
const TECHNOLOGY_SHOWN = 120;

/** Technologies as a text shows them, "HTTPS, JSON": cut, because a file can hold any length and a finding is made for each piece of data. */
export function technologyText(technologies: readonly string[]): string {
  let out = "";
  for (const t of technologies) {
    out += (out && ", ") + t.slice(0, TECHNOLOGY_SHOWN + 1);
    if (out.length > TECHNOLOGY_SHOWN) return `${out.slice(0, TECHNOLOGY_SHOWN).replace(/[\uD800-\uDBFF]$/, "")}…`; // never half a character
  }
  return out;
}

/** `answer`, worked out once for each key. */
export function remembered<T>(answer: (key: string) => T): (key: string) => T {
  const known = new Map<string, T>();
  return (key) => {
    if (!known.has(key)) known.set(key, answer(key));
    return known.get(key) as T;
  };
}

/** An entry that changes the data: C, U or D, an old write included. */
export const isWrite = (e: Pick<AccessEntry, "ops">): boolean => /[CUD]/.test(e.ops);

/** What one box does with a piece of data over all its lines: the letters somebody chose, and whether there is an old write, whose letters nobody chose. */
export class Letters {
  private chosen = "";
  private old = false;

  add(e: Pick<AccessEntry, "ops" | "legacy">): void {
    if (!e.legacy) this.chosen += e.ops;
    else {
      this.old = true;
      if (e.ops.includes("R")) this.chosen += "R";
    }
  }

  /** "creates and updates it", "writes it (an old write: choose its letters)"; `what` in place of "it". */
  words(what = "it"): string {
    const says = this.chosen ? `${accessWords(this.chosen)} ${what}` : "";
    if (!this.old) return says;
    return `${says ? `${says}, and ` : ""}writes ${what} (an old write: choose its letters)`;
  }
}
