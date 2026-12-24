/** The words of the metric figures (Wave 7): every figure has its texts, the worked example reads right for real rows, and the small helpers. */

import { describe, expect, it } from "vitest";
import { coverageNote, COUNTED_ON, FIGURES, instabilityText, isMetricFigure, METRIC_FIGURES, METRIC_OVERLAY, NOT_COMPUTED, OTHER_COUNTS, workedExample } from "../../src/shared/metricFigures.js";
import { METRIC_LEVELS } from "../../src/shared/types.js";

const nameOf = (id: string) => id.toUpperCase();
const at = (o: Partial<Parameters<typeof workedExample>[1]>) => ({ example: null, row: null, cycle: null, ...o });

describe("the figures", () => {
  it("each have every text, a class and who gives them", () => {
    expect(Object.keys(FIGURES)).toEqual([...METRIC_FIGURES]);
    for (const f of METRIC_FIGURES) {
      const x = FIGURES[f];
      expect(x.id).toBe(f);
      for (const k of ["short", "name", "term", "formula", "counts", "meaning"] as const) expect(x[k].trim(), `${f}.${k}`).not.toBe("");
      expect(x.class).toBe("computed");
      expect(x.by).toBe("dp");
    }
  });

  it("say where each level is counted, how they differ from other counts, and what is not computed and why", () => {
    for (const l of METRIC_LEVELS) expect(COUNTED_ON[l].trim()).not.toBe("");
    expect(OTHER_COUNTS).toContain("Used by");
    expect(NOT_COMPUTED.map((n) => n.name)).toContain("Cohesion (LCOM)");
    for (const n of NOT_COMPUTED) expect(n.why.trim()).not.toBe("");
  });
});

describe("workedExample", () => {
  const example = { id: "api", dependents: ["web", "ana"], dependsOn: ["db", "mail", "queue"] };
  const row = { ca: 2, ce: 3, instability: 0.6 };

  it("names what was counted for Ca and Ce", () => {
    expect(workedExample("ca", at({ example, row }), nameOf)).toBe("API: WEB, ANA. So Ca = 2.");
    expect(workedExample("ce", at({ example, row }), nameOf)).toBe("API: DB, MAIL, QUEUE. So Ce = 3.");
  });

  it("works the instability out with two decimals", () => {
    expect(workedExample("instability", at({ example, row }), nameOf)).toBe("API: Ca 2, Ce 3, so I = 3 ÷ 5 = 0.60.");
    const third = { ca: 2, ce: 1, instability: 1 / 3 };
    expect(workedExample("instability", at({ example, row: third }), nameOf)).toBe("API: Ca 2, Ce 1, so I = 1 ÷ 3 = 0.33.");
  });

  it("names five and counts the rest", () => {
    const many = { id: "api", dependents: ["a", "b", "c", "d", "e", "f", "g"], dependsOn: [] };
    expect(workedExample("ca", at({ example: many, row: { ca: 7, ce: 0, instability: 0 } }), nameOf)).toBe("API: A, B, C, D, E and 2 more. So Ca = 7.");
  });

  it("tells a cycle, and a line of an element to itself", () => {
    const cycle = { id: "landscape:a", diagram: "landscape", members: ["a", "b"], outside: [] };
    expect(workedExample("cycle", at({ cycle }), nameOf)).toBe("A, B: each gets to the others over the lines.");
    expect(workedExample("cycle", at({ cycle: { ...cycle, members: ["a"] } }), nameOf)).toBe("A has a line to itself.");
  });

  it("is null when the model has nothing to show it on", () => {
    expect(workedExample("cycle", at({ example, row }), nameOf)).toBeNull();
    for (const f of ["ca", "ce", "instability"] as const) {
      expect(workedExample(f, at({ row }), nameOf), f).toBeNull();
      expect(workedExample(f, at({ example }), nameOf), f).toBeNull();
    }
  });
});

describe("the small helpers", () => {
  it("shows an instability with two decimals, and a dash when there is none", () => {
    expect([instabilityText(null), instabilityText(0), instabilityText(1), instabilityText(2 / 3)]).toEqual(["—", "0.00", "1.00", "0.67"]);
  });

  it("says how many lines a figure comes from, in the singular for one", () => {
    expect(coverageNote(0)).toBe("From 0 modelled lines. A dependency that is not drawn is not counted.");
    expect(coverageNote(1)).toBe("From 1 modelled line. A dependency that is not drawn is not counted.");
    expect(coverageNote(2)).toBe("From 2 modelled lines. A dependency that is not drawn is not counted.");
  });

  it("knows the four figures and nothing else", () => {
    expect(METRIC_OVERLAY).toBe("@metric:");
    for (const f of ["ca", "ce", "instability", "cycle"]) expect(isMetricFigure(f)).toBe(true);
    for (const f of ["lcom", "", "Ca", "@metric:ca", "toString"]) expect(isMetricFigure(f), f).toBe(false);
  });
});
