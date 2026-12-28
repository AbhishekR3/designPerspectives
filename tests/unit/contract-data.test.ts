/** Contracts of relationships as stored data (Wave 13): what dp reads, cleans, refuses and keeps, the same bytes for the same list, and a mark's line that follows a new ID. */

import { describe, expect, it } from "vitest";
import {
  CONTRACT_KEY,
  CONTRACT_SEEN_KEY,
  contractFiles,
  contractId,
  contractKey,
  contractProblems,
  coversMark,
  isContractKind,
  markProblems,
  marksStoredCanonically,
  marksToCompare,
  marksText,
  renameMarkLines,
  storedContracts,
  storedMarks,
  withinMarkLimit,
  writeContracts,
  writeMarks,
  type StoredMark,
} from "../../src/core/contractData.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import {
  buildIndex,
  createElement,
  createRelationship,
  deleteRelationship,
  DP_PROPERTY_KEYS,
  ModelError,
  relationshipSummary,
  rewriteIds,
  updateRelationship,
  withoutProperties,
} from "../../src/core/modelEdits.js";
import { inlineJson } from "../../src/core/util.js";
import { errors } from "../../src/core/validate.js";
import { dumpWorkspace, emptyWorkspace, parseWorkspace, type Relationship, type Workspace } from "../../src/core/workspace.js";
import { contractListText, contractText, contractWords, operationWords, pointerPart } from "../../src/shared/contractText.js";
import { CONTRACT_FIELD_PATH_MAX, CONTRACT_FIELDS_MAX, CONTRACT_MARKS_MAX, CONTRACT_POINTER_MAX, CONTRACTS_MAX, type ContractRef } from "../../src/shared/types.js";
import { client, ok } from "./helpers.js";

const OPENAPI = { kind: "openapi", file: "api/shop.json", pointer: "/paths/~1orders/get", direction: "response" } as const;
const SCHEMA = { kind: "jsonschema", file: "schemas/order.json", direction: "message" } as const;

/** Two people and the lines between them, a -> b first. */
function lines(raw?: string): { ws: Workspace; r: Relationship; other: Relationship } {
  const ws = emptyWorkspace();
  for (const id of ["a", "b"]) createElement(ws, { kind: "person", id, name: id });
  const [one, two] = [createRelationship(ws, { sourceId: "a", destinationId: "b", description: "asks" }), createRelationship(ws, { sourceId: "b", destinationId: "a", description: "answers" })];
  const { relationships } = buildIndex(ws);
  const [r, other] = [relationships.get(one)!, relationships.get(two)!];
  if (raw !== undefined) r.properties = { [CONTRACT_KEY]: raw };
  return { ws, r, other };
}
const stored = (v: unknown): { properties: Record<string, string> } => ({ properties: { [CONTRACT_KEY]: JSON.stringify(v) } });
const raw = (r: Relationship): string | undefined => r.properties?.[CONTRACT_KEY];

const mark = (over: Partial<StoredMark> = {}): StoredMark =>
  ({ kind: "openapi", file: "api/shop.json", pointer: "/paths/~1orders/get", hash: "1:aa", by: "Ann", date: "2026-12-27", ...over }) as StoredMark;

