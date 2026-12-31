/** Contracts whose files moved, path parameters with another name, several OpenAPI files on one relationship, a shared acknowledgement, and the limits of a run (Wave 13): what a mark stands in for, and what it does not. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { readAcks } from "../../src/core/ackData.js";
import { CONTRACT_KEY, CONTRACT_SEEN_KEY, storedMarks, writeMarks } from "../../src/core/contractData.js";
import { consumersOfChange } from "../../src/core/consumersOfChange.js";
import { contractFindings } from "../../src/core/contractFindings.js";
import { contractFailures } from "../../src/core/contractsText.js";
import { contractsResponse, idOf, markChecked, markPlan } from "../../src/core/contracts.js";
import { ACCESS_KEY, buildIndex, createRelationship, DATA_KEY, ENDPOINTS_KEY, EXAMPLE_KEY } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { projectCodeGate } from "../../src/assistant/fileGate.js";
import type { Hides } from "../../src/core/findings.js";
import type { ContractRef } from "../../src/shared/types.js";
import { byHand } from "./findingsFixture.js";
import { API, checkedShop, DAY, itemsOf, look, mark, openApi, ORDER, PAID, PAYMENTS, payShop, problems, put, schema, states, write } from "./contractFixture.js";

const marks = (dir: string, id: string) => storedMarks(buildIndex(new Project(dir).workspace).rel(id));
const endpoints = (...list: string[]) => list.map((e) => ({ method: e.split(" ")[0], path: e.split(" ")[1] }));
const move = (dir: string, from: string, to: string): void => {
  fs.mkdirSync(path.dirname(path.join(dir, to)), { recursive: true });
  fs.renameSync(path.join(dir, from), path.join(dir, to));
};
const of = (dir: string, id: string): string[] => states(dir).flatMap((s) => (s.startsWith(`${id}, `) ? [s.slice(id.length + 2)] : []));

const USERS: ContractRef = { kind: "openapi", file: "api/users.json" };
const ORDERS: ContractRef = { kind: "openapi", file: "api/orders.json" };

/** Web and App call `GET /users` and `GET /orders`, which are in two files; Web's relationship has both contracts, and both have checked them. */
function twoFiles(): string {
  const dir = payShop();
  write(dir, USERS.file!, openApi({ "GET /users": { id: "string", name: "string" } }));
  write(dir, ORDERS.file!, openApi({ "GET /orders": { id: "string", total: "number" } }));
  for (const id of ["web--payments", "app--payments"]) put(dir, id, ENDPOINTS_KEY, endpoints("GET /users", "GET /orders"));
  put(dir, "web--payments", CONTRACT_KEY, [USERS, ORDERS]);
  for (const id of ["web--payments", "app--payments"]) mark(dir, id);
  return dir;
}

