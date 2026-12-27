/** The page's own rules of contracts (Wave 13): the states in words, what needs a look or can be marked, what a finding answers, and the marks of a diagram. */

import { describe, expect, it } from "vitest";
import type { ContractItem, ContractRow, ContractState, ContractsResponse } from "../../src/shared/types.js";
import {
  byState,
  diagramContractMarks,
  isMarkable,
  isToLookAt,
  itemsOfFinding,
  lineMarks,
  markableOf,
  refKey,
  rowOf,
  STATE_ICON,
  STATE_WORD,
  toSend,
  usedBy,
} from "../../ui/src/common/contractsText.js";

const STATES: ContractState[] = ["breaking", "changed", "unreadable", "not-checked", "unchecked", "same"];

const item = (line: string, state: ContractState, more: Partial<ContractItem> = {}): ContractItem => ({
  id: `${line}-${state}`,
  what: "POST /api/payments",
  consumer: { elementId: `el-${line}`, name: `Name of ${line}`, relationshipId: line },
  state,
  hash: state === "unreadable" || state === "not-checked" ? null : "1:abc",
  changes: [],
  text: "",
  checked: null,
  finding: null,
  acknowledged: false,
  ...more,
});

const row = (relationshipId: string, items: ContractItem[], file = "api.json"): ContractRow => ({
  relationshipId,
  ref: { kind: "openapi", file },
  producers: [{ id: "p", name: "Payments" }],
  items,
  cannotTell: 0,
  problems: [],
});

const data = (...contracts: ContractRow[]): ContractsResponse => ({ contracts, notChecked: null });

describe("states", () => {
  it("each has a word and an icon of its own, so that colour alone never says it", () => {
    expect(new Set(STATES.map((s) => STATE_WORD[s])).size).toBe(STATES.length);
    expect(new Set(STATES.map((s) => STATE_ICON[s])).size).toBe(STATES.length);
  });

  it("are in the order in which a person should look", () => {
    expect(
      [...STATES]
        .reverse()
        .map((state) => ({ state }))
        .sort(byState)
        .map((x) => x.state),
    ).toEqual(STATES);
  });

  it("need a look when changed and not acknowledged, and can be marked when dp could look", () => {
    expect(STATES.filter((s) => isToLookAt(item("a", s, { finding: "f" })))).toEqual(["breaking", "changed"]);
    expect(isToLookAt(item("a", "breaking", { finding: "f", acknowledged: true }))).toBe(false);
    // No finding: the project switched the rule off.
    expect(isToLookAt(item("a", "breaking", { finding: null }))).toBe(false);
    expect(STATES.filter((s) => isMarkable(item("a", s)))).toEqual(["breaking", "changed", "unchecked"]);
    // An operation that is gone has the hash "gone", and is marked by sending it back.
    expect(toSend([item("a", "breaking", { hash: "gone" })])).toEqual([{ id: "a-breaking", hash: "gone" }]);
  });
});

describe("what belongs to whom", () => {
  const d = data(row("producer", [item("producer", "same"), item("web", "changed", { finding: "f1" })]), row("web", [item("web", "unchecked", { id: "own" })], "other.json"));

  it("a relationship uses the items of the contracts that others carry, and marks every one of its own", () => {
    expect(usedBy(d, "web").map((u) => u.item.id)).toEqual(["web-changed"]);
    expect(markableOf(d, "web").map((i) => i.id)).toEqual(["own", "web-changed"]);
    expect(usedBy(null, "web")).toEqual([]);
  });

  it("a stored entry finds its row by all it says", () => {
    expect(rowOf(d, "producer", { kind: "openapi", file: "api.json" })?.relationshipId).toBe("producer");
    expect(rowOf(d, "producer", { kind: "openapi", file: "api.json", direction: "request" })).toBeUndefined();
    expect(refKey({ kind: "sample" })).not.toBe(refKey({ kind: "sample", direction: "data" }));
  });

  it("a finding is answered by the item it is about, when that can be marked", () => {
    expect(itemsOfFinding(d, "f1").map((i) => i.id)).toEqual(["web-changed"]);
    expect(itemsOfFinding(d, "f2")).toEqual([]);
    expect(itemsOfFinding(data(row("x", [item("web", "unreadable", { finding: "f3" })])), "f3")).toEqual([]);
    const several = data(row("x", [item("web", "changed", { id: "one", finding: "f" })]), row("y", [item("web", "changed", { id: "two", finding: "f" })], "b.json"));
    expect(itemsOfFinding(several, "f").map((i) => i.id)).toEqual(["one", "two"]);
  });

  it("the same file on two relationships gives each thing once, so nothing is listed or sent twice", () => {
    const [web, app] = [item("web", "breaking", { finding: "fw" }), item("app", "breaking", { finding: "fa" })];
    const both = data(row("web", [web, app]), row("app", [web, app]));
    expect(usedBy(both, "app"), "it is under the relationship's own contract").toEqual([]);
    expect(markableOf(both, "app").map((i) => i.id)).toEqual(["app-breaking"]);
    expect(itemsOfFinding(both, "fa").map((i) => i.id)).toEqual(["app-breaking"]);
    // A third one that only uses it is told of it once.
    const third = item("job", "changed", { finding: "fj" });
    expect(usedBy(data(row("web", [third]), row("app", [third])), "job").map((u) => u.row.relationshipId)).toEqual(["web"]);
  });
});

describe("the marks of a diagram", () => {
  const open = { finding: "f" };
  const d = data(
    row("p", [item("web", "changed", open), item("web", "breaking", open), item("app", "changed", open), item("job", "unchecked", open), item("ok", "changed", { ...open, acknowledged: true })]),
  );

  it("takes the worse of what a relationship has, and nothing for unchecked or acknowledged", () => {
    expect([...lineMarks(d)]).toEqual([
      ["web", "breaking"],
      ["app", "changed"],
    ]);
  });

  it("marks a line that stands for several, and the consumer's box or the one around it", () => {
    const edges = [
      { id: "derived", relationshipIds: ["app", "web"] },
      { id: "other", relationshipIds: ["job"] },
      { id: "ghost", relationshipIds: ["app"], ghost: true },
    ];
    const parents: Record<string, string> = { "el-web": "system" };
    const marks = diagramContractMarks(d, edges, new Set(["system", "el-app", "el-job"]), (id) => parents[id]);
    expect([...marks.edges]).toEqual([["derived", { kind: "breaking", relationshipId: "web" }]]);
    expect([...marks.nodes]).toEqual([
      ["system", "breaking"],
      ["el-app", "changed"],
    ]);
  });

  it("is empty with no line drawn or no answer", () => {
    expect(diagramContractMarks(d, [], new Set(["el-web"]), () => null).nodes.size).toBe(0);
    expect(diagramContractMarks(null, [{ id: "e", relationshipIds: ["web"] }], new Set(), () => null).edges.size).toBe(0);
  });
});
