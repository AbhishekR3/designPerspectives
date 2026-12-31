/**
 * A version of the model as a role with a rule sees it (Wave 19, SEC-04): the same version without the hidden parts, live, read-only. Every
 * reader that takes a `ModelSource` can take one, and then cannot show what is not in it.
 *
 * Built from the units of the real version (modelUnits.ts). Each unit is visible, hidden (left out) or cleaned: visible, without the
 * fields, or the parts of a field, that name something hidden. `CLEANED` classifies every `dp.*` key, sidecar part and decision field, and a
 * test fails when one is missing there. A reference to a hidden thing reads like a reference to one that never existed.
 *
 * Left out whole, whatever they name: what dp shows nobody and cannot read (views that are not dp's own, deployment nodes, view settings,
 * fields of the workspace and the sidecar that dp does not know), and decisions that cannot be read. dp hides objects, not words: a text that
 * a person typed about something visible stays as it is.
 *
 * The model is put together again as after an edit (`modelOf`), so its diagrams, flows and layouts fit what is left.
 */

import { findingId, isAbout, onContract, ruleOf } from "./ackData.js";
import { emptySidecar, type Sidecar } from "./designPerspectivesFile.js";
import { boxOn, diagramsOfLine, inScope, parseKey } from "./diagrams.js";
import { STEP_DATA_PROPERTY } from "./flows.js";
import { modelOf } from "./merge.js";
import { ATTACHMENTS_KEY, attachmentsOf, buildIndex, CODE_FROM_KEY, CODE_KEY, CODE_TO_KEY, KEY_CODE_KEY, STAGES_KEY, storedCodePaths, TAG_PREFIX } from "./modelEdits.js";
import { flatten, PROJECT_HOLDER, sameUnit, type Unit, type Units } from "./modelUnits.js";
import { besideVersions, isSynced, nextRevision, type ModelParts, type ModelSource } from "./project.js";
import { STICKIES_KEY } from "./stickyData.js";
import { CONTRACT_KEY, CONTRACT_SEEN_KEY, isContractKind, markKey } from "./contractData.js";
import { inlineJson, isObj, type Obj } from "./util.js";
import { errors } from "./validate.js";
import { closesPath, hiddenBeside, hidesDiagram, hidesKey, hidesObject, type HiddenSet, type HideRule } from "./visibility.js";
import { emptyWorkspace, type RelationshipView, type Workspace } from "./workspace.js";
import { CANNOT_FILTER } from "../shared/hidingWords.js";
import type { Decision, ObjectTarget, PartialView } from "../shared/types.js";

/** A version as a role sees it. Every property is live: it follows the real version, and main, whatever was written meanwhile. */
export interface VisibleModel extends ModelSource {
  readonly real: ModelSource;
  readonly hidden: HiddenSet;
  /** Where the page puts its marks. */
  readonly marks: Omit<PartialView, "role">;
  /** The units of the version as shown, and the keys among them that were cleaned (visibleEdit.ts). */
  readonly units: Units;
  readonly cleaned: ReadonlySet<string>;
}

export const isVisibleModel = (src: ModelSource): src is VisibleModel => "real" in src;

/** The version behind the one a person sees: itself for a person with no rule. For what must be true of the whole model, with the hidden set beside it. */
export const realOf = (src: ModelSource): ModelSource => (isVisibleModel(src) ? src.real : src);

/**
 * What one role sees of the versions of one project. Keep one per project and rule (`sightOf`): it remembers what it built, by the
 * revision of the version and of main.
 */
export interface Sight {
  readonly rule: HideRule;
  /** The version as the role sees it. `with`: other versions whose hidden things are hidden here too (the compared version, a draft's base); main always counts. */
  see(version: ModelSource, ...withThese: (ModelSource | null | undefined)[]): VisibleModel;
  /** What is hidden in a model that is no `ModelSource` (a commit in the history, a merged draft before it is written). */
  hiddenIn(model: { workspace: Workspace; decisions: readonly Decision[] }, ...withThese: (ModelSource | null | undefined)[]): HiddenSet;
  /** The same model without the hidden parts, for a one-off comparison (nothing is kept). */
  filter(
    model: { workspace: Workspace; sidecar: Sidecar; decisions: Decision[] },
    ...withThese: (ModelSource | null | undefined)[]
  ): { workspace: Workspace; sidecar: Sidecar; decisions: Decision[]; hidden: HiddenSet };
}

// ------------------------------------------------------------------ what may name something hidden

/** What is hidden in the version that is cleaned, with what cleaning asks again and again. */
interface Cut {
  hidden: HiddenSet;
  closed: (path: string) => boolean;
  /** Numbers of decisions that are hidden, and that no shown decision has. */
  numbers: ReadonlySet<string>;
  /** Whether an element or a line, by its ID, names files or folders and all of them are closed. */
  codeClosed: (id: string) => boolean;
  /** Whether an acknowledgement says something about a hidden thing. */
  ack: (u: UnitOf<"ack">) => boolean;
}

type UnitOf<T extends Unit["t"]> = Extract<Unit, { t: T }>;