describe("two OpenAPI files on one relationship", () => {
  it("neither complains of the endpoints of the other", () => {
    const dir = twoFiles();
    expect(problems(dir)).toEqual([]);
    expect(of(dir, "web--payments")).toEqual(["GET /users: same", "GET /orders: same"]);
  });

  it("an endpoint that none of them has is said once, unless one of them cannot be read", () => {
    const dir = twoFiles();
    put(dir, "web--payments", ENDPOINTS_KEY, endpoints("GET /users", "GET /orders", "GET /carts"));
    expect(problems(dir)).toEqual(["unreadable: api/users.json: it has no operation for GET /carts, and neither have the other OpenAPI files of this relationship"]);
    write(dir, ORDERS.file!, "{");
    expect(problems(dir)).toEqual(["unreadable: api/orders.json: it is not JSON, and dP reads JSON only: export it to JSON"]);
  });

  it("who may not see the other file is not told that there is one", () => {
    const dir = twoFiles();
    put(dir, "web--payments", ENDPOINTS_KEY, endpoints("GET /carts"));
    const nothing = () => false;
    const hides = (file: string): Hides => ({ any: nothing, decision: nothing, diagram: nothing, note: nothing, path: (p) => p === file });
    const said = (over: Parameters<typeof problems>[1]) => problems(dir, over).find((p) => p.includes("GET /carts"));
    expect(said({ hides: hides(ORDERS.file!) })).toBe("unreadable: api/users.json: it has no operation for GET /carts");
    expect(said({ hides: hides("other.json") })).toBe("unreadable: api/users.json: it has no operation for GET /carts, and neither have the other OpenAPI files of this relationship");
  });

  it("the same file in two directions says it once", () => {
    const dir = twoFiles();
    put(dir, "web--payments", CONTRACT_KEY, [
      { ...USERS, direction: "request" },
      { ...USERS, direction: "response" },
    ]);
    expect(problems(dir)).toEqual(["unreadable: api/users.json: it has no operation for GET /orders"]);
  });

  it("taking one contract off says nothing of the operations it had: the other file never had them", () => {
    const dir = twoFiles();
    put(dir, "web--payments", CONTRACT_KEY, [ORDERS]);
    expect(of(dir, "app--payments")).toEqual(["GET /orders: same"]);
  });

  it("moving one of them is a move of that one", () => {
    const dir = twoFiles();
    move(dir, USERS.file!, "api/v2/people.json");
    put(dir, "web--payments", CONTRACT_KEY, [{ ...USERS, file: "api/v2/people.json" }, ORDERS]);
    expect(of(dir, "app--payments")).toEqual(["GET /users: same", "GET /orders: same"]);
  });

  it("an operation is gone although another file has it, when no contract on that file is about it", () => {
    const dir = payShop();
    const both = { "GET /orders": { id: "string" }, "GET /users": { id: "string" } };
    write(dir, USERS.file!, openApi({ "GET /users": { id: "string" } }));
    write(dir, ORDERS.file!, openApi(both));
    put(dir, "web--payments", ENDPOINTS_KEY, endpoints("GET /users", "GET /orders"));
    const itsProblem = "unreadable: api/users.json: it has no operation for GET /users";
    for (const [other, said] of [
      [{ ...ORDERS, pointer: "/paths/~1orders/get" }, [itsProblem]],
      // This one is of it, though not of what it answers: the endpoint has its contract.
      [{ ...ORDERS, direction: "request" }, []],
    ]) {
      write(dir, USERS.file!, openApi({ "GET /users": { id: "string" } }));
      put(dir, "web--payments", CONTRACT_SEEN_KEY, null);
      put(dir, "web--payments", CONTRACT_KEY, [{ ...USERS, direction: "response" }, other]);
      mark(dir, "web--payments");
      expect(problems(dir)).toEqual([]);
      write(dir, USERS.file!, openApi({ "GET /people": {} }));
      expect(of(dir, "web--payments")).toContain("GET /users: breaking");
      // Nobody checked it: then the contract is wrong when no other one is of it, and the other file is not said to be without it.
      put(dir, "web--payments", CONTRACT_SEEN_KEY, null);
      expect(problems(dir)).toEqual(said);
    }
  });

  it("an operation that went from one to the other is not gone, and one that is in neither is", () => {
    const dir = twoFiles();
    write(dir, USERS.file!, openApi({ "GET /people": {} }));
    write(dir, ORDERS.file!, openApi({ "GET /orders": { id: "string", total: "number" }, "GET /users": { id: "string", name: "string" } }));
    expect(of(dir, "app--payments")).toEqual(["GET /users: unchecked", "GET /orders: same"]);
    write(dir, ORDERS.file!, openApi({ "GET /orders": { id: "string", total: "number" } }));
    expect(of(dir, "app--payments")).toEqual(["GET /users: breaking", "GET /orders: same"]);
  });
});

/** Orders writes Order and Payment on Events, each with a schema, and Stats reads both and has checked them. */
function twoSchemas(): string {
  const dir = payShop();
  const [order, payment] = ["order", "payment"].map((name) => `schemas/${name}.json`) as [string, string];
  write(dir, payment, schema({ amount: "integer" }));
  put(dir, "events", DATA_KEY, [
    { name: "Order", kind: "topic" },
    { name: "Payment", kind: "topic" },
  ]);
  const both = (mode: string, ops: string) => ["Order", "Payment"].map((asset) => ({ asset, mode, ops }));
  put(dir, "orders--events", ACCESS_KEY, both("write", "C"));
  put(dir, "stats--events", ACCESS_KEY, both("read", "R"));
  put(
    dir,
    "orders--events",
    CONTRACT_KEY,
    [order, payment].map((file) => ({ kind: "jsonschema", file, direction: "message" })),
  );
  mark(dir, "stats--events");
  return dir;
}
const named = (dir: string, ...files: string[]): void =>
  put(
    dir,
    "orders--events",
    CONTRACT_KEY,
    files.map((file) => ({ kind: "jsonschema", file, direction: "message" })),
  );
/** By file: how it stands for Stats. */
const stats = (dir: string): Record<string, string> => Object.fromEntries(itemsOf(look(dir)).flatMap((i) => (i.relationshipId === "stats--events" ? [[i.of.file!, i.state]] : [])));

