/** Who uses what a contract describes (by endpoints for an API, by the data letters for messages and data), what the model does not say, and who should hear of a change between two versions. */

import { describe, expect, test } from "vitest";
import { contractKey } from "../../src/core/contractData.js";
import type { ContractOperation } from "../../src/core/contractShape.js";
import { consumersToTell, heldFacts, ImpactIndex, type ContractFiles, type ContractImpact } from "../../src/core/impact.js";
import { buildIndex } from "../../src/core/modelEdits.js";
import type { ConsumersToTell, ContractRef } from "../../src/shared/types.js";
import { box, boxes, line, model, outside, queue, store, system, type Obj, type Parts } from "./detectorFixture.js";
import { largeWorkspace, SIZE_M } from "./largeModel.js";

// ------------------------------------------------------------------ small models

const pointer = (text: string): string => {
  const [method = "", path = ""] = text.split(" ");
  return `/paths/${path.replaceAll("/", "~1")}/${method.toLowerCase()}`;
};
/** "GET /orders/{id}" as an operation of a file. */
const op = (text: string): ContractOperation => {
  const [method = "", path = ""] = text.split(" ");
  return { method, path, pointer: pointer(text), bases: ["/v1"] };
};
const OPERATIONS = ["GET /orders", "GET /orders/{id}", "POST /orders"].map(op);
/** A pointer without the names of the parameters. */
const unnamed = (at: string): string => at.replace(/\{[^}]*\}/g, "{}");
/** The files of the tests: only api.json can be read. */
const readFile = (ref: ContractRef): readonly ContractOperation[] | null => (ref.file === "api.json" ? OPERATIONS : null);

const endpoints = (...list: string[]): Obj => ({
  endpoints: list.map((e) => {
    const [method = "", path = ""] = e.split(" ");
    return { method, path };
  }),
});
const contract = (...refs: ContractRef[]): Obj => ({ contract: refs });
/** A line that calls these endpoints. */
const call = (from: string, to: string, list: string[], ...refs: ContractRef[]): Obj =>
  line(from, to, {}, {}, { ...(list.length ? endpoints(...list) : {}), ...(refs.length ? contract(...refs) : {}) });
/** A line with these data letters. */
const data = (from: string, to: string, access: Record<string, string>, ...refs: ContractRef[]): Obj => line(from, to, access, {}, refs.length ? contract(...refs) : {});

const API: ContractRef = { kind: "openapi", file: "api.json" };
const MESSAGE: ContractRef = { kind: "jsonschema", file: "order.json", direction: "message" };

const indexOf = (parts: Parts, operations = readFile): ImpactIndex => {
  const idx = buildIndex(model(parts));
  return new ImpactIndex(idx, operations, heldFacts(idx));
};
/** The one contract of a model. */
const only = (parts: Parts, operations = readFile): ContractImpact => {
  const all = indexOf(parts, operations).contracts();
  expect(all).toHaveLength(1);
  return all[0]!;
};
const OPS = (list: readonly { method: string; path: string }[]): string[] => list.map((o) => `${o.method} ${o.path}`);
/** The users in short: the line, and what it uses. */
const uses = (c: ContractImpact): Record<string, string[]> => Object.fromEntries(c.users.map((u) => [u.relationshipId, [...OPS(u.operations), ...OPS(u.endpoints), ...u.data]]));

// ------------------------------------------------------------------ an API

