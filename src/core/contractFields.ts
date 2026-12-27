/**
 * The fields of a contract, and what of a change to them breaks somebody (Wave 13): for a mark that says what a person checked
 * (`ContractFields`), and for the words about a difference. Pure. What is the same contract, and what is not, is not said here but by the
 * fingerprint (contractShape.ts).
 *
 * A part ("response 200", "request body", "request query", "message") holds
 * the type of the whole at the path "", then its fields: "items", "items[]", "items[].id". `allOf` and a `$ref` are followed; a schema
 * or nothing (`anyOf` with `{"type": "null"}`, `nullable`) is the schema with "null". Without a `type` it is what the other keywords
 * say (`properties`: an object, `enum`: the types of its values); with a `type` and an `enum`, the types that both have. "?" is a place that is not compared: `oneOf`, `anyOf`, `not`,
 * `patternProperties`, another file, no type at all, and a definition inside itself, whose fields are listed where it is met first.
 * A field a caller may not send (`readOnly`) is not among those of a request, one that is never sent back (`writeOnly`) not among those
 * of an answer. The fields nearest to the top are listed first, so those are the ones kept when there are too many (`cut`).
 *
 * `compareShapes` names what breaks somebody who used all of the old contract, by direction:
 * - an answer, a message, data: a field, a body, or a whole answer of the kind 2xx that is gone; a type that can come now and could not before;
 * - a request: a type that is not taken any more; a field that must be sent now and did not have to, unless it is in something new that may be left out.
 * A whole number is a number too (MOD-21). Everything else is no change of its list, which means "impact unknown" and never "not
 * breaking": a type that changed the other way, a field of an answer that may be missing now, a field a request does not take any more, a
 * limit, a value of an `enum`, a sample. Nothing is said where fields were left out (`cut`): of a field that is gone when that is the new
 * side, of one that is new when it is the old side. What is inside a place is looked at when that place did not break itself and could be an object (or a list) before
 * and still can: what is in an object that cannot come any more is missed by nobody.
 */

import { byText, own, type ContractDoc } from "./contractCanon.js";
import { isObj, ONE_LINE_BAD, type Obj } from "./util.js";
import { CONTRACT_FIELD_PATH_MAX, type ContractChange, type ContractFields } from "../shared/types.js";

/** The most fields that are compared, and the most steps for listing them (only a file made for it takes more). */
export const SHAPE_FIELDS_MAX = 5_000;
const FIELD_STEPS_MAX = 200_000;

/** Fields to compare: those of a mark, or of a contract as it is now. Without `fields` nothing is known of them. */
export interface FieldList {
  fields?: ContractFields;
  /** Some were left out. */
  cut?: boolean;
}

// ------------------------------------------------------------------ names and paths

const PLAIN_NAME = /^[A-Za-z_$][\w$-]*$/;
const BAD_CHARACTERS = new RegExp(ONE_LINE_BAD, "g");
export const escaped = (text: string): string => JSON.stringify(text).replace(BAD_CHARACTERS, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** The path of the field `name` of the object at `path`. */
export function fieldPath(path: string, name: string): string {
  if (!PLAIN_NAME.test(name) || name === "__proto__") return `${path}[${escaped(name)}]`;
  return path === "" ? name : `${path}.${name}`;
}

/** The paths of what a field is in, from the whole ("") down: "items[].id" is in "", "items" and "items[]". */
function pathsAbove(path: string): string[] {
  const out: string[] = [];
  const step = /\[\]|\["(?:[^"\\]|\\.)*"\]|\.?[^.[]+/y;
  for (let at = 0; at < path.length; at = step.lastIndex) {
    out.push(path.slice(0, at));
    step.lastIndex = at;
    if (!step.test(path)) break; // not a path of dp's: the rest counts as one name
  }
  return out;
}

/** The part of a sample. */
export const SAMPLE_PART = "sample";
const UNKNOWN = "?";
const TYPES: ReadonlySet<unknown> = new Set(["array", "boolean", "file", "integer", "null", "number", "object", "string"]);

/** The JSON type of a value. */
export const typeOf = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

/** What a place is by all schemas that apply to it. */
interface PlaceView {
  /** Its types, joined by "|"; "?" when it is not compared. */
  type: string;
  /** Its properties by name, each with its schemas. */
  properties: [name: string, schemas: unknown[]][];
  required: Set<string>;
  /** The schemas of its items; none when they are not said, or not the same for each. */
  items: unknown[];
  readOnly: boolean;
  writeOnly: boolean;
  /** The schemas that say what is in it. */
  content: Obj[];
  steps: number;
}