describe("several files that moved at once", () => {
  it("each is held against its own marks: by what it says, then by its name", () => {
    const dir = twoSchemas();
    move(dir, "schemas/order.json", "events/order.json");
    move(dir, "schemas/payment.json", "events/payment.json");
    named(dir, "events/payment.json", "events/order.json");
    expect(stats(dir)).toEqual({ "events/payment.json": "same", "events/order.json": "same" });
    write(dir, "events/order.json", schema({ id: "string" }));
    write(dir, "events/payment.json", schema({ amount: "integer", currency: "string" }));
    expect(stats(dir)).toEqual({ "events/payment.json": "changed", "events/order.json": "breaking" });
  });

  it("by what it says also where the names went round", () => {
    const dir = twoSchemas();
    move(dir, "schemas/order.json", "events/payment.json");
    move(dir, "schemas/payment.json", "events/order.json");
    named(dir, "events/payment.json", "events/order.json");
    expect(stats(dir)).toEqual({ "events/payment.json": "same", "events/order.json": "same" });
  });

  it("dP does not choose where nothing tells them apart", () => {
    const dir = twoSchemas();
    write(dir, "events/a.json", schema({ id: "string" }));
    write(dir, "events/b.json", schema({ amount: "string" }));
    named(dir, "events/a.json", "events/b.json");
    expect(stats(dir)).toEqual({ "events/a.json": "unchecked", "events/b.json": "unchecked" });
  });

  it("marking one of them leaves the other as it was", () => {
    const dir = twoSchemas();
    move(dir, "schemas/order.json", "events/order.json");
    move(dir, "schemas/payment.json", "events/payment.json");
    named(dir, "events/order.json", "events/payment.json");
    write(dir, "events/payment.json", schema({ amount: "string" }));
    const plan = itemsOf(look(dir)).find((i) => i.of.file === "events/order.json" && i.relationshipId === "stats--events")!;
    // Both are called by their data, so the one to mark is named by its file.
    markOnly(dir, plan.id);
    expect(stats(dir)).toEqual({ "events/order.json": "same", "events/payment.json": "breaking" });
    expect(marks(dir, "stats--events").map((m) => m.file)).toEqual(["events/order.json", "schemas/payment.json"]);
  });
});

describe("a file that moved and has a mark of its own already", () => {
  const TO = "api/v2/payments.json";
  /** Everything is checked, then the file moved and the answer of POST lost a field. */
  const moved = (): string => {
    const dir = checkedShop();
    move(dir, API.file!, TO);
    write(dir, TO, openApi({ ...PAYMENTS, "POST /api/payments": { id: "string" } }));
    put(dir, "web--payments", CONTRACT_KEY, [{ ...API, file: TO }]);
    return dir;
  };
  /** A mark in the new file beside the old ones: who may not see all of them, and a draft, leave them where they are. */
  const beside = (dir: string, pointer: string): void =>
    byHand(dir, (_, idx) => {
      const r = idx.rel("web--payments");
      const old = storedMarks(r);
      writeMarks(r, [...old, { ...old.find((m) => m.pointer === pointer)!, file: TO, by: "Ben" }]);
    });

  it("what has no mark there is held against the old one, so a break is not lost", () => {
    const dir = moved();
    expect(of(dir, "web--payments")).toEqual(["POST /api/payments: breaking", "GET /api/payments/{id}: same"]);
    beside(dir, "/paths/~1api~1payments~1{id}/get");
    expect(of(dir, "web--payments")).toEqual(["POST /api/payments: breaking", "GET /api/payments/{id}: same"]);
  });

  it("marking the rest leaves one mark for each, and the newer one stays", () => {
    const dir = moved();
    beside(dir, "/paths/~1api~1payments~1{id}/get");
    mark(dir, "web--payments", ["POST /api/payments"]);
    expect(marks(dir, "web--payments").map((m) => `${m.file} ${m.pointer} ${m.by}`)).toEqual([`${TO} /paths/~1api~1payments/post Ann`, `${TO} /paths/~1api~1payments~1{id}/get Ben`]);
    expect(of(dir, "web--payments")).toEqual(["POST /api/payments: same", "GET /api/payments/{id}: same"]);
  });
});

function markOnly(dir: string, id: string): void {
  const all = itemsOf(look(dir)).filter((i) => i.relationshipId === "stats--events");
  const others = new Set(all.filter((i) => i.id !== id).map((i) => i.id));
  expect(others.size).toBe(all.length - 1);
  const found = look(dir);
  const item = all.find((i) => i.id === id)!;
  new Project(dir).edit((ws) => markChecked(buildIndex(ws), markPlan(found, "stats--events", [{ id, hash: item.hash }]), { by: "Ann", date: DAY }));
}

