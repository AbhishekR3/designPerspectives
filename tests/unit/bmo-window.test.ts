/** The model's context window in BMO's runs (Wave 14a): the limits, the refusal, the hash, the digest cut to fit, the preview and the run. */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BmoError } from "../../src/assistant/backend.js";
import { limitsFor } from "../../src/assistant/contextWindow.js";
import { buildCases, CASES_DIR, loadCases, makeFixture, runEval } from "../../src/assistant/eval.js";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { writeImportHandoff } from "../../src/assistant/importTasks.js";
import { runsDir } from "../../src/assistant/providerBackend.js";
import { confirmHashOf, destinationOf, maskReportOf, planOptionsOf, planTask, previewOf, type BmoEnv, type PlanOptions, type Selectors } from "../../src/assistant/runTask.js";
import { defaultSettings, LLM_OFF, parseSettings, runTokenLimit, type BmoSettings } from "../../src/assistant/settings.js";
import { preview, sizeRefusal, TASK_IDS } from "../../src/assistant/tasks.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import type { Fetch } from "../../src/core/util.js";
import { scanProject } from "../../src/import/importStatus.js";
import { ownFolderTest } from "../../src/assistant/fileGate.js";
import type { BmoRunLimits } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";

const sha1 = (s: string) => createHash("sha1").update(s, "utf-8").digest("hex");
/** The confirm hash as it was before Wave 14a: the prompt's hash and where it goes. */
const oldHash = (promptHash: string, d: { provider: string | null; host: string | null; model: string | null }) => sha1(`${promptHash}\u0000${JSON.stringify([d.provider, d.host, d.model])}`);

const DIAGRAM = "containers-internet-banking-system";
const EXPLAIN: Selectors = { task: "explain", diagram: DIAGRAM, lens: "architect" };
const C2: Selectors = { task: "import-level", level: "c2" };

const settings = (v: Record<string, unknown> = {}): BmoSettings => {
  const r = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", ...v });
  if (!r.settings) throw new Error(JSON.stringify(r.errors));
  return r.settings;
};
const typed = (tokens: number, v: Record<string, unknown> = {}) => settings({ contextWindows: { "ollama/m": tokens }, ...v });

function envOf(dir: string): BmoEnv {
  const project = new Project(dir, null);
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project), disk, view: { src: project, ref: "main", code: disk } };
}

/** The demo with services whose Dockerfiles are far more code than a small window takes, each with a value that is masked; scanned. */
function bigCode(): BmoEnv {
  const dir = demoDir();
  for (let i = 0; i < 12; i++) {
    const d = path.join(dir, "sample_code", `svc${String(i).padStart(2, "0")}`);
    fs.mkdirSync(d, { recursive: true });
    const lines = [`ENV DB_PASSWORD=planted-value-${i}-Zq81`, ...Array.from({ length: 60 }, (_, k) => `RUN echo "step ${k} of service ${i}"`)];
    fs.writeFileSync(path.join(d, "Dockerfile"), lines.join("\n") + "\n");
  }
  const env = envOf(dir);
  scanProject(env.project, env.drafts, env.disk, ownFolderTest(env.project, env.disk));
  return env;
}

const show = (env: BmoEnv, sel: Selectors, s: BmoSettings, opts: PlanOptions = planOptionsOf(s)) => {
  const plan = planTask(env, sel, opts);
  return { plan, pv: previewOf(plan, s, destinationOf(s, null)) };
};

