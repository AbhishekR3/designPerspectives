/** Selection focus on a diagram: which boxes and lines stand out while one box is selected, and the direction of each line. */
import { describe, expect, test } from "vitest";
import { selectionFocus } from "../../ui/src/canvas/selectionFocus.js";

const lines = [
  { id: "in", source: "a", target: "s" },
  { id: "out", source: "s", target: "b" },
  { id: "between", source: "a", target: "b" },
  { id: "far", source: "c", target: "d" },
];
const boxes = new Set(["s", "a", "b", "c", "d", "alone"]);
const one = (id: string) => ({ type: "node", id });

describe("selectionFocus", () => {
  test("the box and its neighbours stay, each of its lines has a direction, and every other line is faded", () => {
    const f = selectionFocus(lines, boxes, one("s"))!;
    expect([...f.near].sort()).toEqual(["a", "b", "s"]);
    expect(Object.fromEntries(f.lines)).toEqual({ in: "in", out: "out", between: "faded", far: "faded" });
  });
  test("a line with its arrowhead at the start points the other way, and a line to itself is both", () => {
    const f = selectionFocus(
      [
        { id: "back", source: "s", target: "a", backwards: true },
        { id: "self", source: "s", target: "s" },
      ],
      boxes,
      one("s"),
    )!;
    expect(Object.fromEntries(f.lines)).toEqual({ back: "in", self: "both" });
  });
  test("there is no focus without exactly one drawn box that has a drawn line", () => {
    for (const selection of [null, { type: "nodes" }, { type: "edge", id: "in" }, one("alone"), one("gone")]) expect(selectionFocus(lines, boxes, selection)).toBeNull();
    expect(selectionFocus([], boxes, one("s"))).toBeNull();
  });
});