describe("an operation whose path parameters are called something else", () => {
  const RENAMED = "GET /api/payments/{paymentId}";
  const typed = (at: string, name: string, type = "string"): string => {
    const doc = JSON.parse(openApi({ ...PAYMENTS, "GET /api/payments/{id}": {} }));
    delete doc.paths["/api/payments/{id}"];
    doc.paths[at] = { get: { parameters: [{ in: "path", name, required: true, schema: { type } }], responses: {} } };
    return JSON.stringify(doc);
  };

  it("is the same operation, and is compared with what was checked", () => {
    const dir = payShop();
    put(dir, "web--payments", CONTRACT_KEY, [{ ...API, direction: undefined }]);
    write(dir, API.file!, typed("/api/payments/{id}", "id"));
    mark(dir, "web--payments");
    write(dir, API.file!, typed("/api/payments/{paymentId}", "paymentId"));
    expect(problems(dir)).toEqual([]);
    expect(of(dir, "web--payments")).toEqual(["POST /api/payments: same", `${RENAMED}: same`]);
    write(dir, API.file!, typed("/api/payments/{paymentId}", "paymentId", "integer"));
    const [item] = itemsOf(look(dir)).filter((i) => i.what === RENAMED);
    expect(item).toMatchObject({ state: "breaking", changes: [{ kind: "type-changed", part: "request path", path: "$1", before: "string", after: "integer" }] });
    mark(dir, "web--payments", [RENAMED]);
    expect(marks(dir, "web--payments").map((m) => m.pointer)).toEqual(["/paths/~1api~1payments/post", "/paths/~1api~1payments~1{paymentId}/get"]);
    expect(of(dir, "web--payments")).toEqual(["POST /api/payments: same", `${RENAMED}: same`]);
  });

  it("is found by a contract that points at it under its old name", () => {
    const dir = payShop();
    put(dir, "web--payments", CONTRACT_KEY, [{ ...API, pointer: "/paths/~1api~1payments~1{id}/get" }]);
    mark(dir, "web--payments");
    write(dir, API.file!, openApi({ [RENAMED]: PAYMENTS["GET /api/payments/{id}"]! }));
    expect([of(dir, "web--payments"), problems(dir)]).toEqual([[`${RENAMED}: same`], []]);
    mark(dir, "web--payments");
    expect(marks(dir, "web--payments").map((m) => m.pointer)).toEqual(["/paths/~1api~1payments~1{paymentId}/get"]);
    expect(of(dir, "web--payments")).toEqual([`${RENAMED}: same`]);
  });

  /** A file with one operation at each of these paths, each with these path parameters in this order. */
  const at = (...paths: string[]): string =>
    JSON.stringify({
      openapi: "3.0.0",
      paths: Object.fromEntries(
        paths.map((p) => [
          p,
          { get: { parameters: [...p.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ in: "path", name, required: true, schema: { type: "string" } })), responses: { 200: { description: "" } } } },
        ]),
      ),
    });
  /** What is said of `GET` after the file with the first paths, all checked, became one with the others. */
  const after = (was: string[], is: string[], call = "GET /*"): string[] => {
    const dir = payShop();
    put(dir, "web--payments", ENDPOINTS_KEY, endpoints(call));
    write(dir, API.file!, at(...was));
    mark(dir, "web--payments");
    write(dir, API.file!, at(...is));
    return of(dir, "web--payments").sort();
  };

  it("is another one when the parameters changed places, or anything else of the path is different", () => {
    expect(after(["/convert/{from}/{to}"], ["/convert/{a}/{b}"])).toEqual(["GET /convert/{a}/{b}: same"]);
    expect(after(["/convert/{from}/{to}"], ["/convert/{from}/{b}"])).toEqual(["GET /convert/{from}/{b}: same"]);
    expect(after(["/convert/{from}/{to}"], ["/convert/{to}/{from}"])).toEqual(["GET /convert/{from}/{to}: breaking", "GET /convert/{to}/{from}: unchecked"]);
    expect(after(["/convert/{from}/{to}"], ["/convert/{to}/{b}"])).toEqual(["GET /convert/{from}/{to}: breaking", "GET /convert/{to}/{b}: unchecked"]);
    expect(after(["/orders/"], ["/orders"])).toEqual(["GET /orders/: breaking", "GET /orders: unchecked"]);
    expect(after(["/orders#create", "/orders#cancel"], ["/orders#create"], "GET /orders")).toEqual(["GET /orders#cancel: breaking", "GET /orders#create: same"]);
  });

  it("is told apart from a second path that differs in the name only, which is no valid file", () => {
    const dir = checkedShop();
    write(dir, API.file!, openApi({ ...PAYMENTS, [RENAMED]: { other: "string" } }));
    expect(of(dir, "web--payments")).toEqual(["POST /api/payments: same", "GET /api/payments/{id}: same", `${RENAMED}: unchecked`]);
  });
});

