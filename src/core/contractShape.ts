/**
 * What a contract says (Wave 13): the fingerprint of an operation, a schema or a sample, its fields, and what of a change breaks the
 * ones who use it. Pure: the text or the document of one file in, no file and no network; contracts.ts reads the files.
 *
 * - The fingerprint is `1:` and the sha256 of the contract's one form (contractCanon.ts, which says what makes two contracts the same
 *   and what does not). "1" is the version of the form: a mark of another version cannot be compared.
 * - An operation is what its direction covers. `request`: the parameters (those of the path included), the body, what it consumes and
 *   the sign-in it needs. `response`: the answers, what it produces and what the service calls back. Both when no direction is given.
 *   `deprecated` and `x-…` of the operation are in each. Where the service runs (`servers`, `host`, `basePath`) is in none: the paths
 *   only help to find the operation of an endpoint.
 * - A parameter of the path counts by its place there and not by its name, which no call sends: "/orders/{id}" and "/orders/{orderId}"
 *   are the same operation, and a pointer to the one finds the other (`operationFinder`), unless a name went to another place
 *   (`isSamePlace`).
 * - A sample is its top level only: each key of a JSON object with its JSON type, of a list the keys of its first object.
 *
 * What the fields of a contract are, and which change to them breaks somebody, is in contractFields.ts.
 */

import { byText, ContractDoc, dataText, Forms, METHODS, own, saysSomething, sha256, TOO_LARGE, type Place } from "./contractCanon.js";
import { asFields, EITHER_WAY_PART, escaped, FieldLister, fieldPath, SAMPLE_PART, SHAPE_FIELDS_MAX, typeOf, type FieldList, type FieldRow, type Listing } from "./contractFields.js";
import { isSamePlace, pointerKey } from "./contractData.js";
import { isObj, ONE_LINE_BAD, type Obj } from "./util.js";
import { CONTRACT_FIELD_PATH_MAX, CONTRACT_FIELDS_MAX, type ContractDirection, type ContractFields } from "../shared/types.js";

export { compareShapes, fieldsApart, SHAPE_FIELDS_MAX, type FieldList } from "./contractFields.js";

/** The version of the form that a fingerprint is made from. */
export const SHAPE_VERSION = 1;
/** The most operations of one file. */
const OPERATIONS_MAX = 10_000;
/** The most parameters of all operations of one file, each counted where it is used: a list can be shared by every path. */
const PARAMETERS_MAX = 500_000;
/**
 * The most that is written anew for each operation, in characters (`repeatedOf`), over all operations of one file. A file of 1 MB comes
 * near it only when paths or operations share a long text or a long list through a `$ref`, which `shape` would then write thousands of
 * times in one step, past any budget and the memory of the process.
 */
const REPEATED_MAX = 5_000_000;
/** What one entry of an operation or of its answers weighs beside its texts. */
const ENTRY = 10;

export interface ContractShape {
  /** `<version>:<sha256>`. */
  hash: string;
  /** The fields a mark keeps: the first CONTRACT_FIELDS_MAX. */
  fields: ContractFields;
  /** `fields` does not hold all of them. Both are listed when they are asked for. */
  cut: boolean;
  /** All fields, up to SHAPE_FIELDS_MAX: what a mark is compared with. Listed when asked for. */
  whole: () => FieldList;
  /** Something it needs is in another file, which dp does not follow: a change there is not seen. */
  refsElsewhere: boolean;
}

/** Why there is no shape, in words that follow the name of the file and a colon ("it is too large to compare"). */
export interface ContractProblem {
  problem: string;
  /** The file was read, and what the pointer names is not in it. */
  gone?: true;
}

export const isProblem = (x: object): x is ContractProblem => "problem" in x;

// ------------------------------------------------------------------ the text of a file

const NOT_JSON = "it is not JSON, and dp reads JSON only: export it to JSON";

