/** The pure rules of the Metrics page, the Coupling section and the overlays (Wave 7): bands, what a box says, sorting, search, and the old figure beside a new one. */

import { describe, expect, it } from "vitest";
import { metricsResponse } from "../../src/core/metrics.js";
import { toWorkspace } from "../../src/core/workspace.js";
import { METRIC_FIGURES } from "../../src/shared/metricFigures.js";
import type { MetricRow } from "../../src/shared/types.js";
import { COLOURS } from "../../ui/src/colours.js";
import { filterKnown, type Filter } from "../../ui/src/colourOverlays.js";
import {
  bandOf,
  chipText,
  cycleText,
  languagesText,
  metricBands,
  metricMarks,
  nextSort,
  notReadText,
  searchRows,
  sizeText,
  sortRows,
  wasText,
  type Sort,
  type TableRow,
} from "../../ui/src/common/metricsText.js";

const row = (id: string, ca: number, ce: number, more: Partial<MetricRow> = {}): MetricRow => ({ id, ca, ce, instability: ca + ce ? ce / (ca + ce) : null, lines: ca + ce, cycle: null, ...more });
const mark = (r: MetricRow) => ({ row: r, level: "system" as const, cycle: 0, where: "counted on the system landscape" });

describe("the overlay", () => {
  it("does not go by a filter whose figures or findings are not there yet", () => {
    const by = (spec: string): Filter => ({ spec, key: "yes", label: "x", mode: "focus" });
    expect([filterKnown(by("@metric:cycle")), filterKnown(by("@metric:cycle"), null, new Map())]).toEqual([false, true]);
    expect([filterKnown(by("@findings")), filterKnown(by("@findings"), new Map())]).toEqual([false, true]);
    expect(filterKnown(by("Risk"))).toBe(true);
  });

  it("puts every count in one band, with the edges where the legend says", () => {
    const bands = [0, 1, 2, 3, 5, 6, 9, 10, 400].map((n) => bandOf("ca", row("a", n, 0))!.label);
    expect(bands).toEqual(["0", "1 to 2", "1 to 2", "3 to 5", "3 to 5", "6 to 9", "6 to 9", "10 or more", "10 or more"]);
    expect(bandOf("ce", row("a", 0, 7))!.label).toBe("6 to 9");
  });

  it("puts an instability at the lower edge of a band in that band, and 1 in the last", () => {
    const at = (i: number) => bandOf("instability", row("a", 1, 1, { instability: i }))!.label;
    expect([0, 0.19, 0.2, 0.4, 0.6, 0.8, 1].map(at)).toEqual(["0 to under 0.2", "0 to under 0.2", "0.2 to under 0.4", "0.4 to under 0.6", "0.6 to under 0.8", "0.8 to 1", "0.8 to 1"]);
    expect(bandOf("instability", row("a", 0, 0))).toBeNull();
  });

  it("has a colour of its own for each band, all of one hue", () => {
    for (const [f, c] of METRIC_FIGURES.flatMap((f) => [[f, COLOURS.dark] as const, [f, COLOURS.light] as const])) {
      const colours = metricBands(f).map((b) => c.metric[b.step]);
      expect(new Set(colours).size, f).toBe(colours.length);
      for (const hex of colours) {
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
        expect(b > g && g > r, `${f} ${hex} is a blue`).toBe(true);
      }
    }
  });

  it("says the value in words on the box, so that the colour never carries it alone", () => {
    const m = mark(row("a", 5, 2, { cycle: "landscape:a" }));
    expect(METRIC_FIGURES.map((f) => chipText(f, m))).toEqual(["Ca 5", "Ce 2", "I 0.29", "In a cycle"]);
    expect(METRIC_FIGURES.map((f) => chipText(f, mark(row("b", 0, 0))))).toEqual(["Ca 0", "Ce 0", "No lines", "In no cycle"]);
    // A person has no figures.
    expect(chipText("ca", undefined)).toBe("Not measured");
  });

  it("says for each element on which diagram it is counted, and marks no person", () => {
    const ws = toWorkspace({
      name: "Shop",
      views: {},
      model: {
        people: [{ id: "ana", name: "Ana", relationships: [{ id: "r", sourceId: "ana", destinationId: "web", description: "uses" }] }],
        softwareSystems: [{ id: "shop", name: "Shop", containers: [{ id: "web", name: "Web", components: [{ id: "form", name: "Form" }] }] }],
      },
    });
    const marks = metricMarks(metricsResponse({ workspace: ws }), [
      { id: "shop", name: "Shop", parentId: null },
      { id: "web", name: "Web", parentId: "shop" },
      { id: "form", name: "Form", parentId: "web" },
    ]);
    expect([...marks].map(([id, m]) => [id, m.where])).toEqual([
      ["shop", "counted on the system landscape"],
      ["web", "counted on the container diagram of Shop"],
      ["form", "counted on the component diagram of Web"],
    ]);
  });
});

