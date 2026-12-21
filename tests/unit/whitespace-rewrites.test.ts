/** The rest of the slow white-space (Wave 27, step 2c): each rewritten site gives the older pattern's output on random strings and stays fast on a 100,000-character run: the note and step trims, BMO's trailing line feeds, the cite line ranges and commas, the help and Markdown headings, list items and code spans, the Python and JavaScript import readers, the slash trim, and the function finder's patterns and line limit. */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkCite, refersTo, type CiteIndex } from "../../src/assistant/citations.js";
import { headingOf } from "../../src/assistant/help.js";
import { dataBlock } from "../../src/assistant/prompts.js";
import { redactAgain } from "../../src/assistant/redact.js";
import { findFunctions, FUNCTION_LINE_MAX, jsSpecifiers, pyModules } from "../../src/core/codeMap.js";
import { inlineMarkdown, markdownBlocks, type MdBlock } from "../../src/shared/markdown.js";
import { trimNewlines, trimTrailingNewlines } from "../../src/shared/text.js";
import { client, demoDir, ok } from "./helpers.js";
import { scaleFactor } from "./largeModel.js";

// ---------------------------------------------------------------------------------------------------------------- helpers

/** A seeded generator: the same strings on every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}

/** `count` strings of up to `maxLen` pieces drawn from `alphabet` (pieces may be longer than a character). */
function randomStrings(alphabet: string[], count: number, maxLen: number, seed: number): string[] {
  const next = rng(seed);
  const out: string[] = [""];
  for (let i = 0; i < count; i++) {
    const len = next() % (maxLen + 1);
    let s = "";
    for (let j = 0; j < len; j++) s += alphabet[next() % alphabet.length];
    out.push(s);
  }
  return out;
}

/** Every string of up to `max` pieces over `alphabet`. */
function everyString(alphabet: string[], max: number): string[] {
  let level = [""];
  const all = [""];
  for (let n = 1; n <= max; n++) {
    level = level.flatMap((s) => alphabet.map((c) => s + c));
    for (const x of level) all.push(x);
  }
  return all;
}

const RUN = 100_000;
const budget = (ms: number) => ms * scaleFactor;
function timed<T>(f: () => T): { r: T; ms: number } {
  const t = performance.now();
  const r = f();
  return { r, ms: performance.now() - t };
}
/** `f` finishes on each input within the budget. */
function fast(inputs: string[], f: (s: string) => unknown, ms = 500): void {
  for (const s of inputs) {
    const t = timed(() => f(s));
    expect(t.ms, `${s.slice(0, 12).replace(/\s/g, "_")}… (${s.length} characters)`).toBeLessThan(budget(ms));
  }
}
const show = (s: string) => JSON.stringify(s);

/** Adversarial runs: one kind of white space, alternating kinds, and a run with something stuck at the end. */
const runs = (ch: string, tail = "x", n = RUN): string[] => [ch.repeat(n), ch.repeat(n) + tail, tail + ch.repeat(n), tail + ch.repeat(n) + tail];

// ------------------------------------------------------------------------------------------------ note and step trims