describe("an API", () => {
  test("its users are the line with the contract and the other lines that name an operation", () => {
    const c = only({
      containers: boxes("web", "app", "job", "api"),
      lines: [call("web", "api", ["GET /orders/:id"], API), call("app", "api", ["POST /v1/orders", "GET /orders/42"]), call("job", "api", ["GET /users"]), call("web", "app", ["GET /orders"])],
    });
    expect(c.producers).toEqual(["api"]);
    expect(uses(c)).toEqual({ "web--api": ["GET /orders/{id}"], "app--api": ["POST /orders", "GET /orders/{id}"] });
    expect(c.users.map((u) => u.elementId)).toEqual(["web", "app"]);
    expect(c.unmatched).toEqual([{ relationshipId: "job--api", elementId: "job", endpoints: [{ method: "GET", path: "/users" }] }]);
    expect(c.cannotTell).toEqual([]);
  });

  test("components count as their container, and what is inside the container uses nothing of it", () => {
    const c = only({
      containers: [box("web", {}, { components: boxes("page") }), box("api", {}, { components: boxes("orders", "users") })],
      lines: [call("web", "orders", ["GET /orders"], API), call("page", "api", ["POST /orders"]), call("page", "users", []), call("users", "orders", ["GET /orders"]), call("api", "orders", [])],
    });
    expect(c.producers).toEqual(["api"]);
    expect(uses(c)).toEqual({ "web--orders": ["GET /orders"], "page--api": ["POST /orders"] });
    expect(c.cannotTell).toEqual(["page--users"]);
  });

  test("a contract with a pointer is that operation, on a line without endpoints too", () => {
    const lines = (ref: ContractRef): Obj[] => [call("web", "api", [], ref), call("app", "api", ["GET /orders"]), call("job", "api", ["POST /orders"]), call("cron", "api", [])];
    const c = only({ containers: boxes("web", "app", "job", "cron", "api"), lines: lines({ ...API, pointer: pointer("GET /orders") }) });
    expect(uses(c)).toEqual({ "web--api": ["GET /orders"], "app--api": ["GET /orders"] });
    expect(c.unmatched).toEqual([]);
    expect(c.cannotTell).toEqual(["cron--api"]);
    // It is gone from the file, or there is no file: who names it is a user all the same.
    for (const ref of [
      { ...API, pointer: pointer("DELETE /orders") },
      { ...API, file: "gone.json", pointer: pointer("DELETE /orders") },
    ]) {
      const gone = only({ containers: boxes("web", "app", "job", "cron", "api"), lines: [...lines(ref).slice(0, 2), call("job", "api", ["DELETE /v2/orders", "DELETE /orders"])] });
      expect(uses(gone), ref.file).toEqual({ "web--api": ["DELETE /orders"], "job--api": ["DELETE /orders"] });
      expect(gone.unmatched).toEqual([]);
    }
  });

  test("a line without endpoints has none of the operations, and says so of itself", () => {
    const c = only({ containers: boxes("web", "api"), lines: [call("web", "api", [], API)] });
    expect(uses(c)).toEqual({ "web--api": [] });
    expect(c.cannotTell).toEqual([]);
  });

  test("a file that cannot be read: nothing is known of the others", () => {
    const c = only({ containers: boxes("web", "app", "api"), lines: [call("web", "api", ["GET /orders"], { ...API, file: "gone.json" }), call("app", "api", ["GET /orders"])] });
    expect(uses(c)).toEqual({ "web--api": [] });
    expect(c.unmatched).toEqual([]);
    expect(c.cannotTell).toEqual(["app--api"]);
  });

  test("an end at a whole system is counted, unless its endpoints are about something else", () => {
    const parts = (...lines: Obj[]): Parts => ({ containers: boxes("web", "app", "api"), systems: [outside("ext"), system("other", "o1", "o2")], lines });
    const c = only(parts(call("web", "api", ["GET /orders"], API), call("ext", "shop", []), call("o1", "shop", ["GET /orders"]), call("o2", "shop", ["GET /users"]), call("app", "shop", [])));
    expect(uses(c)).toEqual({ "web--api": ["GET /orders"] });
    expect(c.cannotTell).toEqual(["ext--shop", "o1--shop"]);
    // The contract is about the whole system: a line to a container of it may be one of its users.
    const whole = only(
      parts(call("web", "other", ["GET /orders"], API), call("app", "o1", ["GET /orders"]), call("api", "o2", ["GET /users"]), call("api", "other", ["POST /orders"]), call("o1", "o2", [])),
    );
    expect(whole.producers).toEqual(["other"]);
    expect(uses(whole)).toEqual({ "web--other": ["GET /orders"], "api--other": ["POST /orders"] });
    expect(whole.cannotTell).toEqual(["app--o1"]);
  });

  test("a person who says nothing, and a line at the whole system that is drawn inside it too, are not counted", () => {
    const systems = [outside("ext"), outside("ext2"), system("other", "o1"), system("third", "t1")];
    const c = only({
      people: boxes("ann", "bob"),
      containers: boxes("web", "api"),
      systems,
      lines: [
        call("web", "api", ["GET /orders"], API),
        call("ann", "api", []),
        call("ann", "shop", []),
        // A person with endpoints is counted as any other.
        call("bob", "api", ["POST /orders"]),
        call("bob", "shop", ["POST /orders"]),
        // The model says where in the shop: at the web page.
        call("ext", "shop", []),
        call("ext", "web", []),
        call("other", "shop", []),
        call("o1", "web", []),
        // It says where one part of it leads, and nothing of the other line.
        call("t1", "shop", []),
        call("third", "web", []),
        // With endpoints that name an operation, the line speaks for itself.
        call("ext2", "shop", ["GET /orders"]),
        call("ext2", "web", []),
      ],
    });
    expect(uses(c)).toEqual({ "web--api": ["GET /orders"], "bob--api": ["POST /orders"] });
    expect(c.cannotTell).toEqual(["bob--shop", "ext2--shop", "t1--shop"]);
  });

  test("a line that has the same contract is listed there only", () => {
    const all = indexOf({
      containers: boxes("web", "app", "api"),
      lines: [call("web", "api", ["GET /orders"], API), call("app", "api", ["POST /orders", "GET /orders"], API, { ...API, direction: "response" })],
    }).contracts();
    expect(all.map((c) => [c.relationshipId, uses(c)])).toEqual([
      ["web--api", { "web--api": ["GET /orders"] }],
      ["app--api", { "app--api": ["POST /orders", "GET /orders"] }],
      // Another direction is another contract.
      ["app--api", { "app--api": ["POST /orders", "GET /orders"], "web--api": ["GET /orders"] }],
    ]);
  });

  test("a schema or an example of an API has the endpoints of its own line", () => {
    const lines = (...refs: ContractRef[]): Obj[] => [
      call("web", "api", ["GET /orders/:id"], ...refs),
      call("app", "api", ["GET /orders/7", "GET /users"]),
      call("job", "api", ["POST /orders"]),
      call("cron", "api", []),
    ];
    const containers = boxes("web", "app", "job", "cron", "api");
    for (const ref of [{ kind: "jsonschema", file: "order.json", direction: "response" }, { kind: "sample" }, { kind: "sample", file: "order.json", direction: "request" }] as ContractRef[]) {
      const c = only({ containers, lines: lines(ref) });
      expect(uses(c), JSON.stringify(ref)).toEqual({ "web--api": ["GET /orders/:id"], "app--api": ["GET /orders/:id"] });
      expect(c.cannotTell).toEqual(["cron--api"]);
    }
  });

  test("a kind that this dP does not know, and an entry it cannot use, have no users", () => {
    const [c, ...more] = indexOf({ containers: boxes("web", "api"), lines: [call("web", "api", ["GET /orders"], { kind: "grpc", file: "a.proto" }, { kind: "openapi" })] }).contracts();
    expect(more).toEqual([]);
    expect(c).toMatchObject({ producers: [], users: [], cannotTell: [] });
  });
});

