/** `dp bmo status | set | run`: the settings file, the endpoint rules, and a run against a local stand-in for Ollama (no real network). */

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { PROMPT_VERSION, TEMPLATES } from "../../src/assistant/prompts.js";
import { CredentialStore } from "../../src/core/credentials.js";
import { demoDir } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const KEY = "sk-ant-api03-PLANTEDKEY0123456789abcdefghijkl";
/** What `dp scan --prompt` says beside a refusal of the prompt alone. */
const SCAN_KEPT = `No prompt was written. The scan is done: it wrote ${path.join("architecture", "import", "evidence.json")} and analysis.json.`;

interface Out {
  status: number | null;
  stdout: string;
  stderr: string;
}
/** Run `dp` without blocking this process, so a stand-in server in it can answer. */
function dp(...args: string[]): Promise<Out> {
  return new Promise((resolve) => {
    const child = spawn(tsx, ["src/cli.ts", ...args], { env: { ...process.env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

const settingsFile = (dir: string) => path.join(dir, ".dp", "bmo.json");
const readSettingsFile = (dir: string) => JSON.parse(fs.readFileSync(settingsFile(dir), "utf-8"));
const runFiles = (dir: string) => {
  const d = path.join(dir, ".dp", "bmo", "runs");
  return fs.existsSync(d) ? fs.readdirSync(d) : [];
};
/** The model files of a project, to see that a text run changed nothing. */
function modelFiles(dir: string): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = fs.statSync(p).mtimeMs;
    }
  };
  walk(path.join(dir, "architecture"));
  return out;
}

// ------------------------------------------------------------------ a stand-in for Ollama on this computer

let server: http.Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

/**
 * Listens on a free local port; `answer` is the text it returns for each chat request. `status`: answer with this HTTP error
 * instead. `runtime`: what `/api/show` and `/api/ps` say of the model (by default nothing). `requests`: the chat requests;
 * `asked`: the others, which carry no prompt.
 */
async function ollama(
  answer: () => string,
  status?: number,
  runtime: { window?: number; loaded?: { size: number; size_vram: number }; read?: number; /** It does not have the model. */ missing?: boolean } = {},
): Promise<{ endpoint: string; requests: { url: string; body: any }[]; asked: { url: string; body: any }[] }> {
  const requests: { url: string; body: any }[] = [];
  const asked: { url: string; body: any }[] = [];
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const url = req.url ?? "";
      res.setHeader("content-type", "application/json");
      const body = JSON.parse(raw || "null");
      if (url === "/api/show" || url === "/api/ps") {
        asked.push({ url, body });
        if (runtime.missing && url === "/api/show") {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: "model 'llama3' not found" }));
          return;
        }
        const show = runtime.window === undefined ? {} : { model_info: { "general.architecture": "llama", "llama.context_length": runtime.window } };
        res.end(JSON.stringify(url === "/api/show" ? show : { models: runtime.loaded ? [{ name: "llama3:latest", ...runtime.loaded }] : [] }));
        return;
      }
      requests.push({ url, body });
      if (status) {
        res.statusCode = status;
        res.end(JSON.stringify({ error: "model not loaded" }));
        return;
      }
      const message = { role: "assistant", content: answer() };
      if (url === "/v1/chat/completions") {
        res.end(JSON.stringify({ model: "llama3", choices: [{ message, finish_reason: "stop" }], usage: { prompt_tokens: 9321, completion_tokens: 12 } }));
        return;
      }
      // A count of well over half of any prompt here: dp refuses an answer when the server says it read less.
      res.end(JSON.stringify({ model: "llama3", message, done: true, done_reason: "stop", prompt_eval_count: runtime.read ?? 9321, eval_count: 12 }));
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, asked };
}