describe("the table", () => {
  const table: TableRow[] = [
    { row: row("b", 1, 1), name: "Beta", parent: "Shop", cycle: 0 },
    { row: row("a", 1, 1), name: "Alpha", parent: "Bank", cycle: 2 },
    { row: row("n", 0, 0), name: "None", parent: null, cycle: 0 },
    { row: row("z", 9, 0), name: "Zeta", parent: "Shop", cycle: 0 },
  ];
  const names = (sort: Sort) => sortRows(table, sort).map((r) => r.name);

  it("starts with the most Ca and Ce together, then goes by name", () => {
    expect(names(null)).toEqual(["Zeta", "Alpha", "Beta", "None"]);
  });

  it("sorts both ways, with an element that has no instability last each time", () => {
    expect(names({ column: "instability", descending: true })).toEqual(["Alpha", "Beta", "Zeta", "None"]);
    expect(names({ column: "instability", descending: false })).toEqual(["Zeta", "Alpha", "Beta", "None"]);
    expect(names({ column: "name", descending: true })).toEqual(["Zeta", "None", "Beta", "Alpha"]);
  });

  it("turns with each press of a header: first way, other way, back to the start", () => {
    const one = nextSort(null, "ca");
    const two = nextSort(one, "ca");
    expect([one, two, nextSort(two, "ca")]).toEqual([{ column: "ca", descending: true }, { column: "ca", descending: false }, null]);
    expect(nextSort(one, "name")).toEqual({ column: "name", descending: false });
  });

  it("finds a row by its name or its parent's, whatever the case", () => {
    expect(searchRows(table, " SHOP ").map((r) => r.name)).toEqual(["Beta", "Zeta"]);
    expect(searchRows(table, "alp").map((r) => r.name)).toEqual(["Alpha"]);
    expect(searchRows(table, "").length).toBe(4);
  });
});

describe("the old figure beside a new one", () => {
  const was = { ca: 4, ce: 1, instability: 0.2, cycle: 2 };
  it("shows only what is another one", () => {
    const now = row("a", 5, 1);
    expect(wasText("ca", now, 0, was)).toBe(", was 4");
    expect(wasText("ce", now, 0, was)).toBe("");
    expect(wasText("instability", now, 0, was)).toBe(", was 0.20");
    expect(wasText("cycle", now, 0, was)).toBe(", was cycle of 2");
    expect(wasText("cycle", now, 3, { ...was, cycle: 0 })).toBe(", was in none");
  });

  it("says nothing with nothing to compare, and nothing for a new element", () => {
    for (const f of METRIC_FIGURES) {
      expect(wasText(f, row("a", 1, 1), 0, undefined)).toBe("");
      expect(wasText(f, row("a", 1, 1), 0, null)).toBe("");
    }
  });

  it("tells another cycle of the same size from the same one", () => {
    expect(wasText("cycle", row("a", 1, 1), 2, was)).toBe("");
    expect(wasText("cycle", row("a", 1, 1), 2, { ...was, otherCycle: true })).toBe(", was in another one");
  });
});

describe("words and sizes", () => {
  it("names a line to itself, a cycle and sizes", () => {
    expect([0, 1, 4].map(cycleText)).toEqual(["", "Line to itself", "Cycle of 4"]);
    expect([900, 2163, 204_800, 5_242_880].map(sizeText)).toEqual(["900 B", "2.1 KB", "200 KB", "5.0 MB"]);
    expect(
      languagesText([
        { language: "TypeScript", files: 40 },
        { language: "Python", files: 3 },
      ]),
    ).toBe("TypeScript 40, Python 3");
    expect(notReadText({ Swift: 12 })).toBe("Swift 12");
  });
});