function gateOf(dir: string) {
  const at = projectCodeGate(new Project(dir));
  if ("problem" in at) throw new Error(at.problem);
  return at;
}

describe("who is to be told of a change between two versions, with the files of both", () => {
  const rows = (was: string, is: string): string[] =>
    (consumersOfChange({ workspace: new Project(was).workspace }, { workspace: new Project(is).workspace }, () => ({ before: gateOf(was), after: gateOf(is) })).consumersToTell ?? []).map(
      (r) => `${r.what} (${r.why}): ${r.consumers.map((c) => c.relationshipId).join(", ")}`,
    );
  /** Two copies of the shop: one as it was, one with the change. */
  const told = (change: (dir: string) => void): string[] => {
    const [was, is] = [payShop(), payShop()];
    change(is);
    return rows(was, is);
  };
  const renamed = (fields: Record<string, unknown>): string => openApi({ "POST /api/payments": PAID, "GET /api/payments/{paymentId}": fields });

  it("nobody, when only a path parameter has another name or the contract stands on another relationship", () => {
    expect(told(() => {})).toEqual([]);
    expect(told((dir) => write(dir, API.file!, renamed({ id: "string", state: "string" })))).toEqual([]);
    expect(
      told((dir) => {
        put(dir, "app--payments", CONTRACT_KEY, [API]);
        put(dir, "web--payments", CONTRACT_KEY, null);
      }),
    ).toEqual([]);
  });

  it("each one who uses it, when what is said about it changed too", () => {
    expect(told((dir) => write(dir, API.file!, renamed({ id: "string" })))).toEqual(["GET /api/payments/{paymentId} (api/payments.json says something else about it): web--payments"]);
  });

  it("each one who uses it, when the contract went to another relationship and the file changed too", () => {
    const row = "POST /api/payments (api/payments.json says something else about it): app--payments, web--payments";
    const changed = (dir: string) => write(dir, API.file!, openApi({ ...PAYMENTS, "POST /api/payments": { id: "string" } }));
    expect(told(changed)).toEqual([row]);
    expect(
      told((dir) => {
        put(dir, "app--payments", CONTRACT_KEY, [API]);
        put(dir, "web--payments", CONTRACT_KEY, null);
        changed(dir);
      }),
    ).toEqual([row]);
    // The same where it stands on both now.
    expect(
      told((dir) => {
        put(dir, "app--payments", CONTRACT_KEY, [API]);
        changed(dir);
      }),
    ).toEqual([row]);
  });

  it("those who lost it, when the contract went to a relationship that is about something else", () => {
    const both = (dir: string): void => {
      put(dir, "events", DATA_KEY, [
        { name: "Order", kind: "topic" },
        { name: "Invoice", kind: "topic" },
      ]);
      new Project(dir).edit((ws) => void createRelationship(ws, { sourceId: "orders", destinationId: "events", description: "Publishes invoices to", technology: "Kafka" }));
      put(dir, "orders--events-2", ACCESS_KEY, [{ asset: "Invoice", mode: "write", ops: "C" }]);
    };
    const [was, is] = [payShop(), payShop()];
    both(was);
    both(is);
    const contract = new Project(is).workspace;
    put(is, "orders--events-2", CONTRACT_KEY, JSON.parse(buildIndex(contract).rel("orders--events").properties![CONTRACT_KEY]!));
    put(is, "orders--events", CONTRACT_KEY, null);
    expect(rows(was, is)).toEqual(["Order (the contract was removed): stats--events"]);
  });

  it("a run that ends before all files are compared says so, and one that is not does not", () => {
    const [was, is] = [payShop(), payShop()];
    write(is, API.file!, openApi({ ...PAYMENTS, "POST /api/payments": { id: "string" } }));
    let t = 0;
    const side = (dir: string) => ({ ...gateOf(dir), budget: { ms: 25, bytes: 1e6, now: () => (t += 10) } });
    const ask = (code: () => { before: ReturnType<typeof gateOf>; after: ReturnType<typeof gateOf> }) =>
      consumersOfChange({ workspace: new Project(was).workspace }, { workspace: new Project(is).workspace }, code);
    expect(ask(() => ({ before: side(was), after: side(is) })).consumersCut).toBe(true);
    expect(ask(() => ({ before: gateOf(was), after: gateOf(is) }))).not.toHaveProperty("consumersCut");
  });
});

