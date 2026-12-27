/**
 * The one form of a contract (Wave 13): what a JSON Schema or an operation of an OpenAPI file says, whatever way it is written down.
 * `contractShape.ts` makes the fingerprint of a contract from it. Pure: a parsed document in, texts out, no file and no network.
 *
 * What is guaranteed. Two contracts have the same form when they differ only in
 * - the order of keys, white space, and how a number is written (1.0 and 1);
 * - what is written in place and what is a definition with a `$ref` to it, at any depth, also for a definition that holds itself: one
 *   that is written out for a step or two before it refers to itself is the same as one that refers to itself at once, and it does not
 *   matter where a loop of definitions is entered;
 * - the names of definitions, the definitions nobody uses, `$id`, `$anchor`, and the key order inside a definition;
 * - words for readers: `description`, `title`, `summary`, `example`, `examples`, `$comment`, `externalDocs`, `operationId` and `tags`. They
 *   are left out where the format has them, never by name alone: a property that is called `description` stays, and so does the
 *   `operationId` of a link, which says where the link leads;
 * - the order and repeats in `required`, `enum` and `type`; a `type` that is a list of one; a `required` that is empty.
 * Anything else changes the form: a keyword dp does not know, `x-…`, `deprecated`, `default`, `format`, a limit, the order in `allOf`,
 * `oneOf` and `anyOf`. So a form can differ where the meaning does not (`allOf` with one member and that member itself); then dp says
 * "changed, impact unknown", which is safe. A name of a definition does count in one place, because there it is sent: a `discriminator`
 * whose `mapping` does not say a value uses the names of the members of its `oneOf` or `anyOf`.
 *
 * How. The definitions are not written out at each `$ref`, which can take for ever and never ends for a loop. The document is a graph:
 * one node for each object in each of its roles (`PLACES`), with an edge for each part, and a `$ref` that stands alone is an edge to
 * what it leads to. The text of a node that leads to no loop is made from the texts of its parts, once. The nodes that lead to a loop
 * are put in groups that say the same however far one follows them, as the states of an automaton are when it is made as small as it can
 * be; the form of such a node is the list of groups that can be reached from it, numbered in the order they are met. So the work grows
 * with the document and not with what it unfolds to.
 *
 * Limits. A document of more than SHAPE_VALUES_MAX values, or deeper than SHAPE_DEPTH_MAX, is too large, whatever part of it is asked
 * for, so that the answer never depends on what was asked before. A `$ref` to another file stays as its text (`elsewhere`): a change
 * there is not seen. A name that a `$ref` or a `$dynamicRef` gives is looked up in the whole document, not in the part that an inner
 * `$id` marks off. Numbers are read as JavaScript reads them: past 2^53 two that differ may look the same.
 */

import { createHash } from "node:crypto";
import { isObj, type Obj } from "./util.js";

/** The most values (objects, lists, texts, numbers…) of a document, and how deep they may be in each other. */
export const SHAPE_VALUES_MAX = 100_000;
export const SHAPE_DEPTH_MAX = 200;
/** The most steps for telling the nodes that lead to a loop apart: reached only by a file made for it. */
const LOOP_STEPS_MAX = 3_000_000;

export const TOO_LARGE = "it is too large to compare";

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf-8").digest("hex");

export const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A value of an object's own key: a name such as "constructor" is never found in what every object has. */
export const own = (o: Obj, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);

// ------------------------------------------------------------------ the document and its references

/** Where a reference leads: a value of the document, another file, or nowhere. */
export type Lead = { at: unknown; lost?: undefined } | { lost: "elsewhere" | "nowhere" };

const ELSEWHERE: Lead = { lost: "elsewhere" };
const NOWHERE: Lead = { lost: "nowhere" };

/** A name that two places of the document have. */
const TWICE = Symbol("twice");

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The parts of a JSON pointer ("/paths/~1orders/get"), or null when it is none. */
function pointerParts(pointer: string): string[] | null {
  if (pointer === "") return [];
  return pointer.startsWith("/")
    ? pointer
        .slice(1)
        .split("/")
        .map((p) => p.replaceAll("~1", "/").replaceAll("~0", "~"))
    : null;
}

/** A parsed document that is small enough to compare. */
export class ContractDoc {
  private readonly leads = new Map<string, Lead>();
  private readonly ends = new Map<unknown, Lead>();
  /** What the document calls itself: a `$ref` may say it before the "#". */
  private readonly id: string | null;

