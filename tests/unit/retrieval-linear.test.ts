/** The word index works in linear time on whatever a repository holds (Wave 14b): cutting a file, splitting its words, `tokenize`, the words of a question and the Markdown sections, on long runs of one character, on one very long name, and on combining marks; and a whole search of a folder with such files. */

import { describe, expect, it } from "vitest";
import { sectionsOf } from "../../src/assistant/markdownSections.js";
import { chunksOf } from "../../src/assistant/retrieval/chunks.js";
import { queryWords } from "../../src/assistant/retrieval/query.js";
import { CodeWords } from "../../src/core/nameWords.js";
import { tokenize } from "../../src/core/wordIndex.js";
import { tmpDir } from "./helpers.js";
import { scaleFactor } from "./largeModel.js";
import { diskSearch, findOnDisk, memoryCode, openGate } from "./retrievalFixture.js";

/** A text of a megabyte takes each function 1 to 200 ms (measured); a quadratic one takes minutes. */
const BUDGET_MS = 700 * scaleFactor;

/** The fastest of up to three runs, in milliseconds. */
function fastest(run: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < 3 && best > BUDGET_MS; i++) {
    const t = performance.now();
    run();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

const WORK: Record<string, (text: string) => unknown> = {
  "chunksOf (code)": (t) => chunksOf("a.ts", t),
  "chunksOf (Python)": (t) => chunksOf("a.py", t),
  "chunksOf (Markdown)": (t) => chunksOf("a.md", t),
  "chunksOf (data)": (t) => chunksOf("a.yaml", t),
  "CodeWords.each": (t) => new CodeWords().each(t, () => {}),
  tokenize,
  queryWords,
  sectionsOf,
};

/** Each given how many characters it has. */
const TEXTS: Record<string, (n: number) => string> = {
  dashes: (n) => "-".repeat(n),
  "dashes between two letters": (n) => `x${"-".repeat(n)}x`,
  "dashes and spaces": (n) => "- ".repeat(n / 2),
  "blank lines": (n) => "\n".repeat(n),
  "blank lines from Windows": (n) => "\r\n".repeat(n / 2),
  "spaces at the end of each line": (n) => `a${" ".repeat(98)}\n`.repeat(n / 100),
  "spaces between two letters": (n) => `a${" ".repeat(n)}b`,
  underscores: (n) => "_".repeat(n),
  "underscores between two letters": (n) => `x${"_".repeat(n)}x`,
  "letters and underscores": (n) => "a_".repeat(n / 2),
  "letters and hyphens": (n) => "a-".repeat(n / 2),
  "one name": (n) => "a".repeat(n),
  "one name in alternating case": (n) => "aB".repeat(n / 2),
  "names in alternating case": (n) => `${"aB".repeat(40)} `.repeat(n / 81),
  "different names": (n) => Array.from({ length: n / 12 }, (_, i) => `name${i}Of `).join(""),
  digits: (n) => "1".repeat(n),
  "digits and letters": (n) => "1a".repeat(n / 2),
  "one combining mark over and over": (n) => `a${"\u0301".repeat(n)}`,
  "combining marks of two kinds": (n) => `a${"\u0301".repeat(n / 2)}${"\u0316".repeat(n / 2)}`,
  "letters that come apart": (n) => "\u1e69".repeat(n), // one letter, two marks
  "signs that come apart into a mark alone": (n) => `\u30ab${"\uff9e\uff9f".repeat(n / 2)}`,
  "# lines": (n) => "# a\n".repeat(n / 4),
  "# runs": (n) => "#".repeat(n),
  "# and spaces": (n) => `# ${" #".repeat(n / 2)}`,
  "code fences": (n) => "```\n".repeat(n / 4),
  "comment lines": (n) => "// a\n".repeat(n / 5),
  definitions: (n) => "function a() {}\n".repeat(n / 16),
  "definitions that never end": (n) => "function a() {\n".repeat(n / 15),
  "decorators above nothing": (n) => "@a\n".repeat(n / 3),
};

describe("on a text of a megabyte", () => {
  for (const [what, make] of Object.entries(TEXTS)) {
    it(what, () => {
      // A short one first: work that is quadratic fails there, and does not run for an hour.
      for (const n of [60_000, 1_200_000]) {
        const text = make(n);
        for (const [name, run] of Object.entries(WORK)) {
          const ms = fastest(() => run(text));
          expect(ms, `${name}, ${n} characters: ${ms.toFixed(0)} ms`).toBeLessThan(BUDGET_MS);
        }
      }
    });
  }
});

/** Marks of two kinds behind one letter: normalising a text sorts them, which is quadratic in how many there are, so dp drops them first. No more than these where a whole search meets them, or a run that does not takes minutes. */
const MARKS = 40_000;
const marks = (n = MARKS): string => `${"\u0301".repeat(n / 2)}${"\u0316".repeat(n / 2)}`;

describe("combining marks of several kinds behind one letter", () => {
  const LIMIT_MS = 150 * scaleFactor;
  for (const name of ["CodeWords.each", "tokenize", "queryWords"]) {
    it(name, () => {
      const text = `a${marks()} order`;
      const ms = fastest(() => WORK[name]!(text));
      expect(ms, `${MARKS} characters: ${ms.toFixed(0)} ms`).toBeLessThan(LIMIT_MS);
    });
  }

  /** A search of a folder with this one file. */
  const search = (file: string, text: string): Promise<unknown> =>
    findOnDisk(tmpDir(), "order", { ...diskSearch("/nowhere"), source: memoryCode({ [file]: text }), gate: () => openGate(), save: false });
  it.each([
    ["in a line, which a search shows", "docs/a.md", `order a${marks()}\n`],
    ["in a heading, which no search has to find", "docs/a.md", `# a${marks()}\n`],
    ["in many lines", "docs/a.txt", `order a${marks(3_000)}\n`.repeat(20)],
  ])("a file with them %s does not hold a search", async (_what, file, text) => {
    const t = performance.now();
    await search(file, text);
    const ms = performance.now() - t;
    expect(ms, `${text.length} characters: ${ms.toFixed(0)} ms`).toBeLessThan(LIMIT_MS);
  });
});

describe("a whole search", () => {
  it("of a folder with a file of each kind", async () => {
    const files: Record<string, string> = {};
    let i = 0;
    for (const make of Object.values(TEXTS)) {
      const text = `order zebra\n${make(240_000)}\norder\n`;
      for (const type of ["ts", "md", "yaml"]) files[`f${i++}.${type}`] = text.slice(0, 250_000);
    }
    const t = performance.now();
    const r = await findOnDisk(tmpDir(), "order zebra", { ...diskSearch("/nowhere"), source: memoryCode(files), gate: () => openGate(), save: false });
    const ms = performance.now() - t;
    expect(r.files.length).toBeGreaterThan(0);
    expect(r.cut).toBeNull();
    expect(ms, `${ms.toFixed(0)} ms`).toBeLessThan(10_000 * scaleFactor);
  }, 60_000);
});
