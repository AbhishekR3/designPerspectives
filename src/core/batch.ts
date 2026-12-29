/**
 * A list of changes that a person's coding agent proposes for a model (Wave 36, PRO-12): `parseBatch` reads it, `runBatch` runs it
 * inside one edit (`ctx.edit`, `Project.edit`), and `removedBy` says what went between the version before and the one after. Pure: no
 * disk, no server.
 *
 * The format is public. A list of 1 to BATCH_MAX operations, run in order:
 *
 *   {op: "add_element", ref?, kind, name, parent?, description?, technology?, external?, archType?, owner?, notes?, tags?, codePaths?, keyCode?,
 *    data?}
 *   {op: "add_relationship", ref?, from, to, description?, technology?, kind?, notes?, endpoints?, dataAccess?, condition?, contract?,
 *    codePaths?, codeFrom?, codeTo?}
 *   {op: "change", id, set: {...}}     the fields above of an element (but for kind and parent) or of a relationship (but for from and to)
 *   {op: "remove", id}
 *
 * - `parent`, `from`, `to` and `id` take an ID of the model or a ref: the agent's own name for something that an earlier operation of
 *   the same list adds. A ref always starts with "$" ("$payments"), where it is given and where it is used. What starts with "$" is
 *   never read as an ID, and nothing else is ever read as a ref, so the two cannot be mixed up (an ID that dp makes has no "$").
 * - A value in `set` takes the place of the whole old value, so a list is sent whole. An empty text, an empty list or an empty
 *   condition clears; in `tags` only the groups that are named change, and null takes a tag off. Null means nothing anywhere else.
 * - `notes` and `data` are the exceptions, because people write there too: they only add. The text goes after the note that is there. An
 *   entry of `data` goes after those that are there, and one whose name is there already stays as it is, whatever is sent of it.
 *
 * The reader is strict, and what is wrong is said in plain words with the place of the operation, because an LLM reads it and puts its
 * list right. The rules of the model are those of modelEdits.ts alone: every operation goes through its functions, and what they refuse
 * is told with the place in front. After a failure the operations that do not need the failed one are tried too, so that several
 * mistakes are told at once. `runBatch` then throws, and the caller drops the copies it worked on: all or nothing.
 */

import { goneSubjects } from "./decisions.js";
import type { Sidecar } from "./designPerspectivesFile.js";
import { diffModels, type Snapshot } from "./diff.js";
import {
  appendNote,
  ARCH_TYPES,
  buildIndex,
  cleanData,
  CONNECTOR_KINDS,
  createElement,
  createRelationship,
  DATA_KEY,
  deleteElement,
  deleteRelationship,
  getJson,
  isUnreadList,
  ModelError,
  NOTE_THERE,
  setJson,
  STAGES_KEY,
  updateElement,
  updateRelationship,
  type Index,
} from "./modelEdits.js";
import { canon, flatten, isLayoutUnit, type Units } from "./modelUnits.js";
import { isObj, ONE_LINE_BAD, str, terminalLine, UNSEEN } from "./util.js";
import type { Element, Kind, Relationship, Workspace } from "./workspace.js";
import { NOTE_ADD_MAX } from "../shared/talkWords.js";
import {
  CONTRACT_DIRECTIONS,
  CONTRACT_KINDS,
  CONTRACTS_MAX,
  DATA_ACCESS_MAX,
  DATA_KINDS,
  DATA_NAME_MAX,
  KEY_CODE_MAX,
  type BatchAdded,
  type ChangeSet,
  type Condition,
  type ContractRef,
  type DataAsset,
  type FlowStep,
  type Gone,
  type GoneKind,
  type KeyCodeEntry,
  type ObjectChange,
  type Removed,
  type Stage,
} from "../shared/types.js";

export type { BatchAdded, Gone, GoneKind, Removed };

/** The most operations of one list. */
export const BATCH_MAX = 500;
/** The most problems told at once; the rest are counted. */
export const BATCH_PROBLEMS_MAX = 10;

// ------------------------------------------------------------------ the format

/** What an agent may say of a table, a topic or other data that an element holds. Its owner and whether it is sensitive are for a person. */
export type DataEntry = Pick<DataAsset, "name" | "kind" | "description">;

/** What an agent may say of an element. */
export interface ElementFields {
  name?: string;
  description?: string;
  /** Containers and components. Also sent as one text with commas. */
  technology?: string[];
  /** People and software systems. */
  external?: boolean;
  /** An ID of ARCH_TYPES. */
  archType?: string;
  owner?: string;
  /** Added to the note that is there. */
  notes?: string;
  /** Tag group to value; null takes the tag of that group off. */
  tags?: Record<string, string | null>;
  codePaths?: string[];
  keyCode?: KeyCodeEntry[];
  /** Not of a person. Added to the list that is there. */
  data?: DataEntry[];
}

/** What an agent may say of a relationship. */
export interface RelationshipFields {
  /** One line: what is asked or sent, such as "Sends payment requests to". */
  description?: string;
  technology?: string[];
  /** An ID of CONNECTOR_KINDS. */
  kind?: string;
  /** Added to the note that is there. */
  notes?: string;
  /** "GET /accounts/:id", or `{method, path}`. */
  endpoints?: (string | { method?: string; path: string })[];
  /** `ops`: the letters C, R, U and D. */
  dataAccess?: { asset: string; ops: string }[];
  condition?: Condition;
  contract?: ContractRef[];
  codePaths?: string[];
  codeFrom?: string;
  codeTo?: string;
}