describe("reading the contracts of a line", () => {
  it("gives what is stored, in its order", () => {
    expect(storedContracts(stored([SCHEMA, OPENAPI, { kind: "sample" }]))).toEqual([SCHEMA, OPENAPI, { kind: "sample" }]);
    expect(storedContracts(undefined)).toEqual([]);
    expect(storedContracts({ properties: null })).toEqual([]);
  });

  it("passes over what cannot be used, and never throws", () => {
    for (const text of ["", "no JSON", "{}", "7", "null", '"x"', "[null]", "[[]]", '[{"kind":"openapi"}]', '[{"kind":"","file":"a.json"}]', '[{"kind":"openapi","file":7}]']) {
      expect(storedContracts({ properties: { [CONTRACT_KEY]: text } }), text).toEqual([]);
    }
    expect(storedContracts(stored([{ kind: "openapi", file: "../a.json" }, OPENAPI, { kind: "openapi", file: ".env/a.json" }, "x"]))).toEqual([OPENAPI]);
  });

  it("gives each contract once, an empty pointer being none, and at most as many as a line may hold", () => {
    expect(storedContracts(stored([SCHEMA, { ...SCHEMA, pointer: "" }, { ...SCHEMA, pointer: "/$defs/a" }]))).toEqual([SCHEMA, { ...SCHEMA, pointer: "/$defs/a" }]);
    const many = Array.from({ length: CONTRACTS_MAX + 3 }, (_, i) => ({ kind: "openapi", file: `api/${i}.json` }));
    expect(storedContracts(stored(many))).toHaveLength(CONTRACTS_MAX);
  });

  it("gives an entry of a kind it does not know with what it says of itself", () => {
    expect(storedContracts(stored([{ kind: "protobuf", file: "a.proto", pointer: "no pointer", direction: "stream", service: "Shop" }]))).toEqual([{ kind: "protobuf", file: "a.proto" }]);
    expect([isContractKind("protobuf"), isContractKind("openapi")]).toEqual([false, true]);
  });

  it("names every file, also one that cannot be used", () => {
    expect(contractFiles(stored([OPENAPI, { kind: "openapi", file: "../x.json" }, { kind: "sample" }, 3, { kind: "protobuf", file: "a.proto" }]))).toEqual(["api/shop.json", "../x.json", "a.proto"]);
  });
});

describe("the problems of a stored list", () => {
  const problems = (v: unknown): string[] => contractProblems(JSON.stringify(v));

  it("are none for a good list, and for an entry of a newer kind", () => {
    expect(contractProblems(undefined)).toEqual([]);
    expect(problems([OPENAPI, SCHEMA, { kind: "sample" }, { kind: "sample", file: "samples/a.json", direction: "data" }, { kind: "protobuf", anything: 1 }])).toEqual([]);
  });

  it.each([
    [[{ kind: "openapi" }], "Contract 1 names no file."],
    [[{ file: "a.json" }], "Contract 1 does not say its kind: openapi, jsonschema or sample."],
    [[OPENAPI, { kind: "jsonschema", file: "a.json" }], "Contract 2 does not say what it describes: response, request, message or data."],
    [[{ ...OPENAPI, direction: "message" }], "Contract 1 does not say what it describes in a way dp can read: response or request."],
    [[{ kind: "sample", pointer: "/a" }], "Contract 1 has a pointer, and a sample takes none."],
    [[{ ...OPENAPI, pointer: "paths" }], 'Contract 1 has a pointer that does not start with "/".'],
    [[{ ...OPENAPI, pointer: `/${"a".repeat(CONTRACT_POINTER_MAX)}` }], `Contract 1 has a pointer that is longer than ${CONTRACT_POINTER_MAX} characters.`],
    [[{ kind: "openapi", file: "/etc/a.json" }], 'Contract 1: "/etc/a.json" is not a path inside the code folder, such as api/openapi.json.'],
    [[{ kind: "openapi", file: ".github/a.json" }], 'Contract 1: ".github/a.json" has a name that starts with a dot, which no contract can be in.'],
    [[OPENAPI, OPENAPI], "Contract 2 is listed twice."],
    ["x", `Its contracts (${CONTRACT_KEY}) cannot be read: the value is not a list.`],
  ])("say in plain words what is wrong (%#)", (v, said) => {
    expect(problems(v)).toEqual([said]);
  });

  it("never print a line break or a control character of the file", () => {
    for (const file of ["a\nok.json", "a\u001b[31m.json", "a\u202e.json"]) {
      const [said] = problems([{ kind: "openapi", file }]);
      expect(said).toMatch(/^The file of contract 1 holds a line break/);
      expect(said).not.toContain(file);
    }
  });

  it("are problems of the model", () => {
    const { ws, r } = lines('[{"kind":"openapi"}]');
    r.properties![CONTRACT_SEEN_KEY] = '[{"kind":"openapi"}]';
    const said = errors(ws, emptySidecar());
    expect(said.some((e) => e.includes("Contract 1 names no file."))).toBe(true);
    expect(said.some((e) => e.includes("Mark 1 of what was checked has no fingerprint dp can read."))).toBe(true);
  });
});

