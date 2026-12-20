/** The pure variant helpers (Wave 4): grouping flows by group name, the other variants of a flow, comparing steps (LCS over relationship and response), comparing with a label. */
import { describe, expect, it } from "vitest";
import { compareSteps, compareWithLabel, otherVariants, variantGroups } from "../../src/shared/variants.js";
import type { Flow } from "../../src/shared/types.js";

const flow = (key: string, variant?: string, variantOf?: string, steps: [string, boolean?][] = []): Flow => ({
  key,
  title: key,
  description: "",
  scope: null,
  warnings: [],
  steps: steps.map(([relationshipId, response], i) => ({ number: i + 1, relationshipId, response: !!response }) as unknown as Flow["steps"][number]),
  ...(variant ? { variant } : {}),
  ...(variantOf ? { variantOf } : {}),
});
const st = (...ids: string[]) => ids.map((id) => ({ relationshipId: id, response: false }));

describe("variantGroups", () => {
  it("groups by the exact name, in order of first appearance, and keeps the ungrouped apart", () => {
    const flows = [flow("a-b", "B", "Pay"), flow("solo"), flow("x-a", "A", "Other"), flow("a-a", "A", "Pay"), flow("pay2", "A", "pay")];
    const { groups, ungrouped } = variantGroups(flows);
    expect(groups.map((g) => g.name)).toEqual(["Pay", "Other", "pay"]);
    expect(groups[0]!.variants.map((v) => v.key)).toEqual(["a-a", "a-b"]);
    expect(ungrouped.map((f) => f.key)).toEqual(["solo"]);
  });
  it("sorts labels with case ignored, then as written", () => {
    const flows = [flow("1", "b", "G"), flow("2", "A", "G"), flow("3", "B", "G"), flow("4", "a", "G")];
    expect(variantGroups(flows).groups[0]!.variants.map((v) => v.variant)).toEqual(["A", "a", "B", "b"]);
  });
  it("treats a flow with only one of the two fields as ungrouped", () => {
    const { groups, ungrouped } = variantGroups([flow("p", "A"), flow("q", undefined, "G")]);
    expect(groups).toEqual([]);
    expect(ungrouped).toHaveLength(2);
  });
});

describe("otherVariants", () => {
  const flows = [flow("b", "B", "G"), flow("a", "A", "G"), flow("c", "C", "H"), flow("solo")];
  it("lists the others of the group by label", () => {
    expect(otherVariants(flows, flows[1]!).map((v) => v.key)).toEqual(["b"]);
  });
  it("is empty for a flow with no group or alone in its group", () => {
    expect(otherVariants(flows, flows[3]!)).toEqual([]);
    expect(otherVariants(flows, flows[2]!)).toEqual([]);
  });
});

describe("compareSteps", () => {
  it("identical flows match every step", () => {
    expect(compareSteps(st("r1", "r2"), st("r1", "r2"))).toEqual({
      onlyA: [],
      onlyB: [],
      matched: [
        [0, 0],
        [1, 1],
      ],
    });
  });
  it("one side empty", () => {
    expect(compareSteps(st("r1", "r2"), [])).toEqual({ onlyA: [0, 1], onlyB: [], matched: [] });
    expect(compareSteps([], st("r1"))).toEqual({ onlyA: [], onlyB: [0], matched: [] });
    expect(compareSteps([], [])).toEqual({ onlyA: [], onlyB: [], matched: [] });
  });
  it("a removed block in the middle", () => {
    const r = compareSteps(st("a", "b", "c", "d", "e"), st("a", "e"));
    expect(r.onlyA).toEqual([1, 2, 3]);
    expect(r.onlyB).toEqual([]);
    expect(r.matched).toEqual([
      [0, 0],
      [4, 1],
    ]);
  });
  it("a reordered pair leaves one step on each side", () => {
    const r = compareSteps(st("a", "b", "c"), st("a", "c", "b"));
    expect(r.matched).toHaveLength(2);
    expect(r.onlyA).toHaveLength(1);
    expect(r.onlyB).toHaveLength(1);
  });
  it("a step that differs only by response is not the same step", () => {
    const r = compareSteps([{ relationshipId: "a", response: false }], [{ relationshipId: "a", response: true }]);
    expect(r).toEqual({ onlyA: [0], onlyB: [0], matched: [] });
  });
  it("a repeated relationship matches in order", () => {
    const r = compareSteps(st("a", "a", "b"), st("a", "b"));
    expect(r.matched).toEqual([
      [0, 0],
      [2, 1],
    ]);
    expect(r.onlyA).toEqual([1]);
  });
});

describe("compareWithLabel", () => {
  const a = flow("a", "A", "G", [["r1"], ["r2"], ["r3"]]);
  const b = flow("b", "B", "G", [["r1"], ["r3"]]);
  const flows = [a, b, flow("solo", undefined, undefined, [["r1"]])];
  it("compares with the variant of that label", () => {
    const r = compareWithLabel(flows, a, "B")!;
    expect(r.other.key).toBe("b");
    expect(r.onlyA).toEqual([1]);
    expect(compareWithLabel(flows, b, "A")!.onlyB).toEqual([1]);
  });
  it("is null for an unknown label, itself, or a flow with no group", () => {
    expect(compareWithLabel(flows, a, "Z")).toBeNull();
    expect(compareWithLabel(flows, a, "A")).toBeNull();
    expect(compareWithLabel(flows, flows[2]!, "A")).toBeNull();
  });
});
