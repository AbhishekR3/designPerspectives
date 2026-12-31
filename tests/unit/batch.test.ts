/** A coding agent's list of changes (Wave 36): how it is read, what is refused and in which words, how it runs all or nothing, and what a removal takes with it. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { BATCH_MAX, broughtBack, GONE_MAX, parseBatch, removedBy, runBatch, type BatchDone, type BatchOp, type Removed } from "../../src/core/batch.js";
import { emptySidecar, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { setPositions } from "../../src/core/diagrams.js";
import type { Snapshot } from "../../src/core/diff.js";
import { createFlow, updateFlow } from "../../src/core/flows.js";
import { buildIndex, elementSummary, ModelError, relationshipSummary, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { Project, tryEdit, type ModelParts } from "../../src/core/project.js";
import { addSticky } from "../../src/core/stickies.js";
import { dumpWorkspace, emptyWorkspace, type Workspace } from "../../src/core/workspace.js";
import { demoDir } from "./helpers.js";
import { largeWorkspace, scaleFactor, SIZE_M } from "./largeModel.js";

/** A shop: a customer, the system Shop with Web, API and Database, and a line from the first to the second and on to the third. */
function shop(): { ws: Workspace; sc: Sidecar } {
  const ws = emptyWorkspace("Shop");
  const sc = emptySidecar();
  sc.tagGroups = [{ name: "Risk", values: [{ name: "High", color: "#ff0000" }] }];
  run(ws, sc, [
    { op: "add_element", kind: "person", name: "Customer" },
    { op: "add_element", kind: "softwareSystem", name: "Shop" },
    { op: "add_element", kind: "container", name: "Web", parent: "shop" },
    { op: "add_element", kind: "container", name: "API", parent: "shop", codePaths: ["api"] },
    { op: "add_element", kind: "container", name: "Database", parent: "shop" },
    { op: "add_relationship", from: "web", to: "api", description: "Asks for orders" },
    { op: "add_relationship", from: "api", to: "database", description: "Reads and writes orders in" },
  ]);
  return { ws, sc };
}

const run = (ws: Workspace, sc: Sidecar, list: unknown[]): BatchDone => runBatch(ws, sc, parseBatch(list));

/** What a refused list is told. */
function refusal(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ModelError);
    return (e as ModelError).message;
  }
  throw new Error("Nothing was refused.");
}
const parseRefusal = (list: unknown): string => refusal(() => parseBatch(list));

/** An edit as a project runs it: on copies, with the views and flows in step afterwards. */
function edit(before: ModelParts, list: unknown[]): { done: BatchDone; after: ModelParts; gone: Removed } {
  const ops = parseBatch(list);
  const { result, ...after } = tryEdit({ ...before, loadErrors: [] }, (ws, sc) => runBatch(ws, sc, ops));
  return { done: result, after, gone: removedBy(before, after) };
}
const demo = (): Project => new Project(demoDir({ withSampleNotes: true }));
const linesOf = (gone: Removed, kind: string): string[] => gone.lines.filter((l) => l.kind === kind).map((l) => l.line);