describe("trimNewlines (notes, flow-step samples) and trimTrailingNewlines", () => {
  const oldBoth = (s: string) => s.replace(/^\n+|\n+$/g, "");
  const oldEnd = (s: string) => s.replace(/\n+$/, "");
  const alphabet = [" ", "\n", "\r", "\t", "a", "\u2028", "\u00a0"];
  const small = everyString(alphabet, 6);
  const random = randomStrings(alphabet, 20_000, 40, 7);

  it("give the older patterns' output on every short string and on random ones", () => {
    for (const s of [...small, ...random]) {
      expect(trimNewlines(s), show(s)).toBe(oldBoth(s));
      expect(trimTrailingNewlines(s), show(s)).toBe(oldEnd(s));
    }
  });

  it("a 100,000-character run is quick, and the output is the older one", () => {
    const inputs = [...runs("\n"), ...runs(" "), "\n".repeat(RUN) + "a" + "\n".repeat(RUN), " \n".repeat(RUN / 2), "\n ".repeat(RUN / 2) + "a"];
    fast(inputs, (s) => [trimNewlines(s), trimTrailingNewlines(s)]);
    // The older patterns are quadratic on a long run, so only short runs are compared.
    for (const n of [1, 2, 50, 2000]) for (const ch of ["\n", " ", "\n "]) for (const s of runs(ch, "x", n)) expect(trimNewlines(s)).toBe(oldBoth(s));
  });

  it("element and relationship notes go through trimNewlines: the stored note keeps inner line feeds and loses the outer ones", async () => {
    const c = client(demoDir());
    await ok(c.patch("/api/elements/database", { notes: "\n\n\nA\n\nB\n\n\n" }));
    const rid = (await ok(c.get("/api/state"))).relationships[0].id as string;
    await ok(c.patch(`/api/relationships/${rid}`, { notes: "\n\nline\n" }));
    const st = await ok(c.get("/api/state"));
    expect(st.elements.find((e: any) => e.id === "database").notes).toBe("A\n\nB");
    expect(st.relationships[0].notes).toBe("line");
    // A run of 100,000 line feeds in the middle or at the ends is quick through the API too.
    for (const notes of ["\n".repeat(RUN) + "x" + "\n".repeat(RUN), "a" + "\n".repeat(RUN) + "b"]) {
      const t = timed(() => c.patch("/api/elements/database", { notes }));
      const r = await t.r;
      expect(r.status).toBe(200);
      expect(t.ms).toBeLessThan(budget(2000));
    }
  });

  it("a flow step's sample is trimmed the same way", async () => {
    const c = client(demoDir());
    const rel = (await ok(c.get("/api/state"))).relationships[0].id as string;
    const { key } = await ok(c.post("/api/flows", { title: "Trim" }));
    await ok(c.put(`/api/flows/${key}`, { steps: [{ relationshipId: rel, example: "\n\n\n  keep  \n\n" }] }));
    expect((await ok(c.get("/api/state"))).flows.find((f: any) => f.key === key).steps[0].example).toBe("  keep  ");
  });
});

describe("BMO's trailing line feeds (dataBlock; the `show` command uses the same function)", () => {
  const body = (text: string) => {
    const r = redactAgain(text);
    return r.text.replace(/\n+$/, "");
  };
  const expected = (name: string, content: string) => {
    const b = body(content);
    const fence = createHash("sha1").update(`${name}\u0000${b}`, "utf-8").digest("hex").slice(0, 16);
    return `<<<DATA name="${name}" fence="${fence}">>>\n${b}\n<<<END DATA fence="${fence}">>>`;
  };

  it("gives the older text, fence included, on random contents", () => {
    for (const s of randomStrings([" ", "\n", "\n", "a", "b c", "\t", "\r"], 3000, 20, 11)) expect(dataBlock("model", s).text, show(s)).toBe(expected("model", s));
  });

  it("a run of 100,000 line feeds is quick", () => {
    fast(["a" + "\n".repeat(RUN), "\n".repeat(RUN), "a\n".repeat(RUN / 2)], (s) => dataBlock("notes", s));
    expect(dataBlock("notes", "a" + "\n".repeat(RUN)).text).toBe(expected("notes", "a"));
  });
});

// ------------------------------------------------------------------------------------------------------ BMO's cites