/** One key, field or kind of unit: what of the model or the code it may name, and what is done with it. */
export interface Part<V> {
  /** In words; "nothing" for words, numbers and choices, which stay as they are. */
  names: string;
  /** The value without what is hidden: the value itself when nothing is, undefined when it goes whole. Left out: it always stays. */
  clean?: (value: V, cut: Cut) => V | undefined;
}

const NOTHING: { readonly names: string } = { names: "nothing" };
const gone = (): undefined => undefined;

/** Whether a value dp does not know the meaning of holds the ID or the key of something hidden, at any depth. Text is only words: the whole text must be the ID. */
function namesHidden(v: unknown, cut: Cut): boolean {
  if (typeof v === "string" || typeof v === "number") return hidesKey(cut.hidden, String(v));
  if (Array.isArray(v)) return v.some((x) => namesHidden(x, cut));
  return isObj(v) && Object.entries(v).some(([k, x]) => hidesKey(cut.hidden, k) || namesHidden(x, cut));
}

const read = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
};

/** A JSON list in a property, each entry cleaned by `each` (undefined: it goes). A value that is no list names nobody knows what, and goes. */
const listOf =
  (each: (entry: unknown, cut: Cut) => unknown): Part<string>["clean"] =>
  (value, cut) => {
    const list = read(value);
    if (!Array.isArray(list)) return undefined;
    let changed = false;
    const left = list.flatMap((x) => {
      const y = each(x, cut);
      changed ||= y !== x;
      return y === undefined ? [] : [y];
    });
    return !changed ? value : left.length ? inlineJson(left) : undefined;
  };

/**
 * Whether something of a contract, or of a mark, names what is hidden outside the fields dp reads (`known`), which hold text. Those are
 * words, a file and a place in it: an element can be called "data" too, and says nothing there.
 */
const namesBeside = (v: Obj, known: ReadonlySet<string>, cut: Cut): boolean =>
  Object.entries(v).some(([k, x]) => !(known.has(k) && typeof x === "string") && (hidesKey(cut.hidden, k) || namesHidden(x, cut)));
const CONTRACT_FIELDS: ReadonlySet<string> = new Set(["kind", "file", "pointer", "direction"]);
const OF_NEWER_KIND: ReadonlySet<string> = new Set(["kind", "file"]);
/** `line` is the relationship whose sample it is, which `HiddenSet.marks` looks at; `fields` holds the names of fields of a file. */
const MARK_FIELDS: ReadonlySet<string> = new Set([...CONTRACT_FIELDS, "line", "hash", "by", "date"]);

const openPath: Part<string>["clean"] = (path, cut) => (cut.closed(path) ? undefined : path);

/** A key that a newer dp wrote: it stays unless it holds the ID of something hidden. */
const UNKNOWN_KEY: Part<string> = { names: "anything", clean: (value, cut) => (namesHidden(value, cut) || namesHidden(read(value), cut) ? undefined : value) };