describe("the operations", () => {
  test("adds an element with everything that can be said of it", () => {
    const { ws, sc } = shop();
    const done = run(ws, sc, [
      {
        op: "add_element",
        ref: "$payments",
        kind: "container",
        name: "  Payments  ",
        parent: "shop",
        description: "Takes payments.\r\nAnd refunds.",
        technology: ["Go", "gRPC"],
        archType: "service",
        owner: "Team Pay",
        notes: "Found in services/payments.",
        tags: { Risk: "High" },
        codePaths: ["services/payments"],
        keyCode: [{ path: "services/payments/main.go", name: "main", line: 3, note: "Starts here" }],
      },
      { op: "add_element", kind: "softwareSystem", name: "Card network", external: true },
    ]);
    expect(done).toEqual({
      added: [
        { place: 1, ref: "$payments", type: "element", id: "payments" },
        { place: 2, type: "element", id: "card-network" },
      ],
      changed: [],
      removed: [],
      unchanged: [],
    });
    const idx = buildIndex(ws);
    expect(elementSummary(idx, "payments")).toMatchObject({
      kind: "container",
      name: "Payments",
      parentId: "shop",
      description: "Takes payments.\nAnd refunds.",
      technologies: ["Go", "gRPC"],
      archType: "service",
      owner: "Team Pay",
      notes: "Found in services/payments.",
      tags: { Risk: "High" },
      codePaths: ["services/payments"],
      keyCode: [{ path: "services/payments/main.go", name: "main", line: 3, note: "Starts here" }],
    });
    expect(idx.isExternal("card-network")).toBe(true);
  });

  test("adds a relationship with everything that can be said of it", () => {
    const { ws, sc } = shop();
    const done = run(ws, sc, [
      { op: "change", id: "web", set: { codePaths: ["web"] } },
      {
        op: "add_relationship",
        ref: "$pays",
        from: "web",
        to: "api",
        description: "Sends payments to",
        technology: "HTTPS, JSON",
        kind: "sync-api",
        notes: "Since the new checkout.",
        endpoints: ["POST /payments", { method: "get", path: "/payments/:id" }, { path: "/health" }],
        dataAccess: [{ asset: "payments", ops: "rc" }],
        condition: { flag: "checkout-v2", value: "on" },
        contract: [{ kind: "openapi", file: "api/openapi.json", direction: "request" }],
        codePaths: ["shared/client.ts"],
        codeFrom: "web/pay.ts",
        codeTo: "api/pay.ts",
      },
    ]);
    expect(done.added).toEqual([{ place: 2, ref: "$pays", type: "relationship", id: "web--api-2" }]);
    expect(done.changed).toEqual(["web"]);
    expect(relationshipSummary(buildIndex(ws).rel("web--api-2"))).toMatchObject({
      sourceId: "web",
      destinationId: "api",
      description: "Sends payments to",
      technologies: ["HTTPS", "JSON"],
      kind: "sync-api",
      notes: "Since the new checkout.",
      endpoints: [
        { method: "POST", path: "/payments" },
        { method: "GET", path: "/payments/:id" },
        { method: "*", path: "/health" },
      ],
      dataAccess: [{ asset: "payments", mode: "write", ops: "CR" }],
      condition: { flag: "checkout-v2", value: "on" },
      contracts: [{ kind: "openapi", file: "api/openapi.json", direction: "request" }],
      codePaths: ["shared/client.ts"],
      codeFrom: "web/pay.ts",
      codeTo: "api/pay.ts",
    });
  });

  test("changes only what is named, and an empty value clears", () => {
    const { ws, sc } = shop();
    const done = run(ws, sc, [
      { op: "change", id: "api", set: { owner: "Team A", tags: { Risk: "High" }, technology: "Go", description: "The API." } },
      { op: "change", id: "api", set: { name: "Order API", tags: { Risk: null }, technology: [] } },
      { op: "change", id: "web--api", set: { condition: { text: "10% of users" }, kind: "sync-api", description: "Asks for all orders" } },
      { op: "change", id: "web--api", set: { condition: {}, kind: "" } },
    ]);
    expect(done).toEqual({ added: [], changed: ["api", "web--api"], removed: [], unchanged: [] });
    const idx = buildIndex(ws);
    expect(elementSummary(idx, "api")).toMatchObject({ name: "Order API", owner: "Team A", tags: {}, technologies: [], description: "The API.", codePaths: ["api"] });
    expect(relationshipSummary(idx.rel("web--api"))).toMatchObject({ condition: null, kind: "", description: "Asks for all orders" });
  });

  test("removes an element with its lines, and a relationship", () => {
    const { ws, sc } = shop();
    expect(
      run(ws, sc, [
        { op: "remove", id: "web--api" },
        { op: "remove", id: "database" },
      ]).removed,
    ).toEqual(["web--api", "database"]);
    const idx = buildIndex(ws);
    expect([...idx.elements.keys()]).toEqual(["customer", "shop", "web", "api"]);
    expect(idx.relationships.size).toBe(0);
  });

  test("runs in order, and names what was added by its ref", () => {
    const { ws, sc } = shop();
    const done = run(ws, sc, [
      { op: "add_element", ref: "$pay", kind: "container", name: "Payments", parent: "shop" },
      { op: "add_element", ref: "$charge", kind: "component", name: "Charge", parent: "$pay" },
      { op: "add_relationship", ref: "$line", from: "web", to: "$charge", description: "Charges with" },
      { op: "change", id: "$line", set: { technology: "HTTPS" } },
      { op: "change", id: "$pay", set: { name: "Payment service" } },
      { op: "remove", id: "database" },
      // The name is free again.
      { op: "add_element", ref: "$db", kind: "container", name: "Database", parent: "shop" },
      { op: "add_relationship", from: "$pay", to: "$db", description: "Keeps payments in" },
    ]);
    expect(done).toEqual({
      added: [
        { place: 1, ref: "$pay", type: "element", id: "payments" },
        { place: 2, ref: "$charge", type: "element", id: "charge" },
        { place: 3, ref: "$line", type: "relationship", id: "web--charge" },
        { place: 7, ref: "$db", type: "element", id: "database" },
        { place: 8, type: "relationship", id: "payments--database" },
      ],
      changed: [],
      removed: ["database"],
      unchanged: [],
    });
    expect(buildIndex(ws).el("payments").name).toBe("Payment service");
  });

  test("what an operation added and a later one took away is not listed as added or removed", () => {
    const { ws, sc } = shop();
    const before = structuredClone(ws);
    const done = run(ws, sc, [
      { op: "add_element", ref: "$a", kind: "container", name: "A", parent: "shop" },
      { op: "add_relationship", from: "$a", to: "api", description: "Asks" },
      { op: "remove", id: "$a" },
    ]);
    expect(done).toEqual({ added: [], changed: [], removed: [], unchanged: [] });
    expect(ws).toEqual(before);
  });

  test("a change that changes nothing is told, and is no mistake", () => {
    const { ws, sc } = shop();
    run(ws, sc, [{ op: "change", id: "api", set: { notes: "Slow on Mondays.", owner: "Team A" } }]);
    const before = structuredClone(ws);
    const done = run(ws, sc, [
      { op: "change", id: "api", set: { owner: "Team A", name: "API", codePaths: ["api"] } },
      { op: "change", id: "api", set: { notes: "Slow on Mondays." } },
      { op: "change", id: "web--api", set: {} },
      { op: "change", id: "web--api", set: { description: "Asks for orders", endpoints: [], condition: {} } },
    ]);
    expect(done.changed).toEqual([]);
    expect(done.unchanged).toEqual([
      { place: 1, id: "api" },
      { place: 2, id: "api" },
      { place: 3, id: "web--api" },
      { place: 4, id: "web--api" },
    ]);
    expect(dumpWorkspace(ws)).toBe(dumpWorkspace(before));
  });

  test("a ref stands for what its operation added, and for nothing else that gets the same ID after that went", () => {
    const list = [
      { op: "add_element", ref: "$one", kind: "container", name: "Ledger", parent: "shop" },
      { op: "add_relationship", ref: "$line", from: "api", to: "$one", description: "Books in" },
      { op: "remove", id: "$one" },
      { op: "add_element", ref: "$two", kind: "container", name: "Ledger", parent: "shop" },
      { op: "add_relationship", from: "api", to: "$two", description: "Books in" },
    ];
    const { ws, sc } = shop();
    // Again a removal of what went: nothing to do, and not the new one.
    expect(run(ws, sc, [...list, { op: "remove", id: "$one" }, { op: "remove", id: "$line" }])).toMatchObject({
      added: [
        { place: 4, ref: "$two", id: "ledger" },
        { place: 5, id: "api--ledger" },
      ],
      removed: [],
      unchanged: [
        { place: 6, id: "ledger" },
        { place: 7, id: "api--ledger" },
      ],
    });
    expect(buildIndex(ws).relationships.has("api--ledger")).toBe(true);
    const wrong = [
      { op: "remove", id: "$two" },
      { op: "change", id: "$one", set: { description: "The old one" } },
      { op: "change", id: "$line", set: { description: "The old one" } },
      { op: "add_relationship", from: "web", to: "$one", description: "Reads" },
      { op: "add_element", kind: "component", name: "Books", parent: "$one" },
    ];
    expect(refusal(() => run(shop().ws, sc, [...list, ...wrong]))).toBe(
      [
        "4 problems in the list of operations. Nothing was changed.",
        '- Operation 7 (change "$one"): "$one" went with operation 3.',
        '- Operation 8 (change "$line"): "$line" went with operation 3.',
        '- Operation 9 (add_relationship "web" to "$one"): "$one" went with operation 3.',
        '- Operation 10 (add_element "Books"): "$one" went with operation 3.',
      ].join("\n"),
    );
  });

  test("removing what went with an earlier removal is no mistake; using it is", () => {
    const { ws, sc } = shop();
    const list = [
      { op: "remove", id: "api" },
      { op: "remove", id: "web--api" },
      { op: "remove", id: "api" },
    ];
    expect(run(structuredClone(ws), sc, list)).toEqual({
      added: [],
      changed: [],
      removed: ["api"],
      unchanged: [
        { place: 2, id: "web--api" },
        { place: 3, id: "api" },
      ],
    });
    expect(refusal(() => run(ws, sc, [...list, { op: "change", id: "web--api", set: { description: "x" } }]))).toBe(
      'Operation 4 (change "web--api"): "web--api" went with operation 1. Nothing was changed.',
    );
  });
});