export type AddElement = { op: "add_element"; ref?: string; kind: Kind; name: string; parent?: string } & Omit<ElementFields, "name">;
export type AddRelationship = { op: "add_relationship"; ref?: string; from: string; to: string } & RelationshipFields;
export interface ChangeObject {
  op: "change";
  id: string;
  set: ElementFields & RelationshipFields;
}
export interface RemoveObject {
  op: "remove";
  id: string;
}
export type BatchOp = AddElement | AddRelationship | ChangeObject | RemoveObject;

// ------------------------------------------------------------------ what is told

/** A text of somebody else as it may stand in a message: one line, nothing that a reader does not see, not long. */
export function shown(text: string, max = 60): string {
  const line = terminalLine(text.slice(0, max * 8)).replace(UNSEEN, "");
  // As characters and not as halves of them.
  const start = Array.from(line.slice(0, max * 2 + 2));
  return start.length > max ? `${start.slice(0, max - 1).join("")}…` : start.join("");
}

const count = (n: number): string => n.toLocaleString("en-US");

/** An operation as a message names it, by its place in the list and what it is about: `Operation 3 (add_element "Payments")`. */
export function called(place: number, op: unknown): string {
  if (!isObj(op) || typeof op.op !== "string") return `Operation ${place}`;
  const about = op.op === "add_relationship" ? [op.from, op.to] : op.op === "add_element" ? [op.name] : [op.id];
  const names = about.filter((x): x is string => typeof x === "string").map((x) => `"${shown(x)}"`);
  return `Operation ${place} (${[shown(op.op), names.join(" to ")].filter(Boolean).join(" ")})`;
}

/** What is wrong with a list: the first BATCH_PROBLEMS_MAX problems, and how many more there are. */
class Problems {
  private readonly told: string[] = [];
  private more = 0;

  add(problem: string): undefined {
    if (this.told.length < BATCH_PROBLEMS_MAX) this.told.push(problem);
    else this.more++;
  }

  /** Refuse the list when something is wrong with it. */
  check(): void {
    const [first] = this.told;
    if (first === undefined) return;
    if (this.told.length === 1) throw new ModelError(`${first} Nothing was changed.`);
    const lines = [`${count(this.told.length + this.more)} problems in the list of operations. Nothing was changed.`, ...this.told.map((p) => `- ${p}`)];
    if (this.more) lines.push(`- and ${count(this.more)} more.`);
    throw new ModelError(lines.join("\n"));
  }
}

// ------------------------------------------------------------------ reading: the parts

/** Takes a problem as words that follow the name of the place: " must be text." or `: "path" is missing.` */
type Say = (problem: string) => undefined;
/** The value when it is what it should be; else says why not. */
type Reader<T> = (v: unknown, say: Say) => T | undefined;
type Readers<T> = { readonly [K in keyof T]-?: Reader<Exclude<T[K], undefined>> };

function mustBe(what: string, v: unknown): string {
  if (v === null) return ` must be ${what}, not null. Leave out what you do not set; an empty text or an empty list clears.`;
  return ` must be ${what}, not ${Array.isArray(v) ? "a list" : typeof v === "object" ? "an object" : typeof v === "string" ? "text" : typeof v === "boolean" ? "true or false" : "a number"}.`;
}

/** What a text of several lines may not hold: as ONE_LINE_BAD, but for line feeds and tabs. */
const LINES_BAD = new RegExp(`(?![\\n\\t])${ONE_LINE_BAD.source}`);
/** Half of a character: a file cannot hold it, so what is read back would be another text. */
const HALF = /\p{Surrogate}/u;

/** The first character of a text that a person who reads it would not see, or null. */
function oddCharacter(text: string, bad: RegExp): number | null {
  // `search` starts at the front whatever the flags of the pattern are.
  for (const pattern of [bad, UNSEEN, HALF]) {
    const at = text.search(pattern);
    if (at >= 0) return text.codePointAt(at) ?? null;
  }
  return null;
}

/** A text of at most `max` characters: one line, trimmed, or with `lines` as many as it has. `empty`: it may be empty, which clears. */
const text =
  (max: number, { lines = false, empty = false }: { lines?: boolean; empty?: boolean } = {}): Reader<string> =>
  (v, say) => {
    if (typeof v !== "string") return say(mustBe("text", v));
    const t = lines ? v.replace(/\r\n?/g, "\n") : v.trim();
    if (t.length > max) return say(` has ${count(t.length)} characters; at most ${count(max)}.`);
    if (!empty && !t.trim()) return say(" must not be empty.");
    const odd = oddCharacter(t, lines ? LINES_BAD : ONE_LINE_BAD);
    if (odd === null) return t;
    if (odd === 10 || odd === 13) return say(" must be one line.");
    return say(` holds the character U+${odd.toString(16).toUpperCase().padStart(4, "0")}, which a person who reads it would not see. Leave it out.`);
  };

