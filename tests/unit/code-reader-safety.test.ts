/** The pattern reader on hostile code (Wave 5b, COD-06): every pattern of every language pack takes time linear in a line made to slow it down, and so does the whole reader on texts that repeat the start of each pattern at every place where a statement can start; masking and bracket pairing stay linear on texts made of a pack's own marks and on 1 MB of the worst ones known; what a list of names or of heredocs holds never decides how long a file takes or how much is kept. */
import { describe, expect, it } from "vitest";
import { bracketPairs, maskCode } from "../../src/core/codeMask.js";
import { patternsOf, readPattern, validatePack, type LanguagePack, type MaskRules, type PatternAtom } from "../../src/core/codePatterns.js";
import { entryPointIn, IMPORTS_MAX, LINE_MAX, readDefinitions, readImports } from "../../src/core/codeReader.js";
import { LANGUAGE_PACKS } from "../../src/core/languagePacks/index.js";
import { scaleFactor } from "./largeModel.js";

/** `f` ends within the budget in one of up to three runs: the test files that run beside this one can slow a single run. */
function quick(what: string, budget: number, f: () => unknown): void {
  const limit = budget * scaleFactor;
  let best = Infinity;
  for (let run = 0; run < 3 && best >= limit; run++) {
    const start = performance.now();
    f();
    best = Math.min(best, performance.now() - start);
  }
  expect(best, what).toBeLessThan(limit);
}

/** `unit` again and again, to exactly `n` characters. */
const fill = (unit: string, n: number): string => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
/** The same text with a line break before a line gets too long to be read: a text on one line has no place where a statement can start. */
const inLines = (text: string): string => text.replace(new RegExp(`[^\\n]{${LINE_MAX - 100}}`, "g"), "$&\n");
const nameOf = (pack: LanguagePack): string => pack.languages.map((l) => l.name).join(" and ");
const show = (text: string): string => JSON.stringify(text.length > 60 ? `${text.slice(0, 60)}…` : text);

/** One of the characters, a letter if there is one, else one that can be seen. */
const pick = (chars: Iterable<string>): string | undefined => {
  const all = [...chars];
  return all.find((c) => /[a-z]/.test(c)) ?? all.find((c) => /[!-~]/.test(c)) ?? all[0];
};

/** For each run of a pattern (a character or class that may repeat), a shortest text that leads to it from the start. */
function runsOf(pattern: RegExp): { run: PatternAtom; head: string }[] {
  const heads = new Map<PatternAtom, string>(readPattern(pattern.source).first.map((a) => [a, ""]));
  // An atom that is added here is visited in its turn.
  for (const [atom, head] of heads) {
    const behind = head + (pick(atom.chars) ?? "").repeat(Math.max(1, atom.min));
    for (const next of atom.next) if (!heads.has(next)) heads.set(next, behind);
  }
  return [...heads].filter(([atom]) => atom.max > 1).map(([run, head]) => ({ run, head }));
}

/** A short text that a pattern matches from its start, with what a lookahead at its end asks for. Each atom is reached in up to six ways. */
function exampleOf(pattern: RegExp): string {
  const re = new RegExp(pattern.source, "y");
  const matches = (text: string): boolean => {
    re.lastIndex = 0;
    return re.test(text);
  };
  const ways = new Map<PatternAtom, number>();
  const queue = readPattern(pattern.source).first.map((atom) => ({ atom, head: "" }));
  // What is added here is visited in its turn.
  for (const { atom, head } of queue) {
    const text = head + (pick(atom.chars) ?? "").repeat(Math.max(1, atom.min));
    if (matches(text)) return text;
    for (const next of atom.next) {
      const n = ways.get(next) ?? 0;
      if (n < 6) queue.push({ atom: next, head: text });
      ways.set(next, n + 1);
    }
  }
  throw new Error(`no text for ${pattern.source}`);
}

/** What to repeat on a line: blanks, masked text, the words of the pattern, and a character for every two runs that share one. */
function unitsOf(pattern: RegExp, runs: readonly { run: PatternAtom }[]): Set<string> {
  const units = new Set([" ", "\u00b7", "\n", ...(pattern.source.replace(/\\./g, " ").match(/[a-z]{2,}/gi) ?? [])]);
  for (const a of runs) {
    for (const b of runs) {
      const shared = pick([...a.run.chars].filter((c) => b.run.chars.has(c)));
      if (shared) units.add(shared);
    }
  }
  return units;
}