/** The list, or a list of the one value. */
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v]);
/** A schema that only `null` fits. */
const isNothing = (v: unknown): boolean => isObj(v) && listOf(own(v, "type")).every((t) => t === "null");
/** Whether a list of types has room for one; an integer is a number too. */
const fits = (list: readonly string[], t: string): boolean => list.includes(t) || (t === "integer" && list.includes("number"));
/** The types that fit both lists. */
function bothTypes(a: readonly string[], b: readonly string[]): string[] {
  return [...new Set([...a.filter((t) => fits(b, t)), ...b.filter((t) => fits(a, t))])];
}

/** Looks at a place: goes from its schemas to those they refer to or are made of (`allOf`), each once. */
function viewOf(doc: ContractDoc, schemas: readonly unknown[]): PlaceView {
  const view: PlaceView = { type: UNKNOWN, properties: [], required: new Set(), items: [], readOnly: false, writeOnly: false, content: [], steps: 0 };
  const properties = new Map<string, unknown[]>();
  const met = new Set<unknown>();
  /** What is given as its type, by each schema that gives one. */
  const given: string[][] = [];
  const values = new Set<string>();
  let isKnown = true;
  let isNullable = false;
  let isObject = false;
  let isList = false;
  let isTuple = false;
  const todo = [...schemas];
  for (const s of todo) {
    view.steps++;
    if (s === false) isKnown = false;
    if (!isObj(s) || met.has(s)) continue;
    met.add(s);
    const at = (key: string): unknown => own(s, key);
    const ref = at("$ref");
    if (typeof ref === "string") {
      const to = doc.lead(ref);
      if (to.lost) isKnown = false;
      else todo.push(to.at);
    }
    if (["$dynamicRef", "$recursiveRef", "not"].some((key) => at(key) !== undefined)) isKnown = false;
    const patterns = at("patternProperties");
    if (isObj(patterns) && Object.keys(patterns).length) isKnown = false;
    const all = at("allOf");
    if (Array.isArray(all)) for (const m of all) todo.push(m);
    for (const key of ["oneOf", "anyOf"]) {
      const members = at(key);
      if (!Array.isArray(members)) continue;
      const some = members.filter((m) => !isNothing(m));
      if (some.length === 1) todo.push(some[0]);
      else isKnown = false;
      if (some.length < members.length) isNullable = true;
    }
    const type = at("type");
    if (type !== undefined) {
      const types = listOf(type).filter((t): t is string => typeof t === "string" && TYPES.has(t));
      if (types.length !== listOf(type).length) isKnown = false;
      given.push(types);
    }
    if (at("nullable") === true) isNullable = true;
    const choices = at("enum");
    if (Array.isArray(choices)) for (const v of choices) values.add(typeOf(v));
    if (at("const") !== undefined) values.add(typeOf(at("const")));
    if (at("readOnly") === true) view.readOnly = true;
    if (at("writeOnly") === true) view.writeOnly = true;
    const required = at("required");
    if (Array.isArray(required)) for (const name of required) if (typeof name === "string") view.required.add(name);
    const named = at("properties");
    if (isObj(named)) {
      for (const [name, schema] of Object.entries(named)) {
        const list = properties.get(name);
        if (list) list.push(schema);
        else properties.set(name, [schema]);
        view.steps++;
      }
    }
    if (isObj(named) || at("additionalProperties") !== undefined || view.required.size) isObject = true;
    const items = at("items");
    if (Array.isArray(items) || at("prefixItems") !== undefined) isTuple = true;
    if (items !== undefined && !Array.isArray(items)) view.items.push(items);
    if (items !== undefined || isTuple) isList = true;
    if (isObj(named) || items !== undefined) view.content.push(s);
  }
  if (isTuple) view.items = [];
  view.properties = [...properties].sort(([a], [b]) => byText(a, b));
  const said = given.length ? given.reduce(bothTypes) : [];
  // Of the types it names only those that a value of its `enum` has can come; none in common is a mistake in the schema, and tells nothing.
  const ofValues = values.size ? bothTypes(said, [...values]) : said;
  const known = given.length ? (ofValues.length ? ofValues : said) : values.size ? [...values] : isObject ? ["object"] : isList ? ["array"] : [];
  if (isKnown && known.length) view.type = [...new Set([...known, ...(isNullable ? ["null"] : [])])].sort(byText).join("|");
  return view;
}