/** The part of a decision's front matter that dp does not know: each word of it may be an ID. */
const mentions = (text: string, cut: Cut): boolean => text.split(/[\s,;[\]"']+/).some((word) => word !== "" && (hidesKey(cut.hidden, word) || cut.numbers.has(word)));

const withoutNumbers: Part<string[]>["clean"] = (numbers, cut) => (numbers.some((n) => cut.numbers.has(n)) ? numbers.filter((n) => !cut.numbers.has(n)) : numbers);

/**
 * Every place where one part of the model can name another, and what is done there. A key, a field or a kind of unit that is not in it does
 * not compile, or fails a test (tests/unit/visible-model.test.ts): decide here what it may name before anybody with a rule can read it.
 */
export const CLEANED: {
  /** `dp.*` properties (DP_PROPERTY_KEYS). Properties without "dp." are words of the person's own. */
  readonly property: Readonly<Record<string, Part<string>>>;
  readonly decision: { readonly [K in keyof Required<Decision>]: Part<NonNullable<Decision[K]>> };
  /** The parts of designperspectives.json; any other is left out. `tagGroups`, `lenses`, `styles`, `layouts` and usually `rules` are units of their own. */
  readonly sidecar: Readonly<Record<string, Part<unknown>>>;
  /** The fields of the workspace itself; any other is left out. */
  readonly workspace: Readonly<Record<string, Part<unknown>>>;
  readonly unit: { readonly [T in Unit["t"]]: Part<UnitOf<T>> };
} = {
  property: {
    "dp.acks": { names: "findings, through their IDs. Stored as dP writes them they are units (`ack`); any other value is not read", clean: gone },
    "dp.archType": NOTHING,
    [ATTACHMENTS_KEY]: NOTHING,
    "dp.catalog": { names: "an entry of the hub's catalog, which is another project" },
    "dp.characteristics": NOTHING,
    [CODE_FROM_KEY]: { names: "a file", clean: openPath },
    [KEY_CODE_KEY]: { names: "files", clean: listOf((x, cut) => (isObj(x) && typeof x.path === "string" && !cut.closed(x.path) && !namesHidden(x, cut) ? x : undefined)) },
    [CODE_KEY]: { names: "files and folders", clean: listOf((x, cut) => (typeof x === "string" && !cut.closed(x) ? x : undefined)) },
    [CODE_TO_KEY]: { names: "a file", clean: openPath },
    "dp.condition": NOTHING,
    [CONTRACT_KEY]: {
      names: "files",
      clean: listOf((x, cut) => (isObj(x) && !(typeof x.file === "string" && cut.closed(x.file)) && !namesBeside(x, isContractKind(x.kind) ? CONTRACT_FIELDS : OF_NEWER_KIND, cut) ? x : undefined)),
    },
    [CONTRACT_SEEN_KEY]: { names: "files, and lines. Stored as dP writes them they are units (`seen`); any other value is not read", clean: gone },
    "dp.cost": NOTHING,
    "dp.data": NOTHING,
    "dp.data.access": { names: "data of an end of the line, which is as visible as the line" },
    "dp.details": NOTHING,
    "dp.endpoints": NOTHING,
    "dp.example": NOTHING,
    "dp.flow": NOTHING,
    "dp.format": NOTHING,
    "dp.kind": NOTHING,
    "dp.level": NOTHING,
    "dp.links": NOTHING,
    "dp.notes": NOTHING,
    "dp.otel.service": NOTHING,
    "dp.owner": NOTHING,
    "dp.run.url": NOTHING,
    "dp.sensitive": NOTHING,
    [STAGES_KEY]: {
      names: "an element per stage: the stage stays, its link goes",
      clean: listOf((x, cut) => {
        if (!isObj(x)) return undefined;
        const { elementId, ...stage } = x;
        if (namesHidden(stage, cut)) return undefined;
        return typeof elementId === "string" && cut.hidden.ids.has(elementId) ? stage : x;
      }),
    },
    [STEP_DATA_PROPERTY]: { names: "the steps of its flow, by their numbers: it follows the steps (`withoutSteps`)" },
    [STICKIES_KEY]: { names: "what each note is stuck to. Stored as dP writes them they are units (`stk`); any other value is not read", clean: gone },
    "dp.tag.*": NOTHING,
    "dp.tradeoffs": NOTHING,
    "dp.ui.url": NOTHING,
    "dp.usage": NOTHING,
    "dp.variant": NOTHING,
    "dp.variantOf": { names: "a group of flows, by a name that people gave it" },
  },
  decision: {
    id: NOTHING,
    file: NOTHING,
    title: NOTHING,
    status: NOTHING,
    kind: NOTHING,
    date: NOTHING,
    deciders: NOTHING,
    affects: { names: "elements and relationships: with a hidden one among them the decision is hidden (`HiddenSet.decisions`)" },
    supersedes: { names: "decisions, by number", clean: withoutNumbers },
    supersededBy: { names: "decisions, by number", clean: withoutNumbers },
    tags: NOTHING,
    reviewBy: NOTHING,
    decideBy: NOTHING,
    expires: NOTHING,
    appliesTo: NOTHING,
    context: NOTHING,
    decision: NOTHING,
    alternatives: NOTHING,
    consequences: NOTHING,
    triggers: NOTHING,
    extra: NOTHING,
    extraMeta: { names: "anything", clean: (pairs, cut) => (pairs.some(([, v]) => mentions(v, cut)) ? pairs.filter(([, v]) => !mentions(v, cut)) : pairs) },
    links: {
      names: "files, in links to the code",
      clean: (links, cut) => (links.some((l) => l.kind === "code" && cut.closed(l.target)) ? links.filter((l) => l.kind !== "code" || !cut.closed(l.target)) : links),
    },
    attachments: NOTHING,
    compliance: NOTHING,
    assumptions: { names: "items of the checklist, by an ID that says nothing; who may read an item, the checklist decides" },
    impacts: NOTHING,
    impactsRaw: NOTHING,
    proposedBy: NOTHING,
    metaNotes: NOTHING,
    error: { names: "anything: a decision that cannot be read is hidden" },
    raw: { names: "anything: a decision that cannot be read is hidden" },
    assumptionsWrong: { names: "items of the checklist, by an ID that says nothing" },
  },
  sidecar: {
    version: NOTHING,
    tagGroups: NOTHING,
    characteristics: NOTHING,
    cost: NOTHING,
    lenses: NOTHING,
    styles: { names: "elements and lines (`style`)" },
    layouts: { names: "diagrams, elements and lines (`lay`, `laymeta`)" },
    rules: NOTHING,
    pinned: { names: "diagrams. The keys in it are units (`pin`); anything else that somebody typed there may name anything", clean: gone },
  },
  workspace: {
    id: NOTHING,
    name: NOTHING,
    description: NOTHING,
    properties: { names: "as the properties of an element", clean: (v, cut) => (isObj(v) ? cleanProperties(v, cut) : undefined) },
  },
  unit: {
    ws: { names: "anything, in a field dP does not know", clean: (u, cut) => cleanValue(CLEANED.workspace, u, cut) },
    model: { names: "anything: deployment nodes and other parts dP does not show", clean: gone },
    el: { names: "itself, and what its fields name", clean: (u, cut) => (cut.hidden.elements.has(String(u.v.id)) ? undefined : cleanObject(u, ELEMENT_FIELDS, cut)) },
    rel: { names: "itself, its ends, and what its fields name", clean: (u, cut) => (cut.hidden.relationships.has(String(u.v.id)) ? undefined : cleanObject(u, LINE_FIELDS, cut)) },
    view: { names: "what the diagram is about, and the lines of a flow's steps", clean: cleanView },
    vel: { names: "an element", clean: (u, cut) => (cut.hidden.elements.has(String(u.v.id)) ? undefined : u) },
    vrel: { names: "a line", clean: (u, cut) => (cut.hidden.relationships.has(String(u.v.id)) ? undefined : u) },
    // Before the views are put in step: a note whose object is not shown would come free there, with its text.
    stk: { names: "what the note is stuck to", clean: (u, cut) => (cut.hidden.notes.has(u.v.id) ? undefined : u) },
    ack: { names: "a finding, through its ID", clean: (u, cut) => (cut.ack(u) ? undefined : u) },
    seen: {
      names: "a file, and through its contract the line that has it",
      clean: (u, cut) => {
        const { fields: _fields, ...rest } = u.v;
        return cut.hidden.marks.has(markKey(u.rel, u.v)) || namesBeside(rest, MARK_FIELDS, cut) ? undefined : u;
      },
    },
    views: { names: "anything: views and settings of views that are not dP's own", clean: gone },
    sc: { names: "anything, in a part dP does not know", clean: (u, cut) => cleanValue(CLEANED.sidecar, u, cut) },
    preset: NOTHING,
    rule: NOTHING,
    tg: NOTHING,
    lens: NOTHING,
    style: { names: "an element or a line", clean: (u, cut) => (hidesObject(cut.hidden, u.target) ? undefined : u) },
    lay: { names: "a diagram, and an element or a line on it", clean: (u, cut) => (hidesDiagram(cut.hidden, u.diagram) || hidesObject(cut.hidden, u.id) ? undefined : u) },
    laymeta: { names: "a diagram", clean: (u, cut) => (hidesDiagram(cut.hidden, u.diagram) ? undefined : u) },
    pin: { names: "a diagram", clean: (u, cut) => (hidesPin(u.diagram, cut) ? undefined : u) },
    dec: { names: "what it is about, and what its fields name", clean: (u, cut) => (cut.hidden.decisions.has(u.v.file) ? undefined : cleanDecision(u, cut)) },
    role: { names: "tags, in the list of what it cannot see: roles are no part of a version", clean: gone },
  },
};

/** The fields dp knows, which name nothing but what the unit is about. A field dp does not know stays unless it holds the ID of something hidden. */
const ELEMENT_FIELDS: ReadonlySet<string> = new Set(["id", "name", "description", "tags", "url", "location", "technology"]);
const LINE_FIELDS: ReadonlySet<string> = new Set(["id", "sourceId", "destinationId", "description", "technology", "tags", "url"]);
/** `relationships` are the steps of a flow (`cleanView`). */
const VIEW_FIELDS: ReadonlySet<string> = new Set(["key", "order", "title", "description", "relationships"]);

/** Whether a pinned diagram is hidden. One of the code of something visible is as well when all of that code is closed: the pin would tell that there is some. */
function hidesPin(diagram: string, cut: Cut): boolean {
  const r = parseKey(diagram);
  return hidesDiagram(cut.hidden, diagram) || (r?.level === "code" && r.scope !== null && cut.codeClosed(r.scope));
}

function cleanUnit(u: Unit, cut: Cut): Unit | undefined {
  const part = CLEANED.unit[u.t] as Part<Unit>;
  return part.clean ? part.clean(u, cut) : u;
}

function cleanProperties(props: Obj, cut: Cut): Obj {
  const left = Object.entries(props).flatMap(([k, v]): [string, unknown][] => {
    if (!k.startsWith("dp.")) return [[k, v]];
    const part = CLEANED.property[k.startsWith(TAG_PREFIX) ? `${TAG_PREFIX}*` : k] ?? UNKNOWN_KEY;
    if (!part.clean) return [[k, v]];
    const next = typeof v === "string" ? part.clean(v, cut) : undefined;
    return next === undefined ? [] : [[k, next]];
  });
  const same = left.length === Object.keys(props).length && left.every(([k, v]) => v === props[k]);
  return same ? props : Object.fromEntries(left);
}

/** The fields of an object: the known ones as they are, the properties by their keys, any other when it names nothing hidden. */
function cleanFields(v: Obj, known: ReadonlySet<string>, cut: Cut): Obj {
  let out = v;
  const change = (k: string, value: unknown): void => {
    if (out === v) out = { ...v };
    if (value === undefined) delete out[k];
    else out[k] = value;
  };
  for (const [k, x] of Object.entries(v)) {
    if (known.has(k)) continue;
    if (k === "properties" && isObj(x)) {
      const props = cleanProperties(x, cut);
      if (props !== x) change(k, Object.keys(props).length ? props : undefined);
    } else if (hidesKey(cut.hidden, k) || namesHidden(x, cut)) change(k, undefined);
  }
  return out;
}

function cleanObject<U extends UnitOf<"el" | "rel">>(u: U, known: ReadonlySet<string>, cut: Cut): U {
  const v = cleanFields(u.v, known, cut);
  return v === u.v ? u : { ...u, v };
}

/** A field of the workspace or a part of the sidecar, by the table it is in: one that is not there goes. */
function cleanValue<U extends UnitOf<"ws" | "sc">>(parts: Readonly<Record<string, Part<unknown>>>, u: U, cut: Cut): U | undefined {
  const part = Object.hasOwn(parts, u.k) ? parts[u.k] : undefined;
  if (!part) return undefined;
  const v = part.clean ? part.clean(u.v, cut) : u.v;
  return v === u.v ? u : v === undefined || (isObj(v) && !Object.keys(v).length) ? undefined : { ...u, v };
}

function cleanDecision(u: UnitOf<"dec">, cut: Cut): UnitOf<"dec"> {
  let v = u.v;
  for (const key of Object.keys(CLEANED.decision) as (keyof Decision)[]) {
    const part = CLEANED.decision[key] as Part<unknown>;
    if (!part.clean || u.v[key] === undefined) continue;
    const next = part.clean(u.v[key], cut);
    if (next !== u.v[key]) v = { ...v, [key]: next };
  }
  return v === u.v ? u : { ...u, v };
}

/** A view of dp's own diagrams goes with what the diagram is about. A flow stays while it has a step left. */
function cleanView(u: UnitOf<"view">, cut: Cut): UnitOf<"view"> | undefined {
  const key = String(u.v.key);
  if (u.mode === "whole" || (u.mode === "diagram" ? hidesDiagram(cut.hidden, key) : cut.hidden.flows.has(key))) return undefined;
  let v = cleanFields(u.v, VIEW_FIELDS, cut);
  if (u.mode === "flow") {
    const steps = u.v.relationships as RelationshipView[];
    const left = steps.filter((s) => !cut.hidden.relationships.has(s.id));
    if (left.length < steps.length) v = withoutSteps(v, left);
  }
  return v === u.v ? u : { ...u, v };
}

/** The place of a step, as flows.ts sorts them: numbers first, then other texts. */
function byOrder(a: RelationshipView, b: RelationshipView): number {
  const at = (s: RelationshipView): [number, string] => {
    const text = String(s.order ?? "").trim();
    return text !== "" && !Number.isFinite(Number(text)) ? [Infinity, text] : [Number(text), ""];
  };
  const [[x, s], [y, t]] = [at(a), at(b)];
  return x !== y ? x - y : s < t ? -1 : s > t ? 1 : 0;
}

/**
 * A flow with the steps that are left, numbered from 1 without a gap, and the samples of those steps alone under their new numbers.
 * `syncFlow` does this for dp's own flows only; a flow of another tool would show where a step is missing.
 */
function withoutSteps(v: Obj, left: readonly RelationshipView[]): Obj {
  const props = { ...(isObj(v.properties) ? v.properties : {}) };
  const stored = read(String(props[STEP_DATA_PROPERTY] ?? "{}"));
  const [steps, data]: [RelationshipView[], Obj] = [[], {}];
  for (const s of [...left].sort(byOrder)) {
    const n = String(steps.length + 1);
    if (isObj(stored) && s.order && Object.hasOwn(stored, s.order)) data[n] = stored[s.order];
    steps.push({ ...s, order: n });
  }
  delete props[STEP_DATA_PROPERTY];
  if (Object.keys(data).length) props[STEP_DATA_PROPERTY] = inlineJson(data);
  const { properties: _was, ...rest } = v;
  return { ...rest, ...(Object.keys(props).length ? { properties: props } : {}), relationships: steps };
}

/** The half of a finding's ID that stands for its key facts. */
const factsHalf = (finding: string): string => finding.slice(finding.lastIndexOf("-") + 1);
const halfOf = (facts: readonly string[]): string => factsHalf(findingId("-", { type: "project" }, facts));

/**
 * Whether an acknowledgement is about something hidden. Its holder says what the finding is about; what else it names is only in the
 * ID, as a hash of its key facts, so those of the hidden parts are made and compared. A finding about a decision is about the project:
 * its acknowledgement stays when it fits a decision that is shown, since one that fits none may be of a hidden or an earlier one. A finding
 * about a contract rests on lines that need not be shown, and its ID does not say which: a person with a rule is told of no acknowledgement
 * of one (`finish` in findings.ts does the same).
 */
function ackTest(units: Units, hidden: HiddenSet, closed: (path: string) => boolean): Cut["ack"] {
  const once = <T>(make: () => T): (() => T) => {
    let made: { value: T } | undefined;
    return () => (made ??= { value: make() }).value;
  };
  const decisions = once(() => [...units.values()].flatMap((u) => (u.t === "dec" ? [u.v] : [])));
  const shownDecisions = once(() => {
    const slug = (d: Decision): string => d.file.replace(/^\d+-/, "");
    const named = new Map<string, number>();
    for (const d of decisions()) named.set(slug(d), (named.get(slug(d)) ?? 0) + 1);
    const out = new Set<string>();
    for (const d of decisions()) {
      if (hidden.decisions.has(d.file)) continue;
      const key = named.get(slug(d)) === 1 ? slug(d) : d.file;
      for (const x of [...d.affects, ...d.links.filter((l) => l.kind !== "code" || !closed(l.target)).map((l) => l.target), ...d.impacts, ...d.assumptions]) out.add(halfOf([key, x]));
    }
    return out;
  });
  const hiddenFiles = once(() => {
    const out = new Set<string>();
    for (const u of units.values()) {
      const held =
        u.t === "dec" ? (hidden.decisions.has(u.v.file) ? (u.v.attachments ?? []) : []) : (u.t === "el" || u.t === "rel") && hidden.ids.has(String(u.v.id)) ? attachmentsOf(u.v as Holder) : [];
      for (const a of held) if ("hash" in a) out.add(halfOf([a.hash]));
    }
    return out;
  });
  const hiddenLines = once(() => new Set([...hidden.relationships].map((id) => halfOf([id]))));
  const hiddenPaths = once(() => new Set(hidden.code.hidden.map((p) => halfOf([p]))));
  /** The files and folders that the holder names and that are closed. */
  const closedOf = (holder: Unit | undefined): Set<string> => {
    const v = holder?.t === "el" || holder?.t === "rel" ? (holder.v as Holder) : undefined;
    const out = new Set<string>();
    for (const p of storedCodePaths(v)) if (closed(p)) out.add(halfOf([p]));
    const pinned = read(v?.properties?.[KEY_CODE_KEY] ?? "[]");
    for (const x of Array.isArray(pinned) ? pinned : []) if (isObj(x) && typeof x.path === "string" && closed(x.path)) out.add(halfOf([x.path, typeof x.name === "string" ? x.name : ""]));
    return out;
  };
  return (u) => {
    const { finding } = u.v;
    if (onContract(finding)) return true;
    const facts = factsHalf(finding);
    const id = u.holder.slice(u.holder.indexOf(":") + 1);
    if (u.holder === PROJECT_HOLDER) {
      if (!isAbout(finding, { type: "project" })) return true;
      return ruleOf(finding).startsWith("decision/") ? !shownDecisions().has(facts) : hiddenFiles().has(facts);
    }
    const [type, isHidden]: [Exclude<ObjectTarget["type"], "project">, boolean] = u.holder.startsWith("view:")
      ? ["diagram", hidesDiagram(hidden, id)]
      : [u.holder.startsWith("el:") ? "element" : "relationship", hidden.ids.has(id)];
    // One that stands on another object than its finding is about (typed into the file) silences nothing, and may name anything.
    if (isHidden || !isAbout(finding, { type, id })) return true;
    return type === "diagram" ? hiddenLines().has(facts) : hiddenPaths().has(facts) || closedOf(units.get(u.holder)).has(facts);
  };
}
type Holder = { properties?: Record<string, string> | null };

/** What cleaning the units of a version needs to know. */
function cutOf(units: Units, hidden: HiddenSet): Cut {
  const closed = closesPath(hidden);
  const number = (file: string): string => /^\d+/.exec(file)?.[0] ?? "";
  const numbers = new Set([...hidden.decisions].map(number).filter(Boolean));
  for (const u of units.values()) if (u.t === "dec" && !hidden.decisions.has(u.v.file)) numbers.delete(u.v.id);
  const codeClosed = (id: string): boolean => {
    const u = units.get(`el:${id}`) ?? units.get(`rel:${id}`);
    const paths = u?.t === "el" || u?.t === "rel" ? storedCodePaths(u.v as Holder) : [];
    return paths.length > 0 && paths.every(closed);
  };
  return { hidden, closed, numbers, codeClosed, ack: ackTest(units, hidden, closed) };
}

/** The units of a version that a person sees, those that name something hidden without it. Nothing is put in step yet: see `modelOf`. */
export function visibleUnits(units: Units, hidden: HiddenSet): Units {
  const out: Units = new Map();
  if (hidden.everything) return out;
  const cut = cutOf(units, hidden);
  for (const [key, u] of units) {
    const left = cleanUnit(u, cut);
    if (left) out.set(key, left);
  }
  return out;
}

// ------------------------------------------------------------------ the units of a real version

const flat = besideVersions<{ of: ModelParts; units: Units }>();
const inStep = besideVersions<{ of: ModelParts; units: Units }>();

function kept(cache: typeof flat, of: ModelParts, make: () => Units): Units {
  const had = cache.get(of.workspace);
  if (had && had.of.sidecar === of.sidecar && had.of.decisions === of.decisions) return had.units;
  const units = make();
  cache.set(of.workspace, { of: { workspace: of.workspace, sidecar: of.sidecar, decisions: of.decisions }, units });
  return units;
}

/** The units of a version as its files have it. A version is never changed in place (an edit makes a new one), so they are made once. */
export const unitsAsStored = (model: ModelParts): Units => kept(flat, model, () => flatten(model.workspace, model.sidecar, model.decisions));

/** The units of a version with its views and flows in step with its elements, as an edit that changes nothing would leave them. Most versions are so already. */
export const unitsInStep = (model: ModelParts): Units =>
  isSynced(model.workspace)
    ? unitsAsStored(model)
    : kept(inStep, model, () => {
        const m = modelOf(unitsAsStored(model));
        return flatten(m.workspace, m.sidecar, m.decisions);
      });

/** Whether two units are the same. */
export const alike = sameUnit;

// ------------------------------------------------------------------ the version without the hidden parts

/** A version without what is hidden in it, and what was worked out of it since. */
interface Shown extends ModelParts {
  readonly units: Units;
  readonly hidden: HiddenSet;
  loadErrors?: string[];
  marks?: Omit<PartialView, "role">;
  cleaned?: ReadonlySet<string>;
}

/** How many of them are kept for one version: one for each set of hidden things that was asked for lately. */
const SHOWN_KEPT = 8;

const shownOf = besideVersions<{ of: ModelParts; by: Map<string, Shown> }>();

/**
 * `model` without what `hidden` hides. Made once for all that hide the same in it: beside each open draft main is another view, and nearly
 * always the same model.
 */
function without(model: ModelParts, hidden: HiddenSet): Shown {
  const { workspace, sidecar, decisions } = model;
  let had = shownOf.get(workspace);
  if (had?.of.sidecar !== sidecar || had.of.decisions !== decisions) shownOf.set(workspace, (had = { of: { workspace, sidecar, decisions }, by: new Map() }));
  const { by } = had;
  let shown = by.get(hidden.key);
  if (!shown) {
    const m: ModelParts = hidden.everything ? { workspace: emptyWorkspace(), sidecar: emptySidecar(), decisions: [] } : modelOf(visibleUnits(unitsAsStored(model), hidden));
    shown = { ...m, units: flatten(m.workspace, m.sidecar, m.decisions), hidden };
  }
  by.delete(hidden.key);
  by.set(hidden.key, shown);
  if (by.size > SHOWN_KEPT) by.delete(by.keys().next().value!);
  return shown;
}

/**
 * Where the marks go. An element is marked when a line of its own is hidden, and so is each element around it that stood for it on a
 * diagram where that line was drawn. A flow is marked when it lost a step.
 */
function marksOf(real: ModelParts, shown: Shown): Omit<PartialView, "role"> {
  const { hidden } = shown;
  if (hidden.everything) return { elements: [], flows: [] };
  const idx = buildIndex(real.workspace);
  const elements = new Set<string>();
  const seen = (id: string): boolean => idx.elements.has(id) && !hidden.elements.has(id);
  for (const id of hidden.relationships) {
    const r = idx.relationships.get(id);
    if (!r) continue;
    const ends = [r.sourceId, r.destinationId];
    if (!ends.some(seen)) continue;
    for (const end of ends) if (seen(end)) elements.add(end);
    if (!ends.every((end) => idx.elements.has(end))) continue;
    for (const d of diagramsOfLine(idx, r.sourceId, r.destinationId)) {
      const [a, b] = [boxOn(idx, d, r.sourceId), boxOn(idx, d, r.destinationId)];
      if (a === null || b === null || a === b || (!inScope(idx, d, a) && !inScope(idx, d, b))) continue;
      if (seen(r.sourceId)) elements.add(a);
      if (seen(r.destinationId)) elements.add(b);
    }
  }
  const left = new Set(shown.workspace.views.dynamicViews.map((v) => v.key));
  const flows = real.workspace.views.dynamicViews.filter((v) => left.has(v.key) && v.relationships.some((s) => hidden.relationships.has(s.id))).map((v) => v.key);
  return { elements: [...elements].sort(), flows: flows.sort() };
}

type Sources = readonly (ModelSource | null | undefined)[];

/** One version as one role sees it. What it holds is built when it is first asked for, and again after the version, a version beside it, or what main hides changed. */
class Seen implements VisibleModel {
  private at = "";
  private rev = "";
  private built: { shown?: Shown; hidden?: HiddenSet } = {};

  constructor(
    private readonly sight: RoleSight,
    readonly real: ModelSource,
    /** Main, and the versions whose hidden things count here too. */
    private readonly beside: readonly ModelSource[],
  ) {}

  /** Main counts by what it hides, not by its revision: else each edit of main would build every open draft again. */
  private stamp(): string {
    const { main } = this.sight;
    return [this.real.revision, this.real === main ? "" : this.sight.setOf(main).key, ...this.beside.map((s) => s.revision)].join("|");
  }

  /** What was built of the versions as they are now: nothing yet after a change. */
  private now(): Seen["built"] {
    const at = this.stamp();
    if (at !== this.at) {
      this.at = at;
      this.rev = nextRevision();
      this.built = {};
    }
    return this.built;
  }

  private get shown(): Shown {
    const built = this.now();
    return (built.shown ??= without(this.real, this.hidden));
  }

  get hidden(): HiddenSet {
    const built = this.now();
    return (built.hidden ??= this.sight.hiddenIn(this.real, ...this.beside));
  }

  get revision(): string {
    this.now();
    return this.rev;
  }

  get workspace(): Workspace {
    return this.shown.workspace;
  }

  get sidecar(): Sidecar {
    return this.shown.sidecar;
  }

  get decisions(): Decision[] {
    return this.shown.decisions;
  }

  get units(): Units {
    return this.shown.units;
  }

  /** Worked out on what is shown, so no text names a hidden thing. */
  get loadErrors(): string[] {
    const { shown } = this;
    return (shown.loadErrors ??= shown.hidden.everything ? [CANNOT_FILTER] : errors(shown.workspace, shown.sidecar, shown.decisions));
  }

  get marks(): Omit<PartialView, "role"> {
    const { shown } = this;
    return (shown.marks ??= marksOf(this.real, shown));
  }

  get cleaned(): ReadonlySet<string> {
    const { shown } = this;
    return (shown.cleaned ??= shown.hidden.everything ? new Set(shown.units.keys()) : cleanedIn(shown.units, unitsInStep(this.real)));
  }

  get readOnly(): boolean {
    return this.real.readOnly;
  }

  /** The files of the version, of main and of the versions beside it, since what is hidden here follows them all. */
  reloadIfChanged(): boolean {
    let changed = false;
    for (const s of new Set([this.real, this.sight.main, ...this.beside])) changed = s.reloadIfChanged() || changed;
    return changed;
  }

  /** See `asSeen`. */
  after(model: ModelParts): { units: Units; keep: () => void } {
    const isMain = this.real === this.sight.main;
    const others = this.beside.map((s) => this.sight.setOf(s));
    const shown = without(model, hiddenBeside(model, this.sight.rule, isMain ? null : this.sight.setOf(this.sight.main), others));
    return {
      units: shown.units,
      keep: () => {
        // What the versions beside main hide follows main, so with one of them the next look works it out again.
        if (this.real.workspace !== model.workspace || (isMain && this.beside.length)) return;
        this.now();
        this.built = { shown, hidden: shown.hidden };
      },
    };
  }
}

/** The keys of units that the person sees otherwise than they are: without a part, or, for a note or a place, moved because of what is not there. */
function cleanedIn(units: Units, real: Units): Set<string> {
  const out = new Set<string>();
  for (const [key, u] of units) if (real.has(key) && !alike(u, real.get(key))) out.add(key);
  return out;
}

/**
 * What a person who sees `view` would see if `model` took the place of its version: the units, and `keep`, which makes that the view's
 * content once the model was written, so that the next look costs nothing (visibleEdit.ts).
 */
export function asSeen(view: VisibleModel, model: ModelParts): { units: Units; keep: () => void } {
  if (!(view instanceof Seen)) throw new Error("not a view that a sight made");
  return view.after(model);
}

/** Views kept for one version: the one with nothing beside it, and one for each set of versions beside it that was asked for lately. */
const VIEWS_KEPT = 8;

class RoleSight implements Sight {
  private readonly own = new WeakMap<ModelSource, { at: string; set: HiddenSet }>();
  private readonly views = new WeakMap<ModelSource, Seen[]>();
  private readonly besides = new WeakMap<Seen, readonly ModelSource[]>();

  constructor(
    readonly main: ModelSource,
    readonly rule: HideRule,
  ) {}

  /** What a version hides with main, without any other version beside it; for main, what it hides by itself. */
  setOf(version: ModelSource): HiddenSet {
    const isMain = version === this.main;
    const at = isMain ? version.revision : `${version.revision}|${this.setOf(this.main).key}`;
    const had = this.own.get(version);
    if (had?.at === at) return had.set;
    const set = hiddenBeside(version, this.rule, isMain ? null : this.setOf(this.main));
    this.own.set(version, { at, set });
    return set;
  }

  private others(version: ModelSource | null, withThese: Sources): ModelSource[] {
    const out = new Set(withThese.flatMap((s) => (s ? [realOf(s)] : [])));
    out.delete(this.main);
    if (version) out.delete(version);
    return [...out];
  }

  see(of: ModelSource, ...withThese: Sources): VisibleModel {
    const version = realOf(of);
    const beside = this.others(version, withThese);
    const had = this.views.get(version) ?? [];
    const same = (v: Seen): boolean => {
      const b = this.besides.get(v)!;
      return b.length === beside.length && b.every((s) => beside.includes(s));
    };
    const seen = had.find(same) ?? new Seen(this, version, beside);
    this.besides.set(seen, beside);
    const lately = [seen, ...had.filter((v) => v !== seen)];
    this.views.set(
      version,
      lately.filter((v, i) => i < VIEWS_KEPT || !this.besides.get(v)!.length),
    );
    return seen;
  }

  hiddenIn(of: { workspace: Workspace; decisions: readonly Decision[] }, ...withThese: Sources): HiddenSet {
    const model = "real" in of ? (of as VisibleModel).real : of;
    const others = this.others(null, withThese).filter((s) => s !== model);
    if (!others.length && "revision" in model) return this.setOf(model as ModelSource);
    return hiddenBeside(
      model,
      this.rule,
      this.setOf(this.main),
      others.map((s) => this.setOf(s)),
    );
  }

  filter(model: ModelParts, ...withThese: Sources): ModelParts & { hidden: HiddenSet } {
    const { workspace, sidecar, decisions, hidden } = without(model, this.hiddenIn(model, ...withThese));
    return { workspace, sidecar, decisions, hidden };
  }
}

const sights = new WeakMap<ModelSource, Map<string, Sight>>();

/** The sight of a rule on a project whose main model is `main`; the same object for the same main and rule. */
export function sightOf(main: ModelSource, rule: HideRule): Sight {
  const real = realOf(main);
  const of = sights.get(real) ?? new Map<string, Sight>();
  sights.set(real, of);
  const key = JSON.stringify([rule.role, rule.name, rule.cannotSee]);
  const sight = of.get(key) ?? new RoleSight(real, rule);
  of.set(key, sight);
  return sight;
}
