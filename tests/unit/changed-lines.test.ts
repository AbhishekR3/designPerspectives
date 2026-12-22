/** Which lines of a text are not in an older version of it: the comparison backtracking marks changed lines with (COD-04). */
import { describe, expect, it } from "vitest";
import { allLines, changedLines, sameText } from "../../src/core/changedLines.js";

/** The ranges as text, "3-5 9". */
const show = (before: string, after: string): string =>
  changedLines(before, after)
    .map((r) => (r.from === r.to ? `${r.from}` : `${r.from}-${r.to}`))
    .join(" ");

const A = "function a() {\n  one();\n}\n";
const B = "function b() {\n  two();\n}\n";
const C = "function c() {\n  three();\n}\n";

describe("changedLines", () => {
  it("gives the changed and the added lines, and nothing for equal texts", () => {
    expect(show("a\nb\nc\n", "a\nb\nc\n")).toBe("");
    expect(show("a\nb\nc\n", "a\nX\nc\n")).toBe("2");
    expect(show("a\nb\nc\nd\ne\n", "X\nb\nc\nd\nY\nZ\n")).toBe("1 5-6");
    expect(show("a\nc\n", "a\nb\nc\n")).toBe("2");
    expect(show("", "a\nb\n")).toBe("1-2");
  });

  it("marks the line before removed lines, or the first line at the start", () => {
    expect(show("a\nb\nc\n", "a\nc\n")).toBe("1");
    expect(show("a\nb\nc\n", "b\nc\n")).toBe("1");
    expect(show("a\nb\n", "")).toBe("");
  });

  it("leaves out blank lines at the ends of a range, keeps those inside, and drops a range of blank lines", () => {
    expect(show("a\nb\n", "a\n\nx\n\ny\n\nb\n")).toBe("3-5");
    expect(show("a\nb\n", "a\n\n  \n\nb\n")).toBe("");
  });

  it("a new function between two others marks its own lines, not the closing brace of the one before it", () => {
    expect(show(`${A}\n${B}`, `${A}\n${C}\n${B}`)).toBe("5-7");
    // The same when the search meets other changes around it.
    expect(show(`${A}\n${B}`, `${A.replace("one", "uno")}\n${C}\n${B.replace("two", "dos")}`)).toBe("2 5-7 10");
  });

  it("a removed function marks neither neighbour", () => {
    expect(show(`${A}\n${C}\n${B}`, `${A}\n${B}`)).toBe("");
    expect(show(`${A}\n${C}\n${B}`, `${A.replace("one", "uno")}\n${B}`)).toBe("2");
  });

  it("a new function with a comment block like its neighbour's marks its own comment, not the neighbour's first line", () => {
    const doc = (name: string, body: string) => `/**\n * ${name}\n */\n${body}`;
    expect(show(`${doc("A", A)}\n${doc("B", B)}`, `${doc("A", A)}\n${doc("C", C)}\n${doc("B", B)}`)).toBe("8-13");
  });

  it("ignores line endings", () => {
    expect(show("a\nb\nc\n", "a\r\nb\r\nc\r\n")).toBe("");
    expect(show("a\nb\nc\n", "a\r\nX\r\nc\r\n")).toBe("2");
    expect(sameText("a\nb\n", "a\r\nb\r\n")).toBe(true);
    expect(sameText("a\nb\n", "a\nb")).toBe(false);
  });

  it("every line outside the ranges is a line of the older text, in the same order (random edits)", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 300; round++) {
      const before = Array.from({ length: random(30) }, () => "abcde}"[random(6)]!);
      const after = [...before];
      for (let k = random(8); k > 0; k--) {
        const at = random(after.length + 1);
        if (random(2)) after.splice(at, random(4));
        else after.splice(at, 0, ...Array.from({ length: 1 + random(3) }, () => "abcdeX"[random(6)]!));
      }
      const ranges = changedLines(before.join("\n"), after.join("\n"));
      for (let i = 1; i < ranges.length; i++) expect(ranges[i]!.from).toBeGreaterThan(ranges[i - 1]!.to + 1);
      const kept = after.filter((_, i) => !ranges.some((r) => i + 1 >= r.from && i + 1 <= r.to));
      let at = 0;
      for (const line of kept) {
        at = before.indexOf(line, at) + 1;
        expect(at, `${before.join("")} -> ${after.join("")}`).toBeGreaterThan(0);
      }
    }
  });

  it("two texts with little in common count as changed from the first to the last different line, in bounded time", () => {
    const many = (mark: string, n: number) => Array.from({ length: n }, (_, i) => `${mark}${i}`).join("\n");
    const started = Date.now();
    const before = `same\n${many("a", 60_000)}\nend`;
    const after = `same\n${many("b", 60_000)}\nend`;
    expect(changedLines(before, after)).toEqual([{ from: 2, to: 60_001 }]);
    // Many equal lines on every diagonal: the case that costs the search the most.
    const zebra = (n: number, k: number) => Array.from({ length: n }, (_, i) => (i % k ? "x" : "y")).join("\n");
    changedLines(zebra(60_000, 2), zebra(60_000, 3));
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("allLines: the whole text without the blank lines at its ends", () => {
    expect(allLines("\na\n\nb\n\n")).toEqual([{ from: 2, to: 4 }]);
    expect(allLines("\n \n")).toEqual([]);
  });
});