const packs = LANGUAGE_PACKS.filter((p) => p.mask).map((p) => [nameOf(p), p] as const);

describe("every pattern of a pack", () => {
  // Ten times what the reader reads as a line, so that a pattern that is slow only by a square shows.
  const LONG = 10 * LINE_MAX;

  it.each(packs)("%s: is quick on lines that lead to each of its runs and then go on for long", (_, pack) => {
    let lines = 0;
    for (const { where, pattern, searched } of patternsOf(pack)) {
      const re = new RegExp(pattern.source, searched ? "g" : "y");
      const runs = runsOf(pattern);
      for (const { head } of runs) {
        for (const unit of unitsOf(pattern, runs)) {
          const line = head + fill(unit, LONG - head.length);
          lines++;
          quick(`${where} on ${show(line)}`, 20, () => {
            re.lastIndex = 0;
            if (searched) line.match(re);
            else re.exec(line);
          });
        }
      }
    }
    expect(lines).toBeGreaterThan(50);
  });

  it.each(packs)("%s: is quick when its start stands at every place where a statement can start, brackets open or closed", (_, pack) => {
    const n = 100_000;
    const file = `a${pack.languages[0]?.extensions[0] ?? ""}`;
    for (const { where, pattern } of patternsOf(pack)) {
      if (/^(?:mask|resolve)/.test(where)) continue;
      const read = where.startsWith("imports") ? readImports : where.startsWith("definitions") ? readDefinitions : (_pack: LanguagePack, text: string) => entryPointIn(file, text);
      for (const { run, head } of runsOf(pattern)) {
        const unit = head + (pick(run.chars) ?? "");
        const texts = ["\n ", ...(pack.separators ?? "").slice(0, 1)].map((start) => fill(start + unit, n));
        for (const close of [")", `)${head}`]) texts.push(fill(`\n ${unit}(`, n / 2) + fill(close, n / 2));
        for (const t of texts) quick(`${where} on ${show(t)}`, 200, () => read(pack, inLines(t)));
      }
    }
  });
});