/** One of a few words. `empty`: also an empty text, which clears. `more`: what follows the words in the message. */
const oneOf =
  <T extends string>(words: readonly T[], more = ""): Reader<T> =>
  (v, say) =>
    words.find((w) => w === v) ?? say(` must be one of ${words.filter(Boolean).join(", ")}${more}${typeof v === "string" ? `; it is "${shown(v)}"` : ""}.`);

const yesOrNo: Reader<boolean> = (v, say) => (typeof v === "boolean" ? v : say(mustBe("true or false", v)));

const lineNumber: Reader<number> = (v, say) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 1 ? v : say(" must be a whole number from 1."));

const listOf =
  <T>(entry: Reader<T>, max: number): Reader<T[]> =>
  (v, say) => {
    if (!Array.isArray(v)) return say(mustBe("a list", v));
    if (v.length > max) return say(` has ${count(v.length)} entries; at most ${count(max)}.`);
    const entries: unknown[] = v;
    return entries.flatMap((x, i) => entry(x, (problem) => say(` entry ${i + 1}${problem}`)) ?? []);
  };

const isKeyIn = <T extends object>(readers: T, key: string): key is keyof T & string => Object.hasOwn(readers, key);

/** An object with these fields and no other. `refused`: what is said of a field that is not among them, when there is more to say than that. */
function objectOf<T extends object>(readers: Readers<T>, required: readonly (keyof T & string)[], refused: (key: string) => string | null = () => null): Reader<T> {
  const allowed = Object.keys(readers).join(", ");
  return (v, say) => {
    if (!isObj(v)) return say(mustBe("an object", v));
    const out: Partial<T> = {};
    for (const key of required) if (!Object.hasOwn(v, key)) say(`: "${key}" is missing.`);
    const unknown: string[] = [];
    for (const [key, x] of Object.entries(v)) {
      if (isKeyIn(readers, key)) {
        const got = readers[key](x, (problem) => say(`: "${key}"${problem}`));
        if (got !== undefined) out[key] = got;
        continue;
      }
      const why = refused(key);
      if (why) say(`: "${shown(key)}" ${why}`);
      else unknown.push(key);
    }
    if (unknown.length) {
      const names = unknown.slice(0, 5).map((key) => `"${shown(key)}"`);
      if (unknown.length > names.length) names.push(`${count(unknown.length - names.length)} more`);
      say(`: ${names.join(", ")} ${unknown.length === 1 ? "is not a field" : "are not fields"} here. Allowed: ${allowed}.`);
    }
    return out as T; // a required field that is missing was told above, and then the whole list is refused
  };
}

// ------------------------------------------------------------------ reading: the fields

/** The limits of an import file (import/schema.ts), the other place where a program proposes parts of a model. */
const NAME = 200;
const DESCRIPTION = 2_000;
const PATH = 1_000;
/** The ID of a relationship holds the IDs of both its ends, and a long name gives a long ID. */
const ID = 1_000;

const REF = /^\$[\w.-]{1,60}$/;
const isRef = (named: string): boolean => named.startsWith("$");

const refName: Reader<string> = (v, say) =>
  typeof v === "string" && REF.test(v)
    ? v
    : say(` must be "$" and then letters, digits, "_", "-" or ".", at most 60 of them, such as "$payments". It is your own name for what this operation adds, for later operations of the list.`);

const idOrRef = text(ID);

const technology: Reader<string[]> = (v, say) => listOf(text(NAME, { empty: true }), 50)(typeof v === "string" ? v.split(",") : v, say);

const noteText = text(NOTE_ADD_MAX, { lines: true });
const notes: Reader<string> = (v, say) =>
  v === null || (typeof v === "string" && !v.trim()) ? say(" must hold the text to add. A note is added to, never cleared or written over: leave it out to add nothing.") : noteText(v, say);

/** The parts of a data entry that people say. */
const ofPeople = (key: string): string | null =>
  key === "owner" || key === "sensitive"
    ? "is not for an agent to set: who owns a piece of data, and whether it is sensitive, is for a person to say. Leave it out, and tell the person if it matters."
    : null;
const dataEntries = listOf(objectOf<DataEntry>({ name: text(DATA_NAME_MAX), kind: oneOf(DATA_KINDS), description: text(DESCRIPTION, { empty: true }) }, ["name", "kind"], ofPeople), 200);
const data: Reader<DataEntry[]> = (v, say) =>
  v === null || (Array.isArray(v) && !v.length) ? say(" must hold the entries to add. The list is added to, never cleared or written over: leave it out to add nothing.") : dataEntries(v, say);

const tagText = text(NAME);
const tags: Reader<Record<string, string | null>> = (v, say) => {
  if (!isObj(v)) return say(mustBe("an object of tag group to value", v));
  const entries = Object.entries(v);
  if (entries.length > 50) return say(` has ${count(entries.length)} entries; at most 50.`);
  // fromEntries defines each key, so a group named "__proto__" stays a name.
  return Object.fromEntries(
    entries.flatMap(([group, value]): [string, string | null][] => {
      const at: Say = (problem) => say(` of the group "${shown(group)}"${problem}`);
      const name = tagText(group, at);
      const to = value === null ? null : tagText(value, at);
      return name === undefined || to === undefined ? [] : [[name, to]];
    }),
  );
};

