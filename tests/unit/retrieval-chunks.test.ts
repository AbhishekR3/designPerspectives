/** How a file is cut into the pieces that a search finds (Wave 14b): at definitions with their comment, at Markdown headings, at blank lines; no piece over its limits, every line that says something in exactly one piece, small neighbours joined; a piece from the middle of a definition says which one it is in; names and lines are cut; and which files are taken at all. */

import { describe, expect, it } from "vitest";
import { CHUNK_BYTES, CHUNK_LINES, chunksOf, cutLine, type Chunk } from "../../src/assistant/retrieval/chunks.js";
import { classOf, indexable, inReadingOrder } from "../../src/assistant/retrieval/files.js";
import { randomTexts } from "./retrievalFixture.js";

const spans = (chunks: Chunk[]): string[] => chunks.map((c) => `${c.first}-${c.last}`);
const lines = (n: number, text = (i: number) => `const value${i} = ${i};`): string => Array.from({ length: n }, (_, i) => `${text(i)}\n`).join("");
const bytes = (text: string, c: Chunk): number =>
  Buffer.byteLength(
    text
      .split("\n")
      .slice(c.first - 1, c.last)
      .join("\n"),
    "utf-8",
  );

/** What holds for the pieces of any text. */
function sound(file: string, text: string): Chunk[] {
  const chunks = chunksOf(file, text);
  const all = text.split("\n");
  const what = `${file} ${JSON.stringify(text.slice(0, 200))}`;
  let before = 0;
  const covered = new Set<number>();
  for (const c of chunks) {
    expect(c.first, what).toBeGreaterThan(before);
    expect(c.last, what).toBeGreaterThanOrEqual(c.first);
    expect(c.last, what).toBeLessThanOrEqual(all.length);
    expect(c.last - c.first + 1, what).toBeLessThanOrEqual(CHUNK_LINES);
    if (c.last > c.first) expect(bytes(text, c), what).toBeLessThanOrEqual(CHUNK_BYTES);
    for (let l = c.first; l <= c.last; l++) covered.add(l);
    before = c.last;
  }
  const left = all.flatMap((l, i) => (l.trim() && !covered.has(i + 1) ? [i + 1] : []));
  expect(left, `${what}: lines in no piece`).toEqual([]);
  return chunks;
}

describe("where a piece starts", () => {
  /** A function of `n` lines with a name of its own, long enough to stand alone. */
  const fn = (name: string, n = 14): string => `function ${name}(input) {\n${lines(n - 2, (i) => `  const step${i} = input.${name}Step${i} + ${i};`)}}\n`;

  it("at each definition, with the comment above it, and it is named after it", () => {
    const text = `${fn("first")}\n// Reads the order.\n// Twice.\n${fn("second")}`;
    const chunks = sound("a.ts", text);
    expect(chunks.map((c) => [c.first, c.last, c.title, c.names])).toEqual([
      [1, 15, "first", ["first"]],
      [16, 31, "second", ["second"]],
    ]);
  });

  it("an attribute or a decorator goes with what it is on, in other languages too", () => {
    const body = lines(13, (i) => `    step_${i} = read(${i}) + other_${i}`);
    const text = `def first():\n${body}\n@cached\n# Reads it.\ndef second():\n${body}`;
    expect(sound("a.py", text).map((c) => [c.first, c.names])).toEqual([
      [1, ["first"]],
      [16, ["second"]],
    ]);
  });

  it("at Markdown headings, but not at one inside a code fence, and it is named after the heading", () => {
    const para = lines(12, (i) => `Sentence number ${i} says something about orders and payments.`);
    const text = `Before.\n\n${para}\n# Orders ##\n\n${para}\n\`\`\`sh\n# not a heading\n\`\`\`\n${para}\n## Payments\n\n${para}`;
    const chunks = sound("docs/a.md", text);
    expect(chunks.map((c) => c.title)).toEqual(["", "Orders", "Payments"]);
    expect(chunks.map((c) => text.split("\n")[c.first - 1])).toEqual(["Before.", "# Orders ##", "## Payments"]);
  });

  // The words of a title count more, so one that dp made up would be found.
  it("what stands above the first heading has no name, whatever its first line starts with", () => {
    for (const top of ["Plain words.", "#hashtag, no heading", "####### seven"]) {
      const [c] = chunksOf("a.md", `${top}\n\nMore.\n`);
      expect([top, c!.title, c!.names]).toEqual([top, "", []]);
    }
  });

  it("anything else at blank lines, only where it has to", () => {
    const para = lines(24, (i) => `key${i}: value ${i}`);
    expect(spans(sound("a.yaml", `${para}\n${para}\n${para}`))).toEqual(["1-25", "26-50", "51-74"]);
    expect(spans(sound("a.yaml", lines(30)))).toEqual(["1-30"]);
  });

  it("with no blank line in its second half, a long part is cut where it is full", () => {
    expect(spans(sound("a.yaml", lines(100)))).toEqual(["1-40", "41-80", "81-100"]);
    expect(spans(sound("a.yaml", `a: 1\n\n${lines(60)}`))[0]).toBe("1-40");
  });
});