/** A schema whose fields are listed: in a part, at a path. */
export interface Listing {
  part: string;
  path: string;
  schemas: readonly unknown[];
  isRequired: boolean;
}

/** One field: its part, its path and its type. */
export type FieldRow = readonly [part: string, path: string, type: string];

/** Lists the fields of the contracts of one document; what it looked at once it remembers. */
export class FieldLister {
  private readonly views = new Map<unknown, PlaceView & { key: string }>();
  private readonly numbers = new Map<Obj, number>();

  constructor(private readonly doc: ContractDoc) {}

  private view(schemas: readonly unknown[]): PlaceView & { key: string } {
    const only = schemas.length === 1 && isObj(schemas[0]) ? schemas[0] : null;
    const known = only && this.views.get(only);
    if (known) return known;
    const view = viewOf(this.doc, schemas);
    const key = view.content
      .map((s) => this.numbers.get(s) ?? (this.numbers.set(s, this.numbers.size), this.numbers.size - 1))
      .sort((a, b) => a - b)
      .join(",");
    const made = { ...view, key };
    if (only) this.views.set(only, made);
    return made;
  }

  /** The fields of the parts, the nearest to the top first, at most `max`; `cut` when there may be more. */
  list(start: readonly Listing[], max: number): { rows: FieldRow[]; cut: boolean } {
    /** What a place is in, and what that is in: a schema that is met again inside itself is not listed again. */
    interface Inside {
      key: string;
      up: Inside | null;
    }
    const rows: FieldRow[] = [];
    let cut = false;
    let steps = 0;
    const todo: (Listing & { up: Inside | null })[] = [...start].sort((a, b) => byText(a.part, b.part) || byText(a.path, b.path)).map((l) => ({ ...l, up: null }));
    for (const { part, path, schemas, isRequired, up } of todo) {
      if (rows.length >= max || steps > FIELD_STEPS_MAX) return { rows, cut: true };
      if (path.length > CONTRACT_FIELD_PATH_MAX || part.length > CONTRACT_FIELD_PATH_MAX) {
        cut = true;
        continue;
      }
      const view = this.view(schemas);
      steps += view.steps;
      if (path !== "" && ((view.readOnly && isRequest(part)) || (view.writeOnly && part.startsWith("response")))) continue;
      let isInItself = false;
      for (let at = view.key ? up : null; at && !isInItself; at = at.up) isInItself = at.key === view.key;
      const type = isInItself ? UNKNOWN : view.type;
      rows.push([part, path, `${type}${isRequired ? "!" : ""}`]);
      if (type === UNKNOWN) continue;
      const inside: Inside = { key: view.key, up };
      const types = type.split("|");
      if (types.includes("object")) for (const [name, of] of view.properties) todo.push({ part, path: fieldPath(path, name), schemas: of, isRequired: view.required.has(name), up: inside });
      if (types.includes("array")) todo.push({ part, path: `${path}[]`, schemas: view.items, isRequired: false, up: inside });
    }
    return { rows, cut };
  }
}

/** Rows as they are stored: by part, then by path, both sorted. */
export function asFields(rows: readonly FieldRow[]): ContractFields {
  const parts = new Map<string, [string, string][]>();
  for (const [part, path, type] of rows) {
    const list = parts.get(part);
    if (list) list.push([path, type]);
    else parts.set(part, [[path, type]]);
  }
  const sorted = <T>(list: Iterable<[string, T]>): Record<string, T> => Object.fromEntries([...list].sort(([a], [b]) => byText(a, b)));
  return sorted([...parts].map(([part, list]): [string, Record<string, string>] => [part, sorted(list)]));
}

// ------------------------------------------------------------------ what breaks

