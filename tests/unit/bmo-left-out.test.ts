/** What an import prompt leaves out for its size (COD-16): the manifest, the evidence digest and the preview's list say the same, and the preview says it in one line where no split is offered. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { writeImportHandoff } from "../../src/assistant/importTasks.js";
import { destinationOf, planOptionsOf, planTask, previewOf, type BmoEnv, type Planned, type Selectors } from "../../src/assistant/runTask.js";
import { parseSettings, type BmoSettings } from "../../src/assistant/settings.js";
import type { ImportLevelInput } from "../../src/assistant/tasks.js";
import type { BmoPreview } from "../../src/shared/types.js";
import { envOf, shopDir } from "./importPartsFixture.js";

/** Settings with this context window typed; 0: no window known. */
function settings(tokens: number): BmoSettings {
  const r = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", ...(tokens ? { contextWindows: { "ollama/m": tokens } } : {}) });
  if (!r.settings) throw new Error(JSON.stringify(r.errors));
  return r.settings;
}

function show(env: BmoEnv, sel: Selectors, window: number): { plan: Planned; pv: BmoPreview } {
  const s = settings(window);
  const plan = planTask(env, sel, planOptionsOf(s));
  return { plan, pv: previewOf(plan, s, destinationOf(s, null)) };
}

const C1: Selectors = { task: "import-level", level: "c1" };
const C2: Selectors = { task: "import-level", level: "c2" };
const C3: Selectors = { task: "import-level", level: "c3", container: "orders" };

const digestOf = (p: Planned) => (p.inputs as ImportLevelInput).digest;
/** The body of a data block. */
const block = (user: string, name: string): string => new RegExp(`<<<DATA name="${name}" fence="([0-9a-f]{16})">>>\\n([\\s\\S]*?)\\n<<<END DATA fence="\\1">>>`).exec(user)?.[2] ?? "";
/** What the manifest says was left out: the number in its heading (0: "Nothing was left out.") and its lines. */
function manifestOf(pv: BmoPreview): { count: number; lines: string[] } {
  const text = block(pv.user, "manifest");
  const at = /^Left out \((\d+)\):\n([\s\S]*)$/m.exec(text);
  expect(text.includes("Nothing was left out."), "one of the two, never both").toBe(!at);
  return at ? { count: Number(at[1]), lines: at[2]!.split("\n").filter((l) => l.startsWith("- ")) } : { count: 0, lines: [] };
}

describe("the manifest and the evidence digest of one import prompt", () => {
  it("never contradict each other, in a sweep of windows and levels; the preview's list has all of it", () => {
    const env = envOf(shopDir({ entry: 9600 }));
    let [whole, some, withFiles] = [0, 0, 0];
    for (const sel of [C1, C2, C3])
      for (const window of [0, 9_172, 9_600, 10_100, 14_000, 20_300, 40_000, 200_000]) {
        const { plan, pv } = show(env, sel, window);
        if (pv.tooLarge) continue;
        const at = `${sel.level} at ${window}`;
        const d = digestOf(plan);
        const listed = /^## Left out \((\d+)\)/m.exec(block(pv.user, "evidence-digest"));
        expect(listed ? Number(listed[1]) : 0, at).toBe(d.leftOut.length);
        const { count, lines } = manifestOf(pv);
        const kinds = (d.facts.leftOut ? 1 : 0) + (d.edges.leftOut ? 1 : 0) + d.cut.length;
        expect(count, at).toBe(d.leftOut.length + kinds);
        expect(pv.pack.leftOut.length, at).toBe(count);
        for (const f of d.leftOut)
          expect(
            pv.pack.leftOut.some((l) => l.what === f.path),
            `${at}: ${f.path}`,
          ).toBe(true);
        if (d.facts.leftOut) expect(lines.join("\n"), at).toContain(`- ${d.facts.leftOut} scan fact`);
        if (d.leftOut.length) {
          expect(lines.at(-1), at).toMatch(new RegExp(`^- ${d.leftOut.length} files? — listed with the reason under "Left out" in the evidence-digest block$`));
          withFiles++;
        }
        // The prompt says it and still fits.
        if (pv.maxInputTokens !== null) expect(pv.estTokens, at).toBeLessThanOrEqual(pv.maxInputTokens);
        if (count) some++;
        else whole++;
      }
    expect([whole > 0, some > 0, withFiles > 0]).toEqual([true, true, true]);
  });

  it("where nothing was left out the manifest still says so, and there is no line about size", () => {
    const { plan, pv } = show(envOf(shopDir({ entry: 600, folder: 600, services: ["orders", "stock"] })), C2, 200_000);
    const d = digestOf(plan);
    expect([d.leftOut.length, d.facts.leftOut, d.edges.leftOut, d.cut.length]).toEqual([0, 0, 0, 0]);
    expect(block(pv.user, "manifest")).toContain("\n\nNothing was left out.");
    expect(pv.pack.leftOut).toEqual([]);
    expect(pv).not.toHaveProperty("lost");
  });

  it("a file sent only up to a line is named with the lines that are missing", () => {
    const { plan, pv } = show(envOf(shopDir({ entry: 40_000, folder: 600, services: ["orders", "stock"] })), C2, 200_000);
    const [cut] = digestOf(plan).cut;
    expect(cut).toMatchObject({ path: expect.stringMatching(/server\.ts$/) });
    const line = { what: `${cut!.path}, lines ${cut!.sent + 1}-${cut!.lines}`, reason: `budget: cut after line ${cut!.sent}` };
    expect(manifestOf(pv).lines).toContain(`- ${line.what} — ${line.reason}`);
    expect(pv.pack.leftOut).toContainEqual(expect.objectContaining(line));
  });

  it("the preview lists at most 100 files one by one and counts the rest; the manifest has the full number", () => {
    const many = Object.fromEntries(Array.from({ length: 160 }, (_, n) => [`services/orders/src/history/step${n}.ts`, `export const step${n} = "${"x".repeat(1500)}";\n`]));
    const { plan, pv } = show(envOf(shopDir({ files: many })), C3, 14_000);
    const d = digestOf(plan);
    expect(d.leftOut.length).toBeGreaterThan(101);
    const more = d.leftOut.length - 100;
    expect(pv.pack.leftOut.map((l) => l.what)).toContain(`${more} more files`);
    expect(pv.pack.leftOut.filter((l) => d.leftOut.some((f) => f.path === l.what))).toHaveLength(100);
    expect(manifestOf(pv).lines.at(-1)).toContain(`- ${d.leftOut.length} files — listed with the reason`);
  });
});