describe("the hash and the limits", () => {
  const dest = { provider: "ollama", model: "m", host: "127.0.0.1:11434" };
  const limits = limitsFor({ tokens: 32_768, source: "typed" }, { task: 3_000 });

  it("is what it was without a window, and covers the window, the reply, the input limit and how long the model stays loaded", () => {
    expect(confirmHashOf("p", dest)).toBe(oldHash("p", dest));
    expect(confirmHashOf("p", dest, null, null)).toBe(oldHash("p", dest));
    const change = (l: Partial<BmoRunLimits>) => confirmHashOf("p", dest, null, { ...limits, ...l });
    const all = [
      oldHash("p", dest),
      confirmHashOf("p", dest, null, limits),
      change({ window: { tokens: 32_000, source: "typed" } }),
      change({ replyTokens: 2_999 }),
      change({ inputTokens: 1 }),
      confirmHashOf("p", { ...dest, keepAliveSeconds: 0 }),
      confirmHashOf("p", { ...dest, keepAliveSeconds: 60 }),
    ];
    expect(new Set(all).size).toBe(all.length);
    // Where the window was found is shown, not hashed.
    expect(change({ window: { tokens: 32_768, source: "reported" } })).toBe(confirmHashOf("p", dest, null, limits));
  });

  it("with no window known, a preview has the budget's limit, no limits, and the old hash", () => {
    const { plan, pv } = show(envOf(demoDir()), EXPLAIN, settings());
    expect(pv).toMatchObject({ limits: null, maxInputTokens: runTokenLimit(100_000), destination: dest });
    expect(pv.hash).toBe(oldHash(preview(plan.task, plan.inputs, plan.context).hash, dest));
  });

  it("the settings' budget stays the most dp fills by itself with a large window: the same prompt, another limit", () => {
    const env = envOf(demoDir());
    const small = show(env, EXPLAIN, settings({ passBudgetTokens: 1_000 }));
    const large = show(env, EXPLAIN, typed(1_000_000, { passBudgetTokens: 1_000 }));
    expect(large.pv.user).toBe(small.pv.user);
    expect(large.plan.context.packTokens).toBe(runTokenLimit(1_000));
    expect(large.pv.maxInputTokens).toBe(1_000_000 - 3_000 - 100_000);
    expect(large.pv.hash).not.toBe(small.pv.hash);
  });

  it("the handoff counts the window typed for it, whatever the settings' backend", () => {
    const s = settings({ contextWindows: { "ollama/m": 8_192, handoff: 200_000 } });
    expect(planOptionsOf(s).window).toEqual({ tokens: 8_192, source: "typed" });
    expect(planOptionsOf(s, { handoff: true })).toMatchObject({ variant: "handoff", window: { tokens: 200_000, source: "typed" } });
    expect(planOptionsOf(settings(), { reported: 131_072 }).window).toEqual({ tokens: 131_072, source: "reported" });
    // A cloud model's own cap on a reply counts too.
    expect(planOptionsOf(settings({ provider: "openai", model: "gpt-4o", maxOutputTokens: 20_000 })).replyCaps).toEqual({ settings: 20_000, model: 16_384 });
  });
});

describe("a prompt that is too large", () => {
  it("is refused with the size, the window and where it is from, the reply, the margin and what to narrow", () => {
    const limits = limitsFor({ tokens: 8_192, source: "reported" }, { task: 3_000 });
    const e = sizeRefusal({ id: "explain" }, 6_698, { maxInputTokens: limits.inputTokens, limits })!;
    expect(e.kind).toBe("too-large");
    for (const fact of ["6,698", "5,324", "8,192 tokens (reported by Ollama)", "2,048 for the reply", "820 as a margin", "smaller diagram", "a larger context window"])
      expect(e.message).toContain(fact);
    expect(e.tooLarge).toMatchObject({ estTokens: 6_698, limit: 5_324, limits });
    expect(sizeRefusal({ id: "explain" }, 5_324, { maxInputTokens: 5_324, limits })).toBeNull();
    expect(sizeRefusal({ id: "explain" }, 1e9, {})).toBeNull();
    for (const id of TASK_IDS) expect(sizeRefusal({ id }, 2, { maxInputTokens: 1 })!.tooLarge!.narrow, id).toMatch(/^[A-Z].*\.$/);
  });

  it("dp leaves out more notes and docs before it refuses a diagram that fits without them", () => {
    const env = envOf(demoDir());
    const s = typed(9_250);
    // `fixedPrompt` (the evaluation) keeps the prompt dp would build first, which is over the limit here.
    const first = show(env, EXPLAIN, s, { ...planOptionsOf(s), fixedPrompt: true }).pv;
    const tight = show(env, EXPLAIN, s);
    expect(first.estTokens).toBeGreaterThan(tight.pv.maxInputTokens!);
    expect(tight.pv.estTokens).toBeLessThanOrEqual(tight.pv.maxInputTokens!);
    expect(tight.pv.pack.leftOut.length).toBeGreaterThan(first.pack.leftOut.length);
    expect(tight.plan.context.packTokens).toBeLessThan(tight.pv.maxInputTokens!);
    // Too small for the diagram itself: still refused.
    const none = show(env, EXPLAIN, typed(4_096)).pv;
    expect(none.estTokens).toBeGreaterThan(none.maxInputTokens!);
  });
});

