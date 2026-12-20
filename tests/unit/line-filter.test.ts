/** The line filter and the condition words on a line (Wave 4): which lines each choice keeps, the flags offered, the chip text, and the label size with a chip row. */
import { describe, expect, it } from "vitest";
import { conditionChipText, lineFilterFlags, lineFilterKeeps, type LineFilter } from "../../src/shared/conditions.js";
import type { EdgeConditions } from "../../src/shared/types.js";
import { estimateLabelSize } from "../../ui/src/canvas/labelSize.js";

const none: EdgeConditions = { chips: [], flags: [], plain: true };
const one: EdgeConditions = { chips: ["beta = on"], flags: ["beta"], plain: false };
const mixed: EdgeConditions = { chips: ["beta = on"], flags: ["beta"], plain: true };
const two: EdgeConditions = { chips: ["beta = on", "gamma"], flags: ["beta", "gamma"], plain: false };
const textOnly: EdgeConditions = { chips: ["always on"], flags: [], plain: false };

describe("lineFilterKeeps", () => {
  it("all keeps everything, even a line with no data", () => {
    for (const c of [none, one, mixed, two, undefined]) expect(lineFilterKeeps("all", c)).toBe(true);
  });
  it("plain keeps lines with some relationship without a condition", () => {
    expect([none, one, mixed, two, textOnly, undefined].map((c) => lineFilterKeeps("plain", c))).toEqual([true, false, true, false, false, true]);
  });
  it("with keeps lines with any chip, a derived line with a plain one too", () => {
    expect([none, one, mixed, two, textOnly, undefined].map((c) => lineFilterKeeps("with", c))).toEqual([false, true, true, true, true, false]);
  });
  it("flag keeps lines that name the flag", () => {
    const f = (x: string) => [none, one, mixed, two, textOnly, undefined].map((c) => lineFilterKeeps(x as LineFilter, c));
    expect(f("flag:beta")).toEqual([false, true, true, true, false, false]);
    expect(f("flag:gamma")).toEqual([false, false, false, true, false, false]);
    expect(f("flag:Beta")).toEqual([false, false, false, false, false, false]);
  });
});

describe("lineFilterFlags", () => {
  it("lists each flag once, sorted", () => {
    expect(lineFilterFlags([{ conditions: two }, { conditions: one }, {}, { conditions: textOnly }, { conditions: { chips: ["z"], flags: ["alpha"], plain: false } }])).toEqual([
      "alpha",
      "beta",
      "gamma",
    ]);
    expect(lineFilterFlags([])).toEqual([]);
  });
});

describe("conditionChipText", () => {
  it("is empty for none, the chip for one, a count for several", () => {
    expect(conditionChipText(undefined)).toBe("");
    expect(conditionChipText(none)).toBe("");
    expect(conditionChipText(one)).toBe("beta = on");
    expect(conditionChipText(two)).toBe("2 conditions");
    expect(conditionChipText({ chips: ["a", "b", "c"], flags: [], plain: false })).toBe("3 conditions");
  });
});

describe("estimateLabelSize with a chip", () => {
  const base = { text: "calls", technologies: [], badges: [] };
  it("a chip row adds 2 + 15 px of height", () => {
    const a = estimateLabelSize(base);
    const b = estimateLabelSize({ ...base, chip: "beta = on" });
    expect(b.h - a.h).toBeGreaterThanOrEqual(17);
    expect(b.h - a.h).toBeLessThanOrEqual(18);
  });
  it("the same with technology and badges present", () => {
    const c = { ...base, technologies: ["HTTPS"], badges: ["x"] };
    const d = estimateLabelSize(c).h;
    expect(estimateLabelSize({ ...c, chip: "beta" }).h - d).toBeGreaterThanOrEqual(17);
  });
  it("a long chip stays within the label width, and an empty chip adds nothing", () => {
    const r = estimateLabelSize({ ...base, chip: "x".repeat(28) });
    expect(r.w).toBeLessThanOrEqual(180);
    expect(estimateLabelSize({ ...base, chip: "" })).toEqual(estimateLabelSize(base));
  });
  it("a chip wider than the text widens the label", () => {
    expect(estimateLabelSize({ ...base, chip: "flag = value" }).w).toBeGreaterThan(estimateLabelSize(base).w);
  });
});