const isRequest = (part: string): boolean => part.startsWith("request ");
const bare = (type: string): string => type.replace(/!$/, "");
/** Whether going from the type `a` to `b` breaks somebody: they send what is not taken any more, or get what could not come before. */
function isBreakingType(part: string, a: string, b: string): boolean {
  const [was, is] = [a.split("|"), b.split("|")];
  return isRequest(part) ? was.some((t) => !fits(is, t)) : is.some((t) => !fits(was, t));
}
/** An answer that says the call went well. */
const WENT_WELL = /^response(?: 2\w\w)?(?: \(|$)/;

/** What surely breaks somebody who used all of the old contract; the rules are at the top. */
export function compareShapes(before: FieldList, after: FieldList): ContractChange[] {
  const out: ContractChange[] = [];
  if (!before.fields || !after.fields) return out;
  const bodies = (f: ContractFields): string[] => Object.keys(f).filter((p) => p.startsWith("request body"));
  const keptBody = bodies(before.fields).some((p) => Object.hasOwn(after.fields ?? {}, p));
  for (const part of [...new Set([...Object.keys(before.fields), ...Object.keys(after.fields)])].sort(byText)) {
    if (part === SAMPLE_PART) continue;
    const had = (Object.hasOwn(before.fields, part) ? before.fields[part] : undefined) ?? {};
    const has = (Object.hasOwn(after.fields, part) ? after.fields[part] : undefined) ?? {};
    const was = (path: string): string | undefined => (Object.hasOwn(had, path) ? had[path] : undefined);
    const is = (path: string): string | undefined => (Object.hasOwn(has, path) ? has[path] : undefined);
    /** Whether what is in the object (or the list) at a place can be compared: the place did not break itself, could be one before and can now. Of a place that the lists do not hold nothing is known, and nothing stands against it. */
    const canHold = (up: string, holder: "array" | "object"): boolean => {
      const [a, b] = [was(up), is(up)];
      if (a === undefined && b === undefined) return true;
      if (a === undefined || b === undefined || bare(a) === UNKNOWN || bare(b) === UNKNOWN) return false;
      if (bare(a) === bare(b)) return true;
      return !isBreakingType(part, bare(a), bare(b)) && [a, b].every((t) => bare(t).split("|").includes(holder));
    };
    // Each place once: thousands of fields can be deep in the same ones.
    const places = { array: new Map<string, boolean>(), object: new Map<string, boolean>() };
    const isComparable = (path: string): boolean =>
      pathsAbove(path).every((up) => {
        const holder = path.startsWith("[]", up.length) ? "array" : "object";
        let can = places[holder].get(up);
        if (can === undefined) places[holder].set(up, (can = canHold(up, holder)));
        return can;
      });
    for (const path of [...new Set([...Object.keys(had), ...Object.keys(has)])].sort(byText)) {
      const [a, b] = [was(path), is(path)];
      if (!isComparable(path)) continue;
      if (b === undefined) {
        if (a !== undefined && !after.cut && !isRequest(part) && (path !== "" || WENT_WELL.test(part))) out.push({ kind: "removed-field", part, path, before: bare(a) });
        continue;
      }
      if (a !== undefined && bare(a) !== UNKNOWN && bare(b) !== UNKNOWN && isBreakingType(part, bare(a), bare(b))) out.push({ kind: "type-changed", part, path, before: bare(a), after: bare(b) });
      if (!isRequest(part) || !b.endsWith("!") || a?.endsWith("!")) continue;
      // Another way to send the body, beside one there was, asks nothing new of anybody.
      if (a === undefined && (before.cut || (path === "" && keptBody))) continue;
      out.push({ kind: "now-required", part, path, ...(a === undefined ? {} : { before: bare(a) }), after: bare(b) });
    }
  }
  return out;
}

/** The fields that one list has and the other does not, and those with another type, each as "part path": for words about a change that is not said to break anything, a sample's above all. */
export function fieldsApart(before: FieldList, after: FieldList): { added: string[]; gone: string[]; changed: string[] } {
  const flat = ({ fields }: FieldList): Map<string, string> =>
    new Map(Object.entries(fields ?? {}).flatMap(([part, list]) => Object.entries(list).map(([path, type]): [string, string] => [`${part} ${path}`, bare(type)])));
  const [a, b] = [flat(before), flat(after)];
  const missing = (from: Map<string, string>, x: Map<string, string>): string[] => [...x.keys()].filter((k) => !from.has(k)).sort(byText);
  return {
    added: before.cut ? [] : missing(a, b),
    gone: after.cut ? [] : missing(b, a),
    changed: [...a].flatMap(([k, type]) => (b.has(k) && b.get(k) !== type ? [k] : [])).sort(byText),
  };
}