describe("what is lost for the size, where no split is offered", () => {
  /** Every window from `from` in steps that ends in a prompt that goes: what its preview says. */
  function walk(env: BmoEnv, sel: Selectors, from: number, to: number, step: number) {
    const seen = { lost: 0, split: 0, tooLarge: 0, whole: 0 };
    for (let window = from; window <= to; window += step) {
      const { plan, pv } = show(env, sel, window);
      const d = digestOf(plan);
      const at = `${sel.level} at ${window}`;
      if (pv.tooLarge || pv.split) {
        expect(pv.lost, at).toBeUndefined();
        seen[pv.tooLarge ? "tooLarge" : "split"]++;
      } else if (d.facts.leftOut || d.edges.leftOut) {
        // The band that said nothing: scan facts are gone, and no part could hold more.
        expect(pv.lost, at).toContain(d.facts.leftOut ? `${d.facts.leftOut} scan fact` : `${d.edges.leftOut} import line`);
        seen.lost++;
      } else seen.whole++;
    }
    return seen;
  }

  it("C3: from too large, over the narrow band that names what is missing, to a split", () => {
    const seen = walk(envOf(shopDir({ entry: 9600 })), C3, 8_800, 10_900, 100);
    expect(seen.tooLarge).toBeGreaterThan(0);
    expect(seen.lost).toBeGreaterThan(0);
    expect(seen.split).toBeGreaterThan(0);
  });

  it("C1, which has no parts: a README that did not fit is named, and code that only fills the room is not", () => {
    const env = envOf(shopDir({ files: { "README.md": `# Shop\n\n${"Sells things online to people who like them.\n".repeat(200)}` } }));
    const said = new Set<string | undefined>();
    for (let window = 8_000; window <= 16_000; window += 400) {
      const { plan, pv } = show(env, C1, window);
      if (pv.tooLarge) continue;
      const gone = digestOf(plan).leftOut.map((f) => f.path);
      expect(gone.length, `C1 at ${window}`).toBeGreaterThan(0);
      expect(pv.split, `C1 at ${window}`).toBeUndefined();
      expect(pv.lost, `C1 at ${window}`).toBe(gone.includes("README.md") ? "1 main file" : undefined);
      said.add(pv.lost);
    }
    expect(said.size).toBe(2);
  });

  it("says scan facts, import lines and main files in one line", () => {
    const { pv } = show(envOf(shopDir({ entry: 9600 })), C3, 9_600);
    expect(pv.tooLarge).toBeNull();
    expect(pv.lost).toMatch(/^\d+ scan facts?, \d+ import lines? and \d+ main files?$/);
  });

  it("the handoff to a coding agent says the same", () => {
    const dir = shopDir({ entry: 9600 });
    const env = envOf(dir);
    const offers = [];
    for (let window = 9_000; window <= 11_000; window += 200) {
      const s = parseSettings({ enabled: true, backend: "handoff", contextWindows: { handoff: window } });
      if (!s.settings) throw new Error(JSON.stringify(s.errors));
      try {
        const offer = writeImportHandoff(env.project, env.drafts, env.disk, { task: "import-level", level: "c3", container: "orders" }, s.settings);
        const prompt = fs.readFileSync(path.join(dir, "architecture", "import", "handoff", "prompt.md"), "utf-8");
        expect(offer.lost !== undefined && offer.split !== undefined).toBe(false);
        if (offer.lost) expect(block(prompt, "manifest")).toContain(`- ${/^\d+/.exec(offer.lost)![0]} `);
        offers.push(offer);
      } catch (e) {
        expect((e as Error).message).toContain("tokens");
      }
    }
    expect(offers.some((o) => o.lost)).toBe(true);
  });
});
