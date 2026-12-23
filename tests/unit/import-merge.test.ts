/** Wave 33b: the import files of the parts of one level put together into one (src/import/mergeParts.ts): the first value wins field by field, a candidate of the scan as an end becomes the object it was turned into, one relationship and not two, and nothing left out without a warning. */

import { describe, expect, it } from "vitest";
import { checkImport } from "../../src/import/checks.js";
import { applyImport } from "../../src/import/importer.js";
import { emptyLedger } from "../../src/import/lastImport.js";
import { mergeParts, type MergeOn } from "../../src/import/mergeParts.js";
import { MAX_OBJECTS, parseImportFile } from "../../src/import/schema.js";
import { createElement, createRelationship } from "../../src/core/modelEdits.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import { emptyWorkspace, type Workspace } from "../../src/core/workspace.js";
import type { ImportFile, ImportObject, ImportRelationship } from "../../src/shared/types.js";
import { importFile, serviceObject } from "./importPartsFixture.js";

/** A model with the shop, one of its containers and a customer. */
function shop(): Workspace {
  const ws = emptyWorkspace("Shop");
  createElement(ws, { kind: "person", name: "Customer" });
  createElement(ws, { kind: "softwareSystem", name: "Shop" });
  createElement(ws, { kind: "container", parentId: "shop", name: "Web App" });
  createRelationship(ws, { sourceId: "customer", destinationId: "web-app", description: "Orders with" });
  return ws;
}

const rel = (source: string, target: string, description: string, more: Partial<ImportRelationship> = {}): ImportRelationship => ({ source, target, description, ...more });
const parts = (...files: ImportFile[]) => files.map((file, i) => ({ index: i + 1, file }));
/** Candidates by hand: `c2:x` is the object `x-service` when one is proposed. */
const on = (ws = shop()): MergeOn => ({ workspace: ws, resolve: (id, objects) => objects.find((o) => o.id === `${id.slice(3)}-service`)?.id ?? null });
const merge = (...files: ImportFile[]) => mergeParts(parts(...files), on());
const ends = (f: ImportFile) => f.relationships.map((r) => `${r.source}>${r.target}: ${r.description}`);
const messages = (r: { warnings: { message: string }[] }) => r.warnings.map((w) => w.message);

const orders = serviceObject("orders");
const stock = serviceObject("stock");