describe("masking and bracket pairing", () => {
  /** The marks of a pack, those of one kind of string or comment together: the fixed ones, and a text that each opening pattern matches the start of. */
  function marksOf(rules: MaskRules): string[][] {
    const heads = (re: RegExp): string[] => runsOf(re).flatMap(({ run, head }) => [head, head + (pick(run.chars) ?? "")]);
    const quotes = (rules.quotes ?? []).map((q) => {
      switch (q.kind) {
        case "string":
          return [q.open, q.close, ...(q.hole ?? []), q.open + (q.hole?.[0] ?? ""), q.open + (q.escape ?? "")];
        case "regex": {
          const before = q.follows.characters.slice(0, 1);
          return [q.mark, before + q.mark, `${before}${q.mark}[`, q.mark + q.escape];
        }
        case "raw":
          return [...heads(q.open), q.close.replace("$id", "")];
        case "heredoc":
          return heads(q.open);
        case "whole":
          return heads(q.pattern);
        default: {
          const never: never = q;
          return never;
        }
      }
    });
    const comments = [
      ...(rules.lineComments ?? []).map((c) => (typeof c === "string" ? [c] : [c.mark, c.mark + c.not])),
      ...(rules.blockComments ?? []).map((b) => [b.open, b.close, b.open + b.close.slice(0, 1)]),
    ];
    const between = rules.codeBetween ? [[...heads(rules.codeBetween.open), rules.codeBetween.close]] : [];
    return [...quotes, ...comments, ...between, [rules.joinsLines ?? ""], ["({[", ")}]"]].map((marks) => [...new Set(marks)].filter((m) => m !== "")).filter((marks) => marks.length);
  }
  /** The marks by chance, but the same on every run, with blanks, line ends and letters between them. */
  function mixed(marks: readonly string[], seed: number, n: number): string {
    const pieces = [...marks, " ", "\n", "a"];
    const out: string[] = [];
    for (let s = seed + 1, length = 0; length < n; length += out[out.length - 1]?.length ?? 1) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      out.push(pieces[(s >>> 8) % pieces.length] ?? " ");
    }
    return out.join("");
  }
  const read = (rules: MaskRules, text: string): void => {
    const masked = maskCode(rules, text);
    // A text that is given up is one more way to end in time.
    if (masked) bracketPairs(masked.text);
  };

  it.each(packs)("%s: are quick on each of its marks, repeated alone, with blanks, over lines and opened before they are closed, and on all of them mixed", (_, pack) => {
    const { mask = {} } = pack;
    const n = 80_000;
    const kinds = marksOf(mask);
    const all = kinds.flat();
    expect(all.length).toBeGreaterThan(5);
    for (const marks of kinds) {
      for (const mark of marks) {
        const texts = [mark, `${mark} `, `${mark}\n`, `${mark}a`].map((unit) => fill(unit, n));
        for (const other of marks) texts.push(fill(mark, n / 2) + fill(`${other} `, n / 2));
        for (const text of texts) quick(show(text), 150, () => read(mask, text));
      }
    }
    for (let seed = 0; seed < 20; seed++) {
      const text = mixed(all, seed, n);
      quick(show(text), 150, () => read(mask, text));
    }
  });

  const withHeredocs = packs.filter(([, p]) => p.mask?.quotes?.some((q) => q.kind === "heredoc"));
  it.each(withHeredocs)("%s: thousands of heredocs that open on one line and never end, with many lines behind it", (_, pack) => {
    const { mask = {} } = pack;
    const start = mask.codeBetween ? `${exampleOf(mask.codeBetween.open)} ` : "";
    for (const q of mask.quotes ?? []) {
      if (q.kind !== "heredoc") continue;
      const example = exampleOf(q.open);
      const id = new RegExp(q.open.source).exec(example)?.groups?.id ?? "";
      const opened = (i: number): string => example.replace(id, `${id}${i}`);
      expect(new RegExp(q.open.source).exec(opened(7))?.groups?.id).toBe(`${id}7`);
      // One name is found, so the marks do open heredocs.
      expect(maskCode(mask, `${start}${opened(1)} ${opened(2)}\ntext\n${id}2\nmore\n${id}1\n`)?.text).not.toContain("text");
      for (const line of ["\n", "a\n", `${id}\n`]) {
        const text = `${start}${Array.from({ length: 8000 }, (_, i) => opened(i)).join(" ")}\n${fill(line, 100_000)}`;
        quick(show(text), 150, () => read(mask, text));
      }
    }
  });

  // Every kind of mark in one set of rules.
  const EVERY: MaskRules = {
    lineComments: ["//"],
    blockComments: [
      { open: "/*", close: "*/", nested: true },
      { open: "\n=begin", close: "\n=end" },
    ],
    quotes: [
      { kind: "raw", open: /R"(?<id>[^ ()\\\n]{0,16})\(/, close: ')$id"' },
      { kind: "raw", open: /r(?<id>#{0,32})"/, close: '"$id' },
      { kind: "heredoc", open: /<<[~-]?(?<id>[A-Za-z_]\w{0,60})/ },
      { kind: "whole", pattern: /'(?:\\.[^'\n]{0,8}|[^'\\\n])'/ },
      { kind: "string", open: '"', close: '"', escape: "\\" },
      { kind: "string", open: "'", close: "'", escape: "\\" },
      { kind: "string", open: "`", close: "`", escape: "\\", lines: true, hole: ["${", "}"] },
      { kind: "regex", mark: "/", escape: "\\", follows: { characters: "(,=", words: ["return"] } },
    ],
    joinsLines: "\\",
  };
  const BETWEEN: MaskRules = { ...EVERY, codeBetween: { open: /<\?(?:code|=)/, close: "?>" } };
  const MB = 1_000_000;
  const numbered = (unit: (i: number) => string): string =>
    Array.from({ length: MB / unit(0).length }, (_, i) => unit(i))
      .join("")
      .slice(0, MB);

  it.each<[string, string]>([
    ["an apostrophe and its escape", fill("'\\", MB)],
    ["a backtick and its escape", fill("`\\", MB)],
    ["holes outside a string", fill("${", MB)],
    ["holes in strings in holes", fill("`${", MB)],
    ["brackets of one kind, then the closing ones of another", fill("(", MB / 2) + fill("}", MB / 2)],
    ["brackets that open and never close", fill("([{", MB)],
    ["a heredoc on every line, each with a name of its own and none with an end", numbered((i) => `<<A${i}\n`)],
    ["heredocs on one line", numbered((i) => `<<A${i} `)],
    ["raw strings, each with a mark of its own and none with an end", numbered((i) => `R"${i}( `)],
    ["nested comments that open, then close with blanks between", fill("/*", MB / 2) + fill("*/ ", MB / 2)],
    ["nested comments that never close", fill("/*", MB)],
    ["a slash behind long blanks", fill(`${" ".repeat(1000)}/`, MB)],
    ["a value and a slash", fill("=/[", MB)],
    ["comments that count only at a line start", fill("\n=begin", MB)],
    ["joined lines", fill("\\\n", MB)],
    ["code that ends inside a comment, on one line", fill("<?code //?>", MB)],
    ["code that starts and never ends", fill("<?code '", MB)],
  ])("1 MB of the worst: %s", (what, text) => {
    expect(text.length).toBe(MB);
    for (const rules of [EVERY, BETWEEN]) quick(what, 500, () => read(rules, text));
  });
});

describe("lists of names", () => {
  /** What stands before the names of a list, by each way of a pack to start one: a bracket behind the statement's start, and one behind a name. */
  const listsOf = (pack: LanguagePack): string[] =>
    (pack.imports ?? []).flatMap((p) => {
      if (p.reads === "string") return [];
      const example = exampleOf(p.start);
      const start = new RegExp(p.start.source, "y").exec(example)?.[0] ?? "";
      const name = exampleOf(p.reads);
      const separator = pack.resolve?.[p.rule]?.separator ?? "";
      const before = pack.mask?.codeBetween ? `${exampleOf(pack.mask.codeBetween.open)}\n` : "";
      return [`${start}{`, `${start}${name}${separator}{`, `${start} ${name}{`]
        .map((head) => before + head)
        .filter((head) => readImports(pack, `${head}\nb{c{d}, e}, f};`)?.imports.some((x) => x.spec.endsWith("d")));
    });
  const withLists = packs.flatMap(([name, pack]) => listsOf(pack).map((head) => [`${name}, ${JSON.stringify(head)}`, pack, head] as const));
  /** Megabytes that `f` leaves on the heap: what is garbage counts too, when it was not collected yet. */
  const heap = (f: () => unknown): number => {
    const before = process.memoryUsage().heapUsed;
    f();
    return (process.memoryUsage().heapUsed - before) / 1e6;
  };

  it("are read in at least four languages", () => {
    expect(new Set(withLists.map(([, pack]) => pack)).size).toBeGreaterThanOrEqual(4);
  });

  it.each(withLists)("%s: thousands of lists behind one very long name", (_, pack, head) => {
    const text = `${head}\n${"n".repeat(40_000)}{${"b{c},".repeat(20_000)}}, e};`;
    quick(show(text), 100, () => readImports(pack, text));
    expect(heap(() => readImports(pack, text))).toBeLessThan(50);
    // The reading goes on behind the list that was jumped.
    expect(readImports(pack, text)?.imports.map((x) => x.spec.slice(-1))).toContain("e");
  });

  it.each(withLists)("%s: more names than are given", (_, pack, head) => {
    const text = `${head}\n${"b,\n".repeat(200_000)}c};`;
    quick(show(text), 300, () => readImports(pack, text));
    const read = readImports(pack, text);
    expect([read?.imports.length, read?.cut]).toEqual([IMPORTS_MAX, true]);
    expect(heap(() => readImports(pack, text))).toBeLessThan(50);
  });
});

describe("the whole reader", () => {
  const SMALL: LanguagePack = {
    languages: [{ id: "small", name: "Small", extensions: [".small"] }],
    mask: { quotes: [{ kind: "string", open: '"', close: '"' }] },
    separators: ":;{",
    imports: [
      { start: /load */, reads: "string", rule: "r", anywhere: true },
      { start: /use +/, reads: /[\w.]+/, rule: "r" },
    ],
    definitions: { modifier: /@\w+|(?=\[)/, patterns: [{ kind: "function", start: /fn +(?<name>\w+) *(?=\()/, afterBracket: /\)[^{};]{0,400}\{/ }] },
    resolve: { r: { separator: ".", endings: [""] } },
  };
  const N = 500_000;

  const deep = (unit: (indent: string, i: number) => string): string => {
    const out: string[] = [];
    // A step deeper on each line, and back to the start before a line gets too long to be read.
    for (let i = 0, length = 0; length < 2 * N; i++) length += out[out.push(unit(" ".repeat(i % (LINE_MAX - 100)), i)) - 1]?.length ?? 0;
    return out.join("");
  };
  const MARKUP = { separators: ":;{}", mask: { quotes: [{ kind: "string", open: '"', close: '"', lines: true }] } } as const;
  const FN = [{ kind: "function", start: /fn +(?<name>\w+)/ }] as const;
  const BLOCKS: LanguagePack = { ...SMALL, ...MARKUP, definitions: { patterns: FN, goesOn: /where(?!\w)/ } };
  const WORDS: LanguagePack = { ...SMALL, ...MARKUP, definitions: { patterns: FN, closing: /end(?!\w)/ } };
  it.each<[string, string]>([
    ["definitions that are ever deeper", deep((indent) => `${indent}fn a\n`)],
    ["the same with a bracket that opens in each", deep((indent) => `${indent}fn a(\n`)],
    ["the same with a brace that never closes", deep((indent) => `${indent}fn a {\n`)],
    ["definitions with no indent", fill("fn a\n", 2 * N)],
    ["definitions with a body", fill("fn a() {\n}\n", 2 * N)],
    ["definitions in each other", inLines(fill("fn a {", N)) + fill("}", N)],
    ["definitions in each other, over lines", fill("fn a(\n", N) + fill(")\n", N)],
    ["the same, all ended by one line", fill("fn a(\n", N) + fill(")", N / 7) + fill(" {}", N)],
    ["many definitions on a line, then lines that go on", fill(inLines(fill("fn a:", N)), N) + fill("{} =\n=\n", N)],
    ["many definitions on a line, then braces on the line where a bracket closes", `${fill("fn a:", LINE_MAX - 100)}(\n)${fill("{}", 2 * N)}`],
    ["many definitions on a line, then lines that go on behind their block", `${fill("fn a:", LINE_MAX - 100)}{}\n${fill(" .a\n", 2 * N)}`],
    ["a block and a line that goes on, over and over", fill("fn a {}\n .a {}\n , {}\n", 2 * N)],
    ["many definitions on a line, then lines that belong to them", `${fill("fn a:", LINE_MAX - 100)}\n${fill("where\n", 2 * N)}`],
    ["a brace on each line", fill("fn a\n{\n", 2 * N)],
    ["the end of a body on each line", fill("fn a\nend\n", 2 * N)],
    ["bodies in each other", deep((indent, i) => `${indent}${i % 3 ? "fn a" : "end"}\n`)],
    ["strings over lines", fill('fn a "\n";', 2 * N)],
    ["brackets of different kinds that cross", fill("fn a ( { ) }\n", 2 * N)],
  ])("the ranges are found quickly in 1 MB of %s", (what, text) => {
    for (const pack of [BLOCKS, WORDS]) {
      expect(validatePack(pack)).toEqual([]);
      quick(what, 500, () => readDefinitions(pack, text));
      const all = readDefinitions(pack, text);
      expect(all.length).toBeGreaterThan(300);
      expect(all.filter((d) => d.end < d.line)).toEqual([]);
    }
  });

  it.each<[string, string]>([
    ["lists whose names never come, over all lines", fill("use :,\n:", N)],
    ["lists that end in a comma", fill("use a,\n", N)],
    ["lists in lists", fill("use a{", N)],
    ["lists in lists that close", fill("use a{", N / 2) + fill("}", N / 2)],
    ["calls that are given a bracket in a bracket", fill("load [", N / 2) + fill("]", N / 2)],
    ["the same with a string in each", fill('load ["a"', N / 2) + fill("]", N / 2)],
    ["brackets before every definition", fill("[", N / 2) + fill("] ", N / 2)],
    ["marks that hold each other", fill("@a(", N / 2) + fill(") ", N / 2)],
    ["definitions that open and never go on", fill("fn a(", N)],
    ["definitions that go on for long behind each bracket", fill(";fn a(", N / 2) + fill(")", N / 2)],
    ["a separator at every character", fill(":", N)],
    ["a separator at the end of what was found", fill("use a:", N)],
    ["lines of the greatest length", fill(`${":a".repeat(LINE_MAX / 2 - 1)}\n`, N)],
  ])("is quick on %s", (what, text) => {
    expect(validatePack(SMALL)).toEqual([]);
    for (const t of [text, inLines(text)]) quick(what, 500, () => [readImports(SMALL, t), readDefinitions(SMALL, t)]);
  });
});