/** The document of a contract file, or why dp cannot use it. */
export function readContractText(text: string): ContractDoc | ContractProblem {
  let root: unknown;
  try {
    root = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return { problem: NOT_JSON };
  }
  return ContractDoc.of(root) ?? { problem: TOO_LARGE };
}

/** A text of a file as a sentence shows it: on one line, and not longer than a line. */
const shown = (text: string): string => `"${(text.length > 120 ? `${text.slice(0, 120)}…` : text).replace(new RegExp(ONE_LINE_BAD, "g"), " ")}"`;

// ------------------------------------------------------------------ a shape

type Form = { text: string; elsewhere: boolean };

/** A shape from the form of a contract and its fields: `list` gives the first `max` of them. */
function shapeOf(form: Form, list: (max: number) => { rows: readonly FieldRow[]; cut: boolean }): ContractShape {
  const fieldsTo = (max: number): { fields: ContractFields; cut: boolean } => {
    const { rows, cut } = list(max);
    return { fields: asFields(rows), cut };
  };
  let first: { fields: ContractFields; cut: boolean } | null = null;
  const kept = (): { fields: ContractFields; cut: boolean } => (first ??= fieldsTo(CONTRACT_FIELDS_MAX));
  return {
    hash: `${SHAPE_VERSION}:${sha256(form.text)}`,
    get fields() {
      return kept().fields;
    },
    get cut() {
      return kept().cut;
    },
    whole: () => fieldsTo(SHAPE_FIELDS_MAX),
    refsElsewhere: form.elsewhere,
  };
}

/** The form of a part of a document that was added to `forms`, or why there is none. */
function formOf(forms: Forms, node: ReturnType<Forms["add"]>): Form | ContractProblem {
  const form = forms.form(node);
  return "broken" in form ? { problem: `it has a $ref that leads nowhere: ${shown(form.broken)}` } : form;
}

// ------------------------------------------------------------------ a JSON Schema

/** The name of the part of a JSON Schema, by what it describes. */
const SCHEMA_PART: Record<ContractDirection, string> = { request: "request body", response: "response", message: "message", data: "data" };

/** The shape of the schema at a pointer; without one, of the whole document. */
export function schemaShape(doc: ContractDoc, pointer = "", direction?: ContractDirection): ContractShape | ContractProblem {
  const to = doc.at(pointer);
  if (!to) return { problem: `nothing is at ${shown(pointer)} in it`, gone: true };
  const schema = to.at;
  if (!isObj(schema) && typeof schema !== "boolean") return { problem: pointer ? `what is at ${shown(pointer)} in it is not a schema` : "it is not a schema" };
  // Nothing but definitions: dp cannot know which of them is meant, so all of them count.
  const isLibrary = pointer === "" && isObj(schema) && !saysSomething(schema) && ["$defs", "definitions"].some((key) => own(schema, key) !== undefined);
  const forms = new Forms(doc);
  const place: Place = isLibrary ? "library" : "schema";
  const form = formOf(forms, forms.add(schema, place));
  if (isProblem(form)) return form;
  const start = isLibrary ? [] : [{ part: direction ? SCHEMA_PART[direction] : EITHER_WAY_PART, path: "", schemas: [schema], isRequired: false }];
  const lister = new FieldLister(doc);
  return shapeOf(form, (max) => lister.list(start, max));
}

// ------------------------------------------------------------------ a sample