describe("objects", () => {
  it("two parts with other objects: all of them, in the order of the parts, with no warning; the result is a file the import takes", () => {
    const { file, warnings } = merge(
      importFile("c2", [orders], [], { promptVersion: "2.2.0" }),
      importFile("c2", [stock], [rel("stock-service", "orders-service", "Reports missing goods to")], { promptVersion: "2.2.0" }),
    );
    expect(file.objects).toEqual([orders, stock]);
    expect(file.promptVersion).toBe("2.2.0");
    expect(warnings).toEqual([]);
    expect(parseImportFile(JSON.stringify(file)).errors).toEqual([]);
    expect(checkImport(file, { workspace: shop(), sidecar: emptySidecar() }, null).errors).toEqual([]);
  });

  it("the parts count by their numbers, not by the order they are given in, and the same parts give the same bytes", () => {
    const [a, b] = parts(importFile("c2", [orders]), importFile("c2", [stock, { ...orders, owner: "Team B" }]));
    const forth = mergeParts([a!, b!], on());
    expect(JSON.stringify(mergeParts([b!, a!], on()))).toBe(JSON.stringify(forth));
    expect(forth.file.objects.map((o) => o.id)).toEqual(["orders-service", "stock-service"]);
  });

  it("the same object in two parts: what the first left open is taken from the second, and another value is named in a warning", () => {
    const { description: _d, ...open } = orders;
    const r = merge(importFile("c2", [open]), importFile("c2", [{ ...orders, owner: "Team B", technologies: ["Java"], confidence: "low" }]));
    expect(r.file.objects).toEqual([{ ...orders, owner: "Team B" }]);
    expect(r.warnings).toEqual([
      { pointer: "/objects/0/technologies", message: 'Parts 1 and 2 give different values for "technologies" of "orders-service": "Node.js" of part 1 is kept, "Java" of part 2 is left out.' },
      { pointer: "/objects/0/confidence", message: expect.stringContaining('"high" of part 1 is kept, "low" of part 2 is left out') },
    ]);
  });

  it("a value of a third part is compared with the part that gave the one that is kept", () => {
    const r = merge(importFile("c2", [orders]), importFile("c2", [{ ...orders, owner: "Team B" }]), importFile("c2", [{ ...orders, owner: "Team C" }]));
    expect(messages(r)).toEqual([expect.stringMatching(/^Parts 2 and 3 give different values for "owner"/)]);
  });

  it("tags are joined group by group", () => {
    const r = merge(importFile("c2", [{ ...orders, tags: { Risk: "Low" } }]), importFile("c2", [{ ...orders, tags: { Risk: "High", Zone: "EU" } }]));
    expect(r.file.objects[0]!.tags).toEqual({ Risk: "Low", Zone: "EU" });
    expect(messages(r)).toEqual(['Parts 1 and 2 give "orders-service" different values of the tag group "Risk": "Low" of part 1 is kept, "High" is left out.']);
  });

  it("key code comes after the code paths, the first part's is kept whole, and what lies outside the merged code paths is left out", () => {
    const pay = { path: "services/orders/pay.ts", name: "pay" };
    const other = { path: "services/pay/main.ts" };
    const kept = merge(
      importFile("c2", [{ ...orders, codePaths: ["services/orders"], keyCode: [pay] }]),
      importFile("c2", [{ ...orders, codePaths: ["services/orders"], keyCode: [{ path: "services/orders/run.ts" }] }]),
    );
    expect(kept.file.objects[0]!.keyCode).toEqual([pay]);
    expect(Object.keys(kept.file.objects[0]!).slice(-4, -2)).toEqual(["codePaths", "keyCode"]);
    expect(messages(kept)).toEqual([
      'Parts 1 and 2 give different values for "keyCode" of "orders-service": "services/orders/pay.ts: pay" of part 1 is kept, "services/orders/run.ts" of part 2 is left out.',
    ]);
    const { codePaths: _c, ...open } = orders;
    const outside = merge(importFile("c2", [{ ...orders, codePaths: ["./services/orders"] }]), importFile("c2", [{ ...open, keyCode: [pay, other] }]));
    expect(outside.file.objects[0]!.keyCode).toEqual([pay]);
    expect(outside.warnings).toEqual([{ pointer: "/objects/0/keyCode", message: expect.stringContaining("is not inside the code paths") }]);
    expect(outside.warnings[0]!.message).toContain("(part 2)");
    expect(parseImportFile(JSON.stringify(outside.file)).errors).toEqual([]);
  });

  it("evidence is joined without repeats, up to what the schema takes", () => {
    const proof = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ kind: "file" as const, path: `f${from + i}.ts` }));
    const joined = merge(importFile("c2", [{ ...orders, evidence: proof(0, 3) }]), importFile("c2", [{ ...orders, evidence: proof(2, 3) }]));
    expect(joined.file.objects[0]!.evidence).toEqual(proof(0, 5));
    expect(joined.warnings).toEqual([]);
    const many = merge(importFile("c2", [{ ...orders, evidence: proof(0, 15) }]), importFile("c2", [{ ...orders, evidence: proof(15, 15) }]));
    expect(many.file.objects[0]!.evidence).toHaveLength(20);
    expect(messages(many)).toEqual([expect.stringContaining("10 of the parts together are left out")]);
  });

  it("one name in one place under two IDs is one object, and what names the second ID follows", () => {
    const again = { ...orders, id: "order-api" };
    const r = merge(importFile("c2", [orders]), importFile("c2", [again, stock], [rel("order-api", "stock-service", "Reserves goods in")]));
    expect(r.file.objects.map((o) => o.id)).toEqual(["orders-service", "stock-service"]);
    expect(ends(r.file)).toEqual(["orders-service>stock-service: Reserves goods in"]);
    expect(messages(r)).toEqual([expect.stringContaining('they are taken as one object, "orders-service"')]);
  });

  it("a part that gives an object of the model the name of another part's object: it keeps the name it has, and the file is one the import takes", () => {
    const web = serviceObject("orders", { id: "web-app", name: "Orders" });
    const r = merge(importFile("c2", [orders]), importFile("c2", [web]));
    expect(r.file.objects.map((o) => [o.id, o.name])).toEqual([
      ["orders-service", "Orders"],
      ["web-app", "Web App"],
    ]);
    expect(messages(r)[0]).toBe('Part 2 gives "web-app" the name "Orders", which "orders-service" of part 1 has: "web-app" keeps its name, "Web App".');
    expect(checkImport(r.file, { workspace: shop(), sidecar: emptySidecar() }, null).errors).toEqual([]);
    // The other way round it is one object: the model's.
    expect(merge(importFile("c2", [web]), importFile("c2", [orders])).file.objects.map((o) => o.id)).toEqual(["web-app"]);
  });

  it("an object whose place only a later part says is the one of that name there from then on", () => {
    const inShop = { id: "web-app", type: "container", name: "Web App" } as ImportObject;
    const r = merge(importFile("c2", [inShop]), importFile("c2", [{ ...inShop, parent: "shop" }]), importFile("c2", [serviceObject("site", { name: "Web App", codePaths: ["web"] })]));
    expect(r.file.objects.map((o) => [o.id, o.parent, o.codePaths])).toEqual([["web-app", "shop", ["web"]]]);
    expect(messages(r)).toContain('Part 3 calls the container "Web App" "site-service", part 1 "web-app": they are taken as one object, "web-app".');
  });

  it("two objects of different parts with one code path: both stay, and a warning says they may be one", () => {
    const r = merge(importFile("c2", [orders]), importFile("c2", [serviceObject("orders", { id: "order-api", name: "Order API", codePaths: ["services/orders/"] })]));
    expect(r.file.objects).toHaveLength(2);
    expect(r.warnings).toEqual([
      { pointer: "/objects/1/codePaths", message: '"orders-service" (part 1) and "order-api" (part 2) both have the code path "services/orders/". Both are kept; they may be one container.' },
    ]);
  });

  it("an object whose parent is nowhere is left out, and what was inside it too", () => {
    const lost: ImportObject = { ...orders, parent: "warehouse" };
    const r = merge(importFile("c2", [lost, stock, { ...serviceObject("inner"), parent: "orders-service" }], [rel("stock-service", "orders-service", "Tells")]));
    expect(r.file.objects.map((o) => o.id)).toEqual(["stock-service"]);
    expect(r.file.relationships).toEqual([]);
    expect(messages(r)).toEqual([
      expect.stringMatching(/"Orders" of part 1 is left out: its parent "warehouse"/),
      expect.stringMatching(/"Inner" of part 1 is left out/),
      expect.stringMatching(/"Tells" .* is left out/),
    ]);
  });

  it("more objects than a file takes: the last are left out, and dp says how many", () => {
    const many = (from: number) => Array.from({ length: MAX_OBJECTS / 2 + 1 }, (_, i) => serviceObject(`s${from + i}`));
    const r = merge(importFile("c2", many(0)), importFile("c2", many(MAX_OBJECTS)));
    expect(r.file.objects).toHaveLength(MAX_OBJECTS);
    expect(messages(r)).toEqual([expect.stringMatching(/the last 2 are left out/)]);
  });
});

