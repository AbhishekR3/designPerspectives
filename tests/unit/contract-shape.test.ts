/** What a contract file says: which contracts are the same (the fingerprint), hostile files, the operations of an OpenAPI file, the fields, samples, and which changes surely break somebody. */

import { describe, expect, test } from "vitest";
import { SHAPE_DEPTH_MAX, SHAPE_VALUES_MAX } from "../../src/core/contractCanon.js";
import {
  compareShapes,
  fieldsApart,
  isProblem,
  OpenApiFile,
  operationFinder,
  readContractText,
  sampleShape,
  schemaShape,
  SHAPE_FIELDS_MAX,
  type ContractProblem,
  type ContractShape,
} from "../../src/core/contractShape.js";
import { contractChangesText, fieldsApartText } from "../../src/shared/contractText.js";
import { CONTRACT_FIELD_PATH_MAX, CONTRACT_FIELDS_MAX, type ContractDirection, type ContractFields } from "../../src/shared/types.js";

type Obj = Record<string, unknown>;

const good = <T extends object>(x: T | ContractProblem): T => {
  if (isProblem(x)) throw new Error(x.problem);
  return x;
};
const problem = (x: object): string => (isProblem(x) ? x.problem : "none");
const textOf = (doc: unknown): string => (typeof doc === "string" ? doc : JSON.stringify(doc));

/** The shape of a schema, or why there is none. */
const trySchema = (doc: unknown, pointer = "", direction?: ContractDirection): ContractShape | ContractProblem => {
  const read = readContractText(textOf(doc));
  return isProblem(read) ? read : schemaShape(read, pointer, direction);
};
const schema = (doc: unknown, pointer = "", direction?: ContractDirection): ContractShape => good(trySchema(doc, pointer, direction));
const hash = (doc: unknown, pointer = ""): string => schema(doc, pointer).hash;
/** The fields of a message. */
const message = (doc: unknown): ContractFields => schema(doc, "", "message").fields;

const tryApi = (doc: unknown): OpenApiFile | ContractProblem => {
  const read = readContractText(textOf(doc));
  return isProblem(read) ? read : OpenApiFile.of(read);
};
const api = (doc: unknown): OpenApiFile => good(tryApi(doc));
const ORDER = "/paths/~1orders~1{id}/get";

const str = { type: "string" };
const object = (properties: Obj, required: string[] = [], more: Obj = {}): Obj => ({ type: "object", properties, ...(required.length ? { required } : {}), ...more });
/** An OpenAPI 3 file with one operation, GET /orders/{id}; `more` goes to the top of the file, `item` to the path. */
const v3 = (operation: Obj, more: Obj = {}, item: Obj = {}): Obj => ({ openapi: "3.0.3", info: { title: "Shop", version: "1" }, paths: { "/orders/{id}": { ...item, get: operation } }, ...more });
const json = (s: unknown): Obj => ({ content: { "application/json": { schema: s } } });
const answer = (s: unknown): Obj => ({ responses: { 200: { description: "ok", ...json(s) } } });
const hashOf = (doc: unknown, direction?: ContractDirection): string => good(api(doc).shape(ORDER, direction)).hash;
const fieldsOf = (doc: unknown, direction?: ContractDirection): ContractFields => good(api(doc).shape(ORDER, direction)).fields;

// ------------------------------------------------------------------ the same contract

describe("the same fingerprint", () => {
  const order = object({ id: str, total: { type: "number" }, customer: object({ name: str }, ["name"]) }, ["id", "total"]);

  test("a version and a sha256, for the order of keys, white space and a byte order mark", () => {
    const other = { required: ["total", "id"], properties: { customer: object({ name: str }, ["name"]), total: { type: "number" }, id: str }, type: "object" };
    expect(hash(order)).toMatch(/^1:[0-9a-f]{64}$/);
    expect(hash(other)).toBe(hash(order));
    expect(hash(`\uFEFF\n${JSON.stringify(order, null, 4)}\n`)).toBe(hash(order));
    expect(hash('{"type":"number","minimum":1.0}')).toBe(hash('{"minimum":1,"type":"number"}'));
  });

  test("a definition with a $ref and the same thing in place, whatever the definition is called", () => {
    const customer = object({ name: str }, ["name"]);
    const within = object({ a: customer, b: { type: "array", items: customer } });
    const byRef = (name: string, key: string): Obj => ({
      ...object({ a: { $ref: `#/${key}/${name}` }, b: { type: "array", items: { $ref: `#/${key}/${name}` } } }),
      [key]: { [name]: customer, Unused: str },
    });
    expect(hash(byRef("Customer", "$defs"))).toBe(hash(within));
    expect(hash(byRef("Kunde", "definitions"))).toBe(hash(within));
    expect(hash({ $ref: "#/$defs/A", $defs: { A: { $ref: "#/$defs/B" }, B: customer } })).toBe(hash(customer));
  });

  test("a pointer with escapes and percent signs, an anchor and the name of the document itself", () => {
    const doc = (ref: string): Obj => ({ $id: "https://example.com/order.json", ...object({ a: { $ref: ref } }), $defs: { "a/b~c d": { $anchor: "here", ...str } } });
    const inPlace = hash(object({ a: str }));
    for (const ref of ["#/$defs/a~1b~0c%20d", "#here", "https://example.com/order.json#here"]) expect(hash(doc(ref)), ref).toBe(inPlace);
  });

  test("a definition that holds itself: named, written out for a step, and entered at another place", () => {
    const node = (next: string): Obj => object({ v: str, next: { $ref: next } });
    const one = hash({ $ref: "#/$defs/N", $defs: { N: node("#/$defs/N") } });
    expect(hash({ ...node("#/$defs/N"), $defs: { N: node("#/$defs/N") } })).toBe(one);
    expect(hash({ ...object({ v: str, next: node("#/$defs/N") }), $defs: { N: node("#/$defs/N") } })).toBe(one);
    expect(hash(node("#"))).toBe(one);
    const pair = { A: node("#/$defs/B"), B: node("#/$defs/A") };
    expect(hash({ $ref: "#/$defs/A", $defs: pair })).toBe(one);
    expect(hash({ $ref: "#/$defs/B", $defs: pair })).toBe(one);
    // The names inside it still count, and so does how the loop goes on.
    expect(hash({ $ref: "#/$defs/N", $defs: { N: object({ v: str, next2: { $ref: "#/$defs/N" } }) } })).not.toBe(one);
    expect(hash({ $ref: "#/$defs/A", $defs: { A: node("#/$defs/B"), B: object({ v: { type: "number" }, next: { $ref: "#/$defs/A" } }) } })).not.toBe(one);
  });

  test("words for readers, where the format has them", () => {
    const plain = { ...object({ id: str }), $defs: {} };
    const told = { $comment: "x", title: "Order", description: "An order", examples: [{ id: "1" }], ...object({ id: { ...str, description: "Its number", example: "42", title: "ID" } }) };
    expect(hash(told)).toBe(hash(plain));
    const op = (more: Obj): Obj => v3({ responses: { 200: { description: "ok", ...json(object({ id: str })) } }, ...more });
    expect(hashOf(op({ summary: "Get it", description: "…", operationId: "getOrder", tags: ["orders"], externalDocs: { url: "https://example.com" } }))).toBe(hashOf(op({})));
  });

  test("the order and repeats in required, enum and type", () => {
    expect(hash({ type: ["string", "null"], enum: ["a", "b", null] })).toBe(hash({ type: ["null", "string", "string"], enum: [null, "b", "a", "b"] }));
    expect(hash({ type: ["string"] })).toBe(hash(str));
    expect(hash({ type: "object", required: [] })).toBe(hash({ type: "object" }));
  });
});