describe("an acknowledgement that covers two samples", () => {
  it("stays until the last of them is marked", () => {
    const dir = payShop();
    // Two write the topic, each with example data of its own: for Stats both are "the example data of another relationship".
    put(dir, "web--payments", CONTRACT_KEY, null);
    put(dir, "orders--events", CONTRACT_KEY, [{ kind: "sample" }]);
    put(dir, "orders--events", EXAMPLE_KEY, '{"id": "a"}');
    new Project(dir).edit((ws) => void createRelationship(ws, { sourceId: "app", destinationId: "events", description: "Publishes too", technology: "Kafka" }));
    put(dir, "app--events", ACCESS_KEY, [{ asset: "Order", mode: "write", ops: "C" }]);
    put(dir, "app--events", CONTRACT_KEY, [{ kind: "sample" }]);
    put(dir, "app--events", EXAMPLE_KEY, '{"id": "a", "total": 1}');
    const items = itemsOf(look(dir)).filter((i) => i.relationshipId === "stats--events");
    expect(new Set(items.map((i) => idOf(i.finding!))).size).toBe(1);
    expect(items).toHaveLength(2);
    const finding = idOf(items[0]!.finding!);
    new Project(dir).edit((ws) => acknowledgeFinding(ws, buildIndex(ws), { type: "relationship", id: "stats--events" }, { finding, reason: "Later.", by: "Ann", date: DAY }));
    const acks = (): string[] => readAcks(buildIndex(new Project(dir).workspace).rel("stats--events")).map((a) => a.finding);
    markOnly(dir, items[0]!.id);
    expect(acks()).toEqual([finding]);
    markOnly(dir, items[1]!.id);
    expect(acks()).toEqual([]);
  });
});