describe("an import's digest", () => {
  it("is cut to what the window leaves; the preview lists and masks only what the last digest holds, and a second plan gives the same bytes", () => {
    const env = bigCode();
    const full = show(env, C2, settings()).pv;
    const s = typed(18_000);
    const cut = show(env, C2, s);
    expect(full.estTokens).toBeGreaterThan(cut.pv.maxInputTokens!);
    expect(cut.pv.estTokens).toBeLessThanOrEqual(cut.pv.maxInputTokens!);
    expect(cut.pv.files.length).toBeGreaterThan(0);
    expect(cut.pv.files.length).toBeLessThan(full.files.length);
    const sent = new Set(cut.pv.files.map((f) => f.path));
    expect(cut.pv.masked!.length).toBeGreaterThan(0);
    expect(cut.pv.masked!.filter((m) => !sent.has(m.file))).toEqual([]);
    // The same lists as one digest built with that budget from the start.
    const budget = (cut.plan.inputs as { digest: { budgetTokens: number } }).digest.budgetTokens;
    const once = planTask(env, C2, { passBudgetTokens: budget });
    const p = preview(once.task, once.inputs, once.context);
    expect(p.user).toBe(cut.pv.user);
    expect(maskReportOf(once, p).masked).toEqual(cut.pv.masked);
    expect(show(env, C2, s).pv).toEqual(cut.pv);
  });

  it("the Import page's handoff is cut to the window typed for it, or refused with nothing written; without one it is as before", () => {
    const env = bigCode();
    const req = { task: "import-level" as const, level: "c2" as const };
    const write = (s?: BmoSettings) => writeImportHandoff(env.project, env.drafts, env.disk, req, s);
    const free = write();
    expect(write(defaultSettings()).hash).toBe(free.hash);
    const cut = write({ ...defaultSettings(), contextWindows: { handoff: 17_000 } });
    expect(cut.estTokens).toBeLessThan(free.estTokens);
    expect(cut.estTokens).toBeLessThanOrEqual(limitsFor({ tokens: 17_000, source: "typed" }, { task: 32_000 }).inputTokens);
    const file = path.join(env.project.root, "architecture", "import", "handoff", "handoff.json");
    const before = fs.readFileSync(file, "utf-8");
    expect(() => write({ ...defaultSettings(), contextWindows: { handoff: 4_096 } })).toThrow(ModelError);
    expect(() => write({ ...defaultSettings(), contextWindows: { handoff: 4_096 } })).toThrow(/context window is 4,096 tokens \(set in the BMO settings\)/);
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
  });
});

describe("the routes with Ollama", () => {
  /** A project on Ollama, whose /api/show reports `window.now` (null: no answer). */
  function app(v: Record<string, unknown> = {}) {
    const dir = demoDir();
    const window: { now: number | null } = { now: 32_768 };
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fetch: Fetch = (url, init) => {
      calls.push({ url, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} });
      const answer = (json: unknown) => Promise.resolve(new Response(JSON.stringify(json), { status: 200 }));
      if (url.endsWith("/api/show")) return window.now === null ? Promise.reject(new Error("down")) : answer({ model_info: { "general.architecture": "x", "x.context_length": window.now } });
      if (url.endsWith("/api/ps")) return answer({ models: [] });
      return answer({ model: "m", message: { role: "assistant", content: citedAnswer([{ text: "one" }]) }, done: true, done_reason: "stop", eval_count: 1 });
    };
    fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m", ...v }));
    return { dir, window, calls, c: client(dir, { fetch }) };
  }
  const sent = (calls: { url: string }[]) => calls.filter((x) => x.url.endsWith("/api/chat")).length;

  it("the preview has the reported window and the run confirms the same hash; another window, or none, since then is a stale preview", async () => {
    const { dir, window, calls, c } = app({ keepAliveSeconds: 60 });
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    expect(pv.limits).toEqual({ window: { tokens: 32_768, source: "reported" }, inputTokens: 26_491, replyTokens: 3_000, spareTokens: 3_277 });
    expect(pv).toMatchObject({ maxInputTokens: 26_491, destination: { provider: "ollama", keepAliveSeconds: 60 } });
    for (const now of [16_384, null]) {
      window.now = now;
      const r = await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash });
      expect(r.status).toBe(409);
      expect(r.json()).toMatchObject({ stale: true, detail: expect.stringContaining("context window") });
    }
    expect(sent(calls)).toBe(0);
    window.now = 32_768;
    await ok(c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash }));
    expect(sent(calls)).toBe(1);
    const runs = runsDir(path.join(dir, ".dp"));
    const log = JSON.parse(fs.readFileSync(path.join(runs, fs.readdirSync(runs)[0]!), "utf-8")) as Record<string, unknown>;
    expect(log).toMatchObject({ outcome: "ok", limits: pv.limits, keepAliveSeconds: 60 });
  });

  it("a prompt over the window is previewed, then refused with 413 for a run and for a handoff, and nothing is sent or written", async () => {
    const { dir, calls, c } = app({ contextWindows: { "ollama/m": 4_096, handoff: 4_096 } });
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    expect(pv.estTokens).toBeGreaterThan(pv.maxInputTokens);
    const run = await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash });
    expect(run.status).toBe(413);
    expect(run.json().detail).toMatch(/context window is 4,096 tokens \(set in the BMO settings\)/);
    const hv = await ok(c.post("/api/bmo/preview", { ...EXPLAIN, route: "handoff" }));
    const hand = await c.post("/api/bmo/handoff", { ...EXPLAIN, hash: hv.hash });
    expect(hand.status).toBe(413);
    // The preview said it in the same words.
    expect(hand.json().detail).toBe(hv.tooLarge);
    expect(hv.tooLarge).toMatch(/^The prompt is about/);
    expect(fs.existsSync(path.join(dir, "architecture", "import", "handoff", "bmo"))).toBe(false);
    // Typed: nobody was asked.
    expect(calls).toEqual([]);
  });

  it("POST /api/bmo/runtime answers with what the runtime says, takes no field, and asks nothing while LLM use is off", async () => {
    const { calls, c } = app();
    expect(await ok(c.post("/api/bmo/runtime", {}))).toMatchObject({ provider: "ollama", model: "m", window: 32_768, loaded: false });
    expect((await c.post("/api/bmo/runtime", { model: "other" })).status).toBe(422);
    const off = app({ enabled: false });
    expect(await ok(off.c.post("/api/bmo/runtime", {}))).toMatchObject({ provider: "ollama", window: null, loaded: null, reason: LLM_OFF });
    expect(off.calls).toEqual([]);
    expect(sent(calls)).toBe(0);
  });
});