const ELEMENT_READERS: Readers<ElementFields> = {
  name: text(NAME),
  description: text(DESCRIPTION, { lines: true, empty: true }),
  technology,
  external: yesOrNo,
  archType: oneOf(["", ...ARCH_TYPES.map(([id]) => id)]),
  owner: text(NAME, { empty: true }),
  notes,
  tags,
  codePaths: listOf(text(PATH), 200),
  keyCode: listOf(objectOf<KeyCodeEntry>({ path: text(PATH), name: text(NAME), line: lineNumber, note: text(NAME) }, ["path"]), KEY_CODE_MAX),
  data,
};

const endpoint: Reader<string | { method?: string; path: string }> = (v, say) =>
  typeof v === "string" ? text(600)(v, say) : objectOf<{ method?: string; path: string }>({ method: text(20), path: text(500) }, ["path"])(v, say);

const RELATIONSHIP_READERS: Readers<RelationshipFields> = {
  description: text(DESCRIPTION, { empty: true }),
  technology,
  kind: oneOf(["", ...CONNECTOR_KINDS.map(([id]) => id)]),
  notes,
  endpoints: listOf(endpoint, 200),
  dataAccess: listOf(objectOf<{ asset: string; ops: string }>({ asset: text(NAME), ops: text(10) }, ["asset", "ops"]), DATA_ACCESS_MAX),
  condition: objectOf<Condition>({ flag: text(NAME, { empty: true }), value: text(NAME, { empty: true }), text: text(NAME, { empty: true }) }, []),
  contract: listOf(objectOf<ContractRef>({ kind: oneOf(CONTRACT_KINDS), file: text(PATH), pointer: text(PATH), direction: oneOf(CONTRACT_DIRECTIONS) }, ["kind"]), CONTRACTS_MAX),
  codePaths: listOf(text(PATH), 200),
  codeFrom: text(PATH, { empty: true }),
  codeTo: text(PATH, { empty: true }),
};

/** The fields of the model that an agent does not set, with the reason: a person's judgement, or something that dp or a person acts on. */
const PEOPLE_ONLY: ReadonlyMap<string, string> = new Map(
  (
    [
      [["characteristic", "characteristics", "rating", "ratings", "stars"], "how well a part does is a person's judgement"],
      [["cost"], "what a part costs is for a person to say"],
      [["sensitive"], "how sensitive something is, is a person's judgement"],
      [["tradeoffs"], "weighing them is a person's judgement"],
      [["usage"], "who uses a part, and how often, is for a person to say"],
      [["details"], "a table can hold connection details that people act on; a fact about the code can go into notes"],
      [["acks"], "whether a finding is accepted is a person's judgement"],
      [["runUrl"], "dp sends calls to this address when a person tests"],
      [["otelService"], "dp finds the calls of a part in trace files by it"],
      [["links", "url"], "people open what stands there"],
      [["attachments"], "people open what is attached"],
      [["stages"], "the steps inside a connector are a person's to draw"],
      [["example", "format"], "a sample can hold real data, and dp checks calls against it"],
      [["position", "positions", "size", "sizes", "style", "styles"], "dp places the boxes, and people choose how they look"],
    ] satisfies [string[], string][]
  ).flatMap(([names, why]) => names.map((name): [string, string] => [name, why])),
);

const peopleOnly = (key: string): string | null => {
  const why = PEOPLE_ONLY.get(key);
  return why === undefined ? null : `is not for an agent to set: ${why}. Leave it out, and tell the person if it matters.`;
};

const SET_READERS: Readers<ElementFields & RelationshipFields> = {
  ...RELATIONSHIP_READERS,
  ...ELEMENT_READERS,
  // `set` does not say what it is about, so neither can the message.
  kind: oneOf(["", ...CONNECTOR_KINDS.map(([id]) => id)], " (the kind of a relationship; what kind of element something is does not change)"),
};

/** What is said of a field of `set` that no object can change in place. */
function fixedInPlace(key: string): string | null {
  if (key === "parent") return "does not change here. Remove the element and add it again, which drops what people set on it, or ask the person to move it in dp.";
  if (key === "from" || key === "to") return "does not change: remove the relationship and add a new one.";
  return peopleOnly(key);
}

const OPERATIONS: { readonly [K in BatchOp["op"]]: Reader<Extract<BatchOp, { op: K }>> } = {
  add_element: objectOf<AddElement>(
    { op: oneOf(["add_element"]), ref: refName, kind: oneOf<Kind>(["person", "softwareSystem", "container", "component"]), parent: idOrRef, ...ELEMENT_READERS },
    ["kind", "name"],
    peopleOnly,
  ),
  add_relationship: objectOf<AddRelationship>({ op: oneOf(["add_relationship"]), ref: refName, from: idOrRef, to: idOrRef, ...RELATIONSHIP_READERS }, ["from", "to"], peopleOnly),
  change: objectOf<ChangeObject>({ op: oneOf(["change"]), id: idOrRef, set: objectOf<ElementFields & RelationshipFields>(SET_READERS, [], fixedInPlace) }, ["id", "set"], (key) =>
    Object.hasOwn(SET_READERS, key) ? 'stands in the wrong place: what changes goes into "set".' : fixedInPlace(key),
  ),
  remove: objectOf<RemoveObject>({ op: oneOf(["remove"]), id: idOrRef }, ["id"]),
};