describe("dp bmo status and set", () => {
  it("is on by default and ready through the person's own agent (the handoff route)", async () => {
    const dir = demoDir();
    const r = await dp("bmo", "status", dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("LLM use: on.");
    expect(r.stdout).toContain("route: handoff");
    expect(r.stdout).toContain("backend:     handoff");
    expect(r.stdout).toContain("Ready through your own agent or chat app: dP writes the prompt to a file and reads the answer back.");
    const j = JSON.parse((await dp("bmo", "status", dir, "--json")).stdout);
    expect(j).toMatchObject({ enabled: true, backend: "handoff", provider: null, canRun: { ok: false }, route: "handoff", routeReady: { ok: true } });
    expect(fs.existsSync(settingsFile(dir))).toBe(false);
  });

  it("set writes .dp/bmo.json (mode 0600), changes only what is given, and status never shows a key", async () => {
    const dir = demoDir();
    new CredentialStore(dir).add({ name: "anthropic-key", provider: "anthropic", value: KEY });
    const r = await dp("bmo", "set", dir, "--enabled", "--backend", "direct", "--provider", "anthropic", "--credential", "anthropic-key", "--budget", "50000");
    expect(r.status, r.stderr).toBe(0);
    expect(fs.statSync(settingsFile(dir)).mode & 0o777).toBe(0o600);
    // `enabled` is written every time.
    expect(readSettingsFile(dir)).toEqual({ enabled: true, backend: "direct", provider: "anthropic", credential: "anthropic-key", passBudgetTokens: 50000 });
    // A second set keeps the rest.
    expect((await dp("bmo", "set", dir, "--model", "claude-sonnet-5-5")).status).toBe(0);
    expect(readSettingsFile(dir)).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5-5", passBudgetTokens: 50000 });
    const st = await dp("bmo", "status", dir);
    expect(st.stdout).toContain("LLM use: on.");
    expect(st.stdout).toContain("sends to:    api.anthropic.com");
    expect(st.stdout).toContain("credential:  anthropic-key");
    expect(st.stdout).toContain("A run is possible.");
    for (const out of [st.stdout, st.stderr, (await dp("bmo", "status", dir, "--json")).stdout, r.stdout, r.stderr]) expect(out).not.toContain(KEY);
    expect((await dp("bmo", "set", dir, "--disabled")).status).toBe(0);
    expect(readSettingsFile(dir).enabled).toBe(false);
  });

  it("refuses an endpoint the rules do not allow, and leaves the file as it was", async () => {
    const dir = demoDir();
    expect((await dp("bmo", "set", dir, "--backend", "direct", "--provider", "ollama", "--model", "llama3")).status).toBe(0);
    const before = fs.readFileSync(settingsFile(dir), "utf-8");
    const plain = await dp("bmo", "set", dir, "--endpoint", "http://models.example.com");
    expect(plain.status).toBe(1);
    expect(plain.stderr).toMatch(/must use https/);
    const local = await dp("bmo", "set", dir, "--endpoint", "http://localhost:9999");
    expect(local.status, local.stderr).toBe(0);
    expect(readSettingsFile(dir).endpoint).toBe("http://localhost:9999");
    expect((await dp("bmo", "set", dir, "--endpoint", "http://u:p@localhost:9999")).status).toBe(1);

    expect((await dp("bmo", "set", dir, "--clear-endpoint", "--provider", "anthropic")).status).toBe(0);
    const cloud = await dp("bmo", "set", dir, "--endpoint", "https://gateway.example.com/anthropic");
    expect(cloud.status).toBe(1);
    // What a person can use: the page's box and the option, not the field of the settings file.
    expect(cloud.stderr).toMatch(/api\.anthropic\.com only; for another endpoint, tick "Allow a custom endpoint" in the BMO settings, or give dp bmo set the option --allow-custom-endpoint\./);
    expect(cloud.stderr).not.toContain("allowCustomEndpoint");
    const gateway = await dp("bmo", "set", dir, "--endpoint", "https://gateway.example.com/anthropic", "--allow-custom-endpoint");
    expect(gateway.status, gateway.stderr).toBe(0);
    expect(readSettingsFile(dir)).toMatchObject({ endpoint: "https://gateway.example.com/anthropic", allowCustomEndpoint: true });
    expect(before).toContain("ollama");

    for (const bad of [
      ["--enabled", "--disabled"],
      ["--roles", "architect,boss"],
      ["--budget", "five"],
      ["--endpoint", "https://a.example", "--clear-endpoint"],
      ["--provider", "mystery"],
    ]) {
      const r = await dp("bmo", "set", dir, ...bad);
      expect(r.status, bad.join(" ")).toBe(1);
    }
  });
});

const CASE_UNDER_A_WINDOW = "challenge/components-payments-service";

describe("dp bmo and the model's context window (Wave 14a)", () => {
  const line = (out: string) => out.split("\n").find((l) => l.startsWith("  context window:"));
  async function ok(...args: string[]): Promise<Out> {
    const r = await dp(...args);
    expect(r.status, r.stderr).toBe(0);
    return r;
  }

  it("set keeps a window for the model the settings have after the same command, and clears only that one", async () => {
    const dir = demoDir();
    const handoff = await ok("bmo", "set", dir, "--context-window", "200000");
    expect(handoff.stdout).toContain("Context window of your own agent or chat app (handoff): 200,000 tokens.");
    const r = await ok("bmo", "set", dir, "--backend", "direct", "--provider", "ollama", "--model", "gemma3:1b", "--context-window", "32768");
    expect(r.stdout).toContain("Context window of ollama/gemma3:1b: 32,768 tokens.");
    expect(readSettingsFile(dir).contextWindows).toEqual({ handoff: 200000, "ollama/gemma3:1b": 32768 });
    expect(line((await ok("bmo", "status", dir)).stdout)).toBe("  context window:  32,768 tokens (set in the BMO settings)");
    expect((await ok("bmo", "set", dir, "--clear-context-window")).stdout).toContain("Removed the context window typed for ollama/gemma3:1b.");
    expect(readSettingsFile(dir).contextWindows).toEqual({ handoff: 200000 });
    expect((await ok("bmo", "set", dir, "--clear-context-window")).stdout).toContain("No context window was typed for ollama/gemma3:1b.");
  });

  it("the window of the person's own agent is set and shown while the backend is another one", async () => {
    const dir = demoDir();
    const agent = (out: string) => out.split("\n").find((l) => l.startsWith("  handoff window:"));
    expect(agent((await ok("bmo", "status", dir)).stdout)).toBeUndefined();
    await ok("bmo", "set", dir, "--backend", "direct", "--provider", "anthropic");
    expect(agent((await ok("bmo", "status", dir)).stdout)).toBe("  handoff window:  limit not set (dp bmo set --handoff-window N), for a prompt written for your own agent");
    const r = await ok("bmo", "set", dir, "--handoff-window", "8000", "--context-window", "500000");
    expect(r.stdout).toContain("Context window of your own agent or chat app (handoff): 8,000 tokens.");
    expect(readSettingsFile(dir).contextWindows).toEqual({ handoff: 8000, "anthropic/claude-sonnet-5-6": 500000 });
    expect(agent((await ok("bmo", "status", dir)).stdout)).toBe("  handoff window:  8,000 tokens (set in the BMO settings), for a prompt written for your own agent");
    expect(JSON.parse((await ok("bmo", "status", dir, "--json")).stdout)).toMatchObject({ handoffWindow: 8000, window: { tokens: 500000, source: "typed" } });

    // The prompt for the person's own agent is held to it, and not to the window of the model dp calls.
    await ok("scan", dir);
    const small = await dp("scan", dir, "--prompt", "--level", "c1");
    expect(small.status).toBe(1);
    expect(small.stderr).toContain("The model's context window is 8,000 tokens (set in the BMO settings)");
    // C1 has no container to choose.
    expect(small.stderr).toContain("go in whole: shorten the intake.");
    expect(small.stderr).toContain(SCAN_KEPT);
    expect((await ok("bmo", "set", dir, "--clear-handoff-window")).stdout).toContain("Removed the context window typed for your own agent or chat app (handoff).");
    expect(readSettingsFile(dir).contextWindows).toEqual({ "anthropic/claude-sonnet-5-6": 500000 });
    await ok("scan", dir, "--prompt", "--level", "c1");

    expect((await dp("bmo", "set", dir, "--handoff-window", "12")).stderr).toContain("--handoff-window: a whole number of tokens from 1,024 to 10,000,000.");
    expect((await dp("bmo", "set", dir, "--handoff-window", "4096", "--clear-handoff-window")).status).toBe(1);
    const twice = await dp("bmo", "set", dir, "--backend", "handoff", "--handoff-window", "4096", "--context-window", "8192");
    expect(twice.status).toBe(1);
    expect(twice.stderr).toContain("both options are about your own agent or chat app");
  });

  it("set refuses a window with no model chosen or out of range, and leaves the file as it was", async () => {
    const dir = demoDir();
    const none = await dp("bmo", "set", dir, "--backend", "direct", "--context-window", "4096");
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("No model is chosen, so there is nothing to keep a context window for");
    for (const bad of ["12", "lots"]) {
      const r = await dp("bmo", "set", dir, "--context-window", bad);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("--context-window: a whole number of tokens from 1,024 to 10,000,000.");
    }
    expect((await dp("bmo", "set", dir, "--context-window", "4096", "--clear-context-window")).status).toBe(1);
    expect((await dp("bmo", "set", dir, "--keep-alive", "1", "--clear-keep-alive")).status).toBe(1);
    expect((await dp("bmo", "set", dir, "--keep-alive", "100000")).stderr).toContain("/keepAliveSeconds: A whole number from 0 to 86400.");
    expect(fs.existsSync(settingsFile(dir))).toBe(false);
  });

  it("status says where the window is from, and asks Ollama only with --runtime", async () => {
    const dir = demoDir();
    expect(line((await ok("bmo", "status", dir)).stdout)).toBe("  context window:  limit not set (dp bmo set --context-window N)");
    await ok("bmo", "set", dir, "--backend", "direct", "--provider", "anthropic");
    expect(line((await ok("bmo", "status", dir)).stdout)).toBe("  context window:  1,000,000 tokens (from dP's table of known models)");

    const stand = await ollama(() => "never asked", undefined, { window: 32768, loaded: { size: 100, size_vram: 60 } });
    await ok("bmo", "set", dir, "--provider", "ollama", "--model", "llama3", "--endpoint", stand.endpoint, "--keep-alive", "600");
    const plain = await ok("bmo", "status", dir);
    expect(line(plain.stdout)).toBe("  context window:  not typed; what Ollama reports counts at a run (dp bmo status --runtime)");
    expect(plain.stdout).toContain("  keep-alive:  600 s\n");
    expect(stand.asked).toEqual([]);

    const asked = await ok("bmo", "status", dir, "--runtime");
    expect(line(asked.stdout)).toBe("  context window:  32,768 tokens (reported by Ollama)");
    expect(asked.stdout).toContain("  runtime:     The model is loaded.\n");
    expect(asked.stdout).toContain("  reported window:  32,768 tokens\n");
    expect(asked.stdout).toContain("  GPU share:   about 60% (as reported by Ollama; it can be too low)");
    const json = JSON.parse((await ok("bmo", "status", dir, "--runtime", "--json")).stdout);
    expect(json).toMatchObject({ window: null, windowKey: "ollama/llama3", keepAliveSeconds: 600, runtime: { window: 32768, loaded: true, gpuPercent: 60 } });
    expect(stand.requests).toEqual([]);
    expect(asked.stdout).toMatch(/\nA run is possible\.\n$/);

    await ok("bmo", "set", dir, "--clear-keep-alive");
    expect(readSettingsFile(dir).keepAliveSeconds).toBeUndefined();
  });

  it("status --runtime does not call a run possible when Ollama cannot be reached or has no such model; without --runtime nothing was asked", async () => {
    const dir = demoDir();
    const none = await ollama(() => "never asked", undefined, { missing: true });
    await ok("bmo", "set", dir, "--backend", "direct", "--provider", "ollama", "--model", "llama3", "--endpoint", none.endpoint);
    expect((await ok("bmo", "status", dir)).stdout).toMatch(/\nA run is possible\.\n$/);
    const missing = (await ok("bmo", "status", dir, "--runtime")).stdout;
    expect(missing).toMatch(/\nA run is not possible now: Ollama at \S+ has no model "llama3"\.\n$/);
    expect(missing).not.toContain("A run is possible.");
    server!.closeAllConnections();
    await new Promise((r) => server!.close(r));
    server = null;
    const down = (await ok("bmo", "status", dir, "--runtime")).stdout;
    expect(down).toMatch(/\nA run is not possible now: dP could not reach Ollama at \S+, or it gave no answer in time\.\n$/);
  });

  it("run says of a keep-alive of 0 what the page says: the model is unloaded at once", async () => {
    const dir = demoDir();
    const stand = await ollama(() => "never asked", undefined, { window: 32768 });
    await ok("bmo", "set", dir, "--backend", "direct", "--provider", "ollama", "--model", "llama3", "--endpoint", stand.endpoint, "--keep-alive", "0");
    const { stderr } = await dp("bmo", "run", "explain", dir, "--diagram", "landscape");
    expect(stderr).toContain("The model is unloaded at once after the run.");
    expect(stderr).not.toContain("stays loaded");
  });

  it("run shows the prompt's size against the window Ollama reports, and sends what was shown", async () => {
    const dir = demoDir();
    const stand = await ollama(() => citedAnswer([{ text: "Two boxes talk to each other." }]), undefined, { window: 32768 });
    await ok("bmo", "set", dir, "--backend", "direct", "--provider", "ollama", "--model", "llama3", "--endpoint", stand.endpoint, "--keep-alive", "60");
    const shown = await dp("bmo", "run", "explain", dir, "--diagram", "landscape");
    expect(shown.status).toBe(1);
    expect(shown.stderr).toMatch(/Estimated input: about [\d,]+ of [\d,]+ tokens; window 32,768 \(reported by Ollama\), [\d,]+ kept for the reply\./);
    expect(shown.stderr).toContain("The model stays loaded 60 s after the run (keep-alive).");
    expect(stand.requests).toEqual([]);
    const sent = await ok("bmo", "run", "explain", dir, "--diagram", "landscape", "--yes-send");
    expect(sent.stderr).toContain(/Preview hash: \w+/.exec(shown.stderr)![0]);
    expect(stand.requests).toHaveLength(1);
  });

  it("a typed window too small for the prompt refuses a run and a handoff before anything is sent or written", async () => {
    const dir = demoDir();
    const stand = await ollama(() => "never asked");
    await ok("bmo", "set", dir, "--backend", "direct", "--provider", "ollama", "--model", "llama3", "--endpoint", stand.endpoint, "--context-window", "1024");
    const direct = await dp("bmo", "run", "explain", dir, "--diagram", "landscape", "--yes-send");
    expect(direct.status).toBe(1);
    expect(direct.stderr).toContain("The model's context window is 1,024 tokens (set in the BMO settings)");
    expect(direct.stderr).toContain("Nothing was sent.");
    expect(stand.requests).toEqual([]);
    expect(stand.asked).toEqual([]); // a typed window needs no question
    expect(runFiles(dir)).toEqual([]);

    await ok("bmo", "set", dir, "--backend", "handoff", "--context-window", "1024");
    const handoff = await dp("bmo", "run", "explain", dir, "--diagram", "landscape", "--yes-send");
    expect(handoff.status).toBe(1);
    expect(handoff.stderr).toContain("The model's context window is 1,024 tokens (set in the BMO settings)");
    expect(fs.existsSync(path.join(dir, "architecture", "import", "handoff"))).toBe(false);
    await ok("bmo", "set", dir, "--clear-context-window");
    await ok("bmo", "run", "explain", dir, "--diagram", "landscape", "--yes-send");
  });

  it("a window typed for the handoff limits dp scan --prompt, and not the canned evaluation", async () => {
    const dir = demoDir();
    await ok("bmo", "set", dir, "--context-window", "1024");
    const prompt = path.join(dir, "architecture", "import", "handoff", "prompt.md");
    const evidence = path.join(dir, "architecture", "import", "evidence.json");
    expect(fs.existsSync(evidence)).toBe(false);
    const refused = await dp("scan", dir, "--prompt", "--level", "c2");
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("The model's context window is 1,024 tokens (set in the BMO settings)");
    expect(refused.stderr).toContain(SCAN_KEPT);
    expect(fs.existsSync(prompt)).toBe(false);
    expect(fs.existsSync(evidence)).toBe(true);
    // A refusal before the scan says nothing of one.
    const early = await dp("scan", dir, "--level", "c2");
    expect(early.status).toBe(1);
    expect(early.stderr).not.toContain("The scan is done");
    await ok("bmo", "eval", dir, "--canned", "--case", CASE_UNDER_A_WINDOW);
    await ok("bmo", "set", dir, "--context-window", "200000");
    await ok("scan", dir, "--prompt", "--level", "c2");
    expect(fs.existsSync(prompt)).toBe(true);
  });

  it("set keeps a window for the command's arguments", async () => {
    const dir = demoDir();
    const r = await ok("bmo", "set", dir, "--backend", "command", "--command-arg", "my-agent", "--context-window", "8192");
    expect(r.stdout).toContain("Context window of the command: 8,192 tokens.");
    expect(Object.entries(readSettingsFile(dir).contextWindows)).toEqual([[expect.stringMatching(/^command\/[0-9a-f]{16}$/), 8192]]);
    expect(line((await ok("bmo", "status", dir)).stdout)).toBe("  context window:  8,192 tokens (set in the BMO settings)");
  });

  it("another provider does not keep the address, so its key cannot go to the old one", async () => {
    const dir = demoDir();
    const file = () => JSON.parse(fs.readFileSync(path.join(dir, ".dp", "bmo.json"), "utf-8"));
    await ok("bmo", "set", dir, "--backend", "direct", "--provider", "openai-compatible", "--model", "m", "--endpoint", "https://gpu.example.com", "--allow-custom-endpoint");
    // The same provider again: the address stays.
    await ok("bmo", "set", dir, "--provider", "openai-compatible", "--budget", "50000");
    expect(file()).toMatchObject({ endpoint: "https://gpu.example.com", allowCustomEndpoint: true });
    const changed = await ok("bmo", "set", dir, "--provider", "openai");
    expect(changed.stdout).toContain("The address https://gpu.example.com was for openai-compatible and is removed");
    expect(file().endpoint).toBeUndefined();
    expect(file().allowCustomEndpoint).toBeUndefined();
    // An address given in the same command is the new provider's.
    await ok("bmo", "set", dir, "--provider", "anthropic", "--endpoint", "https://gateway.example.com", "--allow-custom-endpoint");
    expect(file()).toMatchObject({ provider: "anthropic", endpoint: "https://gateway.example.com", allowCustomEndpoint: true });
  });

  it("another provider does not keep the named credential, which would stop every run with it", async () => {
    const dir = demoDir();
    const file = () => JSON.parse(fs.readFileSync(path.join(dir, ".dp", "bmo.json"), "utf-8"));
    await ok("bmo", "set", dir, "--backend", "direct", "--provider", "openai", "--credential", "team-key");
    await ok("bmo", "set", dir, "--provider", "openai", "--budget", "50000");
    expect(file().credential).toBe("team-key");
    const changed = await ok("bmo", "set", dir, "--provider", "openai-compatible", "--model", "m", "--endpoint", "http://127.0.0.1:8080");
    expect(changed.stdout).toContain("The credential team-key was named for openai and is no longer (give --credential to name one). It stays in the store.");
    expect(file().credential).toBeUndefined();
    const st = await ok("bmo", "status", dir);
    expect(st.stdout).toContain("credential:  (none needed)");
    expect(st.stdout).toContain("A run is possible.");
    // One given in the same command is the new provider's.
    await ok("bmo", "set", dir, "--provider", "anthropic", "--credential", "claude-key");
    expect(file()).toMatchObject({ provider: "anthropic", credential: "claude-key" });
  });

  it("takes a server that speaks the OpenAI chat API: it needs an address, and one on this computer no key", async () => {
    const dir = demoDir();
    const set = ["bmo", "set", dir, "--backend", "direct", "--provider", "openai-compatible", "--model", "llama3"];
    const missing = await dp(...set);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("Give the address of the server");
    const far = await dp(...set, "--endpoint", "https://models.example.com");
    expect(far.status).toBe(1);
    expect(far.stderr).toContain("--allow-custom-endpoint");
    expect(far.stderr).not.toContain("allowCustomEndpoint");

    const stand = await ollama(() => citedAnswer([{ text: "Two boxes talk to each other." }]));
    await ok(...set, "--endpoint", `${stand.endpoint}/v1`);
    const st = await ok("bmo", "status", dir);
    expect(st.stdout).toContain("credential:  (none needed)");
    expect(st.stdout).toContain("A run is possible.");
    const r = await ok("bmo", "run", "explain", dir, "--diagram", "landscape", "--yes-send");
    expect(r.stderr).toContain("Used 9321 input and 12 output tokens");
    expect(stand.requests.map((q) => q.url)).toEqual(["/v1/chat/completions"]);
  });
});

describe("dp bmo run", () => {
  async function enable(dir: string, endpoint: string, extra: string[] = []): Promise<void> {
    const r = await dp("bmo", "set", dir, "--enabled", "--backend", "direct", "--provider", "ollama", "--model", "llama3", "--endpoint", endpoint, ...extra);
    expect(r.status, r.stderr).toBe(0);
  }

  it("by default sends nothing: --yes-send writes BMO's handoff for the person's own agent instead", async () => {
    const dir = demoDir();
    const r = await dp("bmo", "run", "explain", dir, "--diagram", "landscape", "--yes-send");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe("Read architecture/import/handoff/bmo/prompt.md and follow it; write your answer to architecture/import/handoff/bmo/result.json.");
    expect(fs.existsSync(path.join(dir, "architecture", "import", "handoff", "bmo", "prompt.md"))).toBe(true);
    expect(runFiles(dir)).toEqual([]);
  });

  it("refuses while LLM use is explicitly off", async () => {
    const dir = demoDir();
    expect((await dp("bmo", "set", dir, "--disabled")).status).toBe(0);
    const r = await dp("bmo", "run", "explain", dir, "--diagram", "landscape");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("BMO cannot run: LLM use is off in the BMO settings.");
  });

  it("without --yes-send shows what would be sent and sends nothing (exit 1)", async () => {
    const dir = demoDir();
    const stand = await ollama(() => "never asked");
    await enable(dir, stand.endpoint);
    const r = await dp("bmo", "run", "explain", dir, "--diagram", "containers-internet-banking-system");
    expect(r.status).toBe(1);
    const host = new URL(stand.endpoint).host;
    expect(r.stderr).toContain(`task explain (template explain-diagram@${TEMPLATES["explain-diagram"].version}, prompt ${PROMPT_VERSION}) would be sent to ollama llama3 at ${host}.`);
    expect(r.stderr).toMatch(/Files in the prompt: 0\./);
    expect(r.stderr).toMatch(/Estimated input: about [\d,]+ tokens; limit not set \(a run takes at most [\d,]+\)\./);
    expect(r.stderr).toContain("Nothing was sent. Run the same command with --yes-send");
    expect(r.stdout).toBe("");
    expect(stand.requests).toEqual([]);
    expect(runFiles(dir)).toEqual([]);

    const shown = await dp("bmo", "run", "explain", dir, "--diagram", "landscape", "--show-prompt");
    expect(shown.status).toBe(1);
    expect(shown.stderr).toContain("--- system ---");
    expect(shown.stderr).toContain("Lens: Architect");
    expect(stand.requests).toEqual([]);
    // A wrong selector is a plain message, not a stack.
    const bad = await dp("bmo", "run", "explain", dir, "--diagram", "context-nowhere");
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/No diagram/);
    expect((await dp("bmo", "run", "nonsense", dir)).status).toBe(1);
  });

  it("with --yes-send sends exactly the shown prompt, prints a text answer to stdout, stores nothing but the run log", async () => {
    const dir = demoDir();
    const stand = await ollama(() => citedAnswer([{ text: "Two boxes talk to each other." }]));
    await enable(dir, stand.endpoint);
    const before = modelFiles(dir);
    const r = await dp("bmo", "run", "explain", dir, "--element", "api-application", "--lens", "overview", "--yes-send");
    expect(r.status, r.stderr).toBe(0);
    // Standard output: the statements shown, with their cite marks ("general": it names nothing from the material).
    expect(r.stdout).toBe("- Two boxes talk to each other. (general)\n");
    expect(r.stderr).toContain("BMO · ollama/llama3 · 0 of 1 statement cited · not checked by a person");
    expect(r.stderr).toContain("Used 9321 input and 12 output tokens");
    expect(stand.requests).toHaveLength(1);
    expect(stand.requests[0]!.url).toBe("/api/chat");
    expect(stand.requests[0]!.body.messages[1].content).toContain("Object: container api-application");
    expect(stand.requests[0]!.body.messages[1].content).toContain("Lens: Architect"); // the Overview lens is gone (Wave 26): asking for it means Architect
    expect(modelFiles(dir)).toEqual(before);
    const runs = runFiles(dir);
    expect(runs).toEqual(["1.json"]);
    const log = fs.readFileSync(path.join(dir, ".dp", "bmo", "runs", "1.json"), "utf-8");
    expect(JSON.parse(log)).toMatchObject({ task: "explain", provider: "ollama", model: "llama3", outcome: "ok", usage: { inputTokens: 9321, outputTokens: 12 } });
    expect(log).not.toContain("Two boxes");
    // The prompt is not in the log (the pack's manifest names what was left out, by ID, but not the text sent).
    expect(log).not.toContain("Object: container api-application");
  });

  it("describe-to-model reads --text-file and prints the new draft's ID; an unusable answer exits 1 with the text to paste back", async () => {
    const dir = demoDir();
    const file = path.join(dir, "description.txt");
    fs.writeFileSync(file, "Customers pay through the Ledger Service, which writes to the database.");
    const user = (note: string) => [{ kind: "user", note }];
    const good = JSON.stringify({
      schemaVersion: 1,
      level: "all",
      objects: [{ id: "ledger-service", type: "container", name: "Ledger Service", parent: "internet-banking-system", evidence: user("the Ledger Service") }],
      relationships: [{ source: "ledger-service", target: "database", description: "Writes ledger entries to", evidence: user("writes to the database") }],
    });
    let answer = good;
    const stand = await ollama(() => answer);
    await enable(dir, stand.endpoint);
    const r = await dp("bmo", "run", "describe-to-model", dir, "--text-file", file, "--yes-send");
    expect(r.status, r.stderr).toBe(0);
    const id = r.stdout.trim();
    expect(fs.existsSync(path.join(dir, "architecture", "drafts", id, "workspace.json"))).toBe(true);
    expect(stand.requests[0]!.body.format).toBeTruthy(); // the answer schema went along
    expect(stand.requests[0]!.body.messages[1].content).toContain("Ledger Service, which writes");
    const drafts = fs.readdirSync(path.join(dir, "architecture", "drafts"));

    answer = JSON.stringify({ schemaVersion: 1, level: "all", objects: [], relationships: [{ source: "nope", target: "database", description: "Uses" }] });
    const bad = await dp("bmo", "run", "describe-to-model", dir, "--text-file", file, "--yes-send");
    expect(bad.status).toBe(1);
    expect(bad.stdout).toBe("");
    expect(bad.stderr).toContain("could not be used");
    expect(bad.stderr).toContain("dP could not use your answer (task describe-to-model");
    expect(fs.readdirSync(path.join(dir, "architecture", "drafts"))).toEqual(drafts);
    expect(runFiles(dir)).toHaveLength(2);
  });

  it("propose-key-code prints the rows dP checked to stdout and the rest, with why, to stderr; nothing is pinned (Wave 5a)", async () => {
    const dir = demoDir();
    const session = "sample_code/payments/session.ts";
    const stand = await ollama(() =>
      citedAnswer([
        { text: "sessionUser checks the session of every request.", cites: [{ kind: "file", ref: session, lines: "7-11", quote: "sessionUser" }] },
        { text: "The orchestrator runs the payment.", cites: [{ kind: "file", ref: "sample_code/payments/orchestrator.ts", lines: "1-5", quote: "runPayment" }] },
      ]),
    );
    await enable(dir, stand.endpoint);
    const before = modelFiles(dir);
    const r = await dp("bmo", "run", "propose-key-code", dir, "--element", "payments-controller", "--yes-send");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`\nKey code to pin (checked by dP against the code that was sent):\n- ${session}: sessionUser (line 7)\n`);
    expect(r.stdout).not.toContain("orchestrator.ts:");
    expect(r.stderr).toContain("1 proposed key code row dP could not check (cannot be pinned):");
    expect(r.stderr).toMatch(/ {2}sample_code\/payments\/orchestrator\.ts: runPayment \(The cite does not hold: .+\)/);
    expect(r.stderr).toContain("Pin a row in the element's Key code section in dp serve.");
    expect(modelFiles(dir)).toEqual(before);
  });

  it("the preview prints file names and the prompt with what a terminal acts on as spaces", async () => {
    const dir = demoDir();
    const model = path.join(dir, "architecture/workspace.json");
    const paths = '[\\"sample_code/pipeline/mask_pii.py\\"]';
    const text = fs.readFileSync(model, "utf-8");
    expect(text).toContain(paths);
    fs.writeFileSync(model, text.replaceAll(paths, '[\\"sample_code/pipeline\\"]'));
    fs.writeFileSync(path.join(dir, "sample_code/pipeline/\u001b[1A\u001b[2Khidden.py"), "COLOUR = '\u001b[31mred'\n");
    const r = await dp("bmo", "run", "propose-key-code", dir, "--element", "pii-masker", "--show-prompt");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/^ {2}sample_code\/pipeline\/ \[1A \[2Khidden\.py {2}\d+ bytes/m);
    expect(r.stderr).toContain("COLOUR = ' [31mred'");
    expect(r.stderr).not.toContain("\u001b");
  });

  it("resolve-imports prints the rows dP checked to stdout and the rest, with why, to stderr; nothing is saved (Wave 5b)", async () => {
    const dir = demoDir();
    const importer = "sample_code/pipeline/mask_pii.py";
    const [events, logs] = ["sample_code/libs_events/common/masking.py", "sample_code/libs_logs/common/masking.py"];
    fs.writeFileSync(path.join(dir, importer), "import common.masking\nimport common.tools\n");
    for (const f of [events, logs, events.replace("masking", "tools"), logs.replace("masking", "tools")]) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), "def redact(value):\n    return value\n");
    }
    const two = (text: string, line: string, target: string) => ({
      text,
      cites: [
        { kind: "file" as const, ref: importer, lines: line },
        { kind: "file" as const, ref: target, lines: "1-2" },
      ],
    });
    const stand = await ollama(() => citedAnswer([two("It redacts an event.", "1", events), two("A file that was never sent.", "2", "sample_code/nope.py")]));
    await enable(dir, stand.endpoint);
    const before = modelFiles(dir);
    const r = await dp("bmo", "run", "resolve-imports", dir, "--element", "pii-masker", "--yes-send");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`\nWhich file each import means (checked by dP against the code that was sent):\n- ${importer}:1 imports "common.masking": ${events} (It redacts an event.)\n`);
    expect(r.stdout).not.toContain("nope.py");
    expect(r.stderr).toContain("1 answer about an import dP could not check:");
    expect(r.stderr).toMatch(/ {2}sample_code\/pipeline\/mask_pii\.py:2 imports "common\.tools" \(A cite does not hold: .+\)/);
    expect(r.stderr).toContain("This is only shown: dP draws no line from it and saves nothing.");
    expect(modelFiles(dir)).toEqual(before);
  });
});