describe("the evaluation", () => {
  const fx = makeFixture();
  afterAll(() => fx.dispose());

  it("keeps its prompts, covers the window with the hash, and reports a case over it as too large without sending it", async () => {
    const cases = loadCases(CASES_DIR, { task: "challenge" });
    const s = typed(8_192);
    const dest = destinationOf(s, null);
    const plain = (await buildCases(fx, cases, dest)).built;
    const { built, problems } = await buildCases(fx, cases, dest, undefined, { settings: s });
    expect(problems).toEqual([]);
    expect(built.map((b) => b.prompt.hash)).toEqual(plain.map((b) => b.prompt.hash));
    expect(built.map((b) => b.confirmHash)).not.toEqual(plain.map((b) => b.confirmHash));
    expect((await buildCases(fx, cases, dest, undefined, { settings: settings(), reported: 8_192 })).built.map((b) => b.confirmHash)).toEqual(built.map((b) => b.confirmHash));
    const backend = fakeBackend({ challenge: citedAnswer([{ text: "Why?" }]) });
    const report = await runEval({ fx, built, dest, backendFor: () => backend, stopOnBackendError: true });
    const over = built.filter((b) => b.prompt.estTokens > b.plan.context.maxInputTokens!).map((b) => b.c.key);
    expect(over.length).toBeGreaterThan(0);
    expect(over.length).toBeLessThan(built.length);
    expect(report.rows.filter((r) => r.reply === "too-large").map((r) => r.case)).toEqual(over);
    expect(backend.calls).toHaveLength(built.length - over.length);
    expect(report.rows.some((r) => r.sent)).toBe(false);
    // One the model's own server refused did go out, with or without a number in its answer: it is counted apart.
    const refusing = { id: "stand-in", run: () => Promise.reject(new BmoError("too-large", "Too long.", { tooLarge: { estTokens: 1, limit: null, limits: null, narrow: "" } })) };
    const refused = await runEval({ fx, built, dest, backendFor: () => refusing, stopOnBackendError: true });
    expect(refused.stopped).toBeUndefined();
    expect(refused.rows.map((r) => [r.reply, r.sent ?? false])).toEqual(built.map((b) => ["too-large", !over.includes(b.c.key)]));
    // The reply is capped at a quarter of the window.
    expect(backend.calls[0]).toMatchObject({ maxOutputTokens: 2_048, limits: { replyTokens: 2_048 } });
  });
});