describe("a change of the contracts", () => {
  const change = (r: Relationship, ws: Workspace, contract: unknown): void => updateRelationship(ws, r.id, { contract });

  it("stores a clean list, and shows it in the summary of the line", () => {
    const { ws, r } = lines();
    change(r, ws, [{ kind: "openapi", file: " ./api\\shop.json ", pointer: "", direction: null }, SCHEMA]);
    expect(raw(r)).toBe(inlineJson([{ kind: "openapi", file: "api/shop.json" }, SCHEMA]));
    expect(relationshipSummary(r).contracts).toEqual([{ kind: "openapi", file: "api/shop.json" }, SCHEMA]);
    change(r, ws, []);
    expect(r.properties).toBeNull();
    change(r, ws, null);
    expect(relationshipSummary(r).contracts).toEqual([]);
  });

  it.each([
    ["no list", "x", "Contracts must be a list."],
    ["no object", ["x"], "Every contract must be an object with a kind."],
    ["a field it does not know", [{ ...OPENAPI, seen: true }], 'A contract has no field "seen". Use kind, file, pointer and direction.'],
    ["a kind it does not know", [{ kind: "protobuf", file: "a.proto" }], 'dp does not know a contract of the kind "protobuf".'],
    ["a path out of the code folder", [{ kind: "openapi", file: "../a.json" }], 'A contract must be inside the code folder: "../a.json".'],
    ["a full path", [{ kind: "openapi", file: "/a.json" }], 'A contract must be inside the code folder: "/a.json".'],
    ["a path with a drive", [{ kind: "openapi", file: "C:\\a.json" }], 'A contract must be inside the code folder: "C:\\a.json".'],
    ["a name with a dot in front", [{ kind: "openapi", file: "api/.env.json" }], 'Contract 1: "api/.env.json" has a name that starts with a dot, which no contract can be in.'],
    ["no file", [{ kind: "openapi" }], "Contract 1 names no file."],
    ["the same twice", [OPENAPI, { ...OPENAPI, file: "./api/shop.json" }], "Contract 2 is listed twice."],
    [
      "too many",
      Array.from({ length: CONTRACTS_MAX + 1 }, (_, i) => ({ kind: "openapi", file: `${i}.json` })),
      `A relationship holds at most ${CONTRACTS_MAX} contracts; this change would give it ${CONTRACTS_MAX + 1}.`,
    ],
  ])("is refused with %s", (_what, contract, said) => {
    const { ws, r } = lines();
    expect(() => change(r, ws, contract)).toThrow(new ModelError(said));
  });

  it("that changes nothing keeps the bytes, whatever they are", () => {
    const text = '[ {"file":"api/shop.json","kind":"openapi", "x-team":"Shop"},{"kind":"protobuf","service":"S"} ]';
    const { ws, r } = lines(text);
    change(r, ws, relationshipSummary(r).contracts);
    expect(raw(r)).toBe(text);
    change(r, ws, [{ kind: "openapi", file: "./api/shop.json" }]);
    expect(raw(r)).toBe(text);
  });

  it("keeps the fields it does not know, and the entries of a newer dp, whatever else changes", () => {
    const newer = { kind: "protobuf", file: "a.proto", service: "Shop", deep: { a: [1] } };
    const { ws, r } = lines(JSON.stringify([newer, { ...OPENAPI, "x-team": "Shop" }, 7]));
    change(r, ws, [SCHEMA, OPENAPI]);
    expect(JSON.parse(raw(r)!)).toEqual([SCHEMA, { ...OPENAPI, "x-team": "Shop" }, newer, 7]);
    change(r, ws, []);
    expect(JSON.parse(raw(r)!)).toEqual([newer, 7]);
    // The page sends back what it was shown.
    change(r, ws, [{ kind: "protobuf", file: "a.proto" }, SCHEMA]);
    expect(JSON.parse(raw(r)!)).toEqual([SCHEMA, newer, 7]);
  });

  it("can make a list over the limit shorter, and does not touch a value that is no list", () => {
    const { ws, r } = lines(JSON.stringify(Array.from({ length: CONTRACTS_MAX + 2 }, (_, i) => ({ kind: "openapi", file: `${i}.json` }))));
    change(r, ws, relationshipSummary(r).contracts.slice(1));
    expect(JSON.parse(raw(r)!)).toHaveLength(CONTRACTS_MAX + 1);
    const bad = lines("{}");
    expect(() => change(bad.r, bad.ws, [])).toThrow(/cannot be read: the value is not a list/);
    expect(raw(bad.r)).toBe("{}");
  });

  it("never sets a mark", () => {
    const { ws, r } = lines();
    updateRelationship(ws, r.id, { contract: [OPENAPI], contractSeen: [mark()], seen: [mark()], [CONTRACT_SEEN_KEY]: marksText([mark()]) });
    expect(Object.keys(r.properties!)).toEqual([CONTRACT_KEY]);
  });
});

