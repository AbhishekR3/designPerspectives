/** What a box leads to (the menu of its badge): which entries an element gets, their counts, and what is left out. */
import { describe, expect, test } from "vitest";
import { leadsElsewhere, leadsToIndex, type LeadEntry, type LeadsToInput } from "../../ui/src/common/leadsTo.js";

const el = (id: string, kind: "person" | "softwareSystem" | "container" | "component", parentId: string | null = null) => ({ id, kind, parentId, name: id });
const rel = (id: string, sourceId: string, destinationId: string, stages = 0) => ({ id, sourceId, destinationId, stages: Array.from({ length: stages }, (_, i) => ({ id: `s${i}`, name: `s${i}` })) });
const diagram = (key: string, level: "code" | "connector", scope: string, label = key) => ({ key, level, scope, label });

const model: LeadsToInput = {
  elements: [el("user", "person"), el("shop", "softwareSystem"), el("api", "container", "shop"), el("pay", "component", "api"), el("cart", "component", "api"), el("db", "container", "shop")],
  relationships: [rel("r1", "user", "pay"), rel("r2", "pay", "db", 2)] as LeadsToInput["relationships"],
  diagrams: [diagram("code-pay", "code", "pay"), diagram("code-cart", "code", "cart"), diagram("connector-r2", "connector", "r2", "pay → db")],
  flows: [
    { key: "checkout", title: "Checkout", steps: [{ relationshipId: "r1" }, { relationshipId: "r2" }] },
    { key: "refund", title: "Refund", steps: [{ relationshipId: "r2" }, { relationshipId: "gone" }] },
  ],
  decisions: [{ id: "0001", title: "Keep it relational", affects: ["cart"] }],
};

const all = () => true;
const box = (id: string, drillKey: string | null = null, childCount = 0) => ({ id, drillKey, childCount });
const said = (entries: LeadEntry[]) => entries.map((e) => [e.label, e.count, e.to.map((t) => t.id)]);

describe("what a box leads to", () => {
  test("a box counts what its parts lead to, one thing is named and several are counted", () => {
    expect(said(leadsToIndex(model, all)(box("api", "components-api", 2)))).toEqual([
      ["Diagram inside", 2, ["components-api"]],
      ["Flows", 2, ["checkout", "refund"]],
      ["Connector: pay → db", null, ["connector-r2"]],
      ["Code", 2, ["code-cart", "code-pay"]],
      ["Decision: 0001 Keep it relational", null, ["0001"]],
    ]);
    expect(said(leadsToIndex(model, all)(box("user")))).toEqual([["Flow: Checkout", null, ["checkout"]]]);
  });

  test("the code diagram that is the diagram inside is not listed again, and nothing else means nothing to open a menu for", () => {
    const index = leadsToIndex({ ...model, relationships: [], decisions: [] }, all);
    expect(said(index(box("pay", "code-pay")))).toEqual([["Code diagram", null, ["code-pay"]]]);
    expect(leadsElsewhere(index(box("pay", "code-pay")))).toBe(false);
    expect(index(box("db"))).toEqual([]);
  });

  test("a level the lens does not show and a diagram the version does not have are left out, the diagram inside stays", () => {
    const noCode = leadsToIndex(model, (level) => level !== "code");
    expect(noCode(box("api", "components-api", 2)).map((e) => e.kind)).toEqual(["inside", "flows", "connectors", "decisions"]);
    const fewer = leadsToIndex({ ...model, diagrams: [] }, all);
    expect(fewer(box("api", "components-api", 2)).map((e) => e.kind)).toEqual(["inside", "flows", "decisions"]);
  });
});