/** Where an operation names something: an ID or a ref. */
const NAMING = ["parent", "from", "to", "id"] as const;

/** Read a list of operations. What is wrong with it is told as one ModelError: where, what, and what is allowed. Whether the IDs exist and the names are free is for `runBatch`. */
export function parseBatch(value: unknown): BatchOp[] {
  if (!Array.isArray(value)) throw new ModelError('The operations must be a list, such as [{"op": "change", "id": "payments", "set": {"owner": "Team A"}}].');
  if (!value.length) throw new ModelError("The list of operations is empty. Give at least one.");
  if (value.length > BATCH_MAX) throw new ModelError(`At most ${BATCH_MAX} operations at once; this list has ${count(value.length)}. Send the rest as a list of its own.`);
  const list: unknown[] = value;
  const problems = new Problems();
  /** The place that gives each ref, the first when there are several. */
  const madeAt = new Map<string, number>();
  list.forEach((raw, i) => {
    if (isObj(raw) && typeof raw.ref === "string" && !madeAt.has(raw.ref)) madeAt.set(raw.ref, i + 1);
  });

  const ops = list.flatMap((raw, i): BatchOp[] => {
    const place = i + 1;
    const say: Say = (problem) => problems.add(`${called(place, raw)}${problem}`);
    if (!isObj(raw)) {
      say(mustBe('an object with an "op"', raw));
      return [];
    }
    const { op } = raw;
    if (typeof op !== "string" || !isKeyIn(OPERATIONS, op)) {
      say(`: "op" must be one of ${Object.keys(OPERATIONS).join(", ")}. Nothing else can be proposed: no moves, flows, decisions or settings.`);
      return [];
    }
    const read = OPERATIONS[op](raw, say);
    const { ref } = raw;
    if (typeof ref === "string" && REF.test(ref) && madeAt.get(ref) !== place) say(`: the ref "${ref}" is taken by operation ${madeAt.get(ref)}. Give each its own.`);
    for (const key of NAMING) {
      const named = raw[key];
      if (typeof named !== "string" || !isRef(named)) continue;
      const at = madeAt.get(named);
      if (at === undefined) say(`: "${key}" names "${shown(named)}", and no operation of this list has that ref. Without "$" it is read as an ID of the model.`);
      else if (at >= place) say(`: "${key}" names "${shown(named)}", which ${at === place ? "is this operation itself" : `operation ${at} adds later. Put that one first`}.`);
    }
    return read ? [read] : [];
  });
  problems.check();
  return ops;
}

// ------------------------------------------------------------------ running

type ObjectType = "element" | "relationship";

export interface BatchDone {
  /** What the operations added and is still there at the end of the list. */
  added: BatchAdded[];
  /** The IDs of what was in the model before and is changed, each once, in the order first changed. */
  changed: string[];
  /** The IDs that operations named for removal and that were in the model before. All that went with them: `removedBy`. */
  removed: string[];
  /** The operations that changed nothing, because the model says so already. */
  unchanged: { place: number; id: string }[];
}

/** Add to a note. A text that is there already is no mistake of the list: there is nothing to do. */
function addNote(idx: Index, type: ObjectType, id: string, added: string): void {
  try {
    appendNote(idx.ws, { type, id }, added, idx);
  } catch (e) {
    if (!(e instanceof ModelError) || e.message !== NOTE_THERE) throw e;
  }
}

/** Add to the data that an element holds, by the rules of `cleanData`. What is stored stays as it is, also what dp cannot read of a row, so nothing that a person said of it is lost. */
function addData(el: Element, kind: Kind, sent: DataEntry[]): void {
  if (kind === "person") throw new ModelError('A person holds no "data". Software systems, containers and components do.');
  if (isUnreadList(el, DATA_KEY)) throw new ModelError(`The data stored on "${el.name}" cannot be read, so nothing can be added to it. A person must fix ${DATA_KEY} in workspace.json first.`);
  const stored = getJson<unknown>(el, DATA_KEY);
  // Two names are the same as `cleanData` compares them.
  const nameOf = (entry: unknown): string => (isObj(entry) ? str(entry.name).trim().toLowerCase() : "");
  const there = new Set(stored.map(nameOf));
  const fresh = cleanData(sent).filter((entry) => !there.has(nameOf(entry)));
  if (fresh.length) setJson(el, DATA_KEY, [...stored, ...fresh]);
}

/** All that an object says of itself, to compare it before and after: not what stands in it, and a field with nothing in it as one that is not there. */
function ownText(o: Element | Relationship): string {
  const inside = new Set(["relationships", "containers", "components"]);
  return canon(Object.fromEntries(Object.entries(o).filter(([k, v]) => !inside.has(k) && v !== null && v !== undefined)));
}