describe("the size of a piece", () => {
  it("is at most 40 lines and 3,000 bytes", () => {
    expect([CHUNK_LINES, CHUNK_BYTES]).toEqual([40, 3_000]);
    const wide = lines(60, (i) => `const wide${i} = "${"é".repeat(60)}";`); // 140 bytes a line
    const chunks = sound("a.ts", wide);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) expect(bytes(wide, c)).toBeGreaterThan(CHUNK_BYTES / 3);
  });

  it("one line longer than a piece is a piece of its own", () => {
    const text = `const a = 1;\n\nconst long = "${"x".repeat(50_000)}";\n\nconst b = 2;\n`;
    expect(spans(sound("a.ts", text))).toContain("3-3");
    expect(spans(sound("a.ts", "y".repeat(200_000)))).toEqual(["1-1"]);
  });

  it("small neighbours are joined, and the piece is named after all of them", () => {
    const small = (names: string[]): string => names.map((n) => `export const ${n} = () => {};\n\n`).join("");
    expect(sound("a.ts", small(["one", "two"])).map((c) => [c.first, c.title])).toEqual([[1, "one, two"]]);
    const [c] = sound("a.ts", small(["one", "two", "three", "four", "five"]));
    expect([c!.title, c!.names]).toEqual(["one, two, three and 2 more", ["one", "two", "three", "four", "five"]]);
  });

  it("a file of very many headings or definitions gives far fewer pieces", () => {
    expect(sound("a.md", "# a\n".repeat(4_000)).length).toBe(100);
    expect(sound("a.ts", "function a() {}\n".repeat(4_000)).length).toBe(100);
  });
});

describe("a long definition", () => {
  it("a piece from its middle says which one it is in: the innermost", () => {
    const step = (i: number): string => `    this.total${i} = this.total${i} + ${i};`;
    const text = `class Order {\n  add() {\n${lines(90, step)}  }\n${lines(60, (i) => `  field${i} = ${i};`)}}\n`;
    const chunks = sound("a.ts", text);
    const names = chunks.map((c) => [c.first, c.title, c.names, c.inside]);
    expect(names.slice(0, 3)).toEqual([
      [1, "Order", ["Order"], undefined], // no room for it in the piece of add
      [2, "add", ["add"], undefined],
      [42, "add", [], "add"],
    ]);
    expect(chunks[chunks.length - 1]).toMatchObject({ title: "Order", names: [], inside: "Order" });
    // One that is in no definition says nothing.
    expect(chunksOf("a.ts", lines(60)).map((c) => [c.title, c.names, c.inside])).toEqual([
      ["", [], undefined],
      ["", [], undefined],
    ]);
  });

  it("a comment above that is longer than a piece: the name goes with the definition, not with the start of its comment", () => {
    const text = `${lines(3)}\n${lines(34, (i) => `// Line ${i} of a comment, which is long enough that not all of it fits into one piece with the function.`)}export function retryScoring() {\n  return 1;\n}\n`;
    const named = sound("a.ts", text).filter((c) => c.title === "retryScoring");
    const at = text.split("\n").indexOf("export function retryScoring() {") + 1;
    expect(named).toHaveLength(1);
    expect(named[0]).toMatchObject({ names: ["retryScoring"], last: at + 2 });
    expect(named[0]!.first).toBeLessThanOrEqual(at);
  });

  it("a name or a heading is kept up to 200 characters, in the names and in the title", () => {
    const long = "n".repeat(5_000);
    const cut = "n".repeat(200);
    expect(chunksOf("a.md", `# ${long}\n\nWords.\n`)[0]).toMatchObject({ first: 1, title: cut, names: [cut] });
    const code = chunksOf("a.py", `def ${long.slice(0, 300)}():\n${lines(60, (i) => `    step_${i} = ${i}`)}`);
    expect(code.length).toBeGreaterThan(1);
    for (const c of code) expect([c.title.length, c.names.join().length + (c.inside ?? "").length]).toEqual([200, 200]);
  });

  it("a line gives words up to 4,000 characters", () => {
    expect([cutLine("a".repeat(4_000)).length, cutLine("a".repeat(4_001)).length]).toEqual([4_000, 4_000]);
    expect(cutLine("short")).toBe("short");
  });
});