describe("the cite line ranges and trailing commas (citations.ts)", () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1} of the file`);
  const idx: CiteIndex = {
    objects: new Map(),
    notes: new Map(),
    files: [{ path: "src/x.ts", first: 1, lines }],
    decisions: new Map(),
    facts: new Map(),
    names: [],
    numbers: new Set(["1", "5", "12", "123", "1234", "1,234", "5.5"]),
  };
  const oldParse = (s: string): [number, number] | null => {
    const m = /^\s*(\d{1,6})\s*(?:[-–]\s*(\d{1,6}))?\s*$/.exec(s);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    return a >= 1 && b >= a ? [a, b] : null;
  };
  /** What checkCite says about `lines` of a file cite: the range it took, or the problem. */
  const cite = (lines: string) => {
    const r = checkCite({ kind: "file", ref: "src/x.ts", lines }, idx, { template: "explain-object@2" });
    return r.ok && r.target?.to === "file" ? { from: r.target.from, to: r.target.to_ } : { problem: r.problem };
  };
  const expectedFor = (s: string) => {
    const range = oldParse(s);
    if (!range) return { problem: `"${s}" is not a line or a range of lines` };
    if (range[1] > 30) return { problem: range[0] === range[1] ? `line ${range[0]} was not sent` : `lines ${range[0]}-${range[1]} were not sent` };
    return { from: range[0], to: range[1] };
  };

  it("parseLines (through checkCite) gives the older results on every short string and random ones", () => {
    const alphabet = [" ", "\t", "\n", "1", "2", "9", "0", "-", "–", "a", "\u00a0", "\u2028", "\ufeff"];
    for (const s of [...everyString(alphabet, 5), ...randomStrings(alphabet, 20_000, 14, 3)]) expect(cite(s), show(s)).toEqual(expectedFor(s));
    for (const s of ["5", " 5 ", "5-7", "5 - 7", "5–7", "\n5\t–\t7\n", "7-5", "0", "0-3", "999999", "1234567", "1-1234567", "5-", "-5"]) expect(cite(s), show(s)).toEqual(expectedFor(s));
  });

  it("a long run of white space around or inside a range is quick", () => {
    const sp = " ".repeat(RUN);
    fast([`${sp}1${sp}x`, `1${sp}-${sp}`, `1${sp}-${sp}2${sp}`, `1${sp}2`, "\t".repeat(RUN) + "1", sp + sp, `1${sp}-${sp}-`, "1 - 2" + " ".repeat(RUN) + "\n"], cite);
    expect(cite(`${sp}3${sp}-${sp}4${sp}`)).toEqual({ from: 3, to: 4 });
  });

  it("the commas at the end of a number (refersTo) give the older result and a long run of commas is quick", () => {
    const NUMBER_RE = /(?<![\p{L}\p{N}_./:#-])(\d[\d,]*(?:\.\d+)?)(%|\p{L}{1,8})?(?![\p{L}\p{N}_])/gu;
    // The number loop of refersTo with the older `.replace(/,+$/, "")`; only the `number:` refs are compared.
    const oldNumbers = (text: string): string[] => {
      const t = text.replace(/\s+/g, " ").trim();
      const UNITS = new Set(["ms", "s", "x", "%", "percent", "min", "h", "gb", "users"]);
      const CURRENCY = new Set(["$", "€", "£", "¥"]);
      const keyOf = (s: string) => s.replace(/,/g, "");
      const nums = new Set([...idx.numbers].map(keyOf));
      const hits = new Map<string, number>();
      for (const m of t.matchAll(NUMBER_RE)) {
        const raw = m[1]!.replace(/,+$/, "");
        const suffix = m[2];
        if (suffix !== undefined && !UNITS.has(suffix.toLowerCase())) continue;
        const end = m.index + raw.length;
        if (m.index === 0 && suffix === undefined && (t[end] === "." || t[end] === ")")) continue;
        const key = keyOf(raw);
        if (/^\d$/.test(key)) {
          const unitAfter = /^\s+(\p{L}+|%)/u.exec(t.slice(end));
          const withUnit = suffix !== undefined || CURRENCY.has(t[m.index - 1] ?? "") || (!!unitAfter && UNITS.has(unitAfter[1]!.toLowerCase()));
          if (!withUnit) continue;
        }
        if (nums.has(key) && !hits.has(`number:${key}`)) hits.set(`number:${key}`, m.index);
      }
      return [...hits].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([k]) => k);
    };
    const now = (text: string) => refersTo(text, idx).filter((r) => r.startsWith("number:"));
    const alphabet = ["1", "5", "2", "12", "3", ",", ",,", ".", " ", "%", "ms", "x", "$", "a", "\n"];
    for (const s of [...everyString(["1", "5", ",", " ", "."], 6), ...randomStrings(alphabet, 15_000, 12, 5)]) expect(now(s), show(s)).toEqual(oldNumbers(s));
    for (const s of ["5, ms", "5,, ms", "12,,,", "1,234, and", "1,", "5,%", "5,x", "(5,) 12,"]) expect(now(s), show(s)).toEqual(oldNumbers(s));
    fast([`12${",".repeat(RUN)}`, `${"1,".repeat(RUN / 2)} ms`, `5${",".repeat(RUN)} ms`, `${",".repeat(RUN)}12`], (s) => refersTo(s, idx));
  });
});

// ----------------------------------------------------------------------------------------------------------- headings

describe("the help headings (help.ts headingOf)", () => {
  const old = (line: string): { level: number; text: string } | null => {
    const m = /^(#{1,6}) +(.+?)\s*#*\s*$/.exec(line);
    return m ? { level: m[1]!.length, text: m[2]! } : null;
  };

  it("gives the older pattern's result on every short string over a small alphabet", () => {
    for (const s of everyString(["#", " ", "a", "\t", "\u2028", "\u00a0"], 7)) expect(headingOf(s), show(s)).toEqual(old(s));
  });

  it("and on random lines", () => {
    for (const s of randomStrings(["#", "##", "# ", " ", "  ", "a", "bc", "\t", " #", "# #", "\u2028", "\u00a0", "\ufeff"], 30_000, 10, 13)) expect(headingOf(s), show(s)).toEqual(old(s));
    for (const s of ["# Title", "## Title ##", "### a #", "#### ###", "## ###", "#  ", "# ", "#", "####### x", "#x", "## a  #  # ", "# a \u2028 b", "# \u2028"])
      expect(headingOf(s), show(s)).toEqual(old(s));
  });

  it("a long run of spaces inside or after a heading is quick", () => {
    const sp = " ".repeat(RUN);
    fast(
      [`# ${sp}x`, `# x${sp}`, `# x${sp}#${sp}`, `#${sp}`, `# ${sp}`, `## a${sp}b${sp}c ##`, `# ${"a ".repeat(RUN / 2)}`, `# ${"# ".repeat(RUN / 2)}`, `# \u00a0${sp}x`, `# x${sp}\u2028`],
      headingOf,
    );
  });
});