/** Refuse a field that the object cannot have. `parseBatch` does not know what an ID stands for. */
function checkFits(set: ChangeObject["set"], type: ObjectType, id: string): void {
  const readers = type === "element" ? ELEMENT_READERS : RELATIONSHIP_READERS;
  const misfits = Object.keys(set).filter((key) => !Object.hasOwn(readers, key));
  if (misfits.length)
    throw new ModelError(
      `"${id}" is ${type === "element" ? "an element" : "a relationship"}, which has no ${misfits.map((m) => `"${m}"`).join(", ")} that can change. Allowed: ${Object.keys(readers).join(", ")}.`,
    );
  if (type === "relationship" && set.description?.includes("\n")) throw new ModelError('The "description" of a relationship must be one line.');
}

/**
 * Run a list that `parseBatch` read, in order, on the copies of a model that an edit works on. Throws one ModelError when an operation is
 * refused; the caller then drops the copies. The views and flows are brought in step by the edit afterwards, so `removedBy` compares the
 * versions before and after the edit, not these copies.
 */
export function runBatch(ws: Workspace, sidecar: Sidecar, ops: readonly BatchOp[]): BatchDone {
  let added: BatchAdded[] = [];
  const changed = new Set<string>();
  const removed = new Set<string>();
  const unchanged: BatchDone["unchanged"] = [];
  const problems = new Problems();
  /** The ID that each ref stands for. A ref of an operation that failed is in `failed` instead. */
  const refs = new Map<string, string>();
  const failed = new Set<string>();
  /** What went, by its ID and by its ref, and the place of the operation that took it. A later addition can get the ID, but never the ref. */
  const gone = new Map<string, number>();
  /** The model by ID, as it is between two operations: made once and kept in step, because a pass over a large model for each one was most of the time of a long list. Null (after a removal, and after an operation that was refused half way): made anew. */
  let kept: Index | null = null;

  /** The ID of what an operation names. */
  const idOf = (named: string): string => {
    if (!isRef(named)) return named;
    const id = refs.get(named);
    if (id === undefined) throw new ModelError(`No operation before this one has the ref "${named}".`);
    return id;
  };
  /** The same for something that has to be there still. */
  const stillThere = (named: string): string => {
    const id = idOf(named);
    if (gone.has(named)) throw new ModelError(`"${named}" went with operation ${gone.get(named)}.`);
    return id;
  };
  const typeOf = (idx: Index, id: string): ObjectType => {
    if (idx.elements.has(id)) return "element";
    if (idx.relationships.has(id)) return "relationship";
    // In the order of the model, which `idx` does not have once something was added.
    const sameName = [...buildIndex(ws).elements.values()].filter((e) => e.name.toLowerCase() === id.toLowerCase()).map((e) => `"${e.id}"`);
    throw new ModelError(`No element or relationship has the ID "${id}".${sameName.length ? ` That is a name; the ID is ${sameName.slice(0, 3).join(" or ")}.` : ""}`);
  };
  const elementNamed = (idx: Index, named: string): string => {
    const id = stillThere(named);
    if (typeOf(idx, id) !== "element") throw new ModelError(`"${id}" is a relationship, and an element is needed here.`);
    return id;
  };
  const add = (idx: Index, place: number, ref: string | undefined, type: ObjectType, id: string, note: string | undefined): void => {
    if (note !== undefined) addNote(idx, type, id, note);
    if (ref !== undefined) refs.set(ref, id);
    gone.delete(id);
    added.push({ place, ...(ref === undefined ? {} : { ref }), type, id });
  };

  const run = (op: BatchOp, place: number): void => {
    const idx = (kept ??= buildIndex(ws));
    switch (op.op) {
      case "add_element": {
        const { op: _op, ref, kind, name, parent, description, notes: note, data: entries, ...more } = op;
        const id = createElement(ws, { kind, name, parentId: parent === undefined ? null : elementNamed(idx, parent), description }, idx);
        // Everything else as a change of the new element: `createElement` says nothing about a field that the kind does not have.
        if (Object.keys(more).length) updateElement(ws, sidecar, id, more, {}, idx);
        if (entries !== undefined) addData(idx.el(id), kind, entries);
        return add(idx, place, ref, "element", id, note);
      }
      case "add_relationship": {
        const { op: _op, ref, from, to, description, technology: tech, kind, notes: note, ...more } = op;
        const id = createRelationship(ws, { sourceId: elementNamed(idx, from), destinationId: elementNamed(idx, to), description, technology: tech, kind }, idx);
        if (Object.keys(more).length) updateRelationship(ws, id, more, idx);
        return add(idx, place, ref, "relationship", id, note);
      }
      case "change": {
        const id = stillThere(op.id);
        const type = typeOf(idx, id);
        checkFits(op.set, type, id);
        const object = type === "element" ? idx.el(id) : idx.rel(id);
        const before = ownText(object);
        const { notes: note, data: entries, ...patch } = op.set;
        if (Object.keys(patch).length) {
          if (type === "element") updateElement(ws, sidecar, id, patch, {}, idx);
          else updateRelationship(ws, id, patch, idx);
        }
        if (entries !== undefined) addData(idx.el(id), idx.kindOf(id), entries);
        if (note !== undefined) addNote(idx, type, id, note);
        if (ownText(object) === before) unchanged.push({ place, id });
        else if (!added.some((a) => a.id === id)) changed.add(id);
        return;
      }
      case "remove": {
        const id = idOf(op.id);
        if (gone.has(op.id)) {
          unchanged.push({ place, id });
          return;
        }
        const went = new Set([id]);
        const type = typeOf(idx, id);
        kept = null;
        if (type === "element") {
          for (const e of deleteElement(ws, id)) went.add(e);
          for (const r of idx.relationships.values()) if (went.has(r.sourceId) || went.has(r.destinationId)) went.add(r.id);
        } else deleteRelationship(ws, id);
        if (!added.some((a) => a.id === id)) removed.add(id);
        added = added.filter((a) => !went.has(a.id));
        for (const x of went) {
          changed.delete(x);
          gone.set(x, place);
        }
        for (const [ref, x] of refs) if (went.has(x) && !gone.has(ref)) gone.set(ref, place);
        return;
      }
      default: {
        const never: never = op;
        throw new Error(`Unknown operation ${JSON.stringify(never)}`);
      }
    }
  };

  ops.forEach((op, i) => {
    const ref = "ref" in op ? op.ref : undefined;
    const named = op.op === "add_element" ? [op.parent] : op.op === "add_relationship" ? [op.from, op.to] : [op.id];
    // It needs something that a failed operation was to add: that one is told, and this one is not a mistake of its own.
    const needsFailed = named.some((n) => n !== undefined && failed.has(n));
    try {
      if (!needsFailed) return run(op, i + 1);
    } catch (e) {
      if (!(e instanceof ModelError)) throw e;
      kept = null;
      problems.add(`${called(i + 1, op)}: ${e.message}`);
    }
    if (ref !== undefined) failed.add(ref);
  });
  problems.check();
  return { added, changed: [...changed], removed: [...removed], unchanged };
}