/** Small random contracts, the same ones on every run, against what they unfold to. */
test("random definitions that hold each other: the same exactly when they unfold to the same", () => {
  let seed = 7;
  const random = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
  type Defs = Record<string, Obj>;
  const part = (n: number): Obj => [{ type: "array", items: { type: "string" } }, str, { type: "integer" }][random(7)] ?? { $ref: `#/$defs/D${random(n)}` };
  const definition = (n: number): Obj => object(Object.fromEntries(Array.from({ length: 1 + random(3) }, (_, i) => [`p${i}`, part(n)])), random(3) ? [] : ["p0"]);
  const at = (defs: Defs, s: Obj): Obj => (typeof s.$ref === "string" ? defs[s.$ref.slice(8)]! : s);
  const inside = (s: Obj): [string, Obj][] => Object.entries((s.properties ?? {}) as Defs);
  const unfold = (defs: Defs, s: Obj, depth: number): unknown => {
    const to = at(defs, s);
    return depth ? [to.type, to.required ?? [], inside(to).map(([k, v]) => [k, unfold(defs, v, depth - 1)])] : "…";
  };
  /** Some of the references written out, one in another. */
  const inPlace = (defs: Defs, s: Obj, times: number): Obj => {
    if (s.$ref && (!times || random(2))) return s;
    const to = at(defs, s);
    return to.properties ? { ...to, properties: Object.fromEntries(inside(to).map(([k, v]): [string, Obj] => [k, inPlace(defs, v, s.$ref ? times - 1 : times)])) } : to;
  };
  const start = { $ref: "#/$defs/D0" };
  let alike = 0;
  for (let round = 0; round < 400; round++) {
    const n = 1 + random(4);
    const defs: Defs = Object.fromEntries(Array.from({ length: n }, (_, i) => [`D${i}`, definition(n)]));
    const one = schema({ ...start, $defs: defs }, "", "message");
    const text = JSON.stringify({ ...inPlace(defs, start, 3), $defs: Object.fromEntries(Object.entries(defs).map(([k, v]) => [k, inPlace(defs, v, 1)])) }).replace(/D(\d)/g, "Other$1");
    const other = schema(text, "", "message");
    expect(other.hash, text).toBe(one.hash);
    expect([...compareShapes(one.whole(), other.whole()), ...compareShapes(other.whole(), one.whole())], text).toEqual([]);
    const changed: Defs = { ...defs, [`D${random(n)}`]: definition(n) };
    const isAlike = JSON.stringify(unfold(defs, start, 8)) === JSON.stringify(unfold(changed, start, 8));
    expect(hash({ ...start, $defs: changed }) === one.hash, JSON.stringify([defs, changed])).toBe(isAlike);
    if (isAlike) alike++;
  }
  expect(alike).toBeGreaterThan(50);
  expect(alike).toBeLessThan(350);
});

describe("another fingerprint", () => {
  const base = object({ id: str, n: { type: "integer" } }, ["id"]);
  test.each([
    ["a type", object({ id: str, n: { type: "number" } }, ["id"])],
    ["a new field", object({ id: str, n: { type: "integer" }, x: str }, ["id"])],
    ["a field that is gone", object({ id: str }, ["id"])],
    ["what is required", object({ id: str, n: { type: "integer" } }, ["id", "n"])],
    ["a limit", object({ id: { ...str, maxLength: 5 }, n: { type: "integer" } }, ["id"])],
    ["a format", object({ id: { ...str, format: "uuid" }, n: { type: "integer" } }, ["id"])],
    ["a value it may have", object({ id: { ...str, enum: ["a"] }, n: { type: "integer" } }, ["id"])],
    ["a default", object({ id: { ...str, default: "a" }, n: { type: "integer" } }, ["id"])],
    ["deprecated", object({ id: { ...str, deprecated: true }, n: { type: "integer" } }, ["id"])],
    ["an x- word", object({ id: { ...str, "x-secret": true }, n: { type: "integer" } }, ["id"])],
    ["a word dp does not know", { ...base, newKeyword: 1 }],
    ["what else it may hold", { ...base, additionalProperties: false }],
    ["the dialect", { ...base, $schema: "https://json-schema.org/draft/2020-12/schema" }],
  ])("for %s", (_, other) => expect(hash(other)).not.toBe(hash(base)));

  test("for the order in allOf, oneOf and anyOf, and for what stands beside a $ref", () => {
    for (const key of ["allOf", "oneOf", "anyOf"]) expect(hash({ [key]: [str, { type: "number" }] }), key).not.toBe(hash({ [key]: [{ type: "number" }, str] }));
    const beside = (more: Obj): Obj => ({ ...object({ a: { $ref: "#/$defs/A", ...more } }), $defs: { A: str } });
    expect(hash(beside({ maxLength: 3 }))).not.toBe(hash(beside({})));
    expect(hash(beside({ description: "words" }))).toBe(hash(beside({})));
  });

  test("a property is no word for readers because of its name", () => {
    for (const name of ["description", "title", "example", "tags", "$comment", "$id", "definitions"]) {
      expect(hash(object({ id: str, [name]: str })), name).not.toBe(hash(object({ id: str })));
      expect(hash(object({ id: str, [name]: str })), name).not.toBe(hash(object({ id: str, [name]: { type: "number" } })));
    }
    expect(message(object({ description: str }))).toEqual({ message: { "": "object", description: "string" } });
    // A default is data: what is called "description" there is sent.
    expect(hash({ default: { description: "a" } })).not.toBe(hash({ default: { description: "b" } }));
  });

  test("a name that every object has is a name like any other", () => {
    const hostile = '{"type":"object","properties":{"__proto__":{"type":"string"},"constructor":{"type":"number"},"toString":{"type":"boolean"}},"required":["__proto__"]}';
    expect(message(hostile)).toEqual({ message: { "": "object", '["__proto__"]': "string!", constructor: "number", toString: "boolean" } });
    expect(hash(hostile)).not.toBe(hash('{"type":"object","properties":{"constructor":{"type":"number"},"toString":{"type":"boolean"}},"required":["__proto__"]}'));
    expect(problem(trySchema({ $ref: "#/constructor" }))).toContain("leads nowhere");
    expect(({} as Obj).polluted).toBeUndefined();
    expect(hash('{"__proto__":{"polluted":1}}')).not.toBe(hash("{}"));
  });

  test("the names of the members where they are sent: a discriminator without a mapping", () => {
    const pet = (names: [string, string], mapping?: Obj): Obj => ({
      oneOf: names.map((n) => ({ $ref: `#/$defs/${n}` })),
      discriminator: { propertyName: "kind", ...(mapping ? { mapping } : {}) },
      $defs: { [names[0]]: object({ a: str }), [names[1]]: object({ b: str }) },
    });
    expect(hash(pet(["Cat", "Dog"]))).not.toBe(hash(pet(["Kitty", "Dog"])));
    expect(hash(pet(["Cat", "Dog"], { cat: "#/$defs/Cat", dog: "#/$defs/Dog" }))).toBe(hash(pet(["Kitty", "Doggo"], { cat: "#/$defs/Kitty", dog: "#/$defs/Doggo" })));
    expect(hash(pet(["Cat", "Dog"], { cat: "#/$defs/Cat", dog: "#/$defs/Dog" }))).not.toBe(hash(pet(["Cat", "Dog"], { cat: "#/$defs/Dog", dog: "#/$defs/Cat" })));
  });
});

// ------------------------------------------------------------------ what cannot be read