describe("the Markdown headings, list items and code spans (markdown.ts)", () => {
  const FENCE = /^ {0,3}(`{3,}|~{3,})/;
  /** What the older one-pattern readers made of one line (no line break, no fence). */
  function oldBlocks(line: string): MdBlock[] {
    expect(FENCE.test(line)).toBe(false);
    const h = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
    if (h && (h[2] ?? "").replace(/(^|[ \t])#+$/, "").trim()) return [{ type: "h", level: Math.max(3, h[1]!.length) as 3 | 4 | 5 | 6, text: h[2]!.replace(/[ \t]+#+$/, "").trim() }];
    const li = /^\s*(?:([-*+])|(\d{1,9})[.)])[ \t]+(.*)$/.exec(line);
    if (li) {
      if (li[1]) return [{ type: "ul", items: [li[3]!] }];
      const start = Number(li[2]);
      return [start === 1 ? { type: "ol", items: [li[3]!] } : { type: "ol", items: [li[3]!], start }];
    }
    if (!line.trim()) return [];
    return [{ type: "p", text: line }];
  }

  it("headings and list items: the same blocks as the older patterns on every short line and random ones", () => {
    const alphabet = ["#", " ", "\t", "-", "*", "+", "1", "2", ".", ")", "a", "\u2028", "\u2029", "\u00a0", "\ufeff"];
    const all = [...everyString(alphabet.slice(0, 9), 6), ...randomStrings(alphabet, 40_000, 12, 17)];
    for (const line of all) expect(markdownBlocks(line), show(line)).toEqual(oldBlocks(line));
    for (const line of [
      "# Title",
      "### Title ###",
      "#### x #",
      "##### a ####",
      "###### z",
      "####### no",
      "   # indented",
      "    # code-ish",
      "# #",
      "# ##",
      "#  ",
      "- item",
      "1. one",
      "7) seven",
      "-\titem",
      "-  \u2028 x",
      "1.\u2028",
      "# a\u2028b",
      "\u00a0- x",
    ]) {
      expect(markdownBlocks(line), show(line)).toEqual(oldBlocks(line));
    }
  });

  it("code spans: the padding is dropped as before", () => {
    const old = (raw: string): string => {
      let body = raw.replace(/\n/g, " ");
      if (/^ .*\S.* $/.test(body)) body = body.slice(1, -1);
      return body;
    };
    const alphabet = [" ", "\t", "\n", "a", "\u00a0", "\u2028", "\ufeff", "x y"];
    for (const raw of [...everyString(alphabet.slice(0, 6), 6), ...randomStrings(alphabet, 30_000, 10, 19)]) {
      if (!raw) continue;
      expect(inlineMarkdown("`" + raw + "`"), show(raw)).toEqual([{ type: "code", text: old(raw) }]);
    }
    for (const raw of [" a ", "  a  ", " a", "a ", " ", "  ", "   ", " \u00a0 ", " \u2028x ", " x\u2028 ", " a  b "])
      expect(inlineMarkdown("`" + raw + "`"), show(raw)).toEqual([{ type: "code", text: old(raw) }]);
  });

  it("a long run of spaces or tabs in a heading, a list item or a code span is quick, and a 100,000-line text is too", () => {
    const sp = " ".repeat(RUN);
    const tabs = "\t".repeat(RUN);
    fast(
      [
        `# x${sp}y`,
        `# ${sp}x ${sp}`,
        `# x${sp}#`,
        `#${tabs}x${tabs}`,
        `## ${"a #".repeat(RUN / 3)}`,
        `- ${sp}x${sp}`,
        `-${tabs}${sp}x\u2028`,
        `1.${sp}`,
        `${sp}- x`,
        `${sp}-${sp}y\u2029`,
        `###${sp}`,
        `# \u00a0${sp}x`,
      ],
      (s) => markdownBlocks(s),
    );
    fast(["`" + sp + "x" + sp + "`", "`" + sp + "`", "` " + "a".repeat(RUN) + " `", "`" + "\n".repeat(RUN) + "`", "` " + sp + "\u2028 `", "`" + tabs + "x`"], (s) => inlineMarkdown(s));
    expect(inlineMarkdown("`  " + sp + "x `")).toEqual([{ type: "code", text: " " + sp + "x" }]);
    fast(["# a\n".repeat(RUN / 4) + "- b\n".repeat(RUN / 4)], (s) => markdownBlocks(s), 1000);
  });
});