// ------------------------------------------------------------------ what went

/** The most lines that `removedBy` gives. */
export const GONE_MAX = 200;

/** What a line is about, in the order the lines are given: relationships come late, because there are many and most go with an element that is told, so a limit cuts those first. `part`: something of an object that is still there. */
const GONE_KINDS = ["element", "flow", "decision", "sticky", "stage", "part", "setting", "relationship", "acknowledgement", "mark"] as const satisfies readonly GoneKind[];

const KIND_WORD: Readonly<Record<string, string>> = { person: "Person", softwareSystem: "Software system", container: "Container", component: "Component" };

const isNothing = (v: unknown): boolean => v === null || v === undefined || v === "" || (Array.isArray(v) ? v.length === 0 : isObj(v) && Object.keys(v).length === 0);

/** The places (from 1) of the steps of a flow that are no longer in it. */
function stepsGone(before: readonly FlowStep[], after: readonly FlowStep[]): number[] {
  const left = new Map<string, number>();
  for (const s of after) left.set(s.relationshipId, (left.get(s.relationshipId) ?? 0) + 1);
  return before.flatMap((s, i) => {
    const n = left.get(s.relationshipId) ?? 0;
    if (n) left.set(s.relationshipId, n - 1);
    return n ? [] : [i + 1];
  });
}

const isStep = (v: unknown): v is FlowStep => isObj(v) && typeof v.relationshipId === "string";
const stepsIn = (v: unknown): FlowStep[] => (Array.isArray(v) ? v.filter(isStep) : []);

/** How a line says what an object that is still there lost; or got back, where the two versions are compared the other way round. */
interface Words {
  steps(n: number, of: number, which: string): string;
  stands(stage: string, name: string): string;
  stuck(sticky: string, to: string): string;
  has: string;
}

const LOST: Words = {
  steps: (n, of, which) => `loses ${of === 1 ? "its only step" : n === of ? `all ${n} of its steps` : `${n} of its ${of} steps (${which})`}`,
  stands: (stage, name) => `${stage} no longer stands for "${name}"`,
  stuck: (sticky, to) => `${sticky} is no longer stuck to "${to}"`,
  has: "no longer has",
};

const BACK: Words = {
  steps: (n, of, which) => `gets ${of === 1 ? "its only step" : n === of ? `all ${n} of its steps` : `${n} of its ${of} steps`} back${n === of ? "" : ` (${which})`}`,
  stands: (stage, name) => `${stage} stands for "${name}" again`,
  stuck: (sticky, to) => `${sticky} is stuck to "${to}" again`,
  has: "has again",
};

function flowLines(c: ObjectChange, words: Words): Gone[] {
  if (c.change === "removed") return [{ kind: "flow", id: c.id, line: `Flow "${c.name}"` }];
  const steps = c.fields.find((f) => f.field === "steps");
  if (!steps) return [];
  const before = stepsIn(steps.before);
  const places = stepsGone(before, stepsIn(steps.after));
  if (!places.length) return [];
  const which = `${places.slice(0, 20).join(", ")}${places.length > 20 ? ", …" : ""}`;
  return [{ kind: "flow", id: c.id, line: `Flow "${c.name}" ${words.steps(places.length, before.length, which)}` }];
}

