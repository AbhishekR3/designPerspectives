/** The step list of a flow as it is edited: moving, adding and removing, which step is shown afterwards, and the keys that stay with a step. */
import { describe, expect, it } from "vitest";
import {
  addedWords,
  carryRows,
  gapAt,
  inserted,
  moved,
  movedWords,
  placeAfterDrop,
  placeByShown,
  placeName,
  removed,
  shownAfterInsert,
  shownAfterMove,
  shownAfterRemove,
} from "../../ui/src/panels/flowStepsEdit.js";
import type { FlowStep } from "../../src/shared/types.js";

const step = (relationshipId: string, description = ""): FlowStep => ({ relationshipId, description, response: false }) as FlowStep;
const list = ["a", "b", "c", "d"];

describe("changes to the list", () => {
  it("moves, inserts and removes without touching the list given", () => {
    expect(moved(list, 2, 0)).toEqual(["c", "a", "b", "d"]);
    expect(moved(list, 0, 3)).toEqual(["b", "c", "d", "a"]);
    expect(inserted(list, 0, "x")).toEqual(["x", "a", "b", "c", "d"]);
    expect(inserted(list, 4, "x")).toEqual(["a", "b", "c", "d", "x"]);
    expect(removed(list, 1)).toEqual(["a", "c", "d"]);
    expect(list).toEqual(["a", "b", "c", "d"]);
  });

  it("gives the place of a dropped step, with the gaps next to it leaving it where it is", () => {
    expect([0, 1, 2, 3, 4].map((gap) => placeAfterDrop(1, gap))).toEqual([0, 1, 1, 2, 3]);
    expect([5, 15, 25, 35].map((y) => gapAt([10, 20, 30], y))).toEqual([0, 1, 2, 3]);
  });
});

describe("the step shown", () => {
  it("stays the same step through every move", () => {
    for (let from = 0; from < 4; from++) {
      for (let to = 0; to < 4; to++) {
        for (let shown = 0; shown < 4; shown++) {
          expect(moved(list, from, to)[shownAfterMove(shown, from, to, 4)!]).toBe(list[shown]);
        }
      }
    }
  });

  it("stays the same step when one is added or another removed", () => {
    for (let at = 0; at <= 4; at++) expect(inserted(list, at, "x")[shownAfterInsert(2, at, 4)!]).toBe("c");
    for (const at of [0, 1, 3]) expect(removed(list, at)[shownAfterRemove(2, at, 4)!]).toBe("c");
  });

  it("goes to the step in the place of a removed one, and to the one before when it was last", () => {
    expect(shownAfterRemove(1, 1, 4)).toBe(1);
    expect(shownAfterRemove(3, 3, 4)).toBe(2);
    expect(shownAfterRemove(0, 0, 1)).toBeNull();
  });

  it("keeps the introduction and the conclusion", () => {
    expect(shownAfterMove(null, 0, 1, 4)).toBeNull();
    expect(shownAfterMove(4, 0, 1, 4)).toBe(4);
    expect(shownAfterInsert(null, 0, 4)).toBeNull();
    expect(shownAfterInsert(4, 4, 4)).toBe(5);
    expect(shownAfterRemove(4, 0, 4)).toBe(3);
  });
});

describe("words", () => {
  it("names a place and says where a step went", () => {
    expect(placeName(0, 3, "")).toBe("Before step 1");
    expect(placeName(2, 3, "Shop → Bank: Pays")).toBe("After step 2: Shop → Bank: Pays");
    expect(placeName(3, 3, "Bank → Shop: Confirms")).toBe("At the end, after step 3: Bank → Shop: Confirms");
    expect(movedWords(1, 6)).toBe("Step moved to place 2 of 6");
    expect(addedWords(2, 7)).toBe("Step added at place 3 of 7");
  });

  it("puts a new step after the one that is shown, else at the end", () => {
    expect([placeByShown(0, 3), placeByShown(2, 3)]).toEqual([1, 3]);
    // The introduction, the conclusion, and a flow with no steps.
    expect([placeByShown(null, 3), placeByShown(3, 3), placeByShown(null, 0)]).toEqual([3, 3, 0]);
  });
});

describe("keys of a list from the server", () => {
  let n = 0;
  const newKey = () => `k${++n}`;

  it("follow the content when steps move, and the relationship when a text changed", () => {
    const first = carryRows([], [step("r1"), step("r2"), step("r1", "again")], newKey);
    const [a, b, c] = first.map((r) => r.key);
    expect(carryRows(first, [step("r1", "again"), step("r1"), step("r2")], newKey).map((r) => r.key)).toEqual([c, a, b]);
    expect(carryRows(first, [step("r1"), step("r2", "new text"), step("r1", "again")], newKey).map((r) => r.key)).toEqual([a, b, c]);
  });

  it("keep two equal steps in place and give a new step a new key", () => {
    const first = carryRows([], [step("r1"), step("r1")], newKey);
    const next = carryRows(first, [step("r1"), step("r1"), step("r9")], newKey);
    expect(next.slice(0, 2).map((r) => r.key)).toEqual(first.map((r) => r.key));
    expect(first.map((r) => r.key)).not.toContain(next[2]!.key);
  });
});