// ------------------------------------------------------------------ messages and data

describe("messages and data", () => {
  const bus = (...topics: string[]): Obj => queue("bus", ...topics);

  test("at a topic, whichever way the lines point", () => {
    const expected = { "job--bus": ["orders"], "bus--mail": ["orders"] };
    const writers: [string, Obj][] = [
      ["to the queue", data("api", "bus", { orders: "C" }, MESSAGE)],
      ["update is a write too", data("api", "bus", { orders: "U" }, MESSAGE)],
    ];
    for (const [name, writer] of writers) {
      const c = only({
        containers: [...boxes("api", "job", "mail", "gone"), bus("orders", "users")],
        lines: [writer, data("job", "bus", { orders: "R" }), data("bus", "mail", { orders: "R" }), data("gone", "bus", { users: "R" })],
      });
      expect(c.producers, name).toEqual(["api"]);
      expect(c.data).toEqual(["orders"]);
      expect(uses(c), name).toEqual(expected);
      expect(Object.fromEntries(c.users.map((u) => [u.relationshipId, u.elementId]))).toEqual({ "job--bus": "job", "bus--mail": "mail" });
      expect(c.restsOn).toEqual(["bus", "api--bus"]);
      expect(c.cannotTell).toEqual([]);
    }
  });

  test("on the line of a reader it covers what that one reads, and all others who read it", () => {
    const c = only({
      containers: [...boxes("api", "job", "mail"), bus("orders")],
      lines: [data("api", "bus", { orders: "C" }), data("job", "bus", { orders: "R" }, MESSAGE), data("bus", "mail", { orders: "R" })],
    });
    expect(c.producers).toEqual(["api"]);
    expect(uses(c)).toEqual({ "job--bus": ["orders"], "bus--mail": ["orders"] });
  });

  test("taking out alone sends nothing", () => {
    const c = only({
      containers: [...boxes("api", "job", "clean"), bus("orders")],
      lines: [data("clean", "bus", { orders: "D" }), data("api", "bus", { orders: "C" }, MESSAGE), data("job", "bus", { orders: "RD" })],
    });
    expect(c.producers).toEqual(["api"]);
    expect(uses(c)).toEqual({ "job--bus": ["orders"] });
    const none = only({ containers: [...boxes("job", "clean"), bus("orders")], lines: [data("clean", "bus", { orders: "D" }, MESSAGE), data("job", "bus", { orders: "R" })] });
    expect([none.producers, uses(none), none.data]).toEqual([[], {}, []]);
  });

  test("the rows of a table: all who write it make it, and who reads only what it alone writes is no user", () => {
    const table = { ...MESSAGE, direction: "data" as const };
    const db = store("db", "database", ["orders"]);
    const c = only({ containers: [...boxes("api", "job", "report"), db], lines: [data("api", "db", { orders: "CR" }, table), data("report", "db", { orders: "R" })] });
    expect(uses(c)).toEqual({ "report--db": ["orders"] });
    const two = only({
      containers: [...boxes("api", "job", "report"), db],
      lines: [data("api", "db", { orders: "CR" }, table), data("job", "db", { orders: "UR" }), data("report", "db", { orders: "R" })],
    });
    expect(two.producers).toEqual(["api", "job"]);
    expect(uses(two)).toEqual({ "api--db": ["orders"], "job--db": ["orders"], "report--db": ["orders"] });
  });

  test("a sample without a direction is data on a line with letters, and of the API on another one", () => {
    const c = only({ containers: [...boxes("api", "job"), bus("orders")], lines: [data("api", "bus", { orders: "C" }, { kind: "sample" }), data("job", "bus", { orders: "R" })] });
    expect([c.producers, uses(c)]).toEqual([["api"], { "job--bus": ["orders"] }]);
  });

  test("no letters: a direct message to the end it points to", () => {
    const c = only({ containers: boxes("api", "mail"), lines: [call("api", "mail", [], MESSAGE)] });
    expect(c.producers).toEqual(["api"]);
    expect(c.users).toEqual([{ relationshipId: "api--mail", elementId: "mail", operations: [], endpoints: [], data: [] }]);
    expect([c.data, c.cannotTell]).toEqual([[], []]);
  });

  test("no letters, to a queue or to what holds data: dP cannot tell who reads it", () => {
    for (const holder of [bus("orders"), box("bus", { archType: "queue" }), store("bus", "database", ["orders"])]) {
      const c = only({ containers: [...boxes("api"), holder], lines: [call("api", "bus", [], MESSAGE)] });
      expect(c.users).toEqual([]);
      expect(c.cannotTell).toEqual(["api--bus"]);
    }
  });

  test("a line at the holder that says nothing is counted, and one of somebody who is known is not", () => {
    const c = only({
      containers: [...boxes("api", "job", "quiet", "far"), bus("orders", "users")],
      systems: [system("other", "o1")],
      lines: [
        data("api", "bus", { orders: "C" }, MESSAGE),
        data("job", "bus", { orders: "R" }),
        line("job", "bus"),
        line("quiet", "bus"),
        line("bus", "far"),
        data("o1", "shop", {}),
        data("far", "bus", { users: "R" }),
      ],
    });
    expect(uses(c)).toEqual({ "job--bus": ["orders"] });
    expect(c.cannotTell).toEqual(["quiet--bus", "bus--far", "o1--shop"]);
  });

  test("a person, and a line at the whole system that is drawn inside it too, are not counted here either", () => {
    const c = only({
      people: boxes("ann"),
      containers: [...boxes("api", "job", "out"), bus("orders")],
      systems: [outside("mail"), outside("bank"), outside("ledger")],
      lines: [
        data("api", "bus", { orders: "C" }, MESSAGE),
        data("job", "bus", { orders: "R" }),
        line("ann", "bus"),
        line("ann", "shop"),
        line("shop", "mail"),
        line("out", "mail"),
        line("bank", "shop"),
        line("bank", "api"),
        line("shop", "ledger"),
      ],
    });
    expect(uses(c)).toEqual({ "job--bus": ["orders"] });
    expect(c.cannotTell).toEqual(["shop--ledger"]);
  });
});

