/** The Markdown heading reader of BMO's docs block (security review of Wave 4): the same title as the old pattern on every short line over a small alphabet and on random longer lines, in linear time on long runs of spaces. */
import { describe, expect, it } from "vitest";
import { headingTitle } from "../../src/assistant/markdownSections.js";
import { scaleFactor } from "./largeModel.js";

/** The pattern the reader replaces (cubic on a long run of spaces), used here only on short lines. */
const OLD = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const old = (line: string): string | null => OLD.exec(line)?.[1] ?? null;

const ALPHABET = [" ", "#", "a", "\t", "\r", "\u00a0"];

describe("headingTitle", () => {
  it("reads the usual headings", () => {
    expect(headingTitle("# Title")).toBe("Title");
    expect(headingTitle("### Title ###")).toBe("Title");
    expect(headingTitle("   ## Two words  ")).toBe("Two words");
    expect(headingTitle("####### seven")).toBeNull();
    expect(headingTitle("    # four spaces")).toBeNull();
    expect(headingTitle("#no space")).toBeNull();
    expect(headingTitle("plain text")).toBeNull();
  });

  it("gives what the old pattern captured on every line of up to 7 characters over a small alphabet", () => {
    let checked = 0;
    const walk = (prefix: string, left: number): void => {
      expect(headingTitle(prefix), JSON.stringify(prefix)).toBe(old(prefix));
      checked++;
      if (left > 0) for (const ch of ALPHABET) walk(prefix + ch, left - 1);
    };
    walk("", 7);
    expect(checked).toBe((6 ** 8 - 1) / 5);
  });

  it("gives what the old pattern captured on random longer lines", () => {
    let seed = 7;
    const next = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const weighted = [" ", " ", " ", "#", "#", "a", "b", "\t", "\r", "\u00a0", "\u2028"];
    for (let k = 0; k < 20000; k++) {
      let line = next() < 0.8 ? "#".repeat(1 + Math.floor(next() * 3)) + " " : "";
      const len = Math.floor(next() * 30);
      for (let j = 0; j < len; j++) line += weighted[Math.floor(next() * weighted.length)];
      expect(headingTitle(line), JSON.stringify(line)).toBe(old(line));
    }
  });

  it("reads a heading with long runs of spaces in linear time", () => {
    const lines = [`# x${" ".repeat(50000)}y`, `#${" ".repeat(50000)}#`, `## a${" ".repeat(50000)}#${" ".repeat(50000)}`, `#${"\t ".repeat(30000)}`];
    const start = performance.now();
    for (const line of lines) headingTitle(line);
    expect(performance.now() - start).toBeLessThan(100 * scaleFactor);
    expect(headingTitle(lines[0]!)?.trim()).toMatch(/^x {50000}y$/);
  });
});
