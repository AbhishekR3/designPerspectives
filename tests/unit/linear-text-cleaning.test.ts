/** Text cleaning in linear time: joinLines, cleanExample, reference sections, decision one-line fields and the BMO answer text give the same results as the older patterns, and a long run of white space does not hold the server. */
import { describe, expect, it } from "vitest";
import { answerMarkdown } from "../../src/assistant/tasks.js";
import { cleanExample } from "../../src/core/modelEdits.js";
import { joinLines } from "../../src/core/util.js";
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

describe("the same results as the older patterns", () => {
  it("joinLines equals the older replace", () => {
    for (const s of [...SMALL, ...RANDOM]) expect(joinLines(s), JSON.stringify(s)).toBe(oldJoin(s));
  });

  it("cleanExample equals the older two replaces", () => {
    for (const s of [...SMALL, ...RANDOM]) expect(cleanExample(s, "x"), JSON.stringify(s)).toBe(oldExample(s));
  });

  it("trimEnd removes what the older reference pattern removed", () => {
    for (const s of [...SMALL, ...RANDOM]) expect(s.trimEnd(), JSON.stringify(s)).toBe(s.replace(/\s+$/, ""));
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
