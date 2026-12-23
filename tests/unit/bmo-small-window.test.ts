/** Wave 14a: BMO in a small context window: what the task is about is in the prompt (the code cut, the object named) or the prompt is refused; the cut-off and too-long texts give advice that can work. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { destinationOf, planOptionsOf, planTask, previewOf, type BmoEnv, type Selectors } from "../../src/assistant/runTask.js";
import { parseSettings, type BmoSettings } from "../../src/assistant/settings.js";
import { sizeRefusal } from "../../src/assistant/tasks.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { client, demoDir, ok } from "./helpers.js";

/** From too small for anything to roomy; 8,192 leaves 5,324 tokens for the prompt. */
const WINDOWS = [1_024, 2_048, 4_096, 5_000, 6_000, 7_000, 8_192, 10_000, 12_000, 16_384, 32_768];

function typed(tokens: number): BmoSettings {
  const r = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": tokens } });
  if (!r.settings) throw new Error(JSON.stringify(r.errors));
  return r.settings;
}

function envOf(dir: string): BmoEnv {
  const project = new Project(dir, null);
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project), disk, view: { src: project, ref: "main", code: disk } };
}

function show(env: BmoEnv, sel: Selectors, tokens: number) {
  const s = typed(tokens);
  const plan = planTask(env, sel, planOptionsOf(s));
  return { plan, pv: previewOf(plan, s, destinationOf(s, null)) };
}

function write(dir: string, rel: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}

const block = (user: string, name: string): string => user.split(`<<<DATA name="${name}"`)[1]?.split("<<<END DATA")[0] ?? "";
/** About `kb` KB of code, one short line each. */
const filler = (kb: number, name: string): string => Array.from({ length: kb * 32 }, (_, i) => `${name}_${String(i).padStart(4, "0")} = ${"x".repeat(16)}\n`).join("");

const MASK_PY = "sample_code/pipeline/mask_pii.py";
const RESOLVE: Selectors = { task: "resolve-imports", element: "pii-masker" };
const KEY_CODE: Selectors = { task: "propose-key-code", element: "payment-orchestrator" };

/** The demo, where a long file (its import far down) imports a module two folders hold. */
function longImporter(): BmoEnv {
  const dir = demoDir();
  write(dir, MASK_PY, `${filler(10, "rule")}import common.masking\n${filler(2, "tail")}`);
  for (const lib of ["libs_events", "libs_logs"]) write(dir, `sample_code/${lib}/common/masking.py`, `def redact(${lib}):\n    return ${lib}\n`);
  return envOf(dir);
}

/** The demo, where every file of the element is far longer than a small window takes. */
function longFiles(): BmoEnv {
  const dir = demoDir();
  for (const f of ["orchestrator.ts", "mainframe.ts", "types.ts"]) write(dir, `sample_code/payments/${f}`, `export const ${f.split(".")[0]} = 1;\n${filler(15, "v")}`);
  return envOf(dir);
}