describe("notes", () => {
  test("a note is added to what a person wrote, never written over", () => {
    const { ws, sc } = shop();
    updateElement(ws, sc, "api", { notes: "Mine: do not touch." });
    updateRelationship(ws, "web--api", { notes: "Agreed in May." });
    run(ws, sc, [
      { op: "change", id: "api", set: { notes: "Now also takes refunds." } },
      { op: "change", id: "api", set: { notes: "And credit notes.", owner: "Team A" } },
      { op: "change", id: "web--api", set: { notes: "Retries twice." } },
    ]);
    const idx = buildIndex(ws);
    expect(elementSummary(idx, "api").notes).toBe("Mine: do not touch.\n\nNow also takes refunds.\n\nAnd credit notes.");
    expect(relationshipSummary(idx.rel("web--api")).notes).toBe("Agreed in May.\n\nRetries twice.");
  });

  test.each(["", "  \n", null])("a note cannot be cleared: %j", (notes) => {
    expect(parseRefusal([{ op: "change", id: "api", set: { notes } }])).toBe(
      'Operation 1 (change "api"): "set": "notes" must hold the text to add. A note is added to, never cleared or written over: leave it out to add nothing. Nothing was changed.',
    );
  });
});

describe("data", () => {
  const stored = '[{"name": "Orders", "kind": "table", "description": "All of them", "owner": "Team A", "sensitive": true, "since": 2024}, {"name": "refunds"}]';
  /** The shop, whose database holds data that people described, a field that dp does not know included. */
  function shopWithData(): ReturnType<typeof shop> {
    const made = shop();
    buildIndex(made.ws).el("database").properties = { "dp.data": stored };
    return made;
  }
  const dataOf = (ws: Workspace, id = "database"): string | undefined => buildIndex(ws).el(id).properties?.["dp.data"];

  test("is given with a new element", () => {
    const { ws, sc } = shop();
    const entries = [
      { name: " Payments ", kind: "table", description: "One row for each payment" },
      { name: "payment-events", kind: "topic", description: "" },
    ];
    const list = ["softwareSystem", "container", "component"].map((kind, i) => ({ op: "add_element", ref: `$e${i}`, kind, name: `E${i}`, ...(i ? { parent: `$e${i - 1}` } : {}), data: entries }));
    run(ws, sc, list);
    for (const id of ["e0", "e1", "e2"])
      expect(elementSummary(buildIndex(ws), id).data).toEqual([
        { name: "Payments", kind: "table", description: "One row for each payment" },
        { name: "payment-events", kind: "topic" },
      ]);
  });

  test("is added to the list that is there, where nothing that a person said changes", () => {
    const { ws, sc } = shopWithData();
    const done = run(ws, sc, [
      {
        op: "change",
        id: "database",
        set: {
          data: [
            { name: "ORDERS", kind: "view", description: "Mine" },
            { name: "Customers", kind: "table" },
            { name: "Refunds ", kind: "queue" },
          ],
        },
      },
    ]);
    expect(done.changed).toEqual(["database"]);
    expect(dataOf(ws)).toBe(`${stored.slice(0, -1)}, {"name": "Customers", "kind": "table"}]`);
  });

  test("that is there already changes nothing", () => {
    const { ws, sc } = shopWithData();
    const done = run(ws, sc, [{ op: "change", id: "database", set: { data: [{ name: "orders", kind: "topic", description: "Other words" }] } }]);
    expect([done.changed, done.unchanged]).toEqual([[], [{ place: 1, id: "database" }]]);
    expect(dataOf(ws)).toBe(stored);
  });

  test("holds no owner and no word on how sensitive it is: that is for a person", () => {
    for (const [key, value] of [
      ["owner", "Team A"],
      ["sensitive", false],
    ] as const) {
      const why = `"data" entry 1: "${key}" is not for an agent to set: who owns a piece of data, and whether it is sensitive, is for a person to say. Leave it out, and tell the person if it matters.`;
      expect(parseRefusal([{ op: "change", id: "a", set: { data: [{ name: "x", kind: "table", [key]: value }] } }])).toContain(why);
      expect(parseRefusal([{ op: "add_element", kind: "container", name: "A", parent: "b", data: [{ name: "x", kind: "table", [key]: value }] }])).toContain(why);
    }
  });

  test.each<[unknown, string]>([
    [[{ name: "x", kind: "table", fields: ["id"] }], '"data" entry 1: "fields" is not a field here. Allowed: name, kind, description.'],
    [[{ name: "x" }], '"data" entry 1: "kind" is missing.'],
    [[{ name: "x", kind: "sheet" }], '"data" entry 1: "kind" must be one of table, view, topic, queue, bucket, collection, file, index, other; it is "sheet".'],
    [[{ name: "", kind: "table" }], '"data" entry 1: "name" must not be empty.'],
    [[{ name: "x".repeat(201), kind: "table" }], '"data" entry 1: "name" has 201 characters; at most 200.'],
    [["orders"], '"data" entry 1 must be an object, not text.'],
    [{ name: "x", kind: "table" }, '"data" must be a list, not an object.'],
    [[], '"data" must hold the entries to add. The list is added to, never cleared or written over: leave it out to add nothing.'],
    [null, '"data" must hold the entries to add.'],
  ])("%j is refused", (data, message) => {
    expect(parseRefusal([{ op: "change", id: "a", set: { data } }])).toContain(message);
  });

  test("is refused where there can be none, and where dP cannot read what is there", () => {
    const { ws, sc } = shop();
    const data = [{ name: "x", kind: "table" }];
    const person = 'A person holds no "data". Software systems, containers and components do.';
    expect(refusal(() => run(ws, sc, [{ op: "add_element", kind: "person", name: "Ann", data }]))).toContain(person);
    expect(refusal(() => run(ws, sc, [{ op: "change", id: "customer", set: { data } }]))).toContain(person);
    expect(refusal(() => run(ws, sc, [{ op: "change", id: "web--api", set: { data } }]))).toContain('"web--api" is a relationship, which has no "data" that can change.');
    expect(refusal(() => run(ws, sc, [{ op: "change", id: "api", set: { data: [...data, { name: "X", kind: "view" }] } }]))).toContain('The data "X" is listed twice.');
    buildIndex(ws).el("api").properties = { "dp.data": "orders, refunds" };
    expect(refusal(() => run(ws, sc, [{ op: "change", id: "api", set: { data } }]))).toContain('The data stored on "API" cannot be read, so nothing can be added to it.');
    expect(dataOf(ws, "api")).toBe("orders, refunds");
  });
});

