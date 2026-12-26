/** Text cleaning in linear time: joinLines, trimSample, reference sections, decision one-line fields and the BMO answer text give the same results as the older patterns, and a long run of white space does not hold the server. */
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { answerMarkdown } from "../../src/assistant/tasks.js";
import { joinLines, ONE_LINE_BAD, terminalLine, terminalSafe, trimEndSlashes, trimSlashes, withoutTerminalCodes } from "../../src/core/util.js";
import { trimSample } from "../../src/shared/text.js";
import type { BmoCitedAnswer } from "../../src/assistant/citations.js";
import { client, demoDir, demoWs } from "./helpers.js";
import { scaleFactor } from "./largeModel.js";

// The older patterns, kept as reference and used only on short strings.
const oldJoin = (s: string): string => s.replace(/\s*\n\s*/g, " ");
const oldExample = (s: string): string => s.replace(/^\s*\n|\n\s*$/g, "").replace(/\s+$/, "");

function everyString(alphabet: string[], max: number): string[] {
  let level = [""];
  const all = [""];
  for (let n = 1; n <= max; n++) {
    level = level.flatMap((s) => alphabet.map((c) => s + c));
    all.push(...level);
  }
  return all;
}

function randomStrings(): string[] {
  const alphabet = [" ", " ", "\t", "\n", "\n", "\r", " ", " ", "﻿", "a", "b"];
  let seed = 123456789;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const out: string[] = [];
  for (let i = 0; i < 20_000; i++) {
    const len = next() % 41;
    let s = "";
    for (let j = 0; j < len; j++) s += alphabet[next() % alphabet.length];
    out.push(s);
  }
  return out;
}

const SMALL = everyString([" ", "\n", "\r", "a", " "], 7);
const RANDOM = randomStrings();

describe("text printed to a terminal (terminalSafe, terminalLine)", () => {
  it("what a terminal acts on becomes a space; tabs and line feeds stay; terminalLine keeps one line", () => {
    const esc = "\u001b[31mred\u001b[0m \u001b]8;;https://x.example\u0007link\u001b]8;;\u0007";
    expect(terminalSafe(esc)).toBe(" [31mred [0m  ]8;;https://x.example link ]8;; ");
    expect(terminalSafe("a\tb\nc\rd\u0085e\u2028f\u202eg\u009bh")).toBe("a\tb\nc d e f g h");
    expect(terminalLine("one\ntwo\r\nthree\u2029four")).toBe("one two three four");
    expect(terminalSafe("plain text, café, 日本, emoji 🎉")).toBe("plain text, café, 日本, emoji 🎉");
  });

  it("withoutTerminalCodes takes out what node's own function does, and what that one leaves of a title", () => {
    for (const text of [
      "plain text, café, 日本",
      "a \u001b[31mred\u001b[0m b",
      "\u001b[38;2;1;2;3mx\u001b[m",
      "\u001b[2K\u001b[1Gprogress",
      "\u001b[?25lx\u001b[?25h",
      "\u009b31mx\u009b0m",
      "\u001b(Bx",
      "\u001b]8;;https://x.example/a\u0007link\u001b]8;;\u0007 t",
      "\u001b]8;;https://x.example/a\u001b\\link\u001b]8;;\u001b\\ t",
      "a\u001b[31",
    ])
      expect(withoutTerminalCodes(text), JSON.stringify(text)).toBe(stripVTControlCharacters(text));
    expect(withoutTerminalCodes("\u001b]0;a title\u0007b \u001b[4:3mc")).toBe("b c");
    // One that never ends takes nothing with it.
    expect(withoutTerminalCodes("a \u001b]0;never ended\nmore")).toBe("a 0;never ended\nmore");
  });

  it("withoutTerminalCodes is linear in a text of codes that never end", () => {
    const n = 2 ** 20;
    for (const [head, part] of [
      ["\u001b", ";#"],
      ["\u001b[", ";"],
      ["\u001b[", " "],
      ["\u001b]", "x"],
      ["", "\u001b["],
      ["", "\u001b]"],
      ["", "\u009b;"],
      ["", "\u001b "],
    ] as const) {
      const from = performance.now();
      withoutTerminalCodes(head + part.repeat(n / part.length));
      expect(performance.now() - from, JSON.stringify([head, part])).toBeLessThan(1000 * scaleFactor);
    }
  });

  it("ONE_LINE_BAD finds every control character, tab and line breaks too, and the direction marks", () => {
    for (const bad of ["a\tb", "a\nb", "a\rb", "a\u0000b", "a\u007fb", "a\u009bb", "a\u2028b", "a\u2029b", "a\u202eb", "a\u2066b", "a\u200fb"])
      expect(ONE_LINE_BAD.test(bad), JSON.stringify(bad)).toBe(true);
    expect(ONE_LINE_BAD.test("payments/controller.ts: the router, café")).toBe(false);
  });
});

