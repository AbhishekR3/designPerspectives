/** Wave 2b (COD-10): with "Use an LLM" off nothing builds a prompt, sends one or writes a handoff file (routes, dp scan --prompt, dp bmo eval); on, as before. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { defaultSettings, LLM_OFF, writeSettings } from "../../src/assistant/settings.js";
import { client, demoDir, ok } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });

const DIAGRAM = "containers-internet-banking-system";
const EXPLAIN = { task: "explain", diagram: DIAGRAM, lens: "overview" };
const CASE = "explain/payments-service";

const handoffDir = (dir: string) => path.join(dir, "architecture", "import", "handoff");
const runsDir = (dir: string) => path.join(dir, ".dp", "bmo", "runs");
const evalDir = (dir: string) => path.join(dir, ".dp", "bmo", "eval");
const llm = (dir: string, on: boolean) => writeSettings(dir, { ...defaultSettings(), enabled: on });

function setup() {
  const dir = demoDir();
  const backend = fakeBackend({ explain: citedAnswer([{ text: "One statement." }]) });
  return { dir, backend, c: client(dir, { bmoBackend: backend }) };
}

describe("the routes", () => {
  it("off: the status says so; preview and run are refused before anything is built, even with a plugged-in backend", async () => {
    const { dir, backend, c } = setup();
    llm(dir, false);
    const st = await ok(c.get("/api/bmo"));
    expect(st).toMatchObject({ enabled: false, canRun: { ok: false, reason: LLM_OFF } });
    for (const route of ["/api/bmo/preview", "/api/bmo/run"]) {
      const r = await c.post(route, route.endsWith("/run") ? { ...EXPLAIN, hash: "x" } : EXPLAIN);
      expect(r.status, route).toBe(409);
      expect(r.json().detail).toBe(LLM_OFF);
    }
    // Selectors that planning would refuse (422) are not reached: nothing is planned with the switch off.
    const unknown = await c.post("/api/bmo/preview", { task: "explain", element: "no-such-element", lens: "overview" });
    expect(unknown.status).toBe(409);
    expect(backend.calls).toEqual([]);
    expect(fs.existsSync(runsDir(dir))).toBe(false);
  });

  it("off: the Import page's handoff is refused and writes no file; the scan still works", async () => {
    const { dir, c } = setup();
    llm(dir, false);
    await ok(c.post("/api/import/scan"));
    const r = await c.post("/api/import/handoff", { task: "import-level", level: "c2" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe(LLM_OFF);
    expect(fs.existsSync(handoffDir(dir))).toBe(false);
    const d = await c.post("/api/import/handoff", { task: "describe-to-model", text: "A web app and a database." });
    expect(d.json().detail).toBe(LLM_OFF);
    expect(fs.existsSync(handoffDir(dir))).toBe(false);
  });

  it("on: preview, run and the handoff work as before", async () => {
    const { dir, backend, c } = setup();
    llm(dir, true);
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    await ok(c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash }));
    expect(backend.calls).toHaveLength(1);
    await ok(c.post("/api/import/scan"));
    await ok(c.post("/api/import/handoff", { task: "import-level", level: "c2" }));
    expect(fs.existsSync(path.join(handoffDir(dir), "prompt.md"))).toBe(true);
  });
});

describe("the CLI", () => {
  it("off: dp scan --prompt is refused before the scan and writes nothing; dp scan works", () => {
    const dir = demoDir();
    llm(dir, false);
    const r = dp("scan", dir, "--prompt");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(LLM_OFF);
    expect(fs.existsSync(path.join(dir, "architecture", "import"))).toBe(false);
    const plain = dp("scan", dir);
    expect(plain.status, plain.stderr).toBe(0);
    expect(fs.existsSync(path.join(dir, "architecture", "import", "evidence.json"))).toBe(true);
    expect(fs.existsSync(handoffDir(dir))).toBe(false);
  });

  it("off: dp bmo eval --preview and --yes-send are refused and write nothing; --canned works", () => {
    const dir = demoDir();
    llm(dir, false);
    for (const mode of [["--preview"], ["--yes-send", "0".repeat(40)]]) {
      const r = dp("bmo", "eval", dir, "--case", CASE, ...mode);
      expect(r.status, mode[0]).toBe(1);
      expect(r.stderr).toContain(LLM_OFF);
    }
    expect(fs.existsSync(evalDir(dir))).toBe(false);
    const canned = dp("bmo", "eval", dir, "--canned", "--case", CASE);
    expect(canned.status, canned.stderr).toBe(0);
    expect(fs.existsSync(runsDir(dir))).toBe(false);
  });

  it("off: dp bmo status says so; on: dp scan --prompt and dp bmo eval --preview write their prompts", () => {
    const dir = demoDir();
    llm(dir, false);
    expect(dp("bmo", "status", dir).stdout).toContain("LLM use: off");
    llm(dir, true);
    expect(dp("bmo", "status", dir).stdout).toContain("LLM use: on.");
    const scan = dp("scan", dir, "--prompt");
    expect(scan.status, scan.stderr).toBe(0);
    expect(fs.existsSync(path.join(handoffDir(dir), "prompt.md"))).toBe(true);
    const pv = dp("bmo", "eval", dir, "--case", CASE, "--preview");
    expect(pv.status, pv.stderr).toBe(0);
    expect(fs.existsSync(path.join(evalDir(dir), "preview", "eval.json"))).toBe(true);
  });
});