describe("reading the list", () => {
  test("a list of 1 to 500 operations, and nothing else", () => {
    const op = { op: "remove", id: "x" };
    for (const v of [null, undefined, "x", 5, {}, { operations: [op] }]) expect(parseRefusal(v)).toMatch(/^The operations must be a list, such as \[/);
    expect(parseRefusal([])).toBe("The list of operations is empty. Give at least one.");
    expect(parseBatch(Array.from({ length: BATCH_MAX }, () => op))).toHaveLength(500);
    expect(parseRefusal(Array.from({ length: BATCH_MAX + 1 }, () => op))).toBe("At most 500 operations at once; this list has 501. Send the rest as a list of its own.");
  });

  test("an operation is an object with an op that dP knows", () => {
    expect(parseRefusal(["remove x"])).toBe('Operation 1 must be an object with an "op", not text. Nothing was changed.');
    expect(parseRefusal([null])).toMatch(/^Operation 1 must be an object with an "op", not null\./);
    for (const op of [undefined, "delete", "move", "add_flow", "constructor", "__proto__", 3])
      expect(parseRefusal([{ op, id: "x" }]), String(op)).toMatch(
        /: "op" must be one of add_element, add_relationship, change, remove\. Nothing else can be proposed: no moves, flows, decisions or settings\./,
      );
  });

  test("a field that dP does not know is refused, with what is allowed", () => {
    expect(parseRefusal([{ op: "add_element", kind: "person", name: "Ann", type: "x" }])).toBe(
      'Operation 1 (add_element "Ann"): "type" is not a field here. Allowed: op, ref, kind, parent, name, description, technology, external, archType, owner, notes, tags, codePaths, keyCode, data. Nothing was changed.',
    );
    expect(parseRefusal([{ op: "add_relationship", from: "a", to: "b", source: "a", target: "b" }])).toBe(
      'Operation 1 (add_relationship "a" to "b"): "source", "target" are not fields here. Allowed: op, ref, from, to, description, technology, kind, notes, endpoints, dataAccess, condition, contract, codePaths, codeFrom, codeTo. Nothing was changed.',
    );
    expect(parseRefusal([{ op: "remove", id: "a", why: "old" }])).toContain('"why" is not a field here. Allowed: op, id.');
    expect(parseRefusal([{ op: "change", id: "a", owner: "Team A" }])).toContain('"owner" stands in the wrong place: what changes goes into "set".');
    expect(parseRefusal([{ op: "change", id: "a", set: { colour: "red" } }])).toContain('(change "a"): "set": "colour" is not a field here. Allowed: ');
    const many = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`x${i}`, i]));
    expect(parseRefusal([{ op: "remove", id: "a", ...many }])).toContain('"x0", "x1", "x2", "x3", "x4", 995 more are not fields here.');
  });

  test("what is missing is named", () => {
    expect(parseRefusal([{ op: "add_element" }, { op: "add_relationship", from: "a" }, { op: "change" }, { op: "remove" }])).toBe(
      [
        "6 problems in the list of operations. Nothing was changed.",
        '- Operation 1 (add_element): "kind" is missing.',
        '- Operation 1 (add_element): "name" is missing.',
        '- Operation 2 (add_relationship "a"): "to" is missing.',
        '- Operation 3 (change): "id" is missing.',
        '- Operation 3 (change): "set" is missing.',
        '- Operation 4 (remove): "id" is missing.',
      ].join("\n"),
    );
  });

  const JUDGED = ["characteristic", "characteristics", "rating", "cost", "sensitive", "tradeoffs", "usage", "acks"];
  const ACTED_ON = ["runUrl", "otelService", "links", "url", "attachments", "details", "stages", "example", "format", "position", "positions", "style", "styles"];
  test.each([...JUDGED, ...ACTED_ON])("%s is not for an agent to set, and dP says why", (key) => {
    const why = new RegExp(`"${key}" is not for an agent to set: .{20,}\\. Leave it out, and tell the person if it matters\\.`);
    expect(parseRefusal([{ op: "add_element", kind: "container", name: "A", parent: "shop", [key]: "x" }])).toMatch(why);
    expect(parseRefusal([{ op: "add_relationship", from: "a", to: "b", [key]: "x" }])).toMatch(why);
    expect(parseRefusal([{ op: "change", id: "a", set: { [key]: "x" } }])).toMatch(why);
    expect(parseRefusal([{ op: "change", id: "a", [key]: "x", set: {} }])).toMatch(why);
  });

  test("what cannot change in place says what to do", () => {
    expect(parseRefusal([{ op: "change", id: "a", set: { parent: "b" } }])).toContain(
      '"parent" does not change here. Remove the element and add it again, which drops what people set on it, or ask the person to move it in dP.',
    );
    for (const end of ["from", "to"]) expect(parseRefusal([{ op: "change", id: "a", set: { [end]: "b" } }])).toContain(`"${end}" does not change: remove the relationship and add a new one.`);
    expect(parseRefusal([{ op: "change", id: "a", set: { kind: "component" } }])).toMatch(
      /"kind" must be one of sync-api, .*, other \(the kind of a relationship; what kind of element something is does not change\); it is "component"\./,
    );
  });

  test.each<[string, unknown, string]>([
    ["name", 5, '"name" must be text, not a number.'],
    ["name", "", '"name" must not be empty.'],
    ["name", "a\nb", '"name" must be one line.'],
    ["name", "x".repeat(201), '"name" has 201 characters; at most 200.'],
    ["description", null, '"description" must be text, not null. Leave out what you do not set; an empty text or an empty list clears.'],
    ["description", "x".repeat(5_000_000), '"description" has 5,000,000 characters; at most 2,000.'],
    ["notes", "x".repeat(8_001), '"notes" has 8,001 characters; at most 8,000.'],
    ["technology", { a: 1 }, '"technology" must be a list, not an object.'],
    ["technology", ["Go", 5], '"technology" entry 2 must be text, not a number.'],
    ["external", "yes", '"external" must be true or false, not text.'],
    ["archType", "disk", '"archType" must be one of box, service, '],
    ["tags", ["High"], '"tags" must be an object of tag group to value, not a list.'],
    ["tags", { Risk: 5 }, '"tags" of the group "Risk" must be text, not a number.'],
    ["codePaths", "src", '"codePaths" must be a list, not text.'],
    ["codePaths", [""], '"codePaths" entry 1 must not be empty.'],
    ["keyCode", [{ name: "main" }], '"keyCode" entry 1: "path" is missing.'],
    ["keyCode", [{ path: "a.ts", line: 0 }], '"keyCode" entry 1: "line" must be a whole number from 1.'],
    ["keyCode", [{ path: "a.ts", col: 3 }], '"keyCode" entry 1: "col" is not a field here. Allowed: path, name, line, note.'],
    ["keyCode", Array.from({ length: 13 }, () => ({ path: "a.ts" })), '"keyCode" has 13 entries; at most 12.'],
    ["endpoints", ["GET /x", 4], '"endpoints" entry 2 must be an object, not a number.'],
    ["endpoints", [{ method: "GET", path: "/x", body: "y" }], '"endpoints" entry 1: "body" is not a field here. Allowed: method, path.'],
    ["dataAccess", [{ asset: "orders", mode: "write" }], '"dataAccess" entry 1: "ops" is missing.'],
    ["condition", "beta", '"condition" must be an object, not text.'],
    ["condition", { flags: "x" }, '"condition": "flags" is not a field here. Allowed: flag, value, text.'],
    ["contract", [{ kind: "wsdl", file: "a.xml" }], '"contract" entry 1: "kind" must be one of openapi, jsonschema, sample; it is "wsdl".'],
    ["codeFrom", 1, '"codeFrom" must be text, not a number.'],
  ])("%s as %j is refused", (key, value, message) => {
    expect(parseRefusal([{ op: "change", id: "a", set: { [key]: value } }])).toContain(`Operation 1 (change "a"): "set": ${message}`);
  });

  test("a character that a person would not see is refused, and named", () => {
    const say = (name: string) => parseRefusal([{ op: "add_element", kind: "person", name }]);
    const seen = "which a person who reads it would not see. Leave it out.";
    expect(say("a\u001b[31mb")).toContain(`"name" holds the character U+001B, ${seen}`);
    expect(say("pay\u202ement")).toContain(`"name" holds the character U+202E, ${seen}`);
    expect(say("pay\u200bment")).toContain(`"name" holds the character U+200B, ${seen}`);
    expect(say("a\u{E0041}b")).toContain(`"name" holds the character U+E0041, ${seen}`);
    expect(say("a\ud800b")).toContain(`"name" holds the character U+D800, ${seen}`);
    for (const text of ["a\u0000", "a\u2028b"]) expect(parseRefusal([{ op: "change", id: "a", set: { notes: text } }])).toContain(seen);
    // Lines, tabs and emoji are text.
    const text = "One\n\tTwo 👩‍💻";
    expect(parseBatch([{ op: "change", id: "a", set: { notes: text } }])).toEqual([{ op: "change", id: "a", set: { notes: text } }]);
  });

  test("a message holds what was sent only as short plain text", () => {
    const message = parseRefusal([{ op: "remove", id: `\u001b[2J${"👩".repeat(3_000)}`, [`\u202e${"k".repeat(100_000)}`]: 1 }]);
    for (const odd of ["\u001b", "\u202e"]) expect(message).not.toContain(odd);
    expect(message).not.toMatch(/\p{Surrogate}/u);
    expect(message.length).toBeLessThan(500);
  });

  test("ten problems are told at once, and the rest are counted", () => {
    const list = Array.from({ length: 30 }, () => ({ op: "remove" }));
    const lines = parseRefusal(list).split("\n");
    expect(lines).toHaveLength(12);
    expect(lines[0]).toBe("30 problems in the list of operations. Nothing was changed.");
    expect(lines[10]).toBe('- Operation 10 (remove): "id" is missing.');
    expect(lines[11]).toBe("- and 20 more.");
  });
});