  private constructor(
    readonly root: unknown,
    private readonly anchors: ReadonlyMap<string, unknown>,
  ) {
    const id = isObj(root) ? (own(root, "$id") ?? own(root, "id")) : null;
    this.id = typeof id === "string" && id !== "" ? id.replace(/#$/, "") : null;
  }

  /** The document, or null when it has too many values or is too deep. Goes through it once, without calling itself. */
  static of(root: unknown): ContractDoc | null {
    const anchors = new Map<string, unknown>();
    const name = (anchor: unknown, at: unknown): void => {
      if (typeof anchor === "string") anchors.set(anchor, anchors.has(anchor) ? TWICE : at);
    };
    let level: unknown[] = [root];
    let values = 1;
    for (let depth = 0; level.length; depth++) {
      if (depth > SHAPE_DEPTH_MAX) return null;
      const next: unknown[] = [];
      for (const at of level) {
        if (typeof at !== "object" || at === null) continue;
        const inside = Object.values(at);
        if ((values += inside.length) > SHAPE_VALUES_MAX) return null;
        for (const v of inside) next.push(v);
        if (Array.isArray(at)) continue;
        name(own(at as Obj, "$anchor"), at);
        name(own(at as Obj, "$dynamicAnchor"), at);
        for (const key of ["$id", "id"]) {
          const id = own(at as Obj, key);
          if (typeof id === "string" && id.startsWith("#")) name(id.slice(1), at);
        }
      }
      level = next;
    }
    return new ContractDoc(root, anchors);
  }

  /** The value at a JSON pointer, or null when it leads nowhere. */
  at(pointer: string): { at: unknown } | null {
    const parts = pointerParts(pointer);
    if (!parts) return null;
    let at = this.root;
    for (const p of parts) {
      if (Array.isArray(at)) at = /^(0|[1-9]\d{0,8})$/.test(p) ? at[Number(p)] : undefined;
      else at = isObj(at) ? own(at, p) : undefined;
      if (at === undefined) return null;
    }
    return { at };
  }

  /** Where the text of a `$ref` leads. */
  lead(ref: string): Lead {
    let to = this.leads.get(ref);
    if (to === undefined) this.leads.set(ref, (to = this.look(ref)));
    return to;
  }

  private look(ref: string): Lead {
    const hash = ref.indexOf("#");
    const file = hash === -1 ? ref : ref.slice(0, hash);
    if (file !== "" && file !== this.id) return ELSEWHERE;
    const name = hash === -1 ? "" : decoded(ref.slice(hash + 1));
    if (name === "" || name.startsWith("/")) return this.at(name) ?? NOWHERE;
    const at = this.anchors.get(name);
    return at === undefined || at === TWICE ? NOWHERE : { at };
  }

  /** What a value is when it is a `$ref`, or several one after the other: the object at the end, or why there is none. What else stands beside a `$ref` is not looked at. */
  resolve(value: unknown): Lead {
    const way = new Set<unknown>();
    let to: Lead = { at: value };
    while (!to.lost && isObj(to.at)) {
      const ref = own(to.at, "$ref");
      if (typeof ref !== "string") break;
      const known: Lead | undefined = way.has(to.at) ? NOWHERE : this.ends.get(to.at);
      way.add(to.at);
      to = known ?? this.lead(ref);
      if (known) break;
    }
    for (const at of way) this.ends.set(at, to);
    return to;
  }
}

// ------------------------------------------------------------------ the roles of an object

/** What an object is in a contract, which says what its keys mean. */
export type Place = keyof typeof PLACES;

/** How the value of a key is read: a list whose order and repeats do not count, or objects in a role (one, or a list), by name when `named`. */
type Reading = "set" | { place: string; named?: true };

const one = (place: string): Reading => ({ place });
const named = (place: string): Reading => ({ place, named: true });

/** The words for readers, which no role of an object needs. */
const FOR_READERS = ["description", "title", "summary", "example", "examples", "$comment", "externalDocs", "operationId", "tags"];
/** What only gives a name to a schema, and the definitions, which count where something refers to them. */
const NAMING = ["$id", "id", "$anchor", "$dynamicAnchor", "$defs", "definitions"];
const OF_NO_USE: ReadonlySet<string> = new Set(FOR_READERS);

const PARAMETER: Record<string, Reading> = { schema: one("schema"), content: named("media"), items: one("schema"), type: "set", enum: "set" };
const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;

/** A role: how the keys are read that have parts (every other one is data, and stays as it is), and what is left out beside the words for readers. */
interface Role {
  keys: Record<string, Reading>;
  /** For an object whose keys are names. */
  every?: Reading;
  drop?: readonly string[];
  /** Words for readers elsewhere that say something here. */
  keep?: readonly string[];
}

const PLACES = {
  schema: {
    keys: {
      type: "set",
      enum: "set",
      required: "set",
      properties: named("schema"),
      patternProperties: named("schema"),
      dependentSchemas: named("schema"),
      dependencies: named("schema"),
      ...Object.fromEntries(
        [
          ...["items", "prefixItems", "additionalItems", "unevaluatedItems", "contains", "additionalProperties", "unevaluatedProperties", "propertyNames"],
          ...["allOf", "anyOf", "oneOf", "not", "if", "then", "else", "contentSchema"],
        ].map((key) => [key, one("schema")]),
      ),
    },
    drop: NAMING,
  },
  /** A document that is only definitions: there the names are all there is. */
  library: { keys: { $defs: named("schema"), definitions: named("schema") }, drop: ["$id", "id", "$anchor", "$dynamicAnchor"] },
  /** One operation, as contractShape.ts puts it together: each parameter once, by where it goes and its name. */
  operation: { keys: { parameters: named("parameter"), requestBody: one("body"), responses: named("response"), callbacks: named("callback"), consumes: "set", produces: "set" } },
  parameter: { keys: PARAMETER, drop: ["name", "in"] },
  header: { keys: PARAMETER },
  body: { keys: { content: named("media") } },
  response: { keys: { schema: one("schema"), headers: named("header"), content: named("media"), links: named("link") } },
  media: { keys: { schema: one("schema"), encoding: named("encoding") } },
  encoding: { keys: { headers: named("header") } },
  link: { keys: {}, keep: ["operationId"] },
  /** What the service calls: paths by an expression, each with operations as the file has them. */
  callback: { keys: {}, every: one("path") },
  path: { keys: { parameters: one("listed"), ...Object.fromEntries(METHODS.map((m) => [m, one("called")])) } },
  called: { keys: { parameters: one("listed"), requestBody: one("body"), responses: named("response"), callbacks: named("callback") } },
  /** A parameter in a list: its name and where it goes are part of it. */
  listed: { keys: PARAMETER },
} satisfies Record<string, Role>;

export { METHODS };

const ROLES = new Map<string, { keys: ReadonlyMap<string, Reading>; every?: Reading; drop: ReadonlySet<string> }>(
  Object.entries(PLACES as Record<string, Role>).map(([place, { keys, every, drop, keep }]) => [
    place,
    { keys: new Map(Object.entries(keys)), every, drop: new Set([...[...OF_NO_USE].filter((k) => !keep?.includes(k)), ...(drop ?? [])]) },
  ]),
);

/** Whether a schema says anything itself, beside its name, its dialect and its definitions. */
export const saysSomething = (schema: Obj): boolean => Object.keys(schema).some((k) => k !== "$schema" && !ROLES.get("schema")?.drop.has(k));

// ------------------------------------------------------------------ the graph

/** One object in one role. */
interface Node {
  /** What it says itself, and the names of its parts. */
  says: string[];
  /** Its parts, by name. */
  to: { name: string; node: Node }[];
  /** Who has it as a part, once for each time. */
  from: Node[];
  /** How many of its parts have no text yet. */
  open: number;
  /** Its form, when it leads to no loop. */
  text: string | null;
  /** For one that leads to a loop: what it says with the forms of its other parts, those of its parts that lead to a loop, and its group. */
  own: string;
  loops: Node[];
  group: number;
  /** A reference that leads nowhere, in it or in what it leads to. */
  broken: string | null;
  elsewhere: boolean;
}

/** Texts up to this length stand for themselves, longer ones by their sha256. A form starts with "<", a value of JSON never with "#". */
const SHORT = 80;
const short = (text: string): string => (text.length <= SHORT ? text : `#${sha256(text)}`);

/** Data of a document as one text, whatever the order of its keys. It is no deeper than the document, so it may call itself; `known` keeps what was made before. */
export function dataText(value: unknown, known: Map<unknown, string> = new Map()): string {
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "null";
  let text = known.get(value);
  if (text === undefined) {
    text = Array.isArray(value)
      ? `[${value.map((v) => dataText(v, known)).join(",")}]`
      : `{${Object.entries(value)
          .sort(([a], [b]) => byText(a, b))
          .map(([k, v]) => `${JSON.stringify(k)}:${dataText(v, known)}`)
          .join(",")}}`;
    known.set(value, (text = short(text)));
  }
  return text;
}

/** The form of one contract, or what is wrong with it. */
export type Form = { text: string; elsewhere: boolean } | { broken: string } | { problem: string };

/** The forms of the parts of one document. Every part that will be asked for is given to `add` before the first call of `form`. */
export class Forms {
  private readonly nodes: Node[] = [];
  private readonly known = new Map<string, Map<unknown, Node>>();
  private readonly todo: (() => void)[] = [];
  private readonly texts = new Map<unknown, string>();
  private settled = false;
  private tooLarge = false;