it("the server takes contracts in a change of a line, and answers what is wrong in words", async () => {
  const c = client();
  const id = "atm--mainframe-banking-system";
  const contracts = async (): Promise<unknown> => (await ok(c.get("/api/state"))).relationships.find((r: { id: string }) => r.id === id).contracts;
  expect(await contracts()).toEqual([]);
  await ok(c.patch(`/api/relationships/${id}`, { contract: [OPENAPI] }));
  expect(await contracts()).toEqual([OPENAPI]);
  const bad = await c.patch(`/api/relationships/${id}`, { contract: [{ kind: "openapi", file: "../a.json" }] });
  expect([bad.status, bad.text]).toEqual([422, expect.stringContaining("must be inside the code folder")]);
  expect(await contracts()).toEqual([OPENAPI]);
});

describe("the marks of a line", () => {
  it("give the same bytes in whatever order they come, and are read back", () => {
    const list = [
      mark({ pointer: "/b" }),
      mark({ kind: "sample", file: undefined, pointer: undefined, line: "b--a" }),
      mark({ fields: { "response 200": { z: "string!", a: "integer" }, "request body": { q: "string" } } }),
    ];
    const text = marksText(list);
    expect(marksText([...list].reverse())).toBe(text);
    const r: { properties?: Record<string, string> | null } = {};
    writeMarks(r, list);
    expect(r.properties).toEqual({ [CONTRACT_SEEN_KEY]: text });
    expect(marksStoredCanonically(r)).toBe(true);
    expect(marksText(storedMarks(r))).toBe(text);
    expect(text).toContain(`"fields": ${inlineJson({ "request body": { q: "string" }, "response 200": { a: "integer", z: "string!" } })}`);
    writeMarks(r, []);
    expect(r.properties).toBeNull();
  });

  it("keep the fields dp does not know, after the known ones", () => {
    const text = marksText([mark({ note: { a: 1 }, hash: "2:zz" } as Partial<StoredMark>)]);
    expect(text).toBe(inlineJson([{ kind: "openapi", file: "api/shop.json", pointer: "/paths/~1orders/get", hash: "2:zz", by: "Ann", date: "2026-12-27", note: { a: 1 } }]));
    expect(markProblems(text)).toEqual([]);
  });

  it("are read as far as they can be used", () => {
    const read = (v: unknown): StoredMark[] => storedMarks({ properties: { [CONTRACT_SEEN_KEY]: JSON.stringify(v) } });
    expect(read([mark(), mark({ hash: "1:bb" }), { kind: "openapi" }, null, "x"])).toEqual([mark()]);
    expect(read([{ ...mark(), fields: { a: "text" }, cut: "yes", by: 7, line: "" }])).toEqual([{ ...mark(), by: undefined }].map(({ by: _by, ...m }) => m));
    expect(read([{ ...mark(), pointer: "/a\n/b" }])).toEqual([]);
    expect(read("x")).toEqual([]);
    expect(read(JSON.parse('[{"kind":"sample","hash":"1:a","date":"2026-12-27","fields":{"__proto__":{"__proto__":"string"}}}]'))).toHaveLength(1);
    expect(({} as Record<string, unknown>).string).toBeUndefined();
  });

  it("compares only the fingerprint of a mark whose fields are more, or longer, than dp writes them", () => {
    const compared = (fields: Record<string, string>) => {
      const [m] = marksToCompare({ properties: { [CONTRACT_SEEN_KEY]: JSON.stringify([{ ...mark(), fields: { message: fields } }]) } });
      return [m?.hash === mark().hash, m?.fields?.message !== undefined, m?.cut === true];
    };
    const all = "array|boolean|file|integer|null|number|object|string!";
    expect(compared({ "": "object", a: all })).toEqual([true, true, false]);
    expect(compared({ "": "object", a: "object|".repeat(1000) })).toEqual([true, false, true]);
    expect(compared({ ["x".repeat(CONTRACT_FIELD_PATH_MAX + 1)]: "string" })).toEqual([true, false, true]);
    expect(compared(Object.fromEntries(Array.from({ length: CONTRACT_FIELDS_MAX + 1 }, (_, n) => [`f${n}`, "string"])))).toEqual([true, false, true]);
  });

  it("have problems in plain words", () => {
    const said = (v: unknown): string[] => markProblems(JSON.stringify(v));
    expect(said([mark()])).toEqual([]);
    expect(said("x")).toEqual([`What was checked of its contracts (${CONTRACT_SEEN_KEY}) cannot be read: the value is not a list.`]);
    expect(said([mark(), mark({ hash: "1:cc" })])).toEqual(["Mark 2 of what was checked is of something that another one is of too."]);
    expect(said([mark({ hash: "nothing", date: "today" })])).toEqual(["Mark 1 of what was checked has no fingerprint dp can read.", "Mark 1 of what was checked has no usable date (YYYY-MM-DD)."]);
    expect(said(Array.from({ length: CONTRACT_MARKS_MAX + 1 }, (_, i) => mark({ pointer: `/${i}` })))).toEqual([
      `It says of ${CONTRACT_MARKS_MAX + 1} things that they were checked; the limit is ${CONTRACT_MARKS_MAX}.`,
    ]);
  });

  it("over the limit, the newest stay", () => {
    const list = Array.from({ length: CONTRACT_MARKS_MAX + 5 }, (_, i) => mark({ pointer: `/${i}`, date: `2026-${i < 5 ? "01" : "12"}-01` }));
    const left = withinMarkLimit(list);
    expect(left).toHaveLength(CONTRACT_MARKS_MAX);
    expect(left.every((m) => m.date === "2026-12-01")).toBe(true);
  });
});