test("a line that somebody may not see changes nothing in what they are told dP cannot tell", () => {
  const seenWithout = (hidden: string, parts: Parts): string[][] => {
    const idx = buildIndex(model(parts));
    return [new ImpactIndex(idx, readFile, heldFacts(idx)), new ImpactIndex(idx, readFile, heldFacts(idx), { isHidden: (line) => line === hidden })].map((i) => i.contracts()[0]!.cannotTell);
  };
  const lines = [call("web", "api", ["GET /orders"], API), call("ext", "shop", []), call("ext", "secret", [])];
  expect(seenWithout("ext--secret", { containers: boxes("web", "api", "secret"), systems: [outside("ext")], lines })).toEqual([[], ["ext--shop"]]);
  const topic = [data("api", "bus", { orders: "C" }, MESSAGE), line("job", "bus"), data("hidden", "bus", { orders: "R" })];
  const containers = [...boxes("api"), box("job", {}, { components: boxes("hidden") }), queue("bus", "orders")];
  expect(seenWithout("hidden--bus", { containers, lines: topic })).toEqual([[], ["job--bus"]]);
});

test("a hidden part that holds data does not make its container one of which dP cannot tell", () => {
  const idx = buildIndex(
    model({ containers: [...boxes("api"), box("store", {}, { components: [box("vault", { data: [{ name: "keys", kind: "table" }] })] })], lines: [line("api", "store", {}, {}, contract(MESSAGE))] }),
  );
  const [all, some] = [undefined, (id: string) => id === "vault"].map((isHidden) => new ImpactIndex(idx, readFile, heldFacts(idx), { isHidden }).contracts()[0]!);
  expect([all!.users.length, all!.cannotTell]).toEqual([0, ["api--store"]]);
  expect([some!.users.map((u) => u.elementId), some!.cannotTell]).toEqual([["store"], []]);
});

