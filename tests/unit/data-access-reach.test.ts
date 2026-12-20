/** Who can reach which data (Wave 4, accessMatrix): paths through containers, components, systems, cycles and the six-line limit, whose letters count, people never passed through, data neither end lists, linked copies with and without their catalog entry, and example paths. */
import { describe, expect, it } from "vitest";
import {
  ACCESS_GROUP_TITLES,
  accessCell,
  accessColumnKey,
  accessMatrix,
  REACH_MAX_LINES,
  type AccessCatalogEntry,
  type AccessElement,
  type AccessMatrix,
  type AccessRelationship,
} from "../../src/shared/dataAccess.js";
import type { DataAsset, NodeKind } from "../../src/shared/types.js";

const el = (id: string, kind: NodeKind, name: string, parentId: string | null = null, extra: Partial<AccessElement> = {}): AccessElement => ({
  id,
  kind,
  name,
  parentId,
  external: false,
  catalogId: undefined as unknown as string,
  data: [],
  ...extra,
});
const withData = (e: AccessElement, ...data: DataAsset[]): AccessElement => ({ ...e, data });
const asset = (name: string, sensitive = false): DataAsset => ({ name, kind: "table", description: "", owner: "", sensitive }) as DataAsset;
type Access = { asset: string; ops: string; legacy?: boolean };
const rel = (id: string, sourceId: string, destinationId: string, ...access: Access[]): AccessRelationship => ({
  id,
  sourceId,
  destinationId,
  dataAccess: access.map((a) => ({ asset: a.asset, mode: /[CUD]/.test(a.ops) ? "write" : "read", ops: a.ops, ...(a.legacy ? { legacy: true as const } : {}) })),
});
const D = (name = "orders"): Access => ({ asset: name, ops: "D" });

const cellOf = (m: AccessMatrix, rowId: string, holderId: string, name: string) => accessCell(m, rowId, accessColumnKey(holderId, name));

/** A shop: person p; system s with containers web, api, db (db lists orders). */
const base = (): AccessElement[] => [
  el("p", "person", "Pat"),
  el("s", "softwareSystem", "Shop"),
  el("web", "container", "Web", "s"),
  el("api", "container", "Api", "s"),
  withData(el("db", "container", "Database", "s"), asset("orders", true)),
];