describe("relationships", () => {
  it("a candidate as an end becomes the object a later part proposes, in both directions and as the middle", () => {
    const r = merge(
      importFile(
        "c2",
        [orders],
        [
          rel("orders-service", "c2:stock", "Reserves goods in"),
          rel("c2:stock", "orders-service", "Reports missing goods to"),
          rel("orders-service", "web-app", "Tells", { via: "c2:stock", viaDescription: "Passes on to" }),
        ],
      ),
      importFile("c2", [stock]),
    );
    expect(ends(r.file)).toEqual(["orders-service>stock-service: Reserves goods in", "stock-service>orders-service: Reports missing goods to", "orders-service>web-app: Tells"]);
    expect(r.file.relationships[2]!.via).toBe("stock-service");
    expect(r.warnings).toEqual([]);
  });

  it("a candidate that no part turned into an object: the relationship is left out and named", () => {
    const r = merge(importFile("c2", [orders], [rel("orders-service", "c2:stock", "Reserves goods in")]), importFile("c2", []));
    expect(r.file.relationships).toEqual([]);
    expect(messages(r)).toEqual([
      'The relationship "Reserves goods in" from "orders-service" to "c2:stock" (part 1) is left out: dp finds no object for the candidate "c2:stock", in the answers of the parts or in the model.',
    ]);
  });

  it("a candidate that becomes something inside the other end: the relationship is left out and named, and the rest is taken", () => {
    const r = merge(
      importFile(
        "c2",
        [orders],
        [rel("shop", "c2:stock", "Holds"), rel("orders-service", "c2:stock", "Reserves goods in"), rel("customer", "web-app", "Pays with", { via: "c2:stock", viaDescription: "Shows" })],
      ),
      importFile("c2", [stock], [rel("stock-service", "shop", "Belongs to")]),
    );
    expect(ends(r.file)).toEqual(["orders-service>stock-service: Reserves goods in", "customer>web-app: Pays with"]);
    expect(messages(r)).toEqual([
      'The relationship "Holds" from "shop" to "c2:stock" (part 1) is left out: "shop" contains "stock-service", and an element has no relationship with what is inside it.',
      expect.stringMatching(/"Belongs to".*\(part 2\) is left out: "shop" contains "stock-service"/),
    ]);
    expect(checkImport(r.file, { workspace: shop(), sidecar: emptySidecar() }, null).errors).toEqual([]);
  });

  it("a third part names an object by the ID another part gave it, which the first part's name for it replaced", () => {
    const cache = serviceObject("cache");
    const inCache = serviceObject("warmer", { id: "warmer", type: "component", parent: "cache-service", codePaths: ["services/cache/warm"] });
    const r = merge(importFile("c2", [{ ...cache, id: "shared-cache" }]), importFile("c2", [cache]), importFile("c2", [orders, inCache], [rel("orders-service", "cache-service", "Keeps prices in")]));
    expect(r.file.objects.map((o) => [o.id, o.parent])).toEqual([
      ["shared-cache", "shop"],
      ["orders-service", "shop"],
      ["warmer", "shared-cache"],
    ]);
    expect(ends(r.file)).toEqual(["orders-service>shared-cache: Keeps prices in"]);
    expect(messages(r)).toEqual([expect.stringContaining('they are taken as one object, "shared-cache"')]);
  });

  it("an ID one part asks for is not taken by the relationship of another part that has none", () => {
    const r = merge(
      importFile("c2", [orders], [rel("orders-service", "c2:stock", "Reserves goods in")]),
      importFile("c2", [stock], [rel("orders-service", "stock-service", "Books goods in", { id: "orders-service--stock-service" })]),
    );
    const ws = shop();
    applyImport(ws, emptySidecar(), [], r.file, emptyLedger());
    const made = ws.model.softwareSystems[0]!.containers!.flatMap((c) => c.relationships).map((x) => [x.id, x.description]);
    expect(made).toEqual([
      ["orders-service--stock-service-2", "Reserves goods in"],
      ["orders-service--stock-service", "Books goods in"],
    ]);
  });

  it("the same line seen from both sides is one relationship, whatever each side called the end", () => {
    const r = merge(
      importFile("c2", [orders], [rel("orders-service", "c2:stock", "Reserves goods in", { technologies: ["HTTPS"] })]),
      importFile("c2", [stock], [rel("orders-service", "stock-service", " reserves GOODS in", { evidence: [{ kind: "scan", fact: "f1" }] })]),
    );
    expect(r.file.relationships).toEqual([rel("orders-service", "stock-service", "Reserves goods in", { technologies: ["HTTPS"], evidence: [{ kind: "scan", fact: "f1" }] })]);
    expect(r.warnings).toEqual([]);
  });

  it("two descriptions of one pair: both stay, and a warning says so once", () => {
    const r = merge(importFile("c2", [orders], [rel("orders-service", "c2:stock", "Reserves goods in")]), importFile("c2", [stock], [rel("orders-service", "stock-service", "Books goods in")]));
    expect(ends(r.file)).toEqual(["orders-service>stock-service: Reserves goods in", "orders-service>stock-service: Books goods in"]);
    expect(r.warnings).toEqual([
      { pointer: "/relationships/1", message: expect.stringMatching(/^Parts 1 and 2 both describe the relationship from "orders-service" to "stock-service".*Both are kept\.$/) },
    ]);
  });

  it("a half of a `via` relationship that is there already is not written twice", () => {
    const queue = serviceObject("events", { archType: "queue" });
    const r = merge(
      importFile("c2", [orders, queue], [rel("orders-service", "events-service", "Publishes orders to")]),
      importFile("c2", [stock], [rel("orders-service", "stock-service", "Publishes orders to", { via: "events-service", viaDescription: "Delivers orders to" })]),
    );
    expect(ends(r.file)).toEqual(["orders-service>events-service: Publishes orders to", "events-service>stock-service: Delivers orders to"]);
    expect(r.file.relationships.every((x) => x.via === undefined)).toBe(true);
    expect(checkImport(r.file, { workspace: shop(), sidecar: emptySidecar() }, null).errors).toEqual([]);
  });

  it("what a half of a `via` relationship says besides its label is named when it is left out", () => {
    const queue = serviceObject("events", { archType: "queue" });
    const r = merge(
      importFile("c2", [orders, queue], [rel("orders-service", "events-service", "Publishes orders to", { technologies: ["Kafka"] })]),
      importFile("c2", [stock], [rel("orders-service", "stock-service", "Publishes orders to", { via: "events-service", viaDescription: "Delivers orders to", technologies: ["AMQP"] })]),
    );
    expect(messages(r)).toEqual([
      'Parts 1 and 2 both have the relationship "Publishes orders to" from "orders-service" to "events-service", one of them as a half of one with "via": "technologies" of part 2, "AMQP", is left out.',
    ]);
  });

  it("an end that nothing is any more, and two ends that are one object, are left out with a warning", () => {
    const again = { ...stock, id: "stock-again" };
    const r = merge(importFile("c2", [stock]), importFile("c2", [again], [rel("stock-again", "stock-service", "Calls"), rel("stock-again", "gone-service", "Asks")]));
    expect(r.file.relationships).toEqual([]);
    expect(messages(r).slice(1)).toEqual([
      expect.stringMatching(/"Calls".*two of its ends are the same object, "stock-service"/),
      expect.stringMatching(/"Asks".*"gone-service" is neither in the answers of the parts nor in the model/),
    ]);
  });

  it("labels: the same relationship ID in two parts is one, the first label wins", () => {
    const id = "customer--web-app";
    const r = merge(importFile("c2", [], [rel("customer", "web-app", "Shops with", { id })]), importFile("c2", [], [rel("customer", "web-app", "Buys from", { id, technologies: ["HTTPS"] })]));
    expect(r.file.relationships).toEqual([rel("customer", "web-app", "Shops with", { id, technologies: ["HTTPS"] })]);
    expect(messages(r)).toEqual([expect.stringMatching(/different values for "description" of "customer--web-app"/)]);
  });

  it("labels: two relationships of the model that get one label: the second is left out, and says nothing about the first", () => {
    const [one, two] = ["customer--web-app", "customer--web-app-2"];
    const more = { technologies: ["Kafka"], codePaths: ["web/events"], evidence: [{ kind: "file" as const, path: "web/events/send.ts" }] };
    const r = merge(importFile("c2", [], [rel("customer", "web-app", "Shops with", { id: one })]), importFile("c2", [], [rel("customer", "web-app", "Shops with", { id: two, ...more })]));
    expect(r.file.relationships).toEqual([rel("customer", "web-app", "Shops with", { id: one })]);
    expect(messages(r)).toEqual([expect.stringMatching(/^"customer--web-app" \(part 1\) and "customer--web-app-2" \(part 2\) would be the same relationship.* the one of part 2 is left out\.$/)]);
  });
});