  constructor(private readonly doc: ContractDoc) {}

  add(value: unknown, place: Place): Node {
    const node = this.nodeAt(value, place);
    for (let next = this.todo.pop(); next; next = this.todo.pop()) next();
    return node;
  }

  private node(says: string[] = []): Node {
    const node: Node = { says, to: [], from: [], open: 0, text: null, own: "", loops: [], group: 0, broken: null, elsewhere: false };
    this.nodes.push(node);
    return node;
  }

  private link(from: Node, name: string, node: Node): void {
    from.to.push({ name, node });
    from.open++;
    node.from.push(from);
  }

  private data(value: unknown): string {
    return dataText(value, this.texts);
  }

  /** The node of a value in a role; that of what it leads to when it is nothing but a `$ref`. */
  private nodeAt(value: unknown, place: string): Node {
    const known = this.known.get(place) ?? new Map<unknown, Node>();
    this.known.set(place, known);
    const role = ROLES.get(place)!;
    const way = new Set<unknown>();
    const done = (node: Node): Node => {
      for (const at of way) known.set(at, node);
      return node;
    };
    for (let at = value; ;) {
      if (!isObj(at)) return done(this.node([`=${this.data(at)}`]));
      const had = known.get(at);
      if (had) return done(had);
      const ref = own(at, "$ref");
      if (typeof ref !== "string" || Object.keys(at).some((k) => k !== "$ref" && !role.drop.has(k))) {
        const node = this.node();
        way.add(at);
        const object = at;
        this.todo.push(() => this.fill(node, object, place));
        return done(node);
      }
      const to = way.has(at) ? NOWHERE : this.doc.lead(ref);
      way.add(at);
      if (to.lost) return done(this.leadless(ref, to.lost));
      at = to.at;
    }
  }