describe("can reach", () => {
  it("a path through two containers: the letters of the container that touches the data, with the path as an example", () => {
    const m = accessMatrix(base(), [rel("p--web", "p", "web"), rel("web--api", "web", "api"), rel("api--db", "api", "db", D())], null);
    const cell = cellOf(m, "p", "db", "orders")!;
    expect(cell.own).toBe("");
    expect(cell.reach).toBe("D");
    expect(cell.reachExamples.D).toMatchObject({ path: ["p--web", "web--api", "api--db"], through: ["web", "api"], actingId: "api", legacy: false });
    // Api's own letters are on its own line, and Web reaches them through Api.
    expect(cellOf(m, "api", "db", "orders")).toMatchObject({ own: "D", ownExamples: { D: { path: ["api--db"], through: [] } } });
    expect(cellOf(m, "web", "db", "orders")).toMatchObject({ own: "", reach: "D" });
  });

  it("a line of a component is found through its container, which also has it as its own", () => {
    const els = [...base(), el("ctl", "component", "Controller", "web")];
    const m = accessMatrix(els, [rel("p--web", "p", "web"), rel("ctl--db", "ctl", "db", D())], null);
    expect(cellOf(m, "p", "db", "orders")).toMatchObject({ own: "", reach: "D" });
    expect(cellOf(m, "p", "db", "orders")!.reachExamples.D!.path).toEqual(["p--web", "ctl--db"]);
    expect(cellOf(m, "web", "db", "orders")).toMatchObject({ own: "D" });
  });

  it("letters belong to the acting end: another service's D on a database the person reaches does not count", () => {
    const els = [...base(), el("batch", "container", "Batch", "s")];
    const m = accessMatrix(els, [rel("p--api", "p", "api"), rel("api--db", "api", "db", { asset: "orders", ops: "R" }), rel("batch--db", "batch", "db", D())], null);
    const cell = cellOf(m, "p", "db", "orders")!;
    expect(cell.reach).toBe("R");
    expect(cell.reachExamples.D).toBeUndefined();
    expect(cellOf(m, "batch", "db", "orders")).toMatchObject({ own: "D" });
  });

  it("data held by the source (a pipeline reading a topic) are the pipeline's letters, not the topic's", () => {
    const els = [el("p", "person", "Pat"), el("s", "softwareSystem", "Data"), el("pipe", "container", "Pipeline", "s"), withData(el("topic", "container", "Topic", "s"), asset("events"))];
    // The line runs from the topic to the pipeline's side: the topic is the source and lists the data.
    const m = accessMatrix(els, [rel("p--pipe", "p", "pipe"), rel("topic--pipe", "topic", "pipe", { asset: "events", ops: "R" })], null);
    expect(m.entries).toMatchObject([{ holderId: "topic", actingId: "pipe", ops: "R" }]);
    expect(cellOf(m, "pipe", "topic", "events")).toMatchObject({ own: "R" });
    expect(cellOf(m, "p", "topic", "events")).toMatchObject({ reach: "R" });
    // The topic has no letters of its own on its data; it only reaches its consumer's.
    expect(cellOf(m, "topic", "topic", "events")).toMatchObject({ own: "", reach: "R" });
  });

  it("the destination holds data that both ends list, as the hub's rule does", () => {
    const els = [el("p", "person", "Pat"), withData(el("a", "container", "A", "s"), asset("x")), withData(el("b", "container", "B", "s"), asset("x")), el("s", "softwareSystem", "S")];
    const m = accessMatrix(els, [rel("a--b", "a", "b", { asset: "x", ops: "CU" })], null);
    expect(m.entries[0]).toMatchObject({ holderId: "b", actingId: "a" });
  });

  it("a line to a software system does not expand into it, a line to a container does", () => {
    const els = [
      el("p", "person", "Pat"),
      el("s", "softwareSystem", "Shop"),
      el("api", "container", "Api", "s"),
      el("t", "softwareSystem", "Other"),
      withData(el("db", "container", "Database", "t"), asset("orders")),
    ];
    const lines = [rel("api--db", "api", "db", D())];
    const toSystem = accessMatrix(els, [rel("p--s", "p", "s"), ...lines], null);
    expect(cellOf(toSystem, "p", "db", "orders")).toBeUndefined();
    const toContainer = accessMatrix(els, [rel("p--api", "p", "api"), ...lines], null);
    expect(cellOf(toContainer, "p", "db", "orders")).toMatchObject({ reach: "D" });
  });

  it("a cycle ends, and still finds the data past it", () => {
    const els = [...base(), el("c1", "container", "C1", "s"), el("c2", "container", "C2", "s")];
    const m = accessMatrix(els, [rel("p--c1", "p", "c1"), rel("c1--c2", "c1", "c2"), rel("c2--c1", "c2", "c1"), rel("c2--db", "c2", "db", D())], null);
    expect(cellOf(m, "p", "db", "orders")).toMatchObject({ reach: "D" });
    expect(cellOf(m, "c1", "db", "orders")).toMatchObject({ reach: "D" });
    expect(cellOf(m, "c2", "db", "orders")).toMatchObject({ own: "D" });
  });

  it("a path is at most 6 lines counting the line with the letters: reached at 5 hops, not at 6", () => {
    expect(REACH_MAX_LINES).toBe(6);
    const chain = ["c1", "c2", "c3", "c4", "c5", "c6"];
    const els = [
      el("p", "person", "Pat"),
      el("s", "softwareSystem", "S"),
      ...chain.map((c) => el(c, "container", c.toUpperCase(), "s")),
      withData(el("db", "container", "Database", "s"), asset("a5"), asset("a6")),
    ];
    const lines = [
      rel("p--c1", "p", "c1"),
      ...chain.slice(1).map((c, i) => rel(`${chain[i]}--${c}`, chain[i]!, c)),
      rel("c5--db", "c5", "db", { asset: "a5", ops: "D" }),
      rel("c6--db", "c6", "db", { asset: "a6", ops: "D" }),
    ];
    const m = accessMatrix(els, lines, null);
    // p to c5 is 5 hops, and the letters' line is the sixth.
    expect(cellOf(m, "p", "db", "a5")).toMatchObject({ reach: "D" });
    expect(cellOf(m, "p", "db", "a5")!.reachExamples.D!.path).toHaveLength(6);
    // p to c6 is 6 hops, so the letters' line would be the seventh.
    expect(cellOf(m, "p", "db", "a6")).toBeUndefined();
    // c1 starts one hop further along, so it reaches c6's letters.
    expect(cellOf(m, "c1", "db", "a6")).toMatchObject({ reach: "D" });
  });

  it("a person with no lines has no cells", () => {
    const m = accessMatrix([...base(), el("lonely", "person", "Lee")], [rel("api--db", "api", "db", D())], null);
    expect(m.rows.some((r) => r.id === "lonely")).toBe(true);
    expect(m.cells.get("lonely")).toBeUndefined();
  });

  it("paths do not pass through people", () => {
    const els = [...base(), el("bob", "person", "Bob")];
    const m = accessMatrix(els, [rel("p--api", "p", "api"), rel("api--bob", "api", "bob"), rel("bob--db", "bob", "db", D())], null);
    expect(cellOf(m, "bob", "db", "orders")).toMatchObject({ own: "D", reach: "" });
    expect(cellOf(m, "p", "db", "orders")).toBeUndefined();
    expect(cellOf(m, "api", "db", "orders")).toBeUndefined();
  });

  it("legacy letters: an old write gives C, U and D as legacy, and an explicit entry for the same letters takes the mark off", () => {
    const old: Access = { asset: "orders", ops: "CUD", legacy: true };
    const m = accessMatrix(base(), [rel("api--db", "api", "db", old)], null);
    expect(cellOf(m, "api", "db", "orders")).toMatchObject({ own: "CUD", legacy: "CUD", ownExamples: { D: { legacy: true } } });
    const mixed = accessMatrix(base(), [rel("api--db", "api", "db", old), rel("api--db-2", "api", "db", { asset: "orders", ops: "C" })], null);
    expect(cellOf(mixed, "api", "db", "orders")).toMatchObject({ own: "CUD", legacy: "UD" });
    expect(cellOf(mixed, "api", "db", "orders")!.ownExamples.C!.legacy).toBe(false);
  });
});

