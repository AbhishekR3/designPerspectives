/** How a table is sorted by the headers of its columns (Wave 38b): the three presses for text and for numbers, what has no value last both ways, ties, and that the pages Metrics and Characteristics sort by it as they did. */

import { beforeAll, describe, expect, it } from "vitest";
import type { MetricRow } from "../../src/shared/types.js";
import { nextSort as nextInMetrics, sortRows as sortMetrics, type TableRow } from "../../ui/src/common/metricsText.js";
import { nextSort, sortedBy, sortSaid, type Sort } from "../../ui/src/common/tableSort.js";

type Column = "name" | "lines";
const isText = (c: Column): boolean => c === "name";
const press = (sort: Sort<Column>, column: Column): Sort<Column> => nextSort(sort, column, isText);

describe("a header pressed", () => {
  it("sorts text from A, then from Z, then as the table opened", () => {
    const first = press(null, "name");
    const second = press(first, "name");
    expect([first, second, press(second, "name")]).toEqual([{ column: "name", descending: false }, { column: "name", descending: true }, null]);
  });

  it("sorts numbers from the highest, then from the lowest, then as the table opened", () => {
    const first = press(null, "lines");
    const second = press(first, "lines");
    expect([first, second, press(second, "lines")]).toEqual([{ column: "lines", descending: true }, { column: "lines", descending: false }, null]);
  });

  it("another header starts with its own first direction, whatever the last one stood at", () => {
    for (const descending of [true, false]) {
      expect(press({ column: "name", descending }, "lines")).toEqual({ column: "lines", descending: true });
      expect(press({ column: "lines", descending }, "name")).toEqual({ column: "name", descending: false });
    }
  });
});

describe("in words", () => {
  it("says the column, and which end comes first in the word that fits a text or a number", () => {
    const said = (isText: boolean) => [false, true].map((descending) => sortSaid({ label: "Owner", descending, isText }));
    expect(said(true)).toEqual(["sorted by Owner, A first", "sorted by Owner, Z first"]);
    expect(said(false)).toEqual(["sorted by Owner, lowest first", "sorted by Owner, highest first"]);
    expect(sortSaid(null)).toBe("not sorted");
  });
});

describe("the rows", () => {
  const rows = [
    { id: 1, name: "beta", lines: 2 },
    { id: 2, name: null, lines: 0 },
    { id: 3, name: "Alpha", lines: undefined },
    { id: 4, name: "beta", lines: 10 },
    { id: 5, name: undefined, lines: 2 },
    { id: 6, name: "Émile", lines: null },
  ];
  type Row = (typeof rows)[number];
  const ids = (list: readonly Row[]): number[] => list.map((r) => r.id);
  const name = (r: Row) => r.name;
  const lines = (r: Row) => r.lines;

  it("text goes by the alphabet, in capitals or not and with its accents, and what has none is last both ways", () => {
    expect(ids(sortedBy(rows, false, name))).toEqual([3, 1, 4, 6, 2, 5]);
    expect(ids(sortedBy(rows, true, name))).toEqual([6, 1, 4, 3, 2, 5]);
  });

  it("numbers go by size, 0 is a number, and what has none is last both ways", () => {
    expect(ids(sortedBy(rows, true, lines))).toEqual([4, 1, 5, 2, 3, 6]);
    expect(ids(sortedBy(rows, false, lines))).toEqual([2, 1, 5, 4, 3, 6]);
  });

  it("rows that are the same keep the order they came in, both ways, or have the one of `tie`", () => {
    const same = (r: Row) => (r.lines === undefined ? null : "x");
    expect([ids(sortedBy(rows, false, same)), ids(sortedBy(rows, true, same))]).toEqual([
      [1, 2, 4, 5, 6, 3],
      [1, 2, 4, 5, 6, 3],
    ]);
    const tie = (a: Row, b: Row): number => b.id - a.id;
    expect([ids(sortedBy(rows, false, lines, tie)), ids(sortedBy(rows, true, lines, tie))]).toEqual([
      [2, 5, 1, 4, 6, 3],
      [4, 5, 1, 2, 6, 3],
    ]);
  });

  it("leaves the list that it was given as it is", () => {
    const before = ids(rows);
    sortedBy(rows, true, name);
    expect(ids(rows)).toEqual(before);
  });
});