describe("refs", () => {
  const add = (ref: unknown, name = "A") => ({ op: "add_element", ref, kind: "person", name });

  test.each(["payments", "$", "$a b", `$${"x".repeat(61)}`, "$ü", 5, null])("%j is no ref", (ref) => {
    expect(parseRefusal([add(ref)])).toContain('"ref" must be "$" and then letters, digits, "_", "-" or ".", at most 60 of them, such as "$payments".');
  });

  test("a ref is given once, before it is used", () => {
    const line = (from: string) => ({ op: "add_relationship", from, to: "b" });
    expect(parseRefusal([line("$a")])).toContain('"from" names "$a", and no operation of this list has that ref. Without "$" it is read as an ID of the model.');
    expect(parseRefusal([line("$a"), add("$a")])).toContain('Operation 1 (add_relationship "$a" to "b"): "from" names "$a", which operation 2 adds later. Put that one first.');
    expect(parseRefusal([{ ...line("$a"), ref: "$a" }])).toContain('"from" names "$a", which is this operation itself.');
    expect(parseRefusal([add("$a"), add("$a", "B")])).toContain('Operation 2 (add_element "B"): the ref "$a" is taken by operation 1. Give each its own.');
    for (const op of [
      { op: "add_element", kind: "container", name: "C", parent: "$x" },
      { op: "change", id: "$x", set: {} },
      { op: "remove", id: "$x" },
      { op: "add_relationship", from: "b", to: "$x" },
    ])
      expect(parseRefusal([op])).toContain('names "$x", and no operation of this list has that ref.');
  });

  test("a list that was not read by parseBatch is held to the same", () => {
    const { ws, sc } = shop();
    const ops: BatchOp[] = [{ op: "remove", id: "$nobody" }];
    expect(refusal(() => runBatch(ws, sc, ops))).toContain('No operation before this one has the ref "$nobody".');
  });

  test("names that every object has are ordinary words", () => {
    const { ws, sc } = shop();
    const done = run(ws, sc, [
      { op: "add_element", ref: "$__proto__", kind: "person", name: "__proto__" },
      { op: "add_element", ref: "$constructor", kind: "person", name: "constructor" },
      { op: "add_relationship", from: "$__proto__", to: "$constructor", description: "toString" },
    ]);
    expect(done.added.map((a) => [a.ref, a.id])).toEqual([
      ["$__proto__", "proto"],
      ["$constructor", "constructor"],
      [undefined, "proto--constructor"],
    ]);
    for (const id of ["__proto__", "toString", "hasOwnProperty"]) {
      expect(refusal(() => run(ws, sc, [{ op: "remove", id }]))).toContain(`No element or relationship has the ID "${id}".`);
      const fields: unknown = JSON.parse(`[{"op": "remove", "id": "a", "${id}": {"id": "b"}}, {"op": "change", "id": "a", "set": {"${id}": 1}}]`);
      expect(parseRefusal(fields).match(/is not a field here/g), id).toHaveLength(2);
    }
    const tags: unknown = JSON.parse('[{"op": "change", "id": "api", "set": {"tags": {"__proto__": "High"}}}]');
    expect(refusal(() => runBatch(ws, sc, parseBatch(tags)))).toContain('No tag group named "__proto__".');
    expect(Object.getPrototypeOf(ws)).toBe(Object.prototype);
  });
});