describe("data neither end lists, and linked copies", () => {
  it("data neither end lists is held by the destination, in the group 'Not listed by either end'", () => {
    const m = accessMatrix(base(), [rel("api--db", "api", "db", { asset: "ghost", ops: "CU" })], null);
    const col = m.columns.find((c) => c.asset === "ghost")!;
    expect(col).toMatchObject({ group: "not-listed", holderId: "db", kind: null, sensitive: false });
    expect(ACCESS_GROUP_TITLES["not-listed"]).toBe("Not listed by either end");
    expect(cellOf(m, "api", "db", "ghost")).toMatchObject({ own: "CU" });
    // The not-listed group comes after every listed column.
    expect(m.columns.at(-1)!.asset).toBe("ghost");
  });

  const linked = (): AccessElement[] => [
    el("p", "person", "Pat"),
    el("s", "softwareSystem", "Shop"),
    el("api", "container", "Api", "s"),
    el("ledger", "softwareSystem", "Ledger", null, { catalogId: "cat-ledger" }),
  ];
  const catalog: AccessCatalogEntry[] = [{ id: "cat-ledger", data: [asset("audit", true)] }];

  it("a linked copy's catalog data counts as its own when the catalog is in view", () => {
    const m = accessMatrix(linked(), [rel("api--ledger", "api", "ledger", { asset: "audit", ops: "D" })], catalog);
    expect(m.columns.find((c) => c.asset === "audit")).toMatchObject({ group: "listed", holderId: "ledger", shared: true, sensitive: true, holderLinked: true });
    expect(cellOf(m, "api", "ledger", "audit")).toMatchObject({ own: "D" });
  });

  it("without its catalog entry, a linked copy's data is 'Shared data, not in this view', never 'Not listed'", () => {
    for (const none of [null, [] as AccessCatalogEntry[], [{ id: "other", data: [asset("audit")] }]]) {
      const m = accessMatrix(linked(), [rel("api--ledger", "api", "ledger", { asset: "audit", ops: "D" })], none);
      expect(
        m.columns.find((c) => c.asset === "audit"),
        JSON.stringify(none),
      ).toMatchObject({ group: "shared-unavailable", holderId: "ledger" });
    }
    expect(ACCESS_GROUP_TITLES["shared-unavailable"]).toBe("Shared data, not in this view");
  });

  it("a linked copy that is the source and unseen holds the data when the destination is not a linked copy", () => {
    const els = [...linked(), el("web", "container", "Web", "s")];
    const m = accessMatrix(els, [rel("ledger--web", "ledger", "web", { asset: "audit", ops: "R" })], null);
    expect(m.entries[0]).toMatchObject({ holderId: "ledger", actingId: "web" });
    expect(m.columns.find((c) => c.asset === "audit")!.group).toBe("shared-unavailable");
  });
});