describe("the same results as the older patterns", () => {
  it("joinLines equals the older replace", () => {
    for (const s of [...SMALL, ...RANDOM]) expect(joinLines(s), JSON.stringify(s)).toBe(oldJoin(s));
  });

  it("trimSample equals the older two replaces", () => {
    for (const s of [...SMALL, ...RANDOM]) expect(trimSample(s), JSON.stringify(s)).toBe(oldExample(s));
  });

  it("trimEnd removes what the older reference pattern removed", () => {
    for (const s of [...SMALL, ...RANDOM]) expect(s.trimEnd(), JSON.stringify(s)).toBe(s.replace(/\s+$/, ""));
  });

  it("trimSlashes equals the older slash trim on every short path of dots, slashes and letters", () => {
    for (const s of everyString([".", "/", "/", "a"], 8)) expect(trimSlashes(s), JSON.stringify(s)).toBe(s.replace(/^\.?\/+|\/+$/g, ""));
  });

  it("trimSlashes is linear on a long run of slashes that is not at the end", () => {
    const long = `a${"/".repeat(2_000_000)}b`;
    const t = performance.now();
    expect(trimSlashes(long)).toBe(long);
    expect(trimSlashes(`./${long}///`)).toBe(long);
    expect(performance.now() - t).toBeLessThan(budget(500));
  });

  it("trimEndSlashes equals the older end trim on every short path of dots, slashes and letters", () => {
    for (const s of everyString([".", "/", "/", "a"], 8)) expect(trimEndSlashes(s), JSON.stringify(s)).toBe(s.replace(/\/+$/, ""));
  });

  it("trimEndSlashes is linear on a long run of slashes that is not at the end", () => {
    const long = `a${"/".repeat(2_000_000)}b`;
    const t = performance.now();
    expect(trimEndSlashes(long)).toBe(long);
    expect(trimEndSlashes(`${long}///`)).toBe(long);
    expect(performance.now() - t).toBeLessThan(budget(500));
  });
});

const budget = (ms: number) => ms * scaleFactor;
async function timed<T>(f: () => Promise<T>): Promise<{ r: T; ms: number }> {
  const t = performance.now();
  const r = await f();
  return { r, ms: performance.now() - t };
}

describe("a long run of white space is handled in linear time", () => {
  const RUN = 1_000_000;

  it("PATCH a relationship's example: spaces, then line feeds, in the middle", async () => {
    const dir = demoDir();
    const c = client(dir);
    const ws = demoWs(dir);
    const rel = (ws.model.people?.flatMap((p) => p.relationships ?? []) ?? [])[0] ?? (ws.model.softwareSystems ?? []).flatMap((s) => s.relationships ?? [])[0];
    expect(rel).toBeTruthy();
    for (const gap of [" ".repeat(RUN), "\n".repeat(RUN), " \n".repeat(RUN / 2)]) {
      const { r, ms } = await timed(() => c.patch(`/api/relationships/${rel!.id}`, { example: "a" + gap + "b" }));
      expect(r.status).toBe(422);
      expect(ms).toBeLessThan(budget(500));
    }
    const ok = await timed(() => c.patch(`/api/relationships/${rel!.id}`, { example: "a" + " ".repeat(RUN) }));
    expect(ok.r.status).toBe(200);
    expect(ok.ms).toBeLessThan(budget(500));
  });

  it("a reference note's section", async () => {
    const c = client(demoDir());
    for (const gap of [" ".repeat(RUN), "\n".repeat(RUN)]) {
      const { r, ms } = await timed(() => c.post("/api/reference", { title: "Long", kind: "anti-pattern", summary: "a" + gap + "b" }));
      expect(r.status).toBe(422);
      expect(ms).toBeLessThan(budget(500));
    }
    const ok = await timed(() => c.post("/api/reference", { title: "Trailing", kind: "anti-pattern", summary: "a" + " ".repeat(RUN) }));
    expect(ok.r.status).toBe(200);
    expect(ok.ms).toBeLessThan(budget(500));
  });

  it("a decision's one-line field and list item", async () => {
    const c = client(demoDir());
    const run = " ".repeat(49_000) + "\n" + " ".repeat(49_000);
    const created = await c.post("/api/decisions", { title: "Use Postgres", kind: "conditional" });
    expect(created.status).toBe(200);
    const { id } = (await created.json()) as { id: string };
    const field = await timed(() => c.put(`/api/decisions/${id}`, { appliesTo: "a" + run + "b" }));
    expect(field.r.status).toBe(200);
    expect(field.ms).toBeLessThan(budget(500));
    const spaces = " ".repeat(99_000);
    const item = await timed(() => c.put(`/api/decisions/${id}`, { alternatives: [{ name: "Event log", wouldChooseIf: ["a" + spaces + "b", "c" + run + "d"] }] }));
    expect(item.r.status).toBe(200);
    expect(item.ms).toBeLessThan(budget(500));
    const over = await timed(() => c.put(`/api/decisions/${id}`, { appliesTo: "a" + " ".repeat(100_001) + "b" }));
    expect(over.r.status).toBe(422);
    expect(over.ms).toBeLessThan(budget(500));
  });

  it("answerMarkdown gives one line for a statement with a long run and one line feed", () => {
    const st = { text: "a" + " ".repeat(200_000) + "\n" + " ".repeat(200_000) + "b", status: "cited", cites: [] };
    const t = performance.now();
    const md = answerMarkdown({ shown: [st] } as unknown as BmoCitedAnswer);
    expect(performance.now() - t).toBeLessThan(budget(300));
    expect(md).toBe("- a b");
  });
});