describe("a schema dp cannot use", () => {
  test("says why", () => {
    expect(problem(readContractText("openapi: 3.0.0\npaths: {}\n"))).toBe("it is not JSON, and dp reads JSON only: export it to JSON");
    expect(problem(trySchema("[1, 2]"))).toBe("it is not a schema");
    expect(trySchema({ $defs: { A: str } }, "/$defs/B")).toEqual({ problem: 'nothing is at "/$defs/B" in it', gone: true });
    expect(problem(trySchema({ $defs: { A: str } }, "/$defs/A/type"))).toBe('what is at "/$defs/A/type" in it is not a schema');
    const broken = trySchema(object({ a: { $ref: "#/$defs/Gone" } }));
    expect(broken).toEqual({ problem: 'it has a $ref that leads nowhere: "#/$defs/Gone"' });
    expect(problem(trySchema(object({ a: { $ref: `#/${"x\n\u202e".repeat(100)}` } })))).toMatch(/^it has a \$ref that leads nowhere: "[^\n\u202e]{100,130}"$/);
    // A loop of references with nothing in it.
    expect(problem(trySchema({ $ref: "#/$defs/A", $defs: { A: { $ref: "#/$defs/B" }, B: { $ref: "#/$defs/A" } } }))).toContain("leads nowhere");
  });

  test("a broken $ref counts only where it is used", () => {
    expect(hash({ ...object({ a: str }), $defs: { Unused: { $ref: "#/nowhere" } } })).toBe(hash(object({ a: str })));
    expect(problem(trySchema({ $ref: "#/$defs/N", $defs: { N: object({ next: { $ref: "#/$defs/N" }, x: { $ref: "#/nowhere" } }) } }))).toContain('"#/nowhere"');
  });

  test("a $ref to another file is told, and is not followed", () => {
    const far = schema(object({ a: { $ref: "other.json#/$defs/A" }, b: str }), "", "message");
    expect(far.refsElsewhere).toBe(true);
    expect(far.fields).toEqual({ message: { "": "object", a: "?", b: "string" } });
    expect(far.hash).not.toBe(hash(object({ a: { $ref: "other.json#/$defs/B" }, b: str })));
    expect(schema(object({ b: str })).refsElsewhere).toBe(false);
    expect(schema({ $ref: "#/$defs/N", $defs: { N: object({ next: { $ref: "#/$defs/N" }, far: { $ref: "far.json" } }) } }).refsElsewhere).toBe(true);
  });

  test("a document of definitions only: all of them count, and a pointer means one", () => {
    const library = (more: Obj): Obj => ({ $defs: { Order: object({ id: str }), ...more } });
    expect(schema(library({})).fields).toEqual({});
    expect(hash(library({ Other: str }))).not.toBe(hash(library({})));
    expect(hash(library({ Other: str }), "/$defs/Order")).toBe(hash(object({ id: str })));
  });
});

describe("a file made to do harm", () => {
  /** Runs it, and says how long that may take: far more than it needs, far less than for ever. */
  const quick = <T>(run: () => T): T => {
    const start = performance.now();
    const made = run();
    expect(performance.now() - start).toBeLessThan(5000);
    return made;
  };
  const LARGE = "it is too large to compare";

  test("definitions that unfold to 2^60 fields", () => {
    const bomb = (at: (ref: Obj) => Obj): Obj => ({
      $ref: "#/$defs/a0",
      $defs: Object.fromEntries([...Array.from({ length: 60 }, (_, i) => [`a${i}`, at({ $ref: `#/$defs/a${i + 1}` })] as const), ["a60", str] as const]),
    });
    const wide = quick(() => schema(bomb((ref) => object({ x: ref, y: ref }))));
    expect(wide.cut).toBe(true);
    expect(quick(() => wide.whole()).cut).toBe(true);
    expect(quick(() => schema(bomb((ref) => ({ allOf: [ref, ref] }))))).toMatchObject({ fields: { schema: { "": "string" } } });
    // One value at the far end still counts.
    const other = bomb((ref) => object({ x: ref, y: ref }));
    (other.$defs as Obj).a60 = { type: "number" };
    expect(quick(() => hash(other))).not.toBe(wide.hash);
  });

  test("a long text that thousands of paths share, which every operation would write again", () => {
    // Each path names its parameter differently, so nothing that is made for one path serves another.
    const shared = (item: Obj): unknown => ({ openapi: "3.0.3", x: item, paths: Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`/p/{n${i}}`, { $ref: "#/x" }])) });
    const long = "x".repeat(100_000);
    for (const item of [
      { get: {}, parameters: [long] },
      { get: { parameters: [{ q: long }] } },
      { get: { parameters: [{ in: "header", name: long }] } },
      { get: { [`x-${long}`]: 1 } },
      { get: { "x-a": long } },
      { get: { responses: { 200: long } } },
    ])
      expect(quick(() => problem(tryApi(shared(item))))).toBe(LARGE);
    expect(problem(tryApi({ swagger: "2.0", consumes: [long], paths: (shared({ get: {} }) as Obj).paths, x: { get: {} } }))).toBe(LARGE);
    // What is shared as an object is looked at once: a long description in a parameter of every operation is no reason.
    const header = { name: "trace", in: "header", description: long, schema: str };
    expect(isProblem(tryApi(shared({ get: { parameters: [header], ...answer(str) } })))).toBe(false);
  });

  test("a way to sign in that is long, and that thousands of operations name", () => {
    const paths = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`/p${i}`, { get: { security: [{ a: [] }] } }]));
    const doc = { openapi: "3.0.3", components: { securitySchemes: { a: { type: "x".repeat(400_000) } } }, paths };
    // Written again for each operation, this takes many seconds in one step.
    const file = quick(() => api(doc));
    expect(isProblem(quick(() => file.shape("/paths/~1p0/get")))).toBe(false);
  });

  test("100,000 lists or objects in each other", () => {
    expect(quick(() => problem(readContractText("[".repeat(100_000) + "]".repeat(100_000))))).toBe(LARGE);
    expect(quick(() => problem(readContractText('{"not":'.repeat(100_000) + "{}" + "}".repeat(100_000))))).toBe(LARGE);
  });

  test("the limits: so many values and so deep, wherever in the file they are", () => {
    const deep = (n: number): string => '{"not":'.repeat(n) + "{}" + "}".repeat(n);
    expect(isProblem(trySchema(deep(SHAPE_DEPTH_MAX)))).toBe(false);
    expect(problem(trySchema(deep(SHAPE_DEPTH_MAX + 1)))).toBe(LARGE);
    const many = (n: number): string => JSON.stringify({ type: "string", enum: Array.from({ length: n }, (_, i) => i) });
    expect(isProblem(quick(() => trySchema(many(SHAPE_VALUES_MAX - 3))))).toBe(false);
    expect(problem(trySchema(many(SHAPE_VALUES_MAX - 2)))).toBe(LARGE);
    expect(problem(trySchema(`{"$defs":{"A":{"type":"string"},"B":${many(SHAPE_VALUES_MAX)}}}`, "/$defs/A"))).toBe(LARGE);
  });

  test("a long loop of definitions, and thousands that lead to each other", () => {
    const loop: Obj = Object.fromEntries(Array.from({ length: 15_000 }, (_, i) => [`a${i}`, { items: { $ref: `#/$defs/a${(i + 1) % 15_000}` }, ...(i ? {} : { minItems: 1 }) }]));
    expect(quick(() => problem(trySchema({ $ref: "#/$defs/a0", $defs: loop })))).toBe(LARGE);
    const web: Obj = Object.fromEntries(
      Array.from({ length: 1500 }, (_, i) => [
        `a${i}`,
        object({ ...Object.fromEntries(Array.from({ length: 12 }, (_x, k) => [`f${k}`, { $ref: `#/$defs/a${(i * 7 + k * 13 + 1) % 1500}` }])), [`own${i}`]: str }),
      ]),
    );
    const doc = { ...object(Object.fromEntries(Object.keys(web).map((name) => [name, { $ref: `#/$defs/${name}` }]))), $defs: web };
    expect(quick(() => schema(doc).whole()).cut).toBe(true);
  });

  test("a chain of 14,000 references", () => {
    const n = 14_000;
    const chain = Object.fromEntries([...Array.from({ length: n }, (_, i) => [`a${i}`, { $ref: `#/$defs/a${i + 1}` }] as const), [`a${n}`, str] as const]);
    const doc = { ...object(Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, { $ref: `#/$defs/a${i}` }]))), $defs: chain };
    expect(quick(() => hash(doc))).toBe(quick(() => hash(object(Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, str]))))));
  });

  test("a path of a field with many brackets is compared in linear time", () => {
    const path = `a${"[]".repeat(100_000)}["${"\\".repeat(100_000)}`;
    quick(() => compareShapes({ fields: { message: { [path]: "string" } } }, { fields: { message: {} } }));
  });

  test("thousands of fields deep in places whose types changed: each place is looked at once, whatever a mark says of it", () => {
    const deep = Array.from({ length: 95 }, () => "a");
    const places = (type: string): [string, string][] => ["", ...deep.map((_, i) => deep.slice(0, i + 1).join("."))].map((p) => [p, type]);
    const leaves = Array.from({ length: 4_900 }, (_, i): [string, string] => [`${deep.join(".")}.f${i}`, "string"]);
    const long = Array.from({ length: 1_400 }, () => "object").join("|");
    const [was, is] = [Object.fromEntries([...places(long), ...leaves]), Object.fromEntries([...places("object"), ...leaves.slice(1)])];
    const changes = quick(() => compareShapes({ fields: { message: was } }, { fields: { message: is } }));
    expect(changes).toEqual([{ kind: "removed-field", part: "message", path: `${deep.join(".")}.f0`, before: "string" }]);
  });
});