test("no contract: nothing is asked of the model, and nothing is worked out", () => {
  const idx = buildIndex(largeWorkspace(SIZE_M));
  const never = (): never => {
    throw new Error("asked");
  };
  expect(new ImpactIndex(idx, never, never).contracts()).toEqual([]);
});

test("a contract on every fifth line of a large model takes a moment", () => {
  const idx = buildIndex(largeWorkspace(SIZE_M));
  let n = 0;
  for (const r of idx.relationships.values()) {
    const dp = { ...endpoints(`GET /r${++n % 1000}/:id`), ...(n % 5 ? {} : contract(API)), ...(n % 2 ? {} : { "data.access": [{ asset: `a${n % 50}`, mode: "read", ops: "R" }] }) };
    r.properties = Object.fromEntries(Object.entries(dp).map(([k, v]) => [`dp.${k}`, JSON.stringify(v)]));
  }
  const operations = Array.from({ length: 1000 }, (_, i) => op(`GET /r${i}/{id}`));
  const start = performance.now();
  const all = new ImpactIndex(idx, () => operations, heldFacts(idx)).contracts();
  expect(performance.now() - start).toBeLessThan(5000);
  expect(all.length).toBeGreaterThan(900);
});

// ------------------------------------------------------------------ who should hear of a change