describe("what the model refuses", () => {
  test.each<[string, object, string]>([
    ["a name in use", { op: "add_element", kind: "container", name: "API", parent: "shop" }, 'Operation 1 (add_element "API"): The name "API" is already used here.'],
    ["no parent", { op: "add_element", kind: "container", name: "X" }, "A container needs a parent."],
    ["a parent of the wrong kind", { op: "add_element", kind: "component", name: "X", parent: "shop" }, "A component must sit inside a container."],
    ["a relationship as a parent", { op: "add_element", kind: "component", name: "X", parent: "web--api" }, '"web--api" is a relationship, and an element is needed here.'],
    ["an ID that is a name", { op: "change", id: "database ", set: { name: "Web" } }, 'The name "Web" is already used here.'],
    ["a name for an ID", { op: "add_relationship", from: "Customer", to: "web" }, 'No element or relationship has the ID "Customer". That is a name; the ID is "customer".'],
    ["a technology on a person", { op: "add_element", kind: "person", name: "X", technology: ["Go"] }, "Only containers and components have a technology."],
    ["external on a container", { op: "change", id: "api", set: { external: true } }, "Only people and software systems can be marked external."],
    ["a tag that is not there", { op: "change", id: "api", set: { tags: { Risk: "Low" } } }, '"Low" is not a value of tag group "Risk".'],
    ["a path out of the code folder", { op: "change", id: "api", set: { codePaths: ["../x"] } }, 'Code paths must be inside the code folder: "../x".'],
    ["key code outside its paths", { op: "change", id: "api", set: { keyCode: [{ path: "web/a.ts" }] } }, `"web/a.ts" is not inside this element's code paths.`],
    ["a method that is none", { op: "change", id: "web--api", set: { endpoints: ["TAKE /x"] } }, '"TAKE" is not an HTTP method.'],
    ["letters that are none", { op: "change", id: "web--api", set: { dataAccess: [{ asset: "a", ops: "RX" }] } }, '"X" is not one of C, R, U, D.'],
    ["a contract without a file", { op: "change", id: "web--api", set: { contract: [{ kind: "openapi" }] } }, "Contract 1 names no file."],
    ["a line twice", { op: "add_relationship", from: "web", to: "api", description: "Asks for orders" }, 'A relationship "Asks for orders" already exists between these two elements.'],
    ["a line to itself", { op: "add_relationship", from: "web", to: "web" }, "An element cannot have a relationship with itself."],
    ["a field of a relationship", { op: "change", id: "api", set: { endpoints: [], owner: "x" } }, '"api" is an element, which has no "endpoints" that can change. Allowed: name, '],
    ["a field of an element", { op: "change", id: "web--api", set: { name: "x", owner: "y" } }, '"web--api" is a relationship, which has no "name", "owner" that can change. Allowed: description, '],
    ["a line of two lines", { op: "change", id: "web--api", set: { description: "a\nb" } }, 'The "description" of a relationship must be one line.'],
  ])("%s is told with its place", (_what, op, message) => {
    const { ws, sc } = shop();
    const told = refusal(() => run(ws, sc, [op]));
    expect(told).toContain(message);
    expect(told).toMatch(/^Operation 1 \(.*Nothing was changed\.$/);
  });

  test("several mistakes are told at once, but not those that only follow from another", () => {
    const { ws, sc } = shop();
    const told = refusal(() =>
      run(ws, sc, [
        { op: "add_element", ref: "$a", kind: "container", name: "API", parent: "shop" },
        { op: "add_element", ref: "$b", kind: "component", name: "B", parent: "$a" },
        { op: "add_relationship", from: "$b", to: "web" },
        { op: "change", id: "api", set: { owner: "Fine" } },
        { op: "remove", id: "nobody" },
      ]),
    );
    expect(told).toBe(
      [
        "2 problems in the list of operations. Nothing was changed.",
        '- Operation 1 (add_element "API"): The name "API" is already used here.',
        '- Operation 5 (remove "nobody"): No element or relationship has the ID "nobody".',
      ].join("\n"),
    );
  });

  test("all or nothing: one bad operation leaves the project as it was, on disk and in memory", () => {
    const project = demo();
    const files = () => ["workspace.json", "designperspectives.json"].map((f) => fs.readFileSync(path.join(project.dir, f), "utf-8"));
    const [was, model, steps] = [files(), structuredClone(project.workspace), project.undoStack.length];
    const good = [
      { op: "change", id: "api-application", set: { owner: "Somebody else", notes: "Hello." } },
      { op: "remove", id: "payments-service" },
      { op: "add_element", kind: "person", name: "New here" },
    ];
    const send = (list: unknown[]) => project.edit((ws, sc) => runBatch(ws, sc, parseBatch(list)));
    expect(() => send([...good, { op: "remove", id: "nobody" }])).toThrow(ModelError);
    expect(files()).toEqual(was);
    expect(project.workspace).toEqual(model);
    expect(project.undoStack).toHaveLength(steps);
    // Without the bad one it is one step of the history.
    send(good);
    expect(files()).not.toEqual(was);
    expect(project.undoStack).toHaveLength(steps + 1);
  });
});

describe("what went", () => {
  test("a removal takes its parts, their lines and the steps of flows, and the decisions about it are named", () => {
    const before = demo();
    const { done, gone, after } = edit(before, [{ op: "remove", id: "payments-service" }]);
    expect(done.removed).toEqual(["payments-service"]);
    expect(linesOf(gone, "element")).toEqual([
      'Component "Event Publisher" in "Payments Service"',
      'Component "Fraud Check Client" in "Payments Service"',
      'Component "Payment Orchestrator" in "Payments Service"',
      'Component "Payment Validator" in "Payments Service"',
      'Component "Payments Controller" in "Payments Service"',
      'Container "Payments Service" in "Internet Banking System"',
    ]);
    const [was, is] = [buildIndex(before.workspace), buildIndex(after.workspace)];
    const lines = linesOf(gone, "relationship");
    expect(lines).toHaveLength(was.relationships.size - is.relationships.size);
    expect(lines).toContain("Relationship Single-Page Application → Payments Controller: Makes API calls to");
    expect(linesOf(gone, "flow")).toEqual([
      'Flow "Make a payment" loses 15 of its 16 steps (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16)',
      'Flow "Make a payment, variant B" loses 12 of its 13 steps (1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13)',
    ]);
    expect(linesOf(gone, "decision")).toEqual([
      'Decision 0002 "Publish payment events on Kafka instead of calling services directly" is about "payments-service", which is no longer in the model.',
      'Decision 0004 "Choose a fraud scoring provider" is about "payments-service", which is no longer in the model.',
      'Decision 0005 "Let the Payments Service use the main database until it has its own" is about "payments-service", which is no longer in the model.',
    ]);
    // The check that somebody made of the contract on the line that went.
    expect(linesOf(gone, "mark")).toContain('Contract check of POST /api/payments on "Single-Page Application → Payments Controller: Makes API calls to"');
    expect(gone.diagrams).toBe(1);
    expect(gone.leftOut).toBe(0);
    expect(removedBy(before, after)).toEqual(gone);
  });

  test("a flow that loses every step, and an acknowledgement and a sticky note of what went", () => {
    const { gone } = edit(demo(), [{ op: "remove", id: "internet-banking-system" }]);
    expect(linesOf(gone, "flow")).toContain('Flow "Sign in" loses all 6 of its steps');
    expect(linesOf(gone, "acknowledgement")).toEqual(['Acknowledgement of "No loops of dependencies" on "Internet Banking System"']);
    expect(linesOf(gone, "sticky")).toEqual([expect.stringMatching(/^Sticky note "Rate limits live at the gateway\..*" on Internet Banking System — containers$/)]);
    expect(gone.diagrams).toBe(6);
  });

  test("a flow of one step loses its only step, and gets it back", () => {
    const { ws, sc } = shop();
    updateFlow(ws, createFlow(ws, "Order"), { steps: [{ relationshipId: "api--database" }] });
    const before: ModelParts = { workspace: ws, sidecar: sc, decisions: [] };
    const { after, gone } = edit(before, [{ op: "remove", id: "api--database" }]);
    expect(linesOf(gone, "flow")).toEqual(['Flow "Order" loses its only step']);
    expect(linesOf(broughtBack(after, before), "flow")).toEqual(['Flow "Order" gets its only step back']);
  });

  test("a sticky note stays without what it was stuck to, and places and styles are only counted", () => {
    const { ws, sc } = shop();
    const drawn = tryEdit({ workspace: ws, sidecar: sc, decisions: [], loadErrors: [] }, () => null).workspace;
    addSticky(drawn, "containers-shop", { text: "Ask **Ann** first", x: 10, y: 10, on: "database" });
    setPositions(drawn, "containers-shop", { web: { x: 0, y: 0 }, database: { x: 400, y: 0 } });
    sc.styles.database = { fill: "#112233" };
    const { gone } = edit({ workspace: drawn, sidecar: sc, decisions: [] }, [{ op: "remove", id: "database" }]);
    expect(gone).toEqual({
      lines: [
        { kind: "element", id: "database", line: 'Container "Database" in "Shop"' },
        { kind: "sticky", id: expect.any(String), line: 'Sticky note "Ask Ann first" on Shop — containers is no longer stuck to "Database"' },
        { kind: "relationship", id: "api--database", line: "Relationship API → Database: Reads and writes orders in" },
      ],
      leftOut: 0,
      diagrams: 0,
      looks: 2,
    });
  });

  test("a stage of a connector that stood for the element is named", () => {
    const { ws, sc } = shop();
    updateRelationship(ws, "web--api", {
      stages: [
        { name: "Queue", elementId: "database" },
        { name: "Check", elementId: "customer" },
      ],
    });
    const { gone } = edit({ workspace: ws, sidecar: sc, decisions: [] }, [{ op: "remove", id: "database" }]);
    expect(linesOf(gone, "stage")).toEqual(['Stage "Queue" of Web → API: Asks for orders no longer stands for "Database"']);
  });

  test("removed and added again under the same ID: what people had set on it is told", () => {
    const before = demo();
    const { done, gone } = edit(before, [
      { op: "remove", id: "session-cache" },
      { op: "add_element", kind: "container", name: "Session Cache", parent: "internet-banking-system" },
    ]);
    expect(done).toMatchObject({ added: [{ id: "session-cache" }], removed: ["session-cache"] });
    expect(linesOf(gone, "element")).toEqual([]);
    const [part] = linesOf(gone, "part");
    expect(part).toMatch(/^Container "Session Cache" no longer has: /);
    for (const label of ["Owner", "Notes", "Characteristics", "Cost", "Sensitive information"]) expect(part).toContain(label);
    expect(linesOf(gone, "relationship").length).toBeGreaterThan(0);
  });

  test("nothing went when nothing was removed", () => {
    const { gone } = edit(demo(), [
      { op: "add_element", kind: "person", name: "New here" },
      { op: "change", id: "api-application", set: { description: "Other words." } },
    ]);
    expect(gone).toEqual({ lines: [], leftOut: 0, diagrams: 0, looks: 0 });
  });

  test("the lines are the same whatever the order of the model, one line each, and cut at a limit", () => {
    const workspace = largeWorkspace({ people: 1, systems: 2, containersPerSystem: 10, componentsPerContainer: 12, relationships: 300 });
    buildIndex(workspace).el("s01-c01").name = `Two\nlines ${"x".repeat(400)}`;
    const before: Snapshot = { workspace, sidecar: emptySidecar() };
    const other: Snapshot = { workspace: structuredClone(workspace), sidecar: emptySidecar() };
    other.workspace.model.softwareSystems.reverse();
    const after: Snapshot = { workspace: emptyWorkspace("Nothing"), sidecar: emptySidecar() };
    const gone = removedBy(before, after);
    expect(gone.lines).toHaveLength(GONE_MAX);
    expect(gone.leftOut).toBeGreaterThan(300);
    expect(JSON.stringify(removedBy(other, after))).toBe(JSON.stringify(gone));
    for (const { line } of gone.lines) {
      expect(line).not.toContain("\n");
      expect(line.length).toBeLessThanOrEqual(300);
    }
  });
});

test("500 operations on a model of 1,100 elements and 5,000 relationships", () => {
  const workspace = largeWorkspace(SIZE_M);
  const idx = buildIndex(workspace);
  const [lines, parts] = [[...idx.relationships.keys()], [...idx.elements.keys()].filter((id) => idx.kindOf(id) === "component")];
  const list = Array.from({ length: BATCH_MAX }, (_, i) => {
    const part = parts[i];
    if (i % 5 === 0) return { op: "add_element", ref: `$n${i}`, kind: "component", name: `New ${i}`, parent: "s01-c01", technology: ["Go"], notes: "A note." };
    if (i % 5 === 1) return { op: "add_relationship", from: `$n${i - 1}`, to: "s02-c02-k01", description: "Asks", endpoints: ["GET /x"] };
    if (i % 5 === 2) return { op: "change", id: part, set: { description: `Changed ${i}`, owner: "Team A" } };
    if (i % 5 === 3) return { op: "change", id: lines[i], set: { description: `Line ${i}` } };
    return { op: "remove", id: lines[1000 + i] };
  });
  // About 0.9 s alone; 3 s is what a person's agent may wait for. The fastest of up to three runs, because the files that are tested beside this one slow a run.
  const budget = 3_000 * scaleFactor;
  let best = Infinity;
  for (let runs = 0; runs < 3 && best >= budget; runs++) {
    const t0 = performance.now();
    const { done, gone } = edit({ workspace, sidecar: emptySidecar(), decisions: [] }, list);
    best = Math.min(best, performance.now() - t0);
    expect([done.added.length, done.changed.length, done.removed.length, gone.lines.length]).toEqual([200, 200, 100, 100]);
  }
  expect(best).toBeLessThan(budget);
});