describe("the tasks that are about code, in a small window", () => {
  it("a long importing file goes in cut, with the import's own line, where it was left out whole", () => {
    const { pv } = show(longImporter(), RESOLVE, 8_192);
    expect(pv.tooLarge).toBeNull();
    expect(pv.estTokens).toBeLessThanOrEqual(5_324);
    expect(pv.files.map((f) => f.path)).toContain(MASK_PY);
    expect(block(pv.user, "code")).toMatch(/\n321: import common\.masking\n/);
  });

  it("an element with only long files sends the first lines of one, not nothing", () => {
    const { pv } = show(longFiles(), KEY_CODE, 8_192);
    expect(pv.tooLarge).toBeNull();
    expect(pv.estTokens).toBeLessThanOrEqual(5_324);
    expect(block(pv.user, "code")).toMatch(/### sample_code\/payments\/\w+\.ts \(first \d+ of 481 lines\)/);
  });

  it.each([
    ["resolve-imports", longImporter, RESOLVE],
    ["propose-key-code", longFiles, KEY_CODE],
  ] as const)("%s: at every size the prompt fits with code in it, or it is refused; the same plan twice gives the same hash", (_t, make, sel) => {
    const env = make();
    let sent = 0;
    for (const w of WINDOWS) {
      const { plan, pv } = show(env, sel, w);
      if (pv.tooLarge === null) {
        sent++;
        expect(pv.estTokens, String(w)).toBeLessThanOrEqual(pv.maxInputTokens!);
        expect(pv.files.length, String(w)).toBeGreaterThan(0);
      }
      expect(sizeRefusal(plan.task, pv.estTokens, plan.context)?.message ?? null, String(w)).toBe(pv.tooLarge);
      expect(show(env, sel, w).pv.hash, String(w)).toBe(pv.hash);
    }
    expect(sent).toBeGreaterThan(3);
    expect(show(env, sel, 1_024).pv.tooLarge).toMatch(/^(The prompt is about|There is no room for)/);
  });

  it("a window that takes the prompt but none of the code is refused in those words, by the run too", async () => {
    const env = longFiles();
    // The first window, going up, at which the prompt without any code fits.
    let w = 4_096;
    while (!show(env, KEY_CODE, w).pv.tooLarge?.startsWith("There is no room for") && w < 8_192) w += 16;
    expect(w).toBeLessThan(8_192);
    const { pv } = show(env, KEY_CODE, w);
    expect(pv.tooLarge).toContain("There is no room for any of the element's code: the prompt is about");
    expect(pv.tooLarge).toContain("Or use a model with a larger context window.");
    expect(pv.estTokens).toBeLessThanOrEqual(pv.maxInputTokens!);

    const c = client(env.project.root);
    await ok(c.put("/api/bmo/settings", { enabled: true, backend: "handoff", contextWindows: { handoff: 1_024 } }));
    const body = { task: "propose-key-code", element: "payment-orchestrator" };
    const shown = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
    expect(shown.tooLarge).toMatch(/^The prompt is about/);
    const wrote = await c.post("/api/bmo/handoff", { ...body, hash: shown.hash });
    expect(wrote.status).toBe(413);
    expect(wrote.json().detail).toBe(shown.tooLarge);
  });
});

describe("the code budget of the intake, with a large window", () => {
  /** The demo with a code budget of 1,000 tokens in the intake, which holds none of the element's files. */
  function smallBudget(): BmoEnv {
    const env = longFiles();
    write(env.project.root, "architecture/import/intake.json", JSON.stringify({ settings: { passBudgetTokens: 1_000 } }));
    return env;
  }

  it.each([32_768, 1_000_000])("code left out for it is said in the manifest, and the window (%i) is not blamed", (w) => {
    const { plan, pv } = show(smallBudget(), KEY_CODE, w);
    expect(pv.files).toEqual([]);
    expect(plan.pack!.manifest.leftOut.filter((l) => l.block === "code" && l.by).map((l) => l.reason)).toEqual(
      expect.arrayContaining([expect.stringContaining("did not fit in the code budget of 1000 tokens")]),
    );
    expect(plan.context.noRoomFor).toBeUndefined();
    expect(pv.tooLarge).toBeNull();
  });
});

describe("a question about an object, in a small window", () => {
  it("is never offered without the object: it goes in over its block's share, or the prompt is refused", () => {
    const env = envOf(demoDir());
    const ref = "internet-banking-system";
    const sel: Selectors = { task: "ask", text: "Who uses it?", refs: [ref] };
    let sent = 0;
    for (const w of WINDOWS) {
      const { pv } = show(env, sel, w);
      if (pv.tooLarge !== null) continue;
      sent++;
      expect(pv.estTokens, String(w)).toBeLessThanOrEqual(pv.maxInputTokens!);
      expect(block(pv.user, "objects"), String(w)).toContain(ref);
    }
    expect(sent).toBeGreaterThan(2);
  });
});