/** The shape of a sample: the names and types at its top level, never a value. */
export function sampleShape(text: string): ContractShape | ContractProblem {
  const doc = readContractText(text);
  if (isProblem(doc)) return doc.problem === NOT_JSON ? { problem: "it is not JSON" } : doc;
  const { root } = doc;
  if (typeof root !== "object" || root === null) return { problem: "it is not a JSON object or a list" };
  const isList = Array.isArray(root);
  const item: unknown = isList ? (root.find(isObj) ?? root[0]) : root;
  /** The type of the whole, and of what is in a list. */
  const types = isList ? [typeOf(root), ...(root.length ? [typeOf(item)] : [])] : [typeOf(root)];
  const names = isObj(item) ? Object.entries(item).map(([name, v]): [string, string] => [name, typeOf(v)]) : [];
  names.sort(([a], [b]) => byText(a, b));
  const rows = [...types.map((type, i): FieldRow => [SAMPLE_PART, i ? "[]" : "", type]), ...names.map(([name, type]): FieldRow => [SAMPLE_PART, fieldPath(isList ? "[]" : "", name), type])];
  const fit = rows.filter(([, path]) => path.length <= CONTRACT_FIELD_PATH_MAX);
  return shapeOf({ text: dataText([types, names]), elsewhere: false }, (max) => ({ rows: fit.slice(0, max), cut: Math.min(fit.length, max) < rows.length }));
}

// ------------------------------------------------------------------ an OpenAPI file

/** One operation of an OpenAPI file. */
export interface ContractOperation {
  /** In capitals. */
  method: string;
  /** As the file has it, with "{name}" for its parameters. */
  path: string;
  /** The JSON pointer to it: how a contract and a mark name it. */
  pointer: string;
  /** The paths of the servers it is behind ("/v1"). */
  bases: string[];
}

/** Finds the operation that a pointer leads to: the one there, else the one whose path has other names for the same parameters. Null when there is none, or two that differ in such names only. */
export type OperationFinder = (pointer: string) => ContractOperation | null;

const finders = new WeakMap<readonly ContractOperation[], OperationFinder>();

/** The finder of a list of operations, made once. */
export function operationFinder(operations: readonly ContractOperation[]): OperationFinder {
  let find = finders.get(operations);
  if (!find) {
    const byPointer = new Map(operations.map((op) => [op.pointer, op]));
    let alike: Map<string, ContractOperation | null> | null = null;
    find = (pointer) => {
      const there = byPointer.get(pointer);
      if (there) return there;
      if (!alike) {
        alike = new Map();
        for (const op of operations) {
          const key = pointerKey("openapi", op.pointer);
          alike.set(key, alike.has(key) ? null : op);
        }
      }
      const op = alike.get(pointerKey("openapi", pointer));
      return op && isSamePlace("openapi", op.pointer, pointer) ? op : null;
    };
    finders.set(operations, find);
  }
  return find;
}

/** The parameters of a path by their names, each with its place: "id" is the first of "/orders/{id}". */
const parametersOf = (path: string): Map<string, number> => new Map([...path.matchAll(/\{([^{}]*)\}/g)].map(([, name], i): [string, number] => [name!, i + 1]));

/** An operation put together: its parameters each once, and what counts for each direction. */
interface OperationParts {
  request: Obj;
  response: Obj;
  both: Obj;
  parameters: { where: unknown; name: string; parameter: Obj }[];
  /** A parameter is in another file. */
  missing: boolean;
}

type Side = "request" | "response" | "both";

/** The most servers of one list that are looked at, and the longest address and base: each path of a file is compared behind each of them. */
const SERVERS_MAX = 20;
const ADDRESS_MAX = 2000;
const BASE_MAX = 300;

/** The paths of the servers (a list of `{url, variables}`), without the "/" at the end; none for a server at the root, or with an address that nobody has. */
function basesOf(servers: unknown): string[] {
  const out = new Set<string>();
  for (const s of Array.isArray(servers) ? servers.slice(0, SERVERS_MAX) : []) {
    const url = isObj(s) ? own(s, "url") : undefined;
    if (!isObj(s) || typeof url !== "string" || url.length > ADDRESS_MAX) continue;
    const variables = own(s, "variables");
    const full = url.replace(/\{([^{}]*)\}/g, (as: string, name: string) => {
      const v = isObj(variables) ? own(variables, name) : undefined;
      const value = isObj(v) ? own(v, "default") : undefined;
      return typeof value === "string" && value.length <= BASE_MAX ? value : as;
    });
    const base = pathOnly(full);
    if (base && base.length <= BASE_MAX) out.add(base);
  }
  return [...out];
}