describe("flows, decisions and lists", () => {
  const files = () => [
    importFile("c2", [orders], [rel("orders-service", "c2:stock", "Reserves goods in")], {
      flows: [
        { title: "Place an order", steps: [{ relationship: "customer--web-app" }, { relationship: "orders-service--c2:stock", note: "reserve" }] },
        { title: "Lost", steps: [{ relationship: "orders-service--nowhere" }] },
      ],
      questions: ["Who owns the stock?", "Is there a cache?"],
      ignore: ["generated"],
    }),
    importFile("c2", [stock], [], {
      flows: [{ title: "Place an order", steps: [{ relationship: "customer--web-app" }] }],
      decisions: [{ title: "Keep stock apart", status: "proposed", context: "c", decision: "d", alternatives: [], affects: ["c2:stock", "stock-service", "nowhere"] }],
      questions: ["Who owns the stock?", "Who counts?"],
      assumptions: ["One warehouse."],
    }),
  ];

  it("a step follows its relationship into the merged file; a flow with no step left, and the second of one title, are named", () => {
    const r = merge(...files());
    expect(r.file.flows).toEqual([{ title: "Place an order", steps: [{ relationship: "customer--web-app" }, { relationship: "orders-service--stock-service", note: "reserve" }] }]);
    expect(messages(r)).toEqual([
      expect.stringMatching(/^A step of the flow "Lost" \(part 1\) is left out/),
      expect.stringMatching(/^The flow "Lost" \(part 1\) is left out: none of its steps is left/),
      expect.stringMatching(/^Parts 1 and 2 both have a flow "Place an order"/),
      expect.stringMatching(/^The decision "Keep stock apart" \(part 2\) no longer names "nowhere"/),
    ]);
    expect(checkImport(r.file, { workspace: shop(), sidecar: emptySidecar() }, null).errors).toEqual([]);
  });

  it("a decision names each object once; questions, assumptions and ignored paths are joined without repeats", () => {
    const { file } = merge(...files());
    expect(file.decisions![0]!.affects).toEqual(["stock-service"]);
    expect([file.questions, file.assumptions, file.ignore]).toEqual([["Who owns the stock?", "Is there a cache?", "Who counts?"], ["One warehouse."], ["generated"]]);
  });

  it("an empty list is not written, and the parts are not changed", () => {
    const given = files();
    const before = JSON.stringify(given);
    merge(...given);
    expect(JSON.stringify(given)).toBe(before);
    expect(Object.keys(merge(importFile("c2", [orders], [], { questions: [], flows: [] })).file)).toEqual(["schemaVersion", "level", "objects", "relationships"]);
  });
});