// ------------------------------------------------------------------ an OpenAPI file

describe("an OpenAPI file", () => {
  test("lists its operations, by path and method, with the paths of its servers", () => {
    const file = api({
      openapi: "3.1.0",
      servers: [{ url: "https://{host}.example.com/{version}/", variables: { version: { default: "v1" }, host: { default: "api" } } }, { url: "/" }],
      paths: {
        "/b": { post: {}, get: {}, summary: "x", "x-get": {}, parameters: [] },
        "/a~b/{c}": { servers: [{ url: "/own" }], trace: {}, get: { servers: [] } },
        "x-paths": { get: {} },
        "/far": { $ref: "paths.json#/far" },
        "/same": { $ref: "#/paths/~1b" },
      },
    });
    expect(file.operations).toEqual([
      { method: "GET", path: "/a~b/{c}", pointer: "/paths/~1a~0b~1{c}/get", bases: [] },
      { method: "TRACE", path: "/a~b/{c}", pointer: "/paths/~1a~0b~1{c}/trace", bases: ["/own"] },
      { method: "GET", path: "/b", pointer: "/paths/~1b/get", bases: ["/v1"] },
      { method: "POST", path: "/b", pointer: "/paths/~1b/post", bases: ["/v1"] },
      { method: "GET", path: "/same", pointer: "/paths/~1same/get", bases: ["/v1"] },
      { method: "POST", path: "/same", pointer: "/paths/~1same/post", bases: ["/v1"] },
    ]);
    expect(file.pathsElsewhere).toEqual(["/far"]);
    expect(file.operationAt("/paths/~1b/get")).toBe(file.operations[2]);
    for (const no of ["/paths/~1b/put", "/paths/~1b", "", "paths/~1b/get", "/paths/~1b/get/x", "/constructor"]) expect(file.operationAt(no), no).toBeNull();
  });

  test("2.0 has one base path", () => {
    const file = api({ swagger: "2.0", host: "api.example.com", basePath: "/v2/", paths: { "/orders": { get: {} } } });
    expect(file.operations.map((o) => o.bases)).toEqual([["/v2"]]);
    expect(api({ swagger: "2.0", basePath: "/", paths: { "/orders": { get: {} } } }).operations[0]?.bases).toEqual([]);
  });

  test("what is no such file, or has no such operation, is told", () => {
    for (const no of [{}, { openapi: "4.0.0" }, { swagger: "1.2" }, { openapi: 3 }, "[]", '"3.0.0"']) expect(problem(tryApi(no)), textOf(no)).toBe("it is not an OpenAPI file of version 3 or 2.0");
    expect(api({ openapi: "3.0.0" }).operations).toEqual([]);
    expect(api(v3({})).shape("/paths/~1orders/get")).toEqual({ problem: 'no operation is at "/paths/~1orders/get" in it', gone: true });
    expect(problem(api(v3(answer({ $ref: "#/components/schemas/Gone" }))).shape(ORDER))).toBe('it has a $ref that leads nowhere: "#/components/schemas/Gone"');
    // Only the operation that needs it is not to be read.
    const doc = v3(answer({ $ref: "#/components/schemas/Gone" }));
    (doc.paths as Obj)["/ok"] = { get: answer(str) };
    expect(isProblem(api(doc).shape("/paths/~1ok/get"))).toBe(false);
  });

  test("a direction has its own part of the operation", () => {
    const doc = (limit: number, field: string): Obj => v3({ parameters: [{ name: "limit", in: "query", schema: { type: "integer", maximum: limit } }], ...answer(object({ [field]: str })) });
    const [a, moreIn, moreOut] = [doc(1, "a"), doc(2, "a"), doc(1, "b")];
    expect(hashOf(a, "response")).toBe(hashOf(moreIn, "response"));
    expect(hashOf(a, "request")).not.toBe(hashOf(moreIn, "request"));
    expect(hashOf(a, "request")).toBe(hashOf(moreOut, "request"));
    expect(hashOf(a, "response")).not.toBe(hashOf(moreOut, "response"));
    expect(new Set([a, moreIn, moreOut].map((d) => hashOf(d))).size).toBe(3);
    expect(Object.keys(fieldsOf(a))).toEqual(["request query", "response 200"]);
  });

  test("parameters in any order, of the path or of the operation, and the names of components, are the same", () => {
    const id = { name: "id", in: "path", required: true, schema: str };
    const limit = { name: "limit", in: "query", schema: { type: "integer" } };
    const base = hashOf(v3({ parameters: [id, limit], ...answer(str) }));
    expect(hashOf(v3({ parameters: [limit, id], ...answer(str) }))).toBe(base);
    expect(hashOf(v3({ parameters: [limit], ...answer(str) }, {}, { parameters: [id] }))).toBe(base);
    // The one of the operation takes the place of the one of the path.
    expect(hashOf(v3({ parameters: [limit, id], ...answer(str) }, {}, { parameters: [{ ...id, schema: { type: "integer" } }] }))).toBe(base);
    expect(hashOf(v3({ parameters: [{ $ref: "#/components/parameters/P" }, id], ...answer(str) }, { components: { parameters: { P: limit } } }))).toBe(base);
    expect(hashOf(v3({ parameters: [id], ...answer(str) }))).not.toBe(base);
    // Letter case does not count in the name of a header, but does in a query.
    const named = (where: string, name: string): string => hashOf(v3({ parameters: [{ name, in: where, schema: str }], ...answer(str) }));
    expect(named("header", "X-Trace")).toBe(named("header", "x-trace"));
    expect(named("query", "Page")).not.toBe(named("query", "page"));
  });

  test("what a parameter of the path is called is no part of it; its place and its type are", () => {
    const at = (path: string, ...names: [string, Obj][]) => {
      const file = api({ openapi: "3.0.3", paths: { [path]: { get: { parameters: names.map(([name, schema]) => ({ name, in: "path", required: true, schema })), ...answer(str) } } } });
      return good(file.shape(file.operations[0]!.pointer));
    };
    const num = { type: "integer" };
    const base = at("/shops/{shop}/orders/{id}", ["shop", str], ["id", num]);
    expect(base.fields["request path"]).toEqual({ $1: "string!", $2: "integer!" });
    expect(at("/shops/{shopId}/orders/{orderId}", ["orderId", num], ["shopId", str]).hash).toBe(base.hash);
    expect(at("/shops/{shop}/orders/{id}", ["shop", num], ["id", str]).hash).not.toBe(base.hash);
    // One that the path does not have keeps its name.
    expect(at("/shops/{shop}", ["shop", str], ["old", str]).fields["request path"]).toEqual({ $1: "string!", old: "string!" });
    expect(contractChangesText([{ kind: "type-changed", part: "request path", path: "$2", before: "integer", after: "string" }])).toBe("parameter 2 of the path was integer and is string now");
    expect(fieldsApartText({ added: ["request path $1"], gone: [], changed: [] })).toBe("New: parameter 1 of the path.");
  });

  test("an operation is found under other names of its parameters, unless two could be meant", () => {
    const file = (...paths: string[]): OpenApiFile => api({ openapi: "3.0.3", paths: Object.fromEntries(paths.map((p) => [p, { get: answer(str) }])) });
    const asked = "/paths/~1orders~1{id}/get";
    const found = (...paths: string[]): string | undefined => operationFinder(file(...paths).operations)(asked)?.path;
    expect(found("/orders/{id}", "/orders/{orderId}")).toBe("/orders/{id}");
    expect(found("/orders", "/orders/{orderId}")).toBe("/orders/{orderId}");
    expect(found("/orders/{orderId}", "/orders/{key}")).toBeUndefined();
    expect(found("/orders", "/orders/latest", "/orders/{id}/lines")).toBeUndefined();
  });

  test("the operation that a link of an answer leads to is part of it", () => {
    const linked = (link: Obj): Obj => v3({ responses: { 200: { description: "ok", ...json(str), links: { next: link } } } });
    expect(hashOf(linked({ operationId: "a" }))).not.toBe(hashOf(linked({ operationId: "b" })));
    expect(hashOf(linked({ operationId: "a", description: "words" }))).toBe(hashOf(linked({ operationId: "a" })));
    // The name of the operation itself is not.
    expect(hashOf(v3({ operationId: "a", ...answer(str) }))).toBe(hashOf(v3(answer(str))));
  });

  test("where the service runs is no part of it; signing in, x- words and deprecated are", () => {
    const base = v3(answer(str));
    expect(hashOf({ ...base, servers: [{ url: "https://x.example.com/v9" }], info: { title: "Other", version: "2" } })).toBe(hashOf(base));
    expect(hashOf(v3({ ...answer(str), deprecated: true }), "response")).not.toBe(hashOf(base, "response"));
    expect(hashOf(v3({ ...answer(str), "x-limit": 3 }), "request")).not.toBe(hashOf(base, "request"));
    const secured = (name: string, scheme: Obj, scopes: string[] = []): Obj => v3(answer(str), { security: [{ [name]: scopes }], components: { securitySchemes: { [name]: scheme } } });
    const key = { type: "apiKey", in: "header", name: "X-Key" };
    expect(hashOf(secured("a", key), "request")).not.toBe(hashOf(base, "request"));
    expect(hashOf(secured("a", key), "response")).toBe(hashOf(base, "response"));
    expect(hashOf(secured("b", { ...key, description: "words" }))).toBe(hashOf(secured("a", key)));
    expect(hashOf(secured("a", { type: "http", scheme: "bearer" }))).not.toBe(hashOf(secured("a", key)));
    expect(hashOf(v3({ ...answer(str), security: [] }, { security: [{ a: [] }], components: { securitySchemes: { a: key } } }))).toBe(hashOf(base));
  });

  test("the fields of 3.x: parameters by where they go, bodies, answers and content types", () => {
    const doc = v3(
      {
        parameters: [
          { name: "id", in: "path", required: true, schema: str },
          { name: "page", in: "query", schema: { type: "integer" } },
          { name: "X-Trace", in: "header", schema: str },
          { name: "filter", in: "query", required: true, content: { "application/json": { schema: object({ state: str }) } } },
        ],
        requestBody: {
          required: true,
          content: { "application/json": { schema: object({ id: { ...str, readOnly: true }, secret: { ...str, writeOnly: true }, note: str }, ["secret"]) }, "text/csv": { schema: str } },
        },
        responses: {
          200: json({ type: "array", items: object({ id: { ...str, readOnly: true }, secret: { ...str, writeOnly: true } }, ["id"]) }),
          "4XX": json({ $ref: "#/components/schemas/Problem" }),
          default: { description: "nothing in it" },
        },
      },
      { components: { schemas: { Problem: object({ title: str }) } } },
    );
    expect(fieldsOf(doc)).toEqual({
      "request path": { $1: "string!" },
      "request query": { filter: "object!", "filter.state": "string", page: "integer" },
      "request header": { "x-trace": "string" },
      "request body": { "": "object!", note: "string", secret: "string!" },
      "request body (text/csv)": { "": "string!" },
      "response 200": { "": "array", "[]": "object", "[].id": "string!" },
      "response 4XX": { "": "object", title: "string" },
    });
  });

  test("the fields of 2.0: a body, a form, a parameter with its type, and answers with a schema", () => {
    const v2 = (operation: Obj): Obj => ({
      swagger: "2.0",
      consumes: ["application/json"],
      produces: ["application/json"],
      paths: { "/orders/{id}": { get: operation } },
      definitions: { Order: object({ id: str }, ["id"]) },
    });
    const doc = v2({
      parameters: [
        { name: "whatever", in: "body", required: true, schema: { $ref: "#/definitions/Order" } },
        { name: "ids", in: "query", type: "array", items: { type: "integer" } },
      ],
      responses: { 200: { description: "ok", schema: { $ref: "#/definitions/Order" } } },
    });
    expect(fieldsOf(doc)).toEqual({
      "request body": { "": "object!", id: "string!" },
      "request query": { ids: "array", "ids[]": "integer" },
      "response 200": { "": "object", id: "string!" },
    });
    expect(fieldsOf(v2({ parameters: [{ name: "file", in: "formData", type: "file", required: true }] }), "request")).toEqual({ "request body": { "": "object!", file: "file!" } });
    expect(fieldsOf(v2({ parameters: [{ name: "note", in: "formData", type: "string" }] }), "request")).toEqual({ "request body": { "": "object", note: "string" } });
    // The content types of the file belong to the operation, each to its direction.
    expect(hashOf({ ...doc, consumes: ["text/xml"] }, "request")).not.toBe(hashOf(doc, "request"));
    expect(hashOf({ ...doc, consumes: ["text/xml"] }, "response")).toBe(hashOf(doc, "response"));
  });

  test("a parameter in another file: the operation is known, its fields are not all", () => {
    const shape = good(api(v3({ parameters: [{ $ref: "common.json#/page" }], ...answer(str) })).shape(ORDER));
    expect(shape).toMatchObject({ refsElsewhere: true, cut: true });
    expect(shape.whole().cut).toBe(true);
  });
});