/** The stages of a connector that went, or that no longer stand for an element. */
function stageLines(c: ObjectChange, before: Index, after: Index, words: Words): Gone[] {
  if (c.change !== "changed" || !c.fields.some((f) => f.field === "stages")) return [];
  const now = new Map(getJson<Stage>(after.rel(c.id), STAGES_KEY).map((s) => [s.id, s]));
  if (!now.size) return []; // all of them went: told as a part of the relationship
  return getJson<Stage>(before.rel(c.id), STAGES_KEY).flatMap((was): Gone[] => {
    const stage = `Stage "${was.name}" of ${c.name}`;
    const is = now.get(was.id);
    if (!is) return [{ kind: "stage", id: c.id, line: stage }];
    if (!was.elementId || is.elementId) return [];
    return [{ kind: "stage", id: c.id, line: words.stands(stage, before.elements.get(was.elementId)?.name ?? was.elementId) }];
  });
}

/** What of an object that is still there is empty now. It is how something that was removed and added again shows: its ID is the same, and what people had set is not. */
function partLines(c: ObjectChange, what: string, words: Words): Gone[] {
  if (c.change !== "changed") return [];
  const labels = c.fields.filter((f) => !isNothing(f.before) && isNothing(f.after)).map((f) => f.label);
  return labels.length ? [{ kind: "part", id: c.id, line: `${what} ${words.has}: ${labels.join(", ")}` }] : [];
}

const removedOnes = (list: readonly ObjectChange[], kind: GoneKind): Gone[] => list.filter((c) => c.change === "removed").map((c) => ({ kind, id: c.id, line: c.name }));

/**
 * Everything that went between two versions of a model, not only what somebody named: what belongs to a removed element goes with it. One
 * line each, in the same order whenever the versions are the same. Both versions are as an edit leaves them (views and flows in step),
 * and as the person who asks may see them. Comments and the checklist lie beside the model, so nothing is said of them.
 */
export const removedBy = (before: Snapshot, after: Snapshot): Removed => between(before, after, LOST);

/** The same the other way round: everything that is there again in `after` and was not in `before`, where a change undoes a removal. */
export const broughtBack = (before: Snapshot, after: Snapshot): Removed => between(after, before, BACK);

function between(before: Snapshot, after: Snapshot, words: Words): Removed {
  const changes: ChangeSet = diffModels(before, after, "before");
  const was = buildIndex(before.workspace);
  const is = buildIndex(after.workspace);

  const elements = changes.elements.flatMap((c): Gone[] => {
    const element = `${KIND_WORD[c.kind] ?? "Element"} "${c.name}"`;
    if (c.change !== "removed") return partLines(c, element, words);
    const parent = was.parentOf(c.id);
    return [{ kind: "element", id: c.id, line: parent ? `${element} in "${was.el(parent).name}"` : element }];
  });
  const relationships = changes.relationships.flatMap((c): Gone[] =>
    c.change === "removed" ? [{ kind: "relationship", id: c.id, line: `Relationship ${c.name}` }] : [...partLines(c, `Relationship ${c.name}`, words), ...stageLines(c, was, is, words)],
  );
  const [units, still] = [before, after].map((s) => flatten(s.workspace, s.sidecar, s.decisions)) as [Units, Units]; // two in, two out
  const stickies = changes.stickies.flatMap((c): Gone[] => {
    const on = c.change === "changed" ? c.fields.find((f) => f.field === "on") : undefined;
    const note = units.get(`stk:${c.homeKey}:${c.id}`);
    return on && note?.t === "stk" && note.v.on !== undefined ? [{ kind: "sticky", id: c.id, line: words.stuck(c.name, String(on.before)) }] : [];
  });
  const has = (idx: Index, id: string): boolean => idx.elements.has(id) || idx.relationships.has(id);
  // Those about something that was gone before are no news, and a decision always names what comes back.
  const decisions = words === BACK ? [] : goneSubjects(after.decisions ?? [], (id) => has(is, id) || !has(was, id)).map((g): Gone => ({ kind: "decision", id: g.decision.id, line: g.line }));

  const all: Gone[] = [
    ...elements,
    ...relationships,
    ...changes.flows.flatMap((c) => [...flowLines(c, words), ...partLines({ ...c, fields: c.fields.filter((f) => f.field !== "steps") }, `Flow "${c.name}"`, words)]),
    ...decisions,
    ...changes.decisions.filter((c) => c.change === "removed").map((c): Gone => ({ kind: "decision", id: c.id, line: `Decision ${c.name}` })),
    ...stickies,
    ...removedOnes(changes.stickies, "sticky"),
    ...changes.settings.flatMap((c) => partLines(c, c.name, words)),
    ...removedOnes(changes.settings, "setting"),
    ...removedOnes(changes.acks, "acknowledgement"),
    ...removedOnes(changes.marks, "mark"),
  ].map((g) => ({ ...g, line: shown(g.line, 300) }));
  // By the codes of the characters: the order of a language is not the same on every computer.
  const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  all.sort((a, b) => GONE_KINDS.indexOf(a.kind) - GONE_KINDS.indexOf(b.kind) || byText(a.line, b.line) || byText(a.id, b.id));

  const gone = [...units].flatMap(([key, u]) => (still.has(key) ? [] : [u]));
  return {
    lines: all.slice(0, GONE_MAX),
    leftOut: Math.max(0, all.length - GONE_MAX),
    diagrams: gone.filter((u) => u.t === "view" && u.mode !== "flow").length,
    looks: gone.filter((u) => isLayoutUnit(u) || u.t === "vrel").length,
  };
}