describe("Metrics", () => {
  const row = (id: string, name: string, ca: number, ce: number, instability: number | null, cycle = 0): TableRow => ({
    name,
    parent: "",
    cycle,
    row: { id, ca, ce, instability, lines: ca + ce } as MetricRow,
  });
  const rows = [row("b", "Beta", 1, 1, 0.5), row("a2", "Alpha", 3, 0, 0), row("a1", "Alpha", 0, 3, 1, 2), row("z", "Zeta", 0, 0, null, 2), row("c", "Gamma", 0, 0, null)];
  const ids = (sort: Parameters<typeof sortMetrics>[1]): string =>
    sortMetrics(rows, sort)
      .map((r) => r.row.id)
      .join(" ");

  it("opens with the most coupled first; ties go by name and then by ID", () => {
    expect(ids(null)).toBe("a1 a2 b c z");
  });

  it("sorted by name, two of one name turn round with the rest", () => {
    expect([ids({ column: "name", descending: false }), ids({ column: "name", descending: true })]).toEqual(["a1 a2 b c z", "z c b a2 a1"]);
  });

  it("sorted by a number, ties go by name both ways, and what has none is last by name", () => {
    expect([ids({ column: "instability", descending: true }), ids({ column: "instability", descending: false })]).toEqual(["a1 b a2 c z", "a2 b a1 c z"]);
    expect([ids({ column: "cycle", descending: true }), ids({ column: "cycle", descending: false })]).toEqual(["a1 z a2 b c", "a2 b c a1 z"]);
    expect([ids({ column: "ca", descending: true }), ids({ column: "ca", descending: false })]).toEqual(["a2 b a1 c z", "a1 c z b a2"]);
  });

  it("the name starts from A and every figure from the highest", () => {
    expect(nextInMetrics(null, "name")).toEqual({ column: "name", descending: false });
    for (const column of ["ca", "ce", "instability", "lines", "cycle"] as const) expect(nextInMetrics(null, column), column).toEqual({ column, descending: true });
  });
});

describe("Characteristics", () => {
  type Column = "part" | "name" | "target" | "rating";
  type CharacteristicSort = { column: Column; descending: boolean } | null;
  type PageRow = { key: string; part: { name: string }; name: string; target?: number; rating?: number };
  let nextInCharacteristics: (sort: CharacteristicSort, column: Column) => CharacteristicSort;
  let sortCharacteristics: (rows: readonly PageRow[], sort: CharacteristicSort) => PageRow[];
  beforeAll(async () => {
    // It is checked with the interface's own settings, which are not those of the tests: so it is loaded by a name that `tsc` does not follow.
    const file = "../../ui/src/common/characteristicsText.js";
    ({ nextSort: nextInCharacteristics, sortRows: sortCharacteristics } = await import(file));
  });
  const row = (key: string, part: string, name: string, target?: number, rating?: number): PageRow => ({ key, part: { name: part }, name, target, rating });
  const rows = [row("1", "Web", "Security", 4, 2), row("2", "API", "Scalability", undefined, 5), row("3", "Web", "Cost", 2.25), row("4", "API", "Cost", 4, 1)];
  const keys = (sort: CharacteristicSort): string =>
    sortCharacteristics(rows, sort)
      .map((r) => r.key)
      .join("");

  it("ties keep the order they had, both ways, and a row without the stars is last both ways", () => {
    expect([keys(null), keys({ column: "part", descending: false }), keys({ column: "part", descending: true })]).toEqual(["1234", "2413", "1324"]);
    expect([keys({ column: "name", descending: false }), keys({ column: "name", descending: true })]).toEqual(["3421", "1234"]);
    expect([keys({ column: "target", descending: true }), keys({ column: "target", descending: false })]).toEqual(["1432", "3142"]);
    expect([keys({ column: "rating", descending: true }), keys({ column: "rating", descending: false })]).toEqual(["2143", "4123"]);
  });

  it("the part and the characteristic start from A, the stars from the highest", () => {
    for (const column of ["part", "name"] as const) expect(nextInCharacteristics(null, column), column).toEqual({ column, descending: false });
    for (const column of ["target", "rating"] as const) expect(nextInCharacteristics(null, column), column).toEqual({ column, descending: true });
  });
});