describe("the end of a run", () => {
  /** The code of a shop, with so many looks at the clock before the time is over. */
  const looks = (dir: string, n: number) => {
    let t = 0;
    return { ...gateOf(dir), budget: { ms: 10 * n, bytes: 1e8, now: () => (t += 10) } };
  };

  it("is said wherever it comes: nothing that was checked reads as not checked, and no mark is lost by it", () => {
    const dir = checkedShop();
    move(dir, API.file!, "api/v2/payments.json");
    write(dir, "api/v2/payments.json", openApi({ ...PAYMENTS, "POST /api/payments": { id: "string" } }));
    put(dir, "web--payments", CONTRACT_KEY, [{ ...API, file: "api/v2/payments.json" }]);
    put(dir, "orders--events", CONTRACT_KEY, [ORDER, { kind: "sample" }]);
    put(dir, "orders--events", EXAMPLE_KEY, '{"id": "a"}');
    const all = new Set(states(dir));
    let whole = 0;
    for (let n = 1; n < 60; n++) {
      const found = look(dir, { code: looks(dir, n) });
      for (const i of itemsOf(found)) if (i.state !== "not-checked") expect(all, `${n} looks`).toContain(`${i.relationshipId}, ${i.what}: ${i.state}`);
      const isWhole = itemsOf(found).length === all.size && itemsOf(found).every((i) => i.state !== "not-checked");
      if (!found.isCut) expect(isWhole, `${n} looks`).toBe(true);
      const index = buildIndex(new Project(dir).workspace);
      const said = (contractFindings(index, found).notRun ?? []).map((x) => x.reason).join(" ");
      const failures = contractFailures("any", index, contractsResponse({ index, run: { items: [], contracts: found } }), found).join(" ");
      if (found.isCut)
        expect([said, failures], `${n} looks`).toEqual([expect.stringContaining("dP stopped before it got to this"), expect.stringContaining("dP stopped before it had looked at every contract")]);
      else whole++;
      // What a person marks of a run that was cut takes no other mark away.
      const [item] = itemsOf(found).filter((i) => i.relationshipId === "web--payments" && i.hash);
      if (!item) continue;
      const { workspace } = new Project(dir);
      const idx = buildIndex(workspace);
      const count = storedMarks(idx.rel("web--payments")).length;
      markChecked(idx, markPlan(found, "web--payments", [{ id: item.id, hash: item.hash }]), { by: "Ann", date: DAY });
      expect(storedMarks(idx.rel("web--payments")).length, `${n} looks`).toBeGreaterThanOrEqual(count);
    }
    expect(whole).toBeGreaterThan(5);
  });

  it("a file that moved is not held against the half of what could be it", () => {
    const dir = twoSchemas();
    const before = stats(dir);
    move(dir, "schemas/order.json", "events/a.json");
    move(dir, "schemas/payment.json", "events/b.json");
    // The first one looks like the second one's until both were looked at.
    named(dir, "events/b.json", "events/a.json");
    write(dir, "events/a.json", schema({ id: "string", total: "number" }));
    const whole = stats(dir);
    expect([before, whole]).toEqual([
      { "schemas/order.json": "same", "schemas/payment.json": "same" },
      { "events/b.json": "same", "events/a.json": "same" },
    ]);
    for (let n = 1; n < 60; n++) {
      for (const i of itemsOf(look(dir, { code: looks(dir, n) }))) if (i.relationshipId === "stats--events") expect(["same", "not-checked"], `${n} looks`).toContain(i.state);
    }
  });

  it("marking what a run reached keeps the marks of what it did not", () => {
    const dir = twoSchemas();
    move(dir, "schemas/payment.json", "events/payment.json");
    write(dir, "schemas/order.json", schema({ id: "string" }));
    named(dir, "schemas/order.json", "events/payment.json");
    let cut = 0;
    for (let n = 1; n < 60; n++) {
      const found = look(dir, { code: looks(dir, n) });
      const item = itemsOf(found).find((i) => i.relationshipId === "stats--events" && i.of.file === "schemas/order.json" && i.hash);
      if (!item) continue;
      if (found.isCut) cut++;
      const idx = buildIndex(new Project(dir).workspace);
      markChecked(idx, markPlan(found, "stats--events", [{ id: item.id, hash: item.hash }]), { by: "Ann", date: DAY });
      expect(
        storedMarks(idx.rel("stats--events")).map((m) => m.file),
        `${n} looks`,
      ).toEqual(["schemas/order.json", "schemas/payment.json"]);
    }
    expect(cut).toBeGreaterThan(0);
  });

  it("holds for a file with one enormous address of a server and many paths", { timeout: 60_000 }, () => {
    const dir = payShop();
    const text = (servers: unknown[]): string =>
      JSON.stringify({ openapi: "3.0.0", servers, paths: Object.fromEntries(Array.from({ length: 9_000 }, (_, i) => [`/p${i}`, { get: { responses: {} } }])) });
    put(dir, "web--payments", ENDPOINTS_KEY, endpoints("GET /p1", "GET /v1/p2"));
    for (const servers of [
      [{ url: "/a".repeat(290_000) }, { url: "/v1" }],
      [{ url: "/{x}".repeat(100_000), variables: { x: { default: "b".repeat(100_000) } } }, { url: "/v1" }],
    ]) {
      write(dir, API.file!, text(servers));
      const [start, before] = [performance.now(), process.memoryUsage().heapUsed];
      expect(of(dir, "web--payments")).toEqual(["GET /p1: unchecked", "GET /p2: unchecked"]);
      expect(performance.now() - start).toBeLessThan(10_000);
      expect(process.memoryUsage().heapUsed - before).toBeLessThan(500 * 1024 * 1024);
    }
  });

  it("what the time did not allow is not looked at, and nothing reads as checked", () => {
    const dir = checkedShop();
    let t = 0;
    const found = look(dir, { code: { ...gateOf(dir), budget: { ms: 25, bytes: 1e6, now: () => (t += 10) } } });
    expect(found.isCut).toBe(true);
    expect(found.contracts.map((c) => c.problems.map((p) => `${p.state}: ${p.text}`))).toEqual([
      ["not-checked: api/payments.json: dP stopped before it got to this"],
      ["not-checked: schemas/order.json: dP stopped before it got to this"],
    ]);
    expect(itemsOf(found).length).toBeLessThan(3);
    expect(look(dir).isCut).toBe(false);
  });

  it("a file made to have millions of uses is cut short, in a moment", { timeout: 60_000 }, () => {
    const dir = payShop();
    const methods = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
    // Each operation of one shared path goes round a ring of definitions.
    const ring = Object.fromEntries(
      Array.from({ length: 3000 }, (_, i) => [`n${i}`, { type: "object", properties: { [`f${i}`]: { type: "string" }, next: { $ref: `#/components/schemas/n${(i + 1) % 3000}` } } }]),
    );
    const operation = { responses: { 200: { description: "", content: { "application/json": { schema: { $ref: "#/components/schemas/n0" } } } } } };
    write(
      dir,
      API.file!,
      JSON.stringify({
        openapi: "3.0.0",
        paths: Object.fromEntries(Array.from({ length: 1200 }, (_, i) => [`/a${i}`, { $ref: "#/x-one" }])),
        "x-one": Object.fromEntries(methods.map((m) => [m, operation])),
        components: { schemas: ring },
      }),
    );
    for (const id of ["web--payments", "app--payments"]) put(dir, id, ENDPOINTS_KEY, endpoints("* /*"));
    const start = performance.now();
    const found = look(dir, { code: { ...gateOf(dir), budget: { ms: 1500, bytes: 1e8 } } });
    expect(performance.now() - start).toBeLessThan(12_000);
    expect(found.isCut).toBe(true);
    expect(itemsOf(found).length).toBeLessThanOrEqual(5000);
    expect(found.contracts.every((c) => c.problems.some((p) => p.state === "not-checked"))).toBe(true);
  });

  it("how many example data were not reached is not said to who may not see all of them", () => {
    const dir = payShop();
    for (const id of ["app--payments", "orders--payments"]) {
      put(dir, id, CONTRACT_KEY, [{ kind: "sample" }]);
      put(dir, id, EXAMPLE_KEY, '{"id": "a"}');
    }
    const found = look(dir);
    const index = buildIndex(new Project(dir).workspace);
    const cut = { ...found, isCut: true, contracts: found.contracts.map((c) => ({ ...c, items: [], problems: [{ state: "not-checked" as const, text: "x", finding: null, lines: [] }] })) };
    const said = contractFindings(index, cut).notRun!.find((n) => n.reason.startsWith("The example data of 2 relationships were not checked"))!;
    const hides = (hidden: string) => ({ any: (ids: Iterable<string>) => [...ids].includes(hidden), path: () => false });
    expect(said.restsOn!(hides("app--payments") as never)).toBe(true);
    expect(said.restsOn!(hides("web--payments") as never)).toBe(false);
  });

  it("a list holds so many changes at most, and the sentence about an item counts them all", () => {
    const dir = checkedShop();
    const found = look(dir);
    const [first] = itemsOf(found);
    const changes = Array.from({ length: 5000 }, (_, i) => ({ kind: "now-required" as const, part: "request body", path: `f${i}` }));
    const many = Array.from({ length: 30 }, (_, i) => ({ ...first!, id: `i${i}`, state: "breaking" as const, changes }));
    const one = { ...found.contracts[0]!, items: many, problems: [] };
    const response = contractsResponse({ index: buildIndex(new Project(dir).workspace), run: { items: [], contracts: { ...found, contracts: [one] } } });
    const listed = response.contracts[0]!.items;
    expect(listed.reduce((n, i) => n + i.changes.length, 0)).toBe(100_000);
    expect(listed.at(-1)!.text).toContain("and 4990 more");
  });

  it("thousands of endpoints on two lines are held against each other once", { timeout: 60_000 }, () => {
    const lines = (path: string) => {
      const dir = payShop();
      put(
        dir,
        "web--payments",
        ENDPOINTS_KEY,
        Array.from({ length: 4000 }, (_, i) => ({ method: "GET", path: `/${path}${i}` })),
      );
      return new Project(dir).workspace;
    };
    const [before, after] = [lines("a"), lines("b")];
    const start = performance.now();
    consumersOfChange({ workspace: before }, { workspace: after });
    // Each of the old ones held against each of the new ones takes over ten seconds.
    expect(performance.now() - start).toBeLessThan(6000);
  });

  it("a mark that a hand edit made far too long is compared by its fingerprint alone", () => {
    const dir = checkedShop();
    byHand(dir, (_, idx) => {
      const r = idx.rel("app--payments");
      writeMarks(
        r,
        storedMarks(r).map((m) => ({ ...m, fields: { "response 200": { [`a${".a".repeat(200_000)}`]: "string" } } })),
      );
    });
    expect(of(dir, "app--payments")).toEqual(["POST /api/payments: same"]);
    write(dir, API.file!, openApi({ ...PAYMENTS, "POST /api/payments": { id: "string" } }));
    const start = performance.now();
    expect(of(dir, "app--payments")).toEqual(["POST /api/payments: changed"]);
    expect(performance.now() - start).toBeLessThan(5000);
    expect(buildIndex(new Project(dir).workspace).rel("app--payments").properties?.[CONTRACT_SEEN_KEY]).toContain(".a.a.a");
  });
});