  private leadless(ref: string, to: "elsewhere" | "nowhere"): Node {
    const node = this.node([`"$ref"@${JSON.stringify(ref)}`]);
    if (to === "elsewhere") node.elsewhere = true;
    else node.broken = ref;
    return node;
  }

  /** What an object says in its role, and its parts. */
  private fill(node: Node, value: Obj, place: string): void {
    const role = ROLES.get(place)!;
    for (const key of Object.keys(value)) {
      if (role.drop.has(key)) continue;
      const v = value[key];
      const name = JSON.stringify(key);
      if (typeof v === "string" && (key === "$ref" || key === "$dynamicRef" || key === "$recursiveRef")) {
        const to = this.doc.lead(v);
        this.link(node, name, to.lost ? this.leadless(v, to.lost) : this.nodeAt(to.at, place));
      } else if (key === "discriminator" && place === "schema" && isObj(v)) this.discriminator(node, value, v);
      else this.part(node, name, v, role.keys.get(key) ?? role.every);
    }
  }

  private part(node: Node, name: string, v: unknown, reading: Reading | undefined): void {
    if (reading === undefined || (reading === "set" && !Array.isArray(v) && name !== '"type"')) node.says.push(`${name}:${this.data(v)}`);
    else if (reading === "set") {
      const set = [...new Set((Array.isArray(v) ? v : [v]).map((x) => this.data(x)))].sort(byText);
      if (set.length || name !== '"required"') node.says.push(`${name}:(${set.join(",")})`);
    } else if (reading.named && isObj(v)) {
      node.says.push(`${name}{}`);
      for (const [k, x] of Object.entries(v)) this.link(node, `${name}.${JSON.stringify(k)}`, this.nodeAt(x, reading.place));
    } else if (Array.isArray(v)) {
      node.says.push(`${name}[${v.length}]`);
      v.forEach((x, i) => this.link(node, `${name}.${i}`, this.nodeAt(x, reading.place)));
    } else this.link(node, name, this.nodeAt(v, reading.place));
  }