// ---------------------------------------------------------------------------------------------------------- code readers

describe("the Python import reader (codeMap.ts pyModules)", () => {
  const IDENT = /^[A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*$/;
  /** The older reader for one statement with no quote, colon, comment, semicolon or line break (what the statement splitter then gives it, trimmed). */
  function oldModules(line: string): [string, number][] {
    const out: [string, number][] = [];
    const stmt = line.trim();
    if (!stmt) return out;
    let m = /^import\s+(.+)$/.exec(stmt);
    if (m) {
      for (const part of m[1]!.split(",")) {
        const name = part
          .trim()
          .split(/\s+as\s+/)[0]!
          .trim();
        if (IDENT.test(name)) out.push([name, 0]);
      }
      return out;
    }
    m = /^from\s+(\.*)\s*([\w.]*)\s+import\s+(.+)$/.exec(stmt);
    if (m) {
      const level = m[1]!.length;
      const base = m[2]!;
      if (base && !IDENT.test(base)) return out;
      const names = m[3]!
        .replace(/[()]/g, " ")
        .split(",")
        .map((p) =>
          p
            .trim()
            .split(/\s+as\s+/)[0]!
            .trim(),
        )
        .filter((x) => x === "*" || IDENT.test(x));
      if (level && !base) for (const a of names) out.push([a, level]);
      else {
        out.push([base, level]);
        for (const a of names) out.push([base ? `${base}.${a}` : a, level]);
      }
    }
    return out;
  }
  const tokens = ["import", "from", "as", "a", "b", "c.d", ".", "..", ",", "(", ")", "*", " ", " ", "  ", "\t", "\u00a0", "_", "importx", "as_", "fromage"];

  it("gives the older result on random statements", () => {
    for (const s of randomStrings(tokens, 60_000, 9, 23)) expect(pyModules(s), show(s)).toEqual(oldModules(s));
  });

  it("and on the shapes of real statements", () => {
    for (const s of [
      "import os",
      "import os, sys",
      "import os as o, sys as s",
      "import a.b.c",
      "import  a   as   b",
      "from . import x",
      "from .. import x, y",
      "from .a import b",
      "from ..a.b import c as d, e",
      "from a import (b, c)",
      "from a import *",
      "from . import (x as y)",
      "from  .  a  import  b",
      "from a.b import c",
      "from import x",
      "from a import",
      "import",
      "from  import  import",
      "from import import",
      "from . import import",
      "import import",
      "from a import b as",
      "from a\u00a0import\u00a0b",
    ])
      expect(pyModules(s), show(s)).toEqual(oldModules(s));
  });

  it("a long run of white space in an import statement is quick", () => {
    const sp = " ".repeat(RUN);
    fast(
      [
        `import${sp}a`,
        `import ${sp}`,
        `from${sp}a${sp}import${sp}b`,
        `from${sp}import${sp}x`,
        `from .${sp}a${sp}import b`,
        `from ${sp}`,
        `import a${sp}as${sp}b`,
        `import a${sp}as${sp}`,
        `from a import b${sp}as${sp}c`,
        `from${"\t".repeat(RUN)}`,
        `from .${sp}${sp}`,
        `import ${", ".repeat(RUN / 2)}a`,
        `import ${"a as ".repeat(RUN / 5)}`,
      ],
      pyModules,
    );
    expect(pyModules(`from${sp}a${sp}import${sp}b`)).toEqual([
      ["a", 0],
      ["a.b", 0],
    ]);
  });
});

describe("the JavaScript import reader (codeMap.ts jsSpecifiers)", () => {
  const OLD = /(?:import\s[^'"]*?from\s*|import\s*|require\(\s*|export\s[^'"]*?from\s*)['"]([^'"]+)['"]/g;
  const old = (s: string): string[] => [...s.matchAll(OLD)].map((m) => m[1]!);
  const tokens = ["import", "export", "require(", "from", "frommm", " ", " ", "  ", "\t", "\n", "'", '"', "a", "./x", "{", "}", "*", " as ", "default", "\u2028", "\u00a0", "(", ")", ";", "x'y"];

  it("gives the older matches on random text", () => {
    for (const s of randomStrings(tokens, 80_000, 10, 29)) expect(jsSpecifiers(s), show(s)).toEqual(old(s));
  });

  it("and on the shapes of real imports", () => {
    for (const s of [
      `import a from "./a";`,
      `import { b, c } from './b'`,
      `import "./side";`,
      `import './side'`,
      `const x = require('./x');`,
      `const y = require( "./y" )`,
      `export * from "./z";`,
      `export { q } from './q'`,
      `import type { T } from "./t"`,
      `import * as ns from "./ns"; export const k = 1; import z from "./z"`,
      `import\n  a\n  from\n  './multi'`,
      `import x from './a' import y from './b'`,
      `export const a = 'import from "x"'`,
      `import from "x"`,
      `import  from  'x'`,
      `import''`,
      `import"x"`,
      `importfrom"x"`,
      `export  from "x"`,
      `exportfrom "x"`,
      `import {a} fromm "x"`,
      `import a from 'x' from 'y'`,
      `require(`,
      `require("")`,
      `require('a"b')`,
    ])
      expect(jsSpecifiers(s), show(s)).toEqual(old(s));
  });

  it("a file with many imports and exports and few quotes, and long runs of white space, is quick", () => {
    const sp = " ".repeat(RUN);
    fast(
      [
        "import ".repeat(RUN / 7),
        "export ".repeat(RUN / 7) + ' from "x"',
        "import x ".repeat(RUN / 9) + "'a'",
        `import${sp}from${sp}'x'`,
        `import${sp}x${sp}from${sp}'x'`,
        `export${sp}`,
        `require(${sp}'x'`,
        `import ${"{a} ".repeat(RUN / 4)} from "x"`,
        "import a from 'x'\n".repeat(RUN / 18),
      ],
      jsSpecifiers,
      1000,
    );
    expect(jsSpecifiers(`import${sp}x${sp}from${sp}'./x'`)).toEqual(["./x"]);
  });
});

describe("the slash trim of a relationship's code file (codeMap.ts, through the code diagram)", () => {
  const FROM = '"dp.code.from": "sample_code/api/sign_in.py"';
  const diagramWith = async (from: string) => {
    const dir = demoDir();
    const file = path.join(dir, "architecture", "workspace.json");
    const text = fs.readFileSync(file, "utf-8");
    expect(text.split(FROM).length - 1).toBe(1);
    fs.writeFileSync(file, text.replace(FROM, `"dp.code.from": ${JSON.stringify(from)}`));
    const t = timed(() => client(dir).get("/api/diagrams/code-sign-in-controller"));
    const r = await t.r;
    expect(r.status).toBe(200);
    return { d: r.json(), ms: t.ms };
  };
  const source = (d: any) => d.edges.find((e: any) => e.id === "sign-in-controller--security-component");

  it("trailing slashes on a file or a folder name the same file as without them", async () => {
    for (const slashes of ["", "/", "//", "///", "/".repeat(50)]) {
      const file = await diagramWith(`sample_code/api/security.py${slashes}`);
      expect(source(file.d), `file${slashes.length}`).toMatchObject({ source: "file:sample_code/api/security.py", codeEnd: "set" });
      const folder = await diagramWith(`sample_code/api${slashes}`);
      expect(source(folder.d), `folder${slashes.length}`).toMatchObject({ source: "file:sample_code/api/sign_in.py", codeEnd: "set" }); // the first file under it
    }
  });

  it("a run of 100,000 slashes, at the end or in the middle, is quick", async () => {
    const end = await diagramWith(`sample_code/api/store.py${"/".repeat(RUN)}`);
    expect(source(end.d)).toMatchObject({ source: "file:sample_code/api/store.py", codeEnd: "set" });
    expect(end.ms).toBeLessThan(budget(2000));
    const middle = await diagramWith(`sample_code${"/".repeat(RUN)}x`);
    expect(source(middle.d).codeEnd).not.toBe("set");
    expect(middle.ms).toBeLessThan(budget(2000));
  });
});

describe("the function finder's line limit (codeMap.ts findFunctions)", () => {
  /** A TypeScript function line of exactly `n` characters: the name's parentheses padded with spaces. */
  const jsLine = (n: number) => {
    const head = "export function foo(";
    const tail = ") {";
    return head + " ".repeat(n - head.length - tail.length) + tail;
  };
  const pyLine = (n: number) => {
    const head = "def foo(";
    const tail = "):";
    return head + " ".repeat(n - head.length - tail.length) + tail;
  };

  it("the limit is 2,000 characters", () => {
    expect(FUNCTION_LINE_MAX).toBe(2000);
  });

  it("a line of 1,999 or 2,000 characters is still read; 2,001 and longer are skipped", () => {
    for (const n of [1999, 2000]) {
      expect(jsLine(n)).toHaveLength(n);
      expect(findFunctions("a.ts", jsLine(n)).map((f) => f.name)).toEqual(["foo"]);
      expect(findFunctions("a.py", pyLine(n)).map((f) => f.name)).toEqual(["foo"]);
    }
    for (const n of [2001, 2002, 5000, RUN]) {
      expect(findFunctions("a.ts", jsLine(n))).toEqual([]);
      expect(findFunctions("a.py", pyLine(n))).toEqual([]);
    }
  });

  it("a long line does not hide the lines around it, and their ranges run to the next found function", () => {
    const src = ["function a() {", "}", jsLine(5000), "function b() {", "}"].join("\n");
    expect(findFunctions("x.ts", src).map((f) => [f.name, f.line, f.end])).toEqual([
      ["a", 1, 3],
      ["b", 4, 5],
    ]);
  });

  it("a line of 100,000 spaces or tabs in a function head is quick", () => {
    const sp = " ".repeat(RUN);
    fast([`function${sp}foo${sp}(`, `${sp}function foo(`, `const f = ${sp}(${sp}) =>`, `def${sp}foo${sp}(`, `${sp}class${sp}K`, `${sp}x${sp}(${sp}) ${sp}{`, `  ${"a ".repeat(RUN / 2)}`], (s) => [
      findFunctions("a.ts", s),
      findFunctions("a.py", s),
    ]);
  });

  // The JavaScript patterns before the security review's rewrite (`function\s*\*?\s*`, `:\s*[^=]+`, `:\s*[^{;]+`), and the
  // finder as it was, to compare with: the rewrite must find exactly what they found.
  const OLD_JS: [RegExp, "function" | "method" | "class"][] = [
    [/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[<(]/, "function"],
    [/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::\s*[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/, "function"],
    [/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, "class"],
    [/^\s+(?:(?:public|private|protected|static|async|readonly|override|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\([^)]*\)\s*(?::\s*[^{;]+)?\{\s*$/, "method"],
  ];
  const OLD_KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "return", "function", "constructor", "else", "do", "try", "with"]);
  const oldFind = (text: string) => {
    const lines = text.split("\n");
    const found: { name: string; kind: string; line: number; end: number }[] = [];
    lines.forEach((l, i) => {
      if (l.length > FUNCTION_LINE_MAX) return;
      for (const [re, kind] of OLD_JS) {
        const m = re.exec(l);
        if (!m || OLD_KEYWORDS.has(m[1]!)) continue;
        found.push({ name: m[1]!, kind, line: i + 1, end: lines.length });
        break;
      }
    });
    for (let i = 0; i < found.length - 1; i++) found[i]!.end = Math.max(found[i]!.line, found[i + 1]!.line - 1);
    return found;
  };
  const headTokens = [
    "function",
    "function*",
    "*",
    " ",
    "  ",
    "\t",
    " ",
    "\n",
    "foo",
    "f",
    "if",
    "(",
    ")",
    "<",
    ">",
    ":",
    "=",
    "=>",
    "{",
    "}",
    ";",
    "const ",
    "let ",
    "async ",
    "export ",
    "default ",
    "public ",
    "static ",
    "get ",
    "class ",
    "x",
    "1",
  ];

  it("the JavaScript patterns find what the earlier patterns found, on random text", () => {
    for (const s of randomStrings(headTokens, 80_000, 12, 37)) expect(findFunctions("a.ts", s), show(s)).toEqual(oldFind(s));
    for (const s of [
      "function foo() {",
      "function* gen() {",
      "function *gen() {",
      "function * gen<T>(a: T) {",
      "export default async function   foo  (",
      "const f = (a: number): string => a",
      "const f = (a) :   string   => a",
      "let g = async (x) => x",
      "const h: Handler = async function () {",
      "  public static async run(a: string): Promise<void> {",
      "  get name():   string {",
      "  if (x) {",
      "  foo(a) : T ;",
    ])
      expect(findFunctions("a.ts", s), show(s)).toEqual(oldFind(s));
  });

  it("a file of 1 MB of 2,000-character lines built to be slow is quick", () => {
    // Each line puts a run of spaces where an earlier pattern read it in many ways: about a second for this file before.
    const line = (head: string) => head + " ".repeat(FUNCTION_LINE_MAX - head.length - 1) + "!";
    const file = Array.from({ length: 170 }, () => [line("function"), line("const x = (a):"), line("  foo():")].join("\n")).join("\n");
    expect(file.length).toBeGreaterThan(1_000_000);
    fast([file], (s) => findFunctions("a.ts", s), 250);
  });
});