// ------------------------------------------------------------------ fields

describe("the fields", () => {
  test("paths, types, and what must be there", () => {
    expect(
      message(
        object(
          {
            items: { type: "array", items: object({ id: str }, ["id"]) },
            "a.b": str,
            "with space": object({ x: str }),
            when: { type: ["string", "null"] },
            old: { type: "string", nullable: true },
          },
          ["items", "a.b"],
        ),
      ),
    ).toEqual({
      message: {
        "": "object",
        items: "array!",
        "items[]": "object",
        "items[].id": "string!",
        '["a.b"]': "string!",
        '["with space"]': "object",
        '["with space"].x': "string",
        when: "null|string",
        old: "null|string",
      },
    });
  });

  test("allOf is put together, and a choice with nothing is the thing or null", () => {
    const doc = { allOf: [object({ a: str }, ["a"]), { properties: { b: { $ref: "#/$defs/B" } }, required: ["b"] }], $defs: { B: { type: "integer" } } };
    expect(message(doc)).toEqual({ message: { "": "object", a: "string!", b: "integer!" } });
    expect(message(object({ a: { anyOf: [str, { type: "null" }] } }))).toEqual({ message: { "": "object", a: "null|string" } });
    expect(message({ properties: { a: { enum: ["x", 1] } } })).toEqual({ message: { "": "object", a: "number|string" } });
  });

  test('"?" where dp does not compare', () => {
    const places = {
      oneOf: { oneOf: [str, { type: "number" }] },
      anyOf: { anyOf: [object({ x: str }), object({ y: str })] },
      not: { type: "string", not: { enum: ["a"] } },
      patterns: { type: "object", patternProperties: { "^x": str } },
      nothing: {},
      any: true,
      never: false,
      strange: { type: "date" },
    };
    expect(message(object(places))).toEqual({ message: { "": "object", ...Object.fromEntries(Object.keys(places).map((k) => [k, "?"])) } });
  });

  test("never a value: no default, no example, no choice, no limit", () => {
    const shape = schema(object({ a: { type: "string", default: "s3cret", enum: ["s3cret", "t0ken"], example: "s3cret", const: "s3cret", pattern: "s3cret", maxLength: 4711 } }));
    expect(JSON.stringify([shape.fields, shape.whole()])).not.toMatch(/s3cret|t0ken|4711/);
  });

  test("the first ones to the top are kept, and what is left out is told", () => {
    const n = CONTRACT_FIELDS_MAX;
    const wide = (count: number): ContractShape => schema(object(Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${i}`, object({ deep: str })]))), "", "message");
    const big = wide(n);
    expect(Object.keys(big.fields.message ?? {})).toHaveLength(n);
    expect(Object.keys(big.fields.message ?? {}).some((p) => p.includes("deep"))).toBe(false);
    expect(big.cut).toBe(true);
    expect(big.whole().cut).toBe(false);
    expect(Object.keys(big.whole().fields?.message ?? {})).toHaveLength(2 * n + 1);
    expect(wide(10).cut).toBe(false);
    expect(wide(SHAPE_FIELDS_MAX).whole().cut).toBe(true);
    const long = schema(object({ ["x".repeat(CONTRACT_FIELD_PATH_MAX + 1)]: str, ["y".repeat(CONTRACT_FIELD_PATH_MAX)]: str }), "", "message");
    expect(long.cut).toBe(true);
    expect(Object.keys(long.fields.message ?? {})).toEqual(["", "y".repeat(CONTRACT_FIELD_PATH_MAX)]);
  });

  test("the same bytes whatever the order in the file", () => {
    const [a, b] = [object({ b: str, a: object({ d: str, c: str }) }), object({ a: object({ c: str, d: str }), b: str })];
    expect(JSON.stringify(message(a))).toBe(JSON.stringify(message(b)));
  });

  test("a control character in a name is written out", () => {
    const [path = ""] = Object.keys(message(object({ "a\n\u202eb": str })).message ?? {}).filter(Boolean);
    expect(path).toBe('["a\\n\\u202eb"]');
  });
});

// ------------------------------------------------------------------ samples

describe("a sample", () => {
  const sample = (text: string): ContractShape => good(sampleShape(text));
  test("is the names and types at its top level, never a value", () => {
    const shape = sample('{"id": "s3cret", "n": 1, "on": true, "list": [1], "in": {"deep": 1}, "none": null}');
    expect(shape.fields).toEqual({ sample: { "": "object", id: "string", in: "object", list: "array", n: "number", none: "null", on: "boolean" } });
    expect(sample('{"none":null,"in":{"other":[]},"list":[],"on":false,"n":2,"id":""}').hash).toBe(shape.hash);
    expect(sample('{"id": 1, "n": 1, "on": true, "list": [1], "in": {}, "none": null}').hash).not.toBe(shape.hash);
    expect(sample('{"id": "x"}').hash).not.toBe(shape.hash);
  });

  test("a list is its first object", () => {
    expect(sample('[{"id":1},{"other":1}]').fields).toEqual({ sample: { "": "array", "[]": "object", "[].id": "number" } });
    expect(sample('[{"id":1}]').hash).toBe(sample('[{"id":2},{"other":1}]').hash);
    expect(sample('[{"id":1}]').hash).not.toBe(sample('{"id":1}').hash);
    expect(sample("[]").fields).toEqual({ sample: { "": "array" } });
    expect(sample("[1,2]").fields).toEqual({ sample: { "": "array", "[]": "number" } });
    expect(sample('{"__proto__":1,"constructor":2}').fields).toEqual({ sample: { "": "object", '["__proto__"]': "number", constructor: "number" } });
  });

  test("what is no JSON object or list is told", () => {
    expect(problem(sampleShape("id;name\n1;x"))).toBe("it is not JSON");
    expect(problem(sampleShape('"text"'))).toBe("it is not a JSON object or a list");
    expect(problem(sampleShape("[".repeat(100_000) + "]".repeat(100_000)))).toBe("it is too large to compare");
  });

  test("breaks nobody; what came and went has a name", () => {
    const [a, b] = [sample('{"id":1,"old":1,"n":1}').whole(), sample('{"id":1,"new":1,"n":"1"}').whole()];
    expect(compareShapes(a, b)).toEqual([]);
    expect(fieldsApart(a, b)).toEqual({ added: ["sample new"], gone: ["sample old"], changed: ["sample n"] });
    expect(fieldsApart({ ...a, cut: true }, b)).toEqual({ added: [], gone: ["sample old"], changed: ["sample n"] });
    expect(fieldsApart({}, {})).toEqual({ added: [], gone: [], changed: [] });
  });
});

// ------------------------------------------------------------------ what breaks

describe("what breaks", () => {
  /** What changes from one message to the other, in short: "removed-field total". */
  const said = (changes: ReturnType<typeof compareShapes>): string[] => changes.map((c) => `${c.kind} ${[c.part, c.path].filter(Boolean).join(" ")}`);
  const between = (a: unknown, b: unknown, direction: ContractDirection = "message"): string[] => said(compareShapes(schema(a, "", direction).whole(), schema(b, "", direction).whole()));
  const inApi = (a: Obj, b: Obj): string[] => {
    const [x, y] = [a, b].map((op) => good(api(v3(op)).shape(ORDER)).whole());
    return said(compareShapes(x!, y!));
  };
  const body = (s: unknown, required = true): Obj => ({ requestBody: { required, ...json(s) } });
  const query = (...parameters: Obj[]): Obj => ({ parameters: parameters.map((p) => ({ in: "query", schema: str, ...p })) });
  const order = object({ id: str, total: { type: "number" }, items: { type: "array", items: object({ sku: str }) } }, ["id"]);

  test("of what is sent: a field that is gone and a type that changed, the outermost ones only", () => {
    for (const direction of ["message", "data", "response"] as const) {
      expect(between(order, object({ id: str, items: { type: "array", items: object({ sku: str }) } }), direction)).toEqual([`removed-field ${direction} total`]);
      expect(between(order, object({ id: str, total: { type: "number" } }), direction)).toEqual([`removed-field ${direction} items`]);
      expect(between(order, object({ id: { type: "integer" }, total: { type: "number" }, items: str }), direction)).toEqual([`type-changed ${direction} id`, `type-changed ${direction} items`]);
      expect(between(order, { type: "array", items: order }, direction)).toEqual([`type-changed ${direction}`]);
    }
    expect(compareShapes(schema(order, "", "message").whole(), schema(object({ id: str }), "", "message").whole())).toEqual([
      { kind: "removed-field", part: "message", path: "items", before: "array" },
      { kind: "removed-field", part: "message", path: "total", before: "number" },
    ]);
    expect(between(order, object({ id: str, total: { type: "number" }, items: { type: "array", items: object({ sku: { type: "integer" } }) } }))).toEqual(["type-changed message items[].sku"]);
  });

  test("of what is sent, not: a new field, one that may be missing now, a limit", () => {
    expect(between(object({ a: str }), object({ a: str, b: str }, ["b"]))).toEqual([]);
    expect(between(object({ a: str }, ["a"]), object({ a: str }))).toEqual([]);
    expect(between(object({ a: str }), object({ a: str }, ["a"]))).toEqual([]);
    expect(between(object({ a: str }), object({ a: { ...str, maxLength: 3, enum: ["x"] } }))).toEqual([]);
  });

  test("of a request: a field that must be sent now, and a type that changed", () => {
    expect(inApi(body(object({ a: str })), body(object({ a: str }, ["a"])))).toEqual(["now-required request body a"]);
    expect(inApi(body(object({ a: str })), body(object({ a: str, b: str }, ["b"])))).toEqual(["now-required request body b"]);
    expect(inApi(body(object({ a: str })), body(object({ a: { type: "integer" } })))).toEqual(["type-changed request body a"]);
    expect(inApi(query({ name: "p" }), query({ name: "p", required: true }))).toEqual(["now-required request query p"]);
    expect(inApi(query(), query({ name: "p", required: true }))).toEqual(["now-required request query p"]);
    expect(inApi({}, body(object({ a: str }, ["a"])))).toEqual(["now-required request body"]);
    expect(inApi(body(object({ a: str }), false), body(object({ a: str })))).toEqual(["now-required request body"]);
    const [change] = compareShapes({ fields: { "request query": {} } }, { fields: { "request query": { p: "string!" } } });
    expect(change).toEqual({ kind: "now-required", part: "request query", path: "p", after: "string" });
  });

  test("of a request, not: a field that is gone or may be left out, and what is inside something new that may be left out", () => {
    expect(inApi(body(object({ a: str, b: str })), body(object({ a: str })))).toEqual([]);
    expect(inApi(body(object({ a: str }, ["a"])), body(object({ a: str })))).toEqual([]);
    expect(inApi(query({ name: "p", required: true }), query())).toEqual([]);
    expect(inApi(body(object({ a: str })), body(object({ a: str, address: object({ zip: str }, ["zip"]) })))).toEqual([]);
    expect(inApi(body(object({ a: str })), { requestBody: { required: true, content: { "application/json": { schema: object({ a: str }) }, "text/csv": { schema: str } } } })).toEqual([]);
    expect(inApi(body(object({ a: str })), body(object({ a: str, id: { ...str, readOnly: true } }, ["id"])))).toEqual([]);
  });

  /** Types that take or give more from one to the next: "null" beside text, a fraction beside whole numbers, another type beside one. */
  const WIDER: [name: string, narrow: unknown, wide: unknown][] = [
    ["null", str, { type: ["string", "null"] }],
    ["null, as OpenAPI 3.0 says it", str, { ...str, nullable: true }],
    ["a fraction", { type: "integer" }, { type: "number" }],
    ["one type more", str, { type: ["string", "integer"] }],
    ["a fraction beside null", { type: ["integer", "null"] }, { type: ["number", "null"] }],
  ];

  test.each(WIDER)("a type that allows more breaks who receives it, and one that allows less who sends it: %s", (_name, narrow, wide) => {
    const [less, more] = [object({ a: narrow }), object({ a: wide })];
    for (const direction of ["message", "data", "response"] as const) {
      expect(between(less, more, direction)).toEqual([`type-changed ${direction} a`]);
      expect(between(more, less, direction)).toEqual([]);
    }
    expect(inApi(body(less), body(more))).toEqual([]);
    expect(inApi(body(more), body(less))).toEqual(["type-changed request body a"]);
    // The change is named all the same, for "impact unknown".
    const [a, b] = [less, more].map((s) => schema(s, "", "request").whole());
    expect(compareShapes(a!, b!)).toEqual([]);
    expect(fieldsApart(a!, b!).changed).toEqual(["request body a"]);
  });

  test("a type that lost one and got another breaks both", () => {
    const [a, b] = [object({ a: { type: ["string", "null"] } }), object({ a: { type: ["string", "integer"] } })];
    expect(between(a, b)).toEqual(["type-changed message a"]);
    expect(inApi(body(a), body(b))).toEqual(["type-changed request body a"]);
  });

  test("a type counts only as far as the allowed values have it", () => {
    const [words, number] = [{ type: ["string", "integer"], enum: ["low", "high"] }, { type: "integer" }];
    // Only text could come, and whole numbers come now.
    expect(between(object({ a: words }), object({ a: number }))).toEqual(["type-changed message a"]);
    // Text was taken, and of both types only the numbers are taken now.
    expect(inApi(body(object({ a: str })), body(object({ a: { type: ["string", "integer"], enum: [1, 2] } })))).toEqual(["type-changed request body a"]);
    expect(between(object({ a: words }), object({ a: str }))).toEqual([]);
    // Whole numbers among the values are whole numbers still, and values that fit no type tell nothing.
    expect(between(object({ a: number }), object({ a: { ...number, enum: [1, 2] } }))).toEqual([]);
    expect(between(object({ a: str }), object({ a: { ...str, enum: [1] } }))).toEqual([]);
    expect(between(object({ a: { ...str, enum: [1] } }), object({ a: { type: "boolean" } }))).toEqual(["type-changed message a"]);
  });

  test("what is inside a place whose type changed without harm is still compared", () => {
    const maybe = (s: Obj): Obj => ({ ...s, type: [s.type, "null"] });
    const [full, less] = [object({ x: str, y: str }), object({ x: str })];
    // An object that could be null and never is now, and lost a field on the way.
    expect(between(object({ a: maybe(full) }), object({ a: less }))).toEqual(["removed-field message a.y"]);
    expect(between(maybe(full), less)).toEqual(["removed-field message y"]);
    expect(between(object({ a: maybe({ type: "array", items: full }) }), object({ a: { type: "array", items: less } }))).toEqual(["removed-field message a[].y"]);
    // A request that takes null now, and asks for something new in the object.
    expect(inApi(body(object({ a: less })), body(object({ a: maybe(object({ x: str, y: str }, ["y"])) })))).toEqual(["now-required request body a.y"]);
    // Where the place itself breaks, only that is said.
    expect(between(object({ a: full }), object({ a: maybe(less) }))).toEqual(["type-changed message a"]);
  });

  test("what is in an object that only one side can be breaks nobody", () => {
    const [text, both] = [str, { ...object({ x: str }, ["x"]), type: ["object", "string"] }];
    // A request that took text takes an object too, with a field that it needs: who sends text goes on.
    expect(inApi(body(object({ a: text })), body(object({ a: both })))).toEqual([]);
    // An answer that was text or an object is always text now: nobody gets an object without its field.
    expect(between(object({ a: both }), object({ a: text }))).toEqual([]);
    expect(between(object({ a: { type: ["array", "string"], items: object({ x: str }) } }), object({ a: text }))).toEqual([]);
  });

  test("a field that must be sent now and takes more than before is only required now", () => {
    expect(inApi(body(object({ a: str })), body(object({ a: { type: ["string", "null"] } }, ["a"])))).toEqual(["now-required request body a"]);
  });

  test("a whole answer: one of the kind 2xx, and not an error", () => {
    const two = { responses: { 200: json(str), 404: json(object({ title: str })), default: json(str) } };
    expect(inApi(two, { responses: { 200: json(str) } })).toEqual([]);
    expect(inApi(two, { responses: { 404: json(object({ title: str })), default: json(str) } })).toEqual(["removed-field response 200"]);
    expect(inApi(two, { responses: { 200: json(str), 404: json(object({})), default: json(str) } })).toEqual(["removed-field response 404 title"]);
    expect(inApi({ responses: { 200: json(str) } }, { responses: { 200: { content: { "text/plain": { schema: str } } } } })).toEqual(["removed-field response 200"]);
  });

  test("a whole answer: the reason is true when it is gone, has no body now, and has one of another type", () => {
    const reason = (a: Obj, b: Obj): string => {
      const [x, y] = [a, b].map((op) => good(api({ openapi: "3.0.3", paths: { "/a": { get: op } } }).shape("/paths/~1a/get")).whole());
      return contractChangesText(compareShapes(x!, y!)) || fieldsApartText(fieldsApart(x!, y!));
    };
    const as = (...types: string[]): Obj => ({ content: Object.fromEntries(types.map((type) => [type, { schema: str }])) });
    const [ok, error] = [as("application/json"), as("application/json")];
    const other = "application/vnd.bank.v2+json";
    for (const now of [{ 404: error }, { 202: { description: "taken" }, 404: error }, { 202: as(other), 404: error }, { 202: as("*/*"), 404: error }]) {
      expect(reason({ responses: { 202: ok, 404: error } }, { responses: now }), JSON.stringify(now)).toBe("response 202 is gone, or has no application/json body any more");
    }
    expect(reason({ responses: { 202: as(other) } }, { responses: { 202: ok } })).toBe(`response 202 is gone, or has no ${other} body any more`);
    // One that breaks nobody: what is new or gone is said of its body too.
    expect(reason({ responses: { 202: ok, 404: error } }, { responses: { 202: ok, 404: as(other) } })).toBe(`New: the body of response 404 (${other}). Gone: the body of response 404.`);
  });

  test("a name that is no plain one reads as a person writes it, and what is stored of it stays", () => {
    const words = (name: string): string => {
      const was = object({ items: { type: "array", items: object({ id: str, [name]: str }) } });
      const [a, b] = [was, object({ items: { type: "array", items: object({ id: str }) } })].map((s) => schema(s, "", "message").whole());
      const said = contractChangesText(compareShapes(a!, b!));
      expect(fieldsApartText(fieldsApart(a!, b!))).toBe(`Gone: message ${/^"(.*)" is gone from the message$/.exec(said)![1]}.`);
      return said;
    };
    const shown: [name: string, as: string][] = [
      ["größe", "items[].größe"],
      ["naïve name", "items[].naïve name"],
      ["content-type/x", "items[].content-type/x"],
      ["注文", "items[].注文"],
      ["a.b", "items[].'a.b'"],
      ["a[]", "items[].'a[]'"],
      ['say "hi"', "items[].'say \"hi\"'"],
      ['["x"]', "items[].'[\"x\"]'"],
      ["", "items[].''"],
      [" a", "items[].' a'"],
      ["a\\b", "items[].'a\\\\b'"],
      ["a\nb\u202ec\u0007", "items[].'a\\nb\\u202ec\\u0007'"],
      ["a\u200bb", "items[].'a\u200bb'"],
    ];
    for (const [name, as] of shown) expect(words(name), JSON.stringify(name)).toBe(`"${as}" is gone from the message`);
    expect(contractChangesText([{ kind: "removed-field", part: "message", path: '["größe"].x["a b"][]["ö"]' }])).toBe('"größe.x.a b[].ö" is gone from the message');
    expect(contractChangesText([{ kind: "now-required", part: "request header", path: '["x-größe"]', after: "string" }])).toBe('"x-größe" in the request header is new and required');
    expect(fieldsApartText({ added: ['sample ["größe"]', 'sample []["ö"]'], gone: [], changed: ['response 200 a["ü"]'] })).toBe("New: größe; [].ö. Of another type: response 200 a.ü.");
    expect(Object.keys(schema(object({ größe: str }), "", "message").fields.message!)).toEqual(["", '["größe"]']);
    // Text made to be slow is read once.
    const start = performance.now();
    for (const path of ['["'.repeat(100_000), `["${"\\".repeat(200_001)}`, '["x\\"'.repeat(50_000), `["${"a ".repeat(100_000)}"]`])
      contractChangesText([{ kind: "removed-field", part: "message", path }]);
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  test('nothing is said of what is under a "?", or of a type that is one', () => {
    const choice = { oneOf: [object({ x: str }), object({ y: str })] };
    expect(between(object({ a: object({ x: str }) }), object({ a: choice }))).toEqual([]);
    expect(between(object({ a: choice }), object({ a: object({ x: str }) }))).toEqual([]);
    expect(between(object({ a: str }), object({ a: {} }))).toEqual([]);
    // That it is gone, or must be sent, is sure all the same.
    expect(between(object({ a: choice, b: str }), object({ b: str }))).toEqual(["removed-field message a"]);
    expect(inApi(body(object({ a: choice })), body(object({ a: choice }, ["a"])))).toEqual(["now-required request body a"]);
  });

  test("nothing is said where fields were left out", () => {
    const [had, has] = [{ message: { "": "object", a: "string", b: "string" } }, { message: { "": "object", a: "string" } }];
    expect(said(compareShapes({ fields: had }, { fields: has }))).toEqual(["removed-field message b"]);
    expect(compareShapes({ fields: had }, { fields: has, cut: true })).toEqual([]);
    expect(said(compareShapes({ fields: had, cut: true }, { fields: has }))).toEqual(["removed-field message b"]);
    const [old, now] = [{ "request body": { "": "object" } }, { "request body": { "": "object", a: "string!" } }];
    expect(said(compareShapes({ fields: old }, { fields: now, cut: true }))).toEqual(["now-required request body a"]);
    expect(compareShapes({ fields: old, cut: true }, { fields: now })).toEqual([]);
    expect(compareShapes({}, { fields: now })).toEqual([]);
    expect(compareShapes({ fields: old }, {})).toEqual([]);
  });

  test("a kept list of a large contract is compared with all of it now", () => {
    const wide = (without?: string): Obj => object(Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`f${String(i).padStart(4, "0")}`, str]).filter(([name]) => name !== without)));
    const kept = schema(wide(), "", "message");
    const mark = { fields: kept.fields, cut: kept.cut };
    expect(kept.cut).toBe(true);
    expect(compareShapes(mark, schema(wide(), "", "message").whole())).toEqual([]);
    expect(said(compareShapes(mark, schema(wide("f0003"), "", "message").whole()))).toEqual(["removed-field message f0003"]);
    // Not among those that were kept: nothing is claimed, and the fingerprint is another one.
    expect(compareShapes(mark, schema(wide("f0900"), "", "message").whole())).toEqual([]);
    expect(schema(wide("f0900"), "", "message").hash).not.toBe(kept.hash);
  });

  test("a definition that holds itself, written another way, breaks nothing", () => {
    const N = object({ v: str, next: { $ref: "#/$defs/N" } });
    const [once, twice] = [
      { $ref: "#/$defs/N", $defs: { N } },
      { ...object({ v: str, next: N }), $defs: { N } },
    ];
    expect(between(once, twice)).toEqual([]);
    expect(between(twice, once)).toEqual([]);
    expect(between(once, { $ref: "#/$defs/N", $defs: { N: object({ next: { $ref: "#/$defs/N" } }) } })).toEqual(["removed-field message v"]);
  });

  test("the names every object has, and marks edited by hand, are read without harm", () => {
    const [a, b] = ['{"message":{"":"object","constructor":"string","__proto__":"string"}}', '{"message":{"":"object"}}'].map((t) => ({ fields: JSON.parse(t) as ContractFields }));
    expect(said(compareShapes(a!, b!))).toEqual(["removed-field message __proto__", "removed-field message constructor"]);
    expect(compareShapes(b!, b!)).toEqual([]);
    const odd = JSON.parse('{"__proto__":{"a":"string"},"message":{"a..b[":"string"}}') as ContractFields;
    expect(said(compareShapes({ fields: odd }, { fields: {} }))).toEqual(["removed-field __proto__ a", "removed-field message a..b["]);
  });
});