describe("consumersToTell", () => {
  /** Files by "<file> <operation>" (or the file alone) with a fingerprint each. */
  const files = (prints: Record<string, string>): ContractFiles => ({
    operations: (ref) => {
      const list = Object.keys(prints).flatMap((k) => (k.startsWith(`${ref.file} `) ? [op(k.slice(k.indexOf(" ") + 1))] : []));
      return list.length ? list : null;
    },
    // As the reader does it: what a parameter is called makes no other operation.
    fingerprint: (ref) =>
      Object.entries(prints).find(([k]) => k === ref.file || (ref.pointer && k.startsWith(`${ref.file} `) && unnamed(pointer(k.slice(k.indexOf(" ") + 1))) === unnamed(ref.pointer)))?.[1] ?? null,
  });
  const tell = (a: Parts, b: Parts, code?: { before: ContractFiles; after: ContractFiles }): ConsumersToTell[] => consumersToTell({ workspace: model(a) }, { workspace: model(b) }, code);
  /** In short: "producer: what (why) -> the lines". */
  const said = (rows: ConsumersToTell[]): string[] =>
    rows.map((r) => `${r.producer}: ${r.what} (${r.why}) -> ${r.consumers.map((c) => c.relationshipId).join(", ") || "?"}${r.cannotTell ? ` +${r.cannotTell}` : ""}`);

  const web = (...list: string[]): Obj => call("web", "api", list);
  const app = (...list: string[]): Obj => call("app", "api", list);
  const shop = (...lines: Obj[]): Parts => ({ containers: boxes("web", "app", "api"), lines });
  const withBus = (...lines: Obj[]): Parts => ({ containers: [...boxes("api", "job", "mail"), queue("bus", "orders", "users")], lines });

  test("nothing changed, or nothing that anybody uses: nobody is told", () => {
    const parts = shop(call("web", "api", ["GET /orders"], API), app("GET /orders"));
    expect(tell(parts, parts)).toEqual([]);
    expect(tell(parts, { ...parts, containers: [...boxes("web", "app", "api"), box("new")] })).toEqual([]);
    expect(tell(shop(web("GET /orders"), app("GET /users")), shop(web(), app("GET /users")))).toEqual([]);
    // Something new asks nothing of anybody.
    expect(tell(shop(web("GET /orders"), app("GET /orders")), shop(call("web", "api", ["GET /orders", "POST /orders"], API), app("GET /orders")))).toEqual([]);
  });

  test("an endpoint that was changed or removed, while another line still names it", () => {
    const before = shop(web("GET /orders/:id"), app("GET /orders/{orderId}"));
    expect(said(tell(before, shop(web("GET /orders/:id/full"), app("GET /orders/{orderId}"))))).toEqual(["API: GET /orders/:id (the endpoint was changed to GET /orders/:id/full) -> app--api"]);
    expect(said(tell(before, shop(web(), app("GET /orders/{orderId}"))))).toEqual(["API: GET /orders/:id (the endpoint was removed) -> app--api"]);
    // Written another way, it is the same endpoint.
    expect(tell(before, shop(web("GET https://api.example.com/orders/{id}"), app("GET /orders/{orderId}")))).toEqual([]);
    // Both changed it together.
    expect(tell(before, shop(web("GET /a"), app("GET /a")))).toEqual([]);
  });

  test("a row names the producer and each consumer, and counts what dP cannot tell", () => {
    const before = { ...shop(web("GET /orders"), app("GET /orders"), call("job", "api", [])), containers: boxes("web", "app", "job", "api") };
    const after = { ...before, lines: [web("POST /orders"), app("GET /orders"), call("job", "api", [])] };
    expect(tell(before, after)).toEqual([
      { producerId: "api", producer: "API", what: "GET /orders", why: "the endpoint was changed to POST /orders", consumers: [{ id: "app", name: "APP", relationshipId: "app--api" }], cannotTell: 1 },
    ]);
  });

  test("a contract that was changed or removed: who uses it beside the line that was changed", () => {
    const ref = { ...API, pointer: pointer("GET /orders") };
    const before = shop(call("web", "api", ["GET /orders"], ref), app("GET /orders"));
    expect(said(tell(before, shop(web("GET /orders"), app("GET /orders"))))).toEqual(["API: GET /orders (the contract was removed) -> app--api"]);
    expect(said(tell(before, shop(call("web", "api", ["GET /orders"], { ...ref, file: "v2.json" }), app("GET /orders"))))).toEqual(["API: GET /orders (the contract was changed) -> app--api"]);
    // A new contract beside the old one, of whatever kind, takes nothing from anybody.
    expect(tell(before, shop(call("web", "api", ["GET /orders"], ref, MESSAGE), app("GET /orders")))).toEqual([]);
    // Nobody is known to use it, and somebody may.
    expect(said(tell(shop(call("web", "api", ["GET /orders"], ref), app()), shop(web("GET /orders"), app())))).toEqual(["API: api.json (the contract was removed) -> ? +1"]);
    expect(tell(shop(call("web", "api", ["GET /orders"], ref)), shop(web("GET /orders")))).toEqual([]);
  });

  test("a contract that another relationship of the same service has now asks nothing of anybody", () => {
    const ref = { ...API, pointer: pointer("GET /orders") };
    const [on, off] = [(from: string) => call(from, "api", ["GET /orders"], ref), (from: string) => call(from, "api", ["GET /orders"])];
    expect(tell(shop(on("web"), off("app")), shop(off("web"), on("app")))).toEqual([]);
    // The relationship is drawn anew, and has another ID.
    const again = { ...on("web"), id: "web--api-2" };
    expect(tell(shop(on("web"), off("app")), shop(again, off("app")))).toEqual([]);
    // Another service that has it is no help to those who call this one.
    const parts = (...lines: Obj[]): Parts => ({ containers: boxes("web", "app", "api", "other"), lines });
    expect(said(tell(parts(on("web"), off("app")), parts(off("web"), off("app"), call("web", "other", ["GET /orders"], ref))))).toEqual(["API: GET /orders (the contract was removed) -> app--api"]);
  });

  test("a line that is gone with its contract; a line that is new or gone is not told", () => {
    const before = withBus(data("api", "bus", { orders: "C" }, MESSAGE), data("job", "bus", { orders: "R" }), data("mail", "bus", { orders: "R" }));
    expect(said(tell(before, withBus(data("job", "bus", { orders: "R" }))))).toEqual([
      "API: orders (API does not write it any more) -> job--bus",
      "API: orders (the contract was removed) -> job--bus",
    ]);
    expect(said(tell(withBus(data("api", "bus", { orders: "C" }), data("job", "bus", { orders: "R" })), withBus(data("job", "bus", { orders: "R" }), data("mail", "bus", { orders: "R" }))))).toEqual([
      "API: orders (API does not write it any more) -> job--bus",
    ]);
  });

  test("what a writer does with the data changed", () => {
    const at = (access: Record<string, string>): Parts => withBus(data("api", "bus", access), data("job", "bus", { orders: "R" }), data("bus", "mail", { orders: "R" }));
    expect(said(tell(at({ orders: "C" }), at({ orders: "CU" })))).toEqual([expect.stringMatching(/^API: orders \(API .+ it now \(before: .+\)\) -> job--bus, bus--mail$/)]);
    expect(said(tell(at({ orders: "C" }), at({ orders: "D" })))).toEqual(["API: orders (API does not write it any more) -> job--bus, bus--mail"]);
    expect(said(tell(at({ orders: "C" }), at({ users: "C" })))).toEqual(["API: orders (API does not write it any more) -> job--bus, bus--mail"]);
    // Reading more than before is nobody else's business, and letters that were chosen for an old write say what was so before.
    expect(tell(at({ orders: "C" }), at({ orders: "CR" }))).toEqual([]);
    expect(tell(at({ orders: "old" }), at({ orders: "C" }))).toEqual([]);
    // The line is drawn anew, the other way round: the same is said.
    expect(tell(at({ orders: "C" }), withBus(data("bus", "api", { orders: "C" }), data("job", "bus", { orders: "R" }), data("bus", "mail", { orders: "R" })))).toEqual([]);
  });

  test("data that its holder does not list any more", () => {
    const db = (...names: string[]): Parts => ({
      containers: [...boxes("api", "job"), store("db", "database", names)],
      lines: [data("api", "db", { orders: "C" }), data("job", "db", { orders: "R" })],
    });
    expect(said(tell(db("orders", "users"), db("users")))).toEqual(["DB: orders (it is not in the data of DB any more) -> job--db"]);
    expect(said(tell(db("orders"), db("purchases")))).toEqual(['DB: orders (it is not in the data of DB any more, which has "purchases" now) -> job--db']);
    expect(tell(db("orders", "users"), db("orders"))).toEqual([]);
  });

  test("the example and the format of the data", () => {
    const at = (props: Obj): Parts => withBus(line("api", "bus", { orders: "C" }, {}, props), data("job", "bus", { orders: "R" }));
    expect(said(tell(at({ example: '{"id":1}' }), at({ example: '{"id":"1"}' })))).toEqual(["API: orders (the example data was changed) -> job--bus"]);
    expect(said(tell(at({ example: '{"id":1}' }), at({})))).toEqual(["API: orders (the example data was removed) -> job--bus"]);
    expect(said(tell(at({ format: "JSON" }), at({ format: "XML" })))).toEqual(["API: orders (the data format was changed from JSON to XML) -> job--bus"]);
    expect(tell(at({}), at({ example: "{}", format: "JSON" }))).toEqual([]);
  });

  describe("with the contract files of both versions", () => {
    const parts = shop(call("web", "api", ["GET /orders", "POST /orders"], API), app("GET /orders"));
    const [was, is] = [files({ "api.json GET /orders": "1:a", "api.json POST /orders": "1:p" }), files({ "api.json GET /orders": "1:b", "api.json POST /orders": "1:p" })];

    test("each consumer hears of what it uses, the line with the contract too", () => {
      expect(said(tell(parts, parts, { before: was, after: is }))).toEqual(["API: GET /orders (api.json says something else about it) -> app--api, web--api"]);
      expect(tell(parts, parts, { before: was, after: was })).toEqual([]);
      expect(tell(parts, parts)).toEqual([]);
    });

    test("an operation that is gone from the file", () => {
      const after = files({ "api.json POST /orders": "1:p" });
      expect(said(tell(parts, parts, { before: was, after }))).toEqual(["API: GET /orders (it is not in api.json any more, or dP cannot read it there) -> app--api, web--api"]);
    });

    test("a parameter of the path that is called something else tells nobody, and a change made with it does", () => {
      const at = shop(call("web", "api", ["GET /orders/{id}"], API), app("GET /orders/:id"));
      const old = files({ "api.json GET /orders/{id}": "1:a" });
      expect(tell(at, at, { before: old, after: files({ "api.json GET /orders/{orderId}": "1:a" }) })).toEqual([]);
      expect(said(tell(at, at, { before: old, after: files({ "api.json GET /orders/{orderId}": "1:b" }) }))).toEqual([
        "API: GET /orders/{orderId} (api.json says something else about it) -> app--api, web--api",
      ]);
      // The same with a contract about that one operation.
      const one = shop(call("web", "api", ["GET /orders/{id}"], { ...API, pointer: pointer("GET /orders/{id}") }), app("GET /orders/:id"));
      expect(tell(one, one, { before: old, after: files({ "api.json GET /orders/{orderId}": "1:a" }) })).toEqual([]);
    });

    test("nobody who marked it as it is now is told, nor of a contract or an operation that is new", () => {
      const mark = { ...API, pointer: pointer("GET /orders"), hash: "1:b", date: "2026-12-27" };
      const app2 = (hash: string): Obj => line("app", "api", {}, {}, { ...endpoints("GET /orders"), "contract.seen": [{ ...mark, hash }] });
      const lines = [call("web", "api", ["POST /orders"], API)];
      const old = shop(...lines, app("GET /orders"));
      expect(tell(old, shop(...lines, app2("1:b")), { before: was, after: is })).toEqual([]);
      expect(said(tell(old, shop(...lines, app2("1:a")), { before: was, after: is }))).toEqual(["API: GET /orders (api.json says something else about it) -> app--api"]);
      expect(tell(shop(web("GET /orders"), app("GET /orders")), parts, { before: was, after: is })).toEqual([]);
      expect(tell(parts, parts, { before: files({ "api.json POST /orders": "1:p" }), after: was })).toEqual([]);
    });

    test("a message", () => {
      const at = withBus(data("api", "bus", { orders: "C" }, MESSAGE), data("job", "bus", { orders: "R" }));
      expect(said(tell(at, at, { before: files({ "order.json": "1:a" }), after: files({ "order.json": "1:b" }) }))).toEqual(["API: orders (order.json says something else about it) -> job--bus"]);
      expect(said(tell(at, at, { before: files({ "order.json": "1:a" }), after: files({}) }))).toEqual(["API: orders (it is not in order.json any more, or dP cannot read it there) -> job--bus"]);
    });
  });

  test("the same two versions give the same list, sorted", () => {
    const before: Parts = {
      containers: [...boxes("web", "app", "zed", "api"), queue("bus", "orders")],
      lines: [web("GET /b", "GET /a"), app("GET /a", "GET /b"), call("zed", "api", ["GET /a"]), data("web", "bus", { orders: "C" }), data("app", "bus", { orders: "R" })],
    };
    const after: Parts = { ...before, lines: [web(), app("GET /a", "GET /b"), call("zed", "api", ["GET /a"]), data("web", "bus", {}), data("app", "bus", { orders: "R" })] };
    const rows = tell(before, after);
    expect(said(rows)).toEqual([
      "API: GET /a (the endpoint was removed) -> app--api, zed--api",
      "API: GET /b (the endpoint was removed) -> app--api",
      "WEB: orders (WEB does not write it any more) -> app--bus",
    ]);
    expect(tell(before, after)).toEqual(rows);
  });
});

test("a contract and its mark have one identity", () => expect(contractKey({ ...API, pointer: "" })).toBe(contractKey(API)));
