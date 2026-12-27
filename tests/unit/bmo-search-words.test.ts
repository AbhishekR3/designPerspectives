/** What is said of the search for code (Wave 14b): the lines and words of an excerpt, the sentence of the preview, one and several, what a search that was cut says; and cites of the pieces a search found, across pieces that touch or overlap and across a gap. */

import { describe, expect, it } from "vitest";
import { checkCite, type CiteFile, type CiteIndex } from "../../src/assistant/citations.js";
import { cutText } from "../../src/assistant/retrieval/inFiles.js";
import { foundBy, lineRange, NOT_SEARCHED, searchText } from "../../src/shared/foundWords.js";
import type { BmoCite } from "../../src/shared/types.js";
import { ask, envOf, excerptsOf, fn, LONG, place, searched, TAIL_AT } from "./bmoSearchFixture.js";

describe("the words of the page and the command", () => {
  it("the lines of an excerpt: none for one sent from its first line", () => {
    expect(lineRange({ first: 120, lines: 39 })).toBe("120-158");
    expect(lineRange({ first: 7, lines: 1 })).toBe("7-7");
    expect(lineRange({ lines: 39 })).toBeNull();
  });

  it("what an excerpt was found by: nothing for any other", () => {
    expect(foundBy({ found: { rank: 1, words: ["retry", "payment"] } })).toBe("found by search: retry, payment");
    expect(foundBy({ found: { rank: 2, words: ["retry"] } })).toBe("found by search: retry");
    expect(foundBy({})).toBeNull();
  });

  it("the sentence on a search: one part, several, none, with a note, and one that did not run", () => {
    const on = "dp searched the code for the words of the request and";
    expect(searchText({ pieces: 1, words: ["a"] })).toBe(`${on} added 1 part of a file.`);
    expect(searchText({ pieces: 2, words: ["a"] })).toBe(`${on} added 2 parts of files.`);
    expect(searchText({ pieces: 0, words: [] })).toBe(`${on} found nothing that fits.`);
    expect(searchText({ pieces: 1, words: ["a"], note: "Searched 1 of 2 files." })).toBe(`${on} added 1 part of a file. Searched 1 of 2 files.`);
    const off = `${NOT_SEARCHED} the request has no word to search for.`;
    expect(searchText({ pieces: 0, words: [], note: off })).toBe(off);
  });
});

describe("a search that was cut says where it stopped", () => {
  const at = (cut: "time" | "files" | "bytes" | "words" | "list", more: object = {}) => ({ searched: 1_200, total: 34_567, counted: true, cuts: new Set([cut]), ...more });

  it("nothing for one that went through everything", () => {
    expect(cutText({ searched: 3, total: 3, counted: true, cuts: new Set() }, 2_000)).toBeNull();
  });

  it.each([
    ["time", "Searched 1,200 of 34,567 files in 2 seconds. Search again to go on from there."],
    ["files", "Searched 1,200 of 34,567 files: a search reads at most 10,000 files, code first."],
    ["bytes", "Searched 1,200 of 34,567 files: a search reads at most 64 MB of text, code first."],
    ["words", "Searched 1,200 of 34,567 files: a search keeps the words of at most 128 MB in memory, code first."],
    ["list", "Searched 1,200 of 34,567 files: the code folder holds more than 50,000 files, and only the first are listed."],
  ] as const)("%s", (cut, text) => {
    expect(cutText(at(cut), 2_000)).toBe(text);
  });

  it("the time comes before the other reasons, and a total that nobody counted is at least that", () => {
    expect(cutText(at("time", { cuts: new Set(["list", "files", "time"]), counted: false }), 1_500)).toBe("Searched 1,200 of at least 34,567 files in 1.5 seconds. Search again to go on from there.");
  });
});