describe("the identity of a contract", () => {
  it("is its kind, file, pointer, direction and line", () => {
    expect(contractKey({ ...SCHEMA, pointer: "" })).toBe(contractKey(SCHEMA));
    const ids = [OPENAPI, SCHEMA, { ...SCHEMA, pointer: "/a" }, { ...SCHEMA, direction: "data" }, { kind: "sample" }, { kind: "sample", line: "a" }].map(contractId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^[0-9a-f]{16}$/.test(id))).toBe(true);
  });

  it("says which marks a contract is of", () => {
    const covers = (c: ContractRef, m: Partial<StoredMark>, on = "x"): boolean => coversMark(c, on, m as StoredMark, "y");
    const op = { kind: "openapi", file: "a.json", pointer: "/paths/~1a/get" };
    expect(covers({ kind: "openapi", file: "a.json" }, op)).toBe(true);
    expect(covers({ kind: "openapi", file: "a.json", pointer: "/paths/~1a/get" }, op)).toBe(true);
    expect(covers({ kind: "openapi", file: "a.json", pointer: "/paths/~1b/get" }, op)).toBe(false);
    expect(covers({ kind: "openapi", file: "b.json" }, op)).toBe(false);
    expect(covers({ kind: "openapi", file: "a.json", direction: "request" }, op)).toBe(false);
    expect(covers({ kind: "openapi", file: "a.json", direction: "request" }, { ...op, direction: "request" })).toBe(true);
    expect(covers({ ...SCHEMA }, { ...SCHEMA, pointer: "/$defs/a" })).toBe(false);
    expect(covers({ kind: "sample" }, { kind: "sample", line: "x" })).toBe(true);
    expect(covers({ kind: "sample" }, { kind: "sample", line: "z" })).toBe(false);
    expect(covers({ kind: "sample" }, { kind: "sample" }, "y")).toBe(true);
  });
});