describe("every line that is not blank is in exactly one piece, in order", () => {
  it("files from Windows give the same pieces", () => {
    const code = `${lines(14, (i) => `const x${i} = ${i};`)}\n// About it.\nfunction a() {\n${lines(20, (i) => `  run(${i});`)}}\n`;
    const text = `# One\n\n${lines(20, (i) => `Sentence ${i}.`)}\n## Two\n\n${lines(20, (i) => `Sentence ${i}.`)}`;
    for (const [file, t] of [
      ["a.ts", code],
      ["a.md", text],
      ["a.yaml", text],
    ] as const) {
      const windows = t.replaceAll("\n", "\r\n");
      expect(sound(file, windows), file).toEqual(sound(file, t));
    }
  });

  it("a file with no line break at its end keeps its last line, and one with nothing in it gives nothing", () => {
    for (const file of ["a.ts", "a.md", "a.txt"]) {
      expect(sound(file, "one\ntwo")).toEqual(sound(file, "one\ntwo\n"));
      for (const nothing of ["", "\n", "\n\n\n", "  \n\t\n", "\r\n\r\n"]) expect(chunksOf(file, nothing), JSON.stringify(nothing)).toEqual([]);
    }
  });

  it("holds for 6,000 texts at random, in code, in Markdown and in data", () => {
    const parts = [
      "\n",
      "\n",
      "\n\n",
      "\r\n",
      "# Head\n",
      "## Two ##\n",
      "```\n",
      "// note\n",
      "/* a */\n",
      "@x\n",
      "function a() {\n",
      "class B {\n",
      "def c():\n",
      "}\n",
      "  x = 1;\n",
      " \n",
      "x".repeat(700),
      "#",
      "é\n",
    ];
    for (const [i, text] of randomTexts(parts, 6_000, 90).entries()) sound(["a.ts", "a.md", "a.py", "a.yaml"][i % 4]!, text);
  });

  it("gives the same pieces twice", () => {
    for (const text of randomTexts(["\n", "function a() {\n", "}\n", "x = 1\n"], 50, 200)) expect(chunksOf("a.ts", text)).toEqual(chunksOf("a.ts", text));
  });
});

describe("which files are taken", () => {
  it.each([
    ["src/a.ts", "code"],
    ["db/schema.sql", "code"],
    ["bin/run.sh", "code"],
    ["ui/page.css", "code"],
    ["README.md", "docs"],
    ["docs/a.TXT", "docs"],
    ["config/a.yaml", "data"],
    ["data/a.json", "data"],
    ["tests/unit/a.ts", "late"],
    ["src/orders.test.ts", "late"],
    ["src/__fixtures__/a.json", "late"],
    ["Examples/a.ts", "late"],
    ["vendor/lib/a.go", "late"],
    ["src/com/example/shop/Order.java", "code"], // a package name
    ["src/example/Order.java", "late"],
    ["package-lock.json", null],
    ["a/yarn.lock", null],
    ["dist2/app.min.js", null],
    ["a/app.js.map", null],
    ["img/logo.PNG", null],
    ["img/logo.svg", null],
  ])("%s: %s", (file, cls) => {
    expect(classOf(file)).toBe(cls);
  });

  it("are read code first, then docs, tests and data, by path inside each, whatever order they come in", () => {
    const want = ["src/a.ts", "ui/z.ts", "README.md", "docs/a.md", "tests/a.ts", "a.json", "z.json"];
    const mixed = ["z.json", "tests/a.ts", "logo.png", "ui/z.ts", "docs/a.md", "a.json", "src/a.ts", "README.md"];
    expect(inReadingOrder(mixed).map((f) => f.path)).toEqual(want);
    expect(inReadingOrder([...mixed].reverse()).map((f) => f.path)).toEqual(want);
  });

  it("not a text that is binary, minified or too long; prose may be longer", () => {
    expect(indexable("a.ts", "const a = 1;\n")).toBe(true);
    expect(indexable("a.ts", "")).toBe(true);
    expect(indexable("a.ts", "a\u0000b")).toBe(false);
    expect(indexable("a.js", "x=1;".repeat(5_000))).toBe(false);
    expect(indexable("a.js", `x="${"y".repeat(900)}"`)).toBe(true); // one long line alone is no sign
    const long = lines(12_000); // 300 KB
    expect(indexable("a.ts", long)).toBe(false);
    expect(indexable("a.md", long)).toBe(true);
    expect(indexable("a.md", long.repeat(4))).toBe(false);
  });
});