describe("cites of what a search found", () => {
  const cite = (idx: Pick<CiteIndex, "files">, lines: string | undefined, more: Partial<BmoCite> = {}) =>
    checkCite({ kind: "file", ref: LONG, ...(lines === undefined ? {} : { lines }), ...more }, idx as CiteIndex, { template: "ask@6" });

  it("a line of a found piece can be cited, with a quote; a quote that stands outside the cited lines cannot", async () => {
    const { plan } = await searched(envOf(place()), ask());
    const idx = plan.pack!.index;
    expect(cite(idx, `${TAIL_AT}-${TAIL_AT + 1}`)).toMatchObject({ ok: true, target: { to: "file", path: LONG, from: TAIL_AT, to_: TAIL_AT + 1 } });
    expect(cite(idx, String(TAIL_AT + 1), { quote: "The wombat has no quokka." }).ok).toBe(true);
    expect(cite(idx, String(TAIL_AT + 3), { quote: "The wombat has no quokka." }).ok).toBe(false);
    expect(cite(idx, "1")).toMatchObject({ ok: false, problem: "line 1 was not sent" });
    expect(cite(idx, `${TAIL_AT}-${TAIL_AT + 40}`)).toMatchObject({ ok: false, problem: `lines ${TAIL_AT}-${TAIL_AT + 40} were not sent` });
  });

  it("a range over two pieces of one file that touch holds, one over a gap does not: as they stand in a real prompt", async () => {
    // Three functions in a row about it, and one far below.
    const text = `${fn("one", "wombat quokka")}${fn("two", "wombat quokka")}${"\n".repeat(3)}${Array.from({ length: 6 }, (_, i) => fn(`gap${i}`, "nothing")).join("")}${fn("far", "wombat quokka")}`;
    const { plan, pv } = await searched(envOf(place({ "src/zoo.ts": text })), ask());
    const parts = excerptsOf(pv.user).filter((e) => e.path === "src/zoo.ts");
    const spans = parts.map((e) => [e.lines[0]!.n, e.lines.at(-1)!.n] as const);
    const touch = spans.findIndex(([, to], i) => spans[i + 1]?.[0] === to + 1);
    const gap = spans.findIndex(([, to], i) => spans[i + 1] !== undefined && spans[i + 1]![0] > to + 1);
    expect(
      [touch, gap].every((i) => i >= 0),
      JSON.stringify(spans),
    ).toBe(true);
    const over = (i: number) => `${spans[i]![1]}-${spans[i + 1]![0]}`;
    expect(cite(plan.pack!.index, over(touch), { ref: "src/zoo.ts" })).toMatchObject({ ok: true });
    expect(cite(plan.pack!.index, over(gap), { ref: "src/zoo.ts" })).toMatchObject({ ok: false, problem: `lines ${over(gap)} were not sent` });
  });

  const part = (first: number, ...lines: string[]): CiteFile => ({ path: LONG, first, lines });

  it("in whatever order they stand, over more than two of them, and with a quote that runs from one into the next", () => {
    const idx = { files: [part(5, "five", "six"), part(1, "one", "two"), part(3, "three", "four"), { ...part(7, "seven"), path: "src/b.ts" }] };
    expect(cite(idx, "1-6").ok).toBe(true);
    expect(cite(idx, "2-3", { quote: "two\nthree" }).ok).toBe(true);
    expect(cite(idx, "2-3", { quote: "one" })).toMatchObject({ ok: false });
    // What another file holds fills no gap.
    expect(cite(idx, "5-7")).toMatchObject({ ok: false, problem: "lines 5-7 were not sent" });
  });

  it("over pieces that overlap, one inside another: lines across the end of the longest hold, with their quote, and a gap still fails", () => {
    const lines = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`);
    const run = (from: number, to: number): CiteFile => part(from, ...lines(from, to));
    const idx = { files: [run(1, 300), run(10, 30), run(301, 340), run(320, 360), run(362, 370)] };
    expect(cite(idx, "299-302", { quote: "line 300\nline 301" })).toMatchObject({ ok: true, target: { from: 299, to_: 302 } });
    expect(cite(idx, "25-345").ok).toBe(true);
    expect(cite(idx, "338-350", { quote: "line 340\nline 341" }).ok).toBe(true);
    expect(cite(idx, "299-302", { quote: "line 298" }).ok).toBe(false);
    expect(cite(idx, "360-362")).toMatchObject({ ok: false, problem: "lines 360-362 were not sent" });
    // The lines keep their numbers behind an overlap.
    for (const n of [31, 301, 319, 341, 360]) expect(cite(idx, `${n - 1}-${n}`, { quote: `line ${n}` }).ok, `${n}`).toBe(true);
  });

  it("one line that is missing is a gap, and each side of it still holds", () => {
    const idx = { files: [part(1, "one", "two"), part(4, "four", "five")] };
    expect(cite(idx, "2-4")).toMatchObject({ ok: false, problem: "lines 2-4 were not sent" });
    expect(cite(idx, "3")).toMatchObject({ ok: false, problem: "line 3 was not sent" });
    expect([cite(idx, "1-2").ok, cite(idx, "4-5").ok]).toEqual([true, true]);
  });
});