/** The path of an address, "/v1" for "https://api.example.com/v1/"; "" for none. */
function pathOnly(address: string): string {
  const path = address
    .replace(/^[A-Za-z][A-Za-z\d+.-]*:/, "")
    .replace(/^\/\/[^/?#]*/, "")
    .replace(/[?#].*$/s, "");
  const parts = path.split("/").filter(Boolean);
  return parts.length ? `/${parts.join("/")}` : "";
}

/** A way to sign in without what is only for readers: its description and the names of its scopes, of which an operation lists those it needs. */
const withoutWords = (v: unknown, depth = 0): unknown =>
  isObj(v) && depth < 3
    ? Object.fromEntries(
        Object.entries(v)
          .filter(([k]) => k !== "description" && k !== "scopes")
          .map(([k, x]) => [k, withoutWords(x, depth + 1)]),
      )
    : v;

/**
 * About how many characters an operation has that are its own each time it is used: the names and texts in it, its parameters' names (a
 * whole parameter that cannot be read) and, in 2.0, the content types. Objects are not counted: one that is shared is looked at once.
 */
function repeatedOf(doc: ContractDoc, root: Obj, isV2: boolean, item: Obj, op: unknown, sizes: Map<unknown, number>): number {
  const size = (v: unknown): number => {
    let n = sizes.get(v);
    if (n === undefined) sizes.set(v, (n = v === undefined ? 0 : JSON.stringify(v).length));
    return n;
  };
  const textOf = (v: unknown): number => (typeof v === "string" ? v.length : 0);
  let n = 0;
  for (const list of [own(item, "parameters"), isObj(op) ? own(op, "parameters") : undefined]) {
    for (const value of Array.isArray(list) ? list : []) {
      const to = doc.resolve(value);
      const parameter = !to.lost && isObj(to.at) ? to.at : null;
      const where = parameter && own(parameter, "in");
      // One that does not say where it goes is told apart by all it says (`partsOf`).
      n += parameter && typeof where === "string" ? ENTRY + where.length + textOf(own(parameter, "name")) : size(value);
    }
  }
  if (!isObj(op)) return n;
  for (const [key, v] of Object.entries(op)) {
    n += ENTRY + key.length + textOf(v);
    if ((key === "responses" || key === "callbacks") && isObj(v)) for (const [name, x] of Object.entries(v)) n += ENTRY + name.length + textOf(x);
  }
  if (isV2) for (const key of ["consumes", "produces"]) n += size(own(op, key) ?? own(root, key));
  return n;
}

/** An OpenAPI file, 3.x or 2.0: its operations, and the shape of each. */
export class OpenApiFile {
  /** Sorted by path, then method. */
  readonly operations: readonly ContractOperation[];
  /** The paths whose operations are in another file, which dp does not follow. */
  readonly pathsElsewhere: readonly string[];
  private readonly parts = new Map<ContractOperation, OperationParts>();
  private nodes: { forms: Forms; at: Map<Obj, ReturnType<Forms["add"]>> } | null = null;
  private readonly signIn = new Map<unknown, unknown[]>();
  /** A way to sign in without its words, and its text: each made once, however many operations name it. */
  private readonly schemes = new Map<unknown, unknown>();
  private readonly schemeTexts = new Map<unknown, string>();
  private readonly lister: FieldLister;

  private constructor(
    private readonly doc: ContractDoc,
    private readonly root: Obj,
    private readonly isV2: boolean,
  ) {
    const operations: ContractOperation[] = [];
    const elsewhere: string[] = [];
    const known = new Map<unknown, Map<string, OperationParts>>();
    /** By the list of servers, which many operations can share. */
    const bases = new Map<unknown, string[]>();
    const paths = own(root, "paths");
    const base = own(root, "basePath");
    const rootBases = isV2 ? (typeof base === "string" && pathOnly(base) ? [pathOnly(base)] : []) : basesOf(own(root, "servers"));
    for (const path of isObj(paths) ? Object.keys(paths).sort(byText) : []) {
      if (!path.startsWith("/")) continue;
      const to = doc.resolve((paths as Obj)[path]);
      if (to.lost === "elsewhere") elsewhere.push(path);
      const item = to.lost ? null : to.at;
      if (!isObj(item)) continue;
      const made = known.get(item) ?? new Map<string, OperationParts>();
      known.set(item, made);
      const parameters = parametersOf(path);
      for (const name of METHODS) {
        const op = own(item, name);
        if (!isObj(op)) continue;
        const servers = own(op, "servers") ?? own(item, "servers");
        if (servers !== undefined && !bases.has(servers)) bases.set(servers, basesOf(servers));
        const operation: ContractOperation = {
          method: name.toUpperCase(),
          path,
          pointer: `/paths/${path.replaceAll("~", "~0").replaceAll("/", "~1")}/${name}`,
          bases: bases.get(servers) ?? rootBases,
        };
        const like = JSON.stringify([name, ...parameters.keys()]);
        const parts = made.get(like) ?? this.partsOf(item, op, parameters);
        made.set(like, parts);
        operations.push(operation);
        this.parts.set(operation, parts);
      }
    }
    this.lister = new FieldLister(doc);
    this.operations = operations.sort((a, b) => byText(a.path, b.path) || byText(a.method, b.method));
    this.pathsElsewhere = elsewhere;
  }

  static of(doc: ContractDoc): OpenApiFile | ContractProblem {
    const { root } = doc;
    const version = isObj(root) ? own(root, "openapi") : undefined;
    const isV3 = typeof version === "string" && version.startsWith("3.");
    const isV2 = isObj(root) && own(root, "swagger") === "2.0";
    if (!isObj(root) || !(isV3 || isV2)) return { problem: "it is not an OpenAPI file of version 3 or 2.0" };
    const paths = own(root, "paths");
    let count = 0;
    let parameters = 0;
    let repeated = 0;
    const sizes = new Map<unknown, number>();
    const lengthOf = (o: Obj): number => {
      const list = own(o, "parameters");
      return Array.isArray(list) ? list.length : 0;
    };
    for (const item of isObj(paths) ? Object.values(paths) : []) {
      const to = doc.resolve(item);
      if (to.lost || !isObj(to.at)) continue;
      for (const m of METHODS) {
        const op = own(to.at, m);
        if (op === undefined) continue;
        count++;
        parameters += lengthOf(to.at) + (isObj(op) ? lengthOf(op) : 0);
        // Not when there are too many parameters already: going through them is work of its own.
        if (parameters <= PARAMETERS_MAX && repeated <= REPEATED_MAX) repeated += repeatedOf(doc, root, isV2, to.at, op, sizes);
      }
      if (count > OPERATIONS_MAX || parameters > PARAMETERS_MAX || repeated > REPEATED_MAX) return { problem: TOO_LARGE };
    }
    return new OpenApiFile(doc, root, isV2);
  }

  /** The operation a pointer leads to, or null (`operationFinder`). */
  operationAt(pointer: string): ContractOperation | null {
    return operationFinder(this.operations)(pointer);
  }

  /** The shape of the operation at a pointer, or of what it covers in one direction. */
  shape(pointer: string, direction?: ContractDirection): ContractShape | ContractProblem {
    const operation = this.operationAt(pointer);
    const parts = operation && this.parts.get(operation);
    if (!parts) return { problem: `no operation is at ${shown(pointer)} in it`, gone: true };
    const side: Side = direction === "request" || direction === "response" ? direction : "both";
    // All operations at once: they share most of what they refer to.
    if (!this.nodes) {
      const forms = new Forms(this.doc);
      const at = new Map<Obj, ReturnType<Forms["add"]>>();
      for (const p of new Set(this.parts.values())) for (const s of ["request", "response", "both"] as const) at.set(p[s], forms.add(p[s], "operation"));
      this.nodes = { forms, at };
    }
    const form = formOf(this.nodes.forms, this.nodes.at.get(parts[side])!);
    if (isProblem(form)) return form;
    const { list, missing } = this.listings(parts, side);
    return shapeOf(form, (max) => {
      const { rows, cut } = this.lister.list(list, max);
      // What is in another file counts as left out: nothing can be said of a field that is not there.
      return { rows, cut: cut || missing };
    });
  }

  /** `places`: of the parameters of its path (`parametersOf`). */
  private partsOf(item: Obj, op: Obj, places: ReadonlyMap<string, number>): OperationParts {
    // One of the operation takes the place of one of the path that has the same name and goes to the same place.
    const all = new Map<string, { value: unknown; where: unknown; name: string; parameter: Obj | null }>();
    let missing = false;
    for (const list of [own(item, "parameters"), own(op, "parameters")]) {
      for (const value of Array.isArray(list) ? list : []) {
        const to = this.doc.resolve(value);
        const parameter = !to.lost && isObj(to.at) ? to.at : null;
        if (to.lost) missing = true;
        const where = parameter && own(parameter, "in");
        const given = parameter && own(parameter, "name");
        // The name of a body is for readers, and letter case does not count in the name of a header.
        const called = typeof given !== "string" || where === "body" ? "" : where === "header" ? given.toLowerCase() : given;
        const name = where === "path" && places.has(called) ? `$${places.get(called)}` : called;
        all.set(parameter && typeof where === "string" ? `${where} ${name}` : `? ${dataText(value)}`, { value, where, name, parameter });
      }
    }
    const pick = (from: Obj, keys: readonly string[]): [string, unknown][] => keys.flatMap((k): [string, unknown][] => (own(from, k) === undefined ? [] : [[k, from[k]]]));
    const always = Object.entries(op).filter(([k]) => k === "deprecated" || k.startsWith("x-"));
    const hasBody = [...all.values()].some((p) => p.where === "body" || p.where === "formData");
    /** In version 2.0 the content types stand beside the answers and the body, or at the top for all operations. */
    const types = (key: string): [string, unknown][] => (this.isV2 ? pick({ [key]: own(op, key) ?? own(this.root, key) }, [key]) : []);
    const signIn = this.signInOf(own(op, "security") ?? own(this.root, "security"));
    const request: [string, unknown][] = [
      ...(all.size ? [["parameters", Object.fromEntries([...all].map(([key, p]) => [key, p.value]))] as [string, unknown]] : []),
      ...pick(op, ["requestBody"]),
      ...(hasBody ? types("consumes") : []),
      ...(signIn.length ? [["security", signIn] as [string, unknown]] : []),
    ];
    const response = [...pick(op, ["responses", "callbacks"]), ...types("produces")];
    return {
      request: Object.fromEntries([...always, ...request]),
      response: Object.fromEntries([...always, ...response]),
      both: Object.fromEntries([...always, ...request, ...response]),
      parameters: [...all.values()].flatMap(({ where, name, parameter }) => (parameter ? [{ where, name, parameter }] : [])),
      missing,
    };
  }

  /** The ways to sign in that an operation takes, each by what it is and not by its name, in one order. */
  private signInOf(security: unknown): unknown[] {
    if (!Array.isArray(security)) return [];
    const had = this.signIn.get(security);
    if (had) return had;
    const components = own(this.root, "components");
    const schemes = this.isV2 ? own(this.root, "securityDefinitions") : isObj(components) ? own(components, "securitySchemes") : undefined;
    const sorted = (list: unknown[]): unknown[] =>
      list
        .map((v): [string, unknown] => [dataText(v, this.schemeTexts), v])
        .sort(([a], [b]) => byText(a, b))
        .map(([, v]) => v);
    const ways = sorted(
      security.map((way: unknown) =>
        isObj(way)
          ? sorted(
              Object.entries(way).map(([name, scopes]) => {
                const to = this.doc.resolve(isObj(schemes) ? own(schemes, name) : undefined);
                if (!to.lost && to.at !== undefined && !this.schemes.has(to.at)) this.schemes.set(to.at, withoutWords(to.at));
                return [to.lost || to.at === undefined ? name : this.schemes.get(to.at), Array.isArray(scopes) ? sorted(scopes) : scopes];
              }),
            )
          : way,
      ),
    );
    this.signIn.set(security, ways);
    return ways;
  }

  /** Where the fields of an operation are. */
  private listings(parts: OperationParts, side: Side): { list: Listing[]; missing: boolean } {
    const list: Listing[] = [];
    let missing = false;
    /** The object at a value, or null; one in another file is missing. */
    const at = (value: unknown): Obj | null => {
      const to = this.doc.resolve(value);
      if (to.lost) missing = true;
      return !to.lost && isObj(to.at) ? to.at : null;
    };
    const content = (part: string, value: unknown, isRequired: boolean): void => {
      const taken = new Set<string>();
      for (const type of isObj(value) ? Object.keys(value).sort(byText) : []) {
        const isJson = type.split(";")[0]!.trim().toLowerCase() === "application/json" && !taken.has(part);
        const name = isJson ? part : `${part} (${/^[\w.+*/;= -]+$/.test(type) ? type : escaped(type)})`;
        taken.add(name);
        const media = at((value as Obj)[type]);
        list.push({ part: name, path: "", schemas: media ? [own(media, "schema")] : [], isRequired });
      }
    };
    if (side !== "response") {
      missing ||= parts.missing;
      const form: [string, Obj][] = [];
      for (const { where, name, parameter } of parts.parameters) {
        const isRequired = own(parameter, "required") === true;
        if (where === "formData") form.push([name, parameter]);
        else if (where === "body") list.push({ part: "request body", path: "", schemas: [own(parameter, "schema")], isRequired });
        else if (where === "query" || where === "path" || where === "header" || where === "cookie") {
          const inContent = own(parameter, "content");
          const media = isObj(inContent) ? at(Object.values(inContent)[0]) : null;
          // 2.0 has the type beside the name.
          const schema = this.isV2 ? withoutRequired(parameter) : media ? own(media, "schema") : own(parameter, "schema");
          list.push({ part: `request ${where}`, path: fieldPath("", name), schemas: [schema], isRequired });
        }
      }
      if (form.length) {
        const required = form.flatMap(([name, p]) => (own(p, "required") === true ? [name] : []));
        const schema = { type: "object", properties: Object.fromEntries(form.map(([name, p]) => [name, withoutRequired(p)])), required };
        list.push({ part: "request body", path: "", schemas: [schema], isRequired: required.length > 0 });
      }
      const body = own(parts.request, "requestBody");
      const at3 = body === undefined ? null : at(body);
      if (at3) content("request body", own(at3, "content"), own(at3, "required") === true);
    }
    if (side !== "request") {
      const responses = own(parts.response, "responses");
      for (const [status, value] of isObj(responses) ? Object.entries(responses) : []) {
        if (status.startsWith("x-")) continue;
        const answer = at(value);
        const part = `response ${/^\w+$/.test(status) ? status : escaped(status)}`;
        if (!answer) continue;
        if (own(answer, "schema") !== undefined) list.push({ part, path: "", schemas: [own(answer, "schema")], isRequired: false });
        content(part, own(answer, "content"), false);
      }
    }
    return { list, missing };
  }
}

/** A parameter of version 2.0 as a schema: its `required` is about itself. */
function withoutRequired(parameter: Obj): Obj {
  const { required: _, ...schema } = parameter;
  return schema;
}