  /** What tells the members of a `oneOf` apart: a property, and which of its values means which schema. The values are sent, so they count, also where they are the names of definitions. */
  private discriminator(node: Node, schema: Obj, v: Obj): void {
    const { mapping, ...rest } = v;
    node.says.push(`"discriminator":${this.data(rest)}`);
    const told = new Set<unknown>();
    if (isObj(mapping)) {
      for (const [value, ref] of Object.entries(mapping)) {
        const name = `"discriminator".${JSON.stringify(value)}`;
        if (typeof ref !== "string") {
          node.says.push(`${name}:${this.data(ref)}`);
          continue;
        }
        // The name of a schema is allowed in place of a reference to it.
        const byName: Lead | null = this.doc.at(`/components/schemas/${ref.replaceAll("~", "~0").replaceAll("/", "~1")}`);
        const to = byName ?? this.doc.lead(ref);
        if (!to.lost) told.add(to.at);
        this.link(node, name, to.lost ? this.leadless(ref, to.lost) : this.nodeAt(to.at, "schema"));
      }
    }
    for (const key of ["oneOf", "anyOf"]) {
      const members = own(schema, key);
      if (!Array.isArray(members)) continue;
      members.forEach((m: unknown, i) => {
        const ref = isObj(m) ? own(m, "$ref") : undefined;
        if (typeof ref !== "string") return;
        const to = this.doc.lead(ref);
        if (to.lost || told.has(to.at)) return;
        node.says.push(`"discriminator"."${key}".${i}:${JSON.stringify(ref.slice(ref.lastIndexOf("/") + 1))}`);
      });
    }
  }

  // ---------------------------------------------------------------- their texts

  /** Gives each node that leads to no loop its text, from the ones that have no parts up, and puts the others in groups. */
  private settle(): void {
    if (this.settled) return;
    this.settled = true;
    for (const n of this.nodes) {
      n.says.sort(byText);
      n.to.sort((a, b) => byText(a.name, b.name));
    }
    const ready = this.nodes.filter((n) => n.open === 0);
    for (const n of ready) {
      n.text = short(`<${[...n.says, ...n.to.map((t) => `${t.name}=${t.node.text}`)].join(",")}>`);
      for (const { node } of n.to) {
        n.broken ??= node.broken;
        n.elsewhere ||= node.elsewhere;
      }
      for (const p of n.from) if (--p.open === 0) ready.push(p);
    }
    this.group(this.nodes.filter((n) => n.text === null));
  }

  /** Puts nodes in groups: first those that say the same, then again and again only those whose parts are in the same groups, until no group falls apart. */
  private group(nodes: readonly Node[]): void {
    if (!nodes.length) return;
    const regroup = (key: (n: Node) => string): number => {
      const groups = new Map<string, number>();
      const at = nodes.map((n) => {
        const k = key(n);
        let g = groups.get(k);
        if (g === undefined) groups.set(k, (g = groups.size));
        return g;
      });
      nodes.forEach((n, i) => (n.group = at[i]!));
      return groups.size;
    };
    let steps = 0;
    for (const n of nodes) {
      n.own = short(`<${[...n.says, ...n.to.map((t) => `${t.name}=${t.node.text ?? "*"}`)].join(",")}>`);
      n.loops = n.to.flatMap((t) => (t.node.text === null ? [t.node] : []));
      steps += n.loops.length + 1;
    }
    let count = regroup((n) => n.own);
    for (let left = LOOP_STEPS_MAX - steps; ; left -= steps) {
      if (left < 0) {
        this.tooLarge = true;
        return;
      }
      const next = regroup((n) => `${n.group}:${n.loops.map((k) => k.group).join(",")}`);
      if (next === count) return;
      count = next;
    }
  }

  /** The form of a part that was added. */
  form(node: Node): Form {
    this.settle();
    if (node.text !== null) return node.broken !== null ? { broken: node.broken } : { text: node.text, elsewhere: node.elsewhere };
    if (this.tooLarge) return { problem: TOO_LARGE };
    // One node stands for its group: the others say the same.
    const numbers = new Map([[node.group, 0]]);
    const met = [node];
    const rows: string[] = [];
    let elsewhere = false;
    for (const n of met) {
      const broken = n.broken ?? n.to.find((t) => t.node.text !== null && t.node.broken !== null)?.node.broken;
      if (broken !== undefined && broken !== null) return { broken };
      elsewhere ||= n.elsewhere || n.to.some((t) => t.node.text !== null && t.node.elsewhere);
      const parts = n.loops.map((k) => {
        let at = numbers.get(k.group);
        if (at === undefined) {
          numbers.set(k.group, (at = met.length));
          met.push(k);
        }
        return at;
      });
      rows.push(`${n.own}(${parts.join(",")})`);
    }
    return { text: rows.join(";"), elsewhere };
  }
}