describe("dp bmo eval", () => {
  const CASE = "explain/payments-service";
  const GOOD = (key: string) => path.resolve("demo", "bmo-eval", "answers", key, "good.txt");
  const evalPath = (dir: string, ...p: string[]) => path.join(dir, ".dp", "bmo", "eval", ...p);
  const previewHash = (dir: string): string => JSON.parse(fs.readFileSync(evalPath(dir, "preview", "eval.json"), "utf-8")).combinedHash;
  const reports = (dir: string) => (fs.existsSync(evalPath(dir)) ? fs.readdirSync(evalPath(dir)).filter((f) => f.endsWith(".json")) : []);
  const readReport = (dir: string) => JSON.parse(fs.readFileSync(evalPath(dir, reports(dir)[0]!), "utf-8"));
  async function enable(dir: string, endpoint: string): Promise<void> {
    const r = await dp("bmo", "set", dir, "--enabled", "--backend", "direct", "--provider", "ollama", "--model", "llama3", "--endpoint", endpoint);
    expect(r.status, r.stderr).toBe(0);
  }

  it("--preview with the default handoff settings writes each case folder and eval.json, and sends nothing", async () => {
    const dir = demoDir();
    const r = await dp("bmo", "eval", dir, "--task", "challenge", "--preview");
    expect(r.status, r.stderr).toBe(0);
    const keys = ["challenge/components-payments-service", "challenge/containers-internet-banking-system"];
    for (const k of keys) for (const f of ["prompt.md", "handoff.json"]) expect(fs.existsSync(evalPath(dir, "preview", k, f)), `${k}/${f}`).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(evalPath(dir, "preview", "eval.json"), "utf-8"));
    expect(manifest.combinedHash).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.cases.map((c: { case: string }) => c.case)).toEqual(keys);
    expect(r.stderr).toContain(manifest.combinedHash);
    expect(reports(dir)).toEqual([]);
    expect(runFiles(dir)).toEqual([]);
  });

  it("without a mode, with two modes or with an unknown case it exits 1 and writes nothing", async () => {
    const dir = demoDir();
    const none = await dp("bmo", "eval", dir, "--case", CASE);
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("Nothing was sent and nothing was written");
    const two = await dp("bmo", "eval", dir, "--case", CASE, "--preview", "--canned");
    expect(two.status).toBe(1);
    const unknown = await dp("bmo", "eval", dir, "--case", "explain/not-a-case", "--preview");
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain("There is no case");
    expect(fs.existsSync(evalPath(dir))).toBe(false);
    expect(fs.existsSync(path.join(dir, ".dp", "bmo"))).toBe(false);
  });

  it("a case over the typed context window is said in the preview, is not sent and makes the send exit 1", async () => {
    const dir = demoDir();
    const stand = await ollama(() => "never asked");
    await enable(dir, stand.endpoint);
    expect((await dp("bmo", "set", dir, "--context-window", "1024")).status).toBe(0);
    const pre = await dp("bmo", "eval", dir, "--case", CASE, "--preview");
    expect(pre.status, pre.stderr).toBe(0);
    expect(pre.stderr).toContain("1 prompt is larger than the model's context window and will not be sent.");
    const r = await dp("bmo", "eval", dir, "--case", CASE, "--yes-send", previewHash(dir), "--json");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("1 prompt is larger than the model's context window and was not sent.");
    expect((JSON.parse(r.stdout).rows as { reply: string }[]).map((x) => x.reply)).toEqual(["too-large"]);
    expect(stand.requests).toEqual([]);
  });

  it("a prompt the model's server read only in part is not called unsent", async () => {
    const dir = demoDir();
    const stand = await ollama(() => fs.readFileSync(GOOD("challenge/components-payments-service"), "utf-8"), undefined, { read: 50 });
    await enable(dir, stand.endpoint);
    await dp("bmo", "eval", dir, "--case", CASE, "--preview");
    const r = await dp("bmo", "eval", dir, "--case", CASE, "--yes-send", previewHash(dir));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("The model's server refused 1 prompt as too long, or read only part of it.");
    expect(r.stderr).not.toContain("was not sent");
    expect(stand.requests).toHaveLength(1);
  });

  it("a wrong hash sends nothing; the right hash sends one request per case, writes a report and one run record each", async () => {
    const dir = demoDir();
    const stand = await ollama(() => fs.readFileSync(GOOD("challenge/components-payments-service"), "utf-8"));
    await enable(dir, stand.endpoint);
    const pre = await dp("bmo", "eval", dir, "--task", "challenge", "--preview");
    expect(pre.status, pre.stderr).toBe(0);
    expect(stand.requests).toHaveLength(0);
    const hash = previewHash(dir);
    const wrong = await dp("bmo", "eval", dir, "--task", "challenge", "--yes-send", "0".repeat(40));
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain("Nothing was sent");
    expect(stand.requests).toHaveLength(0);
    expect(reports(dir)).toEqual([]);
    const sent = await dp("bmo", "eval", dir, "--task", "challenge", "--yes-send", hash);
    expect(sent.status, sent.stderr).toBe(0);
    expect(stand.requests).toHaveLength(2);
    expect(reports(dir)).toHaveLength(1);
    expect(readReport(dir).rows).toHaveLength(2);
    expect(readReport(dir).combinedHash).toBe(hash);
    const runs = runFiles(dir);
    expect(runs).toHaveLength(2);
    for (const f of runs) expect(JSON.parse(fs.readFileSync(path.join(dir, ".dp", "bmo", "runs", f), "utf-8")).eval).toBe(hash);
    expect(stand.requests.every((r) => r.url === "/api/chat")).toBe(true);
  });

  it("a handoff round trip scores a copied good answer full and a case without a result as no-answer (exit 0)", async () => {
    const dir = demoDir();
    const key = "challenge/components-payments-service";
    expect((await dp("bmo", "eval", dir, "--task", "challenge", "--preview")).status).toBe(0);
    fs.copyFileSync(GOOD(key), evalPath(dir, "preview", key, "result.json"));
    const r = await dp("bmo", "eval", dir, "--task", "challenge", "--yes-send", previewHash(dir), "--json");
    expect(r.status, r.stderr).toBe(0);
    const rows = JSON.parse(r.stdout).rows as { case: string; reply: string; full: boolean }[];
    expect(rows.find((x) => x.case === key)).toMatchObject({ reply: "complete", full: true });
    expect(rows.find((x) => x.case !== key)).toMatchObject({ reply: "no-answer", full: false });
    expect(reports(dir)).toHaveLength(1);
    expect(runFiles(dir)).toEqual([]);
  });

  it("a preview with --task then a send without it is refused", async () => {
    const dir = demoDir();
    expect((await dp("bmo", "eval", dir, "--task", "challenge", "--preview")).status).toBe(0);
    const r = await dp("bmo", "eval", dir, "--yes-send", previewHash(dir));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Nothing was sent");
    expect(reports(dir)).toEqual([]);
  });

  it("a second preview keeps a result.json whose prompt is unchanged", async () => {
    const dir = demoDir();
    expect((await dp("bmo", "eval", dir, "--case", CASE, "--preview")).status).toBe(0);
    const result = evalPath(dir, "preview", CASE, "result.json");
    fs.copyFileSync(GOOD(CASE), result);
    expect((await dp("bmo", "eval", dir, "--case", CASE, "--preview")).status).toBe(0);
    expect(fs.readFileSync(result, "utf-8")).toBe(fs.readFileSync(GOOD(CASE), "utf-8"));
    // a preview of another case leaves this case's folder and its result.json; eval.json lists only the new preview
    expect((await dp("bmo", "eval", dir, "--case", "ask/overview", "--preview")).status).toBe(0);
    expect(fs.readFileSync(result, "utf-8")).toBe(fs.readFileSync(GOOD(CASE), "utf-8"));
    expect(fs.existsSync(evalPath(dir, "preview", "ask/overview", "prompt.md"))).toBe(true);
    expect(JSON.parse(fs.readFileSync(evalPath(dir, "preview", "eval.json"), "utf-8")).cases.map((c: { case: string }) => c.case)).toEqual(["ask/overview"]);
  });

  it("a filtered preview removes only folders of cases that match the filter and are no longer cases", async () => {
    const dir = demoDir();
    expect((await dp("bmo", "eval", dir, "--case", CASE, "--preview")).status).toBe(0);
    const result = evalPath(dir, "preview", CASE, "result.json");
    fs.copyFileSync(GOOD(CASE), result);
    // folders dp wrote for cases that were removed since: one of the filtered task, one of another task
    for (const gone of ["challenge/removed-case", "explain/removed-case"]) {
      fs.mkdirSync(evalPath(dir, "preview", gone), { recursive: true });
      fs.copyFileSync(evalPath(dir, "preview", CASE, "handoff.json"), evalPath(dir, "preview", gone, "handoff.json"));
      fs.writeFileSync(evalPath(dir, "preview", gone, "result.json"), "{}");
    }
    const r = await dp("bmo", "eval", dir, "--task", "challenge", "--preview");
    expect(r.status, r.stderr).toBe(0);
    expect(fs.existsSync(evalPath(dir, "preview", "challenge/removed-case"))).toBe(false);
    expect(fs.existsSync(evalPath(dir, "preview", "explain/removed-case", "result.json"))).toBe(true);
    expect(fs.readFileSync(result, "utf-8")).toBe(fs.readFileSync(GOOD(CASE), "utf-8"));
    // an unfiltered preview takes away what is no longer a case, and keeps the result of an unchanged prompt
    expect((await dp("bmo", "eval", dir, "--preview")).status).toBe(0);
    expect(fs.existsSync(evalPath(dir, "preview", "explain/removed-case"))).toBe(false);
    expect(fs.readFileSync(result, "utf-8")).toBe(fs.readFileSync(GOOD(CASE), "utf-8"));
  });

  it("a send that stops early exits 1: two backend failures in a row stop it and the rest are not run", async () => {
    const dir = demoDir();
    const stand = await ollama(() => "", 400);
    await enable(dir, stand.endpoint);
    expect((await dp("bmo", "eval", dir, "--task", "explain", "--preview")).status).toBe(0);
    const r = await dp("bmo", "eval", dir, "--task", "explain", "--yes-send", previewHash(dir), "--json");
    expect(r.status).toBe(1);
    expect(stand.requests).toHaveLength(2);
    expect((JSON.parse(r.stdout).rows as { reply: string }[]).map((x) => x.reply)).toEqual(["error", "error", ...Array(8).fill("not-run")]);
    expect(r.stderr).toContain("The run stopped at explain/call-payment-refused: the backend failed twice in a row");
    expect(r.stderr).toContain("8 cases were not run");
    expect(reports(dir)).toHaveLength(1);
  });

  it("the printed send command quotes a path a shell would split", async () => {
    const dir = path.join(demoDir(), "it's here");
    fs.mkdirSync(dir);
    const r = await dp("bmo", "eval", dir, "--case", CASE, "--preview");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain(`--case explain/payments-service --yes-send ${previewHash(dir)} '${dir.replace("it's", `it'\\''s`)}'`);
  });

  it("--canned exits 0 with no settings and writes nothing", async () => {
    const dir = demoDir();
    const r = await dp("bmo", "eval", "--canned", "--case", CASE);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("payments-service");
    const all = await dp("bmo", "eval", dir, "--canned", "--task", "suggest-labels");
    expect(all.status, all.stderr).toBe(0);
    expect(fs.existsSync(path.join(dir, ".dp"))).toBe(false);
  });

  describe("never writes or deletes through a link", () => {
    /** A folder beside the project that a link may point at: `a/b/file.txt` and an `explain/x/` with a handoff.json. */
    function victim(base: string): { dir: string; snapshot: () => string[] } {
      const v = path.join(base, "victim");
      fs.mkdirSync(path.join(v, "a", "b"), { recursive: true });
      fs.writeFileSync(path.join(v, "a", "b", "file.txt"), "keep me");
      fs.mkdirSync(path.join(v, "explain", "x"), { recursive: true });
      fs.writeFileSync(path.join(v, "explain", "x", "handoff.json"), JSON.stringify({ task: "explain", promptVersion: PROMPT_VERSION, output: "text", hash: "0", files: [] }));
      const snapshot = () => fs.readdirSync(v, { recursive: true, encoding: "utf-8" }).sort();
      return { dir: v, snapshot };
    }
    /** A project folder (no model needed) inside a fresh temporary folder, with a victim beside it. */
    function project(): { dir: string; v: ReturnType<typeof victim> } {
      const base = demoDir();
      const dir = path.join(base, "project");
      fs.mkdirSync(dir);
      return { dir, v: victim(base) };
    }

    it("refuses a preview when .dp/bmo/eval/preview is a link, and leaves what it leads to as it was", async () => {
      const { dir, v } = project();
      fs.mkdirSync(evalPath(dir), { recursive: true });
      fs.symlinkSync(v.dir, evalPath(dir, "preview"));
      const before = v.snapshot();
      const r = await dp("bmo", "eval", dir, "--preview");
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("is a link");
      expect(v.snapshot()).toEqual(before);
      expect(fs.readFileSync(path.join(v.dir, "a", "b", "file.txt"), "utf-8")).toBe("keep me");
      expect(fs.existsSync(path.join(v.dir, "explain", "x", "handoff.json"))).toBe(true);
      expect(fs.existsSync(path.join(v.dir, "eval.json"))).toBe(false);
    });

    it("refuses a preview when .dp itself is a link", async () => {
      const { dir, v } = project();
      fs.symlinkSync(v.dir, path.join(dir, ".dp"));
      const before = v.snapshot();
      const r = await dp("bmo", "eval", dir, "--preview");
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("is a link");
      expect(v.snapshot()).toEqual(before);
    });

    it("with a linked .dp/bmo/eval, --canned still runs (it writes nothing) but --preview and --yes-send refuse", async () => {
      const { dir, v } = project();
      fs.mkdirSync(path.join(dir, ".dp", "bmo"), { recursive: true });
      fs.symlinkSync(v.dir, evalPath(dir));
      const before = v.snapshot();
      const canned = await dp("bmo", "eval", dir, "--canned", "--case", CASE);
      expect(canned.status, canned.stderr).toBe(0);
      const pre = await dp("bmo", "eval", dir, "--case", CASE, "--preview");
      expect(pre.status).toBe(1);
      expect(pre.stderr).toContain("is a link");
      const hash = /Combined hash: ([0-9a-f]{40})/.exec(pre.stderr)?.[1];
      expect(hash).toBeDefined();
      const send = await dp("bmo", "eval", dir, "--case", CASE, "--yes-send", hash!);
      expect(send.status).toBe(1);
      expect(send.stderr).toContain("is a link");
      expect(v.snapshot()).toEqual(before);
      expect(fs.readdirSync(path.join(dir, ".dp", "bmo"))).toEqual(["eval"]);
    });

    it("a re-preview leaves a linked case folder and a folder dP did not write", async () => {
      const { dir, v } = project();
      expect((await dp("bmo", "eval", dir, "--case", CASE, "--preview")).status).toBe(0);
      fs.symlinkSync(path.join(v.dir, "explain", "x"), evalPath(dir, "preview", "explain", "linked-case"));
      fs.mkdirSync(evalPath(dir, "preview", "explain", "not-dps"));
      fs.writeFileSync(evalPath(dir, "preview", "explain", "not-dps", "notes.txt"), "mine");
      const before = v.snapshot();
      const r = await dp("bmo", "eval", dir, "--task", "explain", "--preview");
      expect(r.status, r.stderr).toBe(0);
      expect(fs.lstatSync(evalPath(dir, "preview", "explain", "linked-case")).isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(evalPath(dir, "preview", "explain", "not-dps", "notes.txt"), "utf-8")).toBe("mine");
      expect(v.snapshot()).toEqual(before);
    });
  });
});

describe("dp bmo run: the reviews", () => {
  const run = (dir: string, task: string, ...args: string[]) => dp("bmo", "run", task, dir, ...args);
  const promptIn = (dir: string) => fs.readFileSync(path.join(dir, "architecture", "import", "handoff", "bmo", "prompt.md"), "utf-8");
  const answerIn = (dir: string, body: unknown) => fs.writeFileSync(path.join(dir, "architecture", "import", "handoff", "bmo", "result.json"), JSON.stringify(body));
  /** A reference note as the store reads it, marked for review or not. */
  const note = (dir: string, slug: string, check: boolean) => {
    fs.mkdirSync(path.join(dir, "architecture", "reference"), { recursive: true });
    fs.writeFileSync(path.join(dir, "architecture", "reference", `${slug}.md`), `---\nkind: anti-pattern\ncheck: ${check}\n---\n\n# Note ${slug}\n\n## Signs to look for\n\n- A sign.\n`);
  };

  it("says which options name the part, in the words of the command", async () => {
    const dir = demoDir({ withSampleDraft: true });
    const said = async (task: string, ...args: string[]) => {
      const r = await run(dir, task, ...args);
      expect(r.status).toBe(1);
      expect(r.stderr).not.toMatch(/"(element|diagram|refs|changes)"/);
      return r.stderr;
    };
    const one = "exactly one of --element ID (a software system, a container or a component), --diagram KEY or --relationship ID.";
    expect(await said("antipattern-review")).toContain(`Say which part of the design to look at: ${one}`);
    expect(await said("check-decisions", "--draft", "tell-customers-when-a-payment-is-held")).toContain("What a draft changes is looked at in the app; --draft ID only says which model is read.");
    expect(await said("antipattern-review", "--element", "api-application", "--diagram", "landscape")).toContain(`Choose one part of the design: ${one}`);
    expect(await said("propose-ratings", "--diagram", "landscape")).toContain("Stars are proposed for one element at a time: say which with --element ID");
  });

  it("looks for dP's own list when no reference note is marked for review", async () => {
    const dir = demoDir();
    note(dir, "unmarked", false);
    const r = await run(dir, "antipattern-review", "--element", "api-application", "--yes-send");
    expect(r.status, r.stderr).toBe(0);
    expect(promptIn(dir)).toContain("### list:no-clear-job");
    expect(promptIn(dir)).not.toContain("### note-1");
  });

  it("looks for the notes marked for review, and refuses more of them than one request asks about", async () => {
    const dir = demoDir();
    note(dir, "marked", true);
    expect((await run(dir, "antipattern-review", "--element", "api-application", "--yes-send")).status).toBe(0);
    expect(promptIn(dir)).toContain("Problem: Note marked");
    expect(promptIn(dir)).not.toContain("### list:");

    for (let i = 0; i < 20; i++) note(dir, `more-${i}`, true);
    const r = await run(dir, "antipattern-review", "--element", "api-application");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('21 reference notes are marked "Pre-selected for review"');
    expect(r.stderr).toContain("--entries note:");
  });

  it("prints a row for each problem with dP's own word and where the two do not agree", async () => {
    const dir = demoDir();
    const args = ["--element", "api-application", "--entries", "list:loop, list:no-owner"];
    expect((await run(dir, "antipattern-review", ...args, "--yes-send")).status).toBe(0);
    answerIn(dir, { results: [{ entry: "list:loop", verdict: "not-found", statements: [] }], unknowns: [] });
    const r = await run(dir, "antipattern-review", ...args, "--read-result");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("**Not found**\n  - dP's own check: found, and it is acknowledged: ");
    expect(r.stdout).toContain('  - dP\'s own check found something here, which is acknowledged; BMO says "Not found".');
    expect(r.stdout).toContain("A container has no owner: no answer\n  - dP's own check: has no check for this");
    expect(r.stderr).toContain("! A container has no owner: No answer.");
  });

  it("does not write over an answer to another prompt that nobody has read, keeps one to the same prompt, and makes room once it was read", async () => {
    const dir = demoDir();
    const loop = ["--element", "api-application", "--entries", "list:loop"];
    const owner = ["--element", "api-application", "--entries", "list:no-owner"];
    const result = path.join(dir, "architecture", "import", "handoff", "bmo", "result.json");
    const send = (args: string[]) => run(dir, "antipattern-review", ...args, "--yes-send");
    const read = (args: string[]) => run(dir, "antipattern-review", ...args, "--read-result");
    expect((await send(loop)).stderr).not.toContain("already lies there");
    answerIn(dir, { results: [{ entry: "list:loop", verdict: "not-found", statements: [] }], unknowns: [] });
    const prompt = promptIn(dir);
    const r = await send(owner);
    expect([r.status, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toContain("architecture/import/handoff/bmo/result.json holds an agent's answer to another prompt, and writing this one would delete it. Nothing was written.");
    expect(r.stderr).toContain("or delete the file");
    expect([promptIn(dir), fs.existsSync(result)]).toEqual([prompt, true]);
    // Beside a prompt that dp cannot tell to be its own, as after the project was moved, it can still be read.
    const beside = path.join(path.dirname(result), "handoff.json");
    const manifest = fs.readFileSync(beside, "utf-8");
    fs.writeFileSync(beside, JSON.stringify({ ...JSON.parse(manifest), seal: "0".repeat(64) }));
    const moved = await send(loop);
    expect([moved.status, moved.stdout]).toEqual([1, ""]);
    expect(moved.stderr).toContain("holds an answer to this same prompt, but dP cannot tell that your own agent wrote it");
    expect(moved.stderr).toContain("Read it with the same command and --read-result, or delete the file.");
    const trusted = await read(loop);
    expect([trusted.status, trusted.stderr]).toEqual([0, expect.stringContaining("Trust it only as far as you trust where it came from.")]);
    fs.writeFileSync(beside, manifest);
    // Read with another command: which way out there is, and that writing again is not the first step.
    expect((await read(owner)).stderr).toContain("read the answer that is there with the command it was asked with. If the project changed since, dP cannot read it any more: delete");
    const same = await send(loop);
    expect(same.stderr).toContain("An answer to this same prompt already lies there and was kept");
    const own = await read(loop);
    expect([own.status, own.stderr]).toEqual([0, expect.not.stringContaining("Trust it only")]);
    expect((await send(owner)).status).toBe(0);
    expect(fs.existsSync(result)).toBe(false);
    // One that dp could not use makes room as well.
    answerIn(dir, { nothing: true });
    expect((await read(owner)).status).toBe(1);
    expect((await send(loop)).status).toBe(0);
    expect(fs.existsSync(result)).toBe(false);
    // The answer to a question of the app is asked about in the same way, and deleting the file makes room.
    const at = path.join(path.dirname(result), "handoff.json");
    fs.writeFileSync(at, JSON.stringify({ ...JSON.parse(fs.readFileSync(at, "utf-8")), tag: "0123456789ab", conversation: "talk-1" }));
    answerIn(dir, { dp: "0123456789ab" });
    expect((await send(loop)).stderr).toContain("holds an agent's answer to another prompt");
    fs.rmSync(result);
    expect((await send(loop)).status).toBe(0);
  });

  it("asks about the decisions chosen, and refuses a note and a flag it cannot use", async () => {
    const dir = demoDir();
    expect((await run(dir, "check-decisions", "--element", "api-application", "--decisions", "7", "--yes-send")).status).toBe(0);
    const toCheck = promptIn(dir).split('<<<DATA name="to-check"')[1];
    expect(toCheck).toContain("### Decision 0007");
    expect(toCheck).not.toContain("### Decision 0005");
    answerIn(dir, { results: [{ entry: "0007", verdict: "holds", statements: [] }], unknowns: [] });
    const held = await run(dir, "check-decisions", "--element", "api-application", "--decisions", "7", "--read-result");
    expect(held.stdout).toContain("- Decision 0007: Keep sessions in the shared Redis cache: **Holds**\n");
    // A line goes the same way as a selected one.
    expect((await run(dir, "check-decisions", "--relationship", "event-publisher--payment-events", "--decisions", "2", "--yes-send")).status).toBe(0);
    expect(promptIn(dir)).toContain("event-publisher--payment-events");
    const unknown = await run(dir, "antipattern-review", "--element", "api-application", "--entries", "note:nope");
    expect(unknown.stderr).toContain('There is no reference note "nope" among this project\'s own notes');
    const wrong = await run(dir, "explain", "--diagram", "landscape", "--entries", "list:loop");
    expect(wrong.stderr).toContain('"entries" is only for the task "antipattern-review".');
  });
});