describe("a new ID", () => {
  const sample = (line: string): StoredMark => mark({ kind: "sample", file: undefined, pointer: undefined, line });

  it("is followed by the line of a mark, in the bytes dp writes", () => {
    const { ws, r, other } = lines();
    writeMarks(r, [sample(other.id), mark()]);
    rewriteIds(ws, emptySidecar(), new Map([[other.id, "zz"]]));
    const now = buildIndex(ws).rel(r.id);
    expect(storedMarks(now).map((m) => m.line)).toEqual([undefined, "zz"]);
    expect(marksStoredCanonically(now)).toBe(true);
    expect(dumpWorkspace(parseWorkspace(dumpWorkspace(ws)))).toBe(dumpWorkspace(ws));
  });

  it("changes nothing else of a value typed by hand", () => {
    const holder = { properties: { [CONTRACT_SEEN_KEY]: '[ {"line":"was","kind":"sample"},{"line":"other"},7 ]' } };
    expect(renameMarkLines(holder, new Map([["was", "now"]]))).toBe(true);
    expect(JSON.parse(holder.properties[CONTRACT_SEEN_KEY])).toEqual([{ line: "now", kind: "sample" }, { line: "other" }, 7]);
    const text = holder.properties[CONTRACT_SEEN_KEY];
    expect(renameMarkLines(holder, new Map([["was", "now"]]))).toBe(false);
    expect(holder.properties[CONTRACT_SEEN_KEY]).toBe(text);
    expect(renameMarkLines({ properties: { [CONTRACT_SEEN_KEY]: "no JSON" } }, new Map([["was", "now"]]))).toBe(false);
  });
});

it("both keys are among those dp knows, are written last, and leave with withoutProperties", () => {
  expect(DP_PROPERTY_KEYS).toContain(CONTRACT_KEY);
  expect(DP_PROPERTY_KEYS).toContain(CONTRACT_SEEN_KEY);
  const { ws, r, other } = lines();
  writeMarks(r, [mark()]);
  writeContracts(r, [OPENAPI]);
  updateRelationship(ws, r.id, { notes: "a note" });
  const text = dumpWorkspace(ws);
  expect(text.indexOf('"dp.contract.seen"')).toBeGreaterThan(text.indexOf('"dp.notes"'));
  withoutProperties(ws, [CONTRACT_KEY, CONTRACT_SEEN_KEY]);
  expect(Object.keys(buildIndex(ws).rel(r.id).properties ?? {})).toEqual(["dp.notes"]);
  deleteRelationship(ws, other.id);
});

describe("in words", () => {
  it("names an operation, a file with its pointer, or the example data", () => {
    expect(operationWords("/paths/~1orders~1{id}/get")).toBe("GET /orders/{id}");
    expect(operationWords("/components/schemas/Order")).toBeNull();
    // A path that does not start with "/" is none of an OpenAPI file: the "~1" was forgotten.
    for (const pointer of ["/paths//post", "/paths/orders/post", "/paths//orders/post"]) expect(operationWords(pointer), pointer).toBeNull();
    expect(contractWords({ ...OPENAPI, pointer: "/paths//post" })).toBe("api/shop.json /paths//post (response)");
    expect(pointerPart("a~01b")).toBe("a~1b");
    expect(contractWords(OPENAPI)).toBe("GET /orders (response)");
    expect(contractWords({ ...SCHEMA, pointer: "/$defs/Order" })).toBe("schemas/order.json /$defs/Order (message)");
    expect(contractWords({ kind: "sample" })).toBe("the example data");
    expect(contractText(OPENAPI)).toBe("OpenAPI file api/shop.json, GET /orders, response");
    expect(contractText({ kind: "protobuf", file: "a.proto" })).toBe("protobuf file a.proto");
    expect(contractListText([])).toBe("none");
    expect(contractListText([SCHEMA, { kind: "sample" }])).toBe("JSON Schema file schemas/order.json, message; sample: the example data");
  });
});
