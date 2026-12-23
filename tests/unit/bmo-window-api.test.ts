/** Wave 14a over the HTTP API: the limits of a window, the size edge, a preview gone stale, windows kept per model, POST /api/bmo/runtime and an openai-compatible server's key. */

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { knownWindow, limitsFor } from "../../src/assistant/contextWindow.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { LLM_OFF, parseSettings, windowOf } from "../../src/assistant/settings.js";
import type { Fetch } from "../../src/core/util.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, tmpDir, writeTestUsers, type Res } from "./helpers.js";

const EXPLAIN = { task: "explain", diagram: "containers-internet-banking-system", lens: "architect" };
const OLLAMA = { enabled: true, backend: "direct", provider: "ollama", model: "m" };

const writeBmo = (dir: string, v: object) => {
  fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), JSON.stringify(v));
};

/** A project with these BMO settings, and a `fetch` that answers like a model server and records each call. */
function app(v: object) {
  const dir = demoDir();
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetch: Fetch = (url, init) => {
    calls.push({ url, headers: init.headers });
    const content = citedAnswer([{ text: "one" }]);
    const body = url.endsWith("/v1/chat/completions")
      ? { choices: [{ message: { content }, finish_reason: "stop" }] }
      : url.endsWith("/api/chat")
        ? { model: "m", message: { role: "assistant", content }, done: true, done_reason: "stop", eval_count: 1 }
        : {};
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  };
  writeBmo(dir, v);
  const sent = () => calls.filter((c) => /\/(api\/chat|chat\/completions)$/.test(c.url)).length;
  return { dir, calls, sent, c: client(dir, { fetch }) };
}

describe("what a window leaves", () => {
  it.each([
    [1_024, 500, 256, 103, 665],
    [1_024, 32_000, 256, 103, 665],
    [4_096, 500, 500, 410, 3_186],
    [4_096, 32_000, 1_024, 410, 2_662],
    [32_768, 500, 500, 3_277, 28_991],
    [32_768, 32_000, 8_192, 3_277, 21_299],
    [200_000, 500, 500, 20_000, 179_500],
    [200_000, 32_000, 32_000, 20_000, 148_000],
    [1_000_000, 500, 500, 100_000, 899_500],
    [1_000_000, 32_000, 32_000, 100_000, 868_000],
  ])("of %i tokens with a task cap of %i: reply %i, margin %i, input %i", (tokens, task, reply, spare, input) => {
    const l = limitsFor({ tokens, source: "typed" }, { task });
    expect(l).toEqual({ window: { tokens, source: "typed" }, inputTokens: input, replyTokens: reply, spareTokens: spare });
    expect(l.inputTokens).toBeGreaterThan(0);
    expect(l.inputTokens + l.replyTokens + l.spareTokens).toBe(tokens);
  });

  it("a model or provider named like a member of every object has no window", () => {
    for (const [p, m] of [
      ["__proto__", "x"],
      ["constructor", "name"],
      ["openai", "constructor"],
      ["anthropic", "__proto__"],
      ["ollama", "toString"],
    ])
      expect(knownWindow(p!, m!)).toBeNull();
    for (const model of ["constructor", "toString"]) {
      expect(windowOf(parseSettings({ ...OLLAMA, model, contextWindows: { "ollama/m": 8_192 } }).settings!), model).toBeNull();
    }
  });
});

describe("a window typed for one model or route", () => {
  it("does not count for another, counts again when changed back, and saving through the API keeps the others", async () => {
    const windows = { "ollama/a": 8_192, "anthropic/a": 50_000, handoff: 20_000 };
    const { dir, c } = app({ ...OLLAMA, model: "a", contextWindows: windows });
    const save = async (over: object) => {
      const st = await ok(c.get("/api/bmo"));
      return ok(c.put("/api/bmo/settings", { ...st.settings, ...over }));
    };
    const typed = (tokens: number) => ({ tokens, source: "typed" });
    expect((await ok(c.get("/api/bmo"))).window).toEqual(typed(8_192));
    expect(await save({ model: "b" })).toMatchObject({ windowKey: "ollama/b", window: null });
    expect(await save({ provider: "anthropic", model: "a" })).toMatchObject({ windowKey: "anthropic/a", window: typed(50_000) });
    expect(await save({ backend: "handoff" })).toMatchObject({ windowKey: "handoff", window: typed(20_000) });
    const command = await save({ backend: "command", command: { argv: ["my-agent", "--model", "x"] } });
    expect(command).toMatchObject({ windowKey: expect.stringMatching(/^command\/[0-9a-f]{16}$/), window: null });
    const key = command.windowKey as string;
    expect(await save({ contextWindows: { ...windows, [key]: 4_096 } })).toMatchObject({ window: typed(4_096) });
    // Another argument list is another route; only a changed timeout is not.
    expect((await save({ command: { argv: ["my-agent", "--model", "y"] } })).window).toBeNull();
    expect((await save({ command: { argv: ["my-agent", "--model", "x"], timeoutSeconds: 30 } })).window).toEqual(typed(4_096));
    expect(await save({ backend: "direct", provider: "ollama", model: "a" })).toMatchObject({ window: typed(8_192) });
    expect(JSON.parse(fs.readFileSync(path.join(dir, ".dp", "bmo.json"), "utf-8")).contextWindows).toEqual({ ...windows, [key]: 4_096 });
  });

  it("a settings file without the new fields opens and is saved without gaining them", async () => {
    const { dir, c } = app({ enabled: true, backend: "handoff" });
    const st = await ok(c.get("/api/bmo"));
    expect(st).toMatchObject({ windowKey: "handoff", window: null });
    await ok(c.put("/api/bmo/settings", st.settings));
    const saved = JSON.parse(fs.readFileSync(path.join(dir, ".dp", "bmo.json"), "utf-8"));
    expect(saved).not.toHaveProperty("contextWindows");
    expect(saved).not.toHaveProperty("keepAliveSeconds");
  });
});

describe("the edge of the window", () => {
  it("a prompt of exactly the input limit is sent; one token more is refused with 413 and not sent", async () => {
    const { dir, sent, c } = app(OLLAMA);
    // describe-to-model sends the model and the description whole, so its size does not depend on the window.
    const req = (chars: number) => ({ task: "describe-to-model", text: "word ".repeat(chars / 5 + 1).slice(0, chars) });
    const sizeOf = async (chars: number) => (await ok(c.post("/api/bmo/preview", req(chars)))).estTokens as number;
    let window = 1_024;
    const base = await sizeOf(400);
    while (limitsFor({ tokens: window, source: "typed" }, { task: 32_000 }).inputTokens < base + 20) window += 1;
    writeBmo(dir, { ...OLLAMA, contextWindows: { "ollama/m": window } });
    const limit = limitsFor({ tokens: window, source: "typed" }, { task: 32_000 }).inputTokens;
    let chars = 400;
    for (let i = 0; i < 4 && (await sizeOf(chars)) !== limit; i++) chars += (limit - (await sizeOf(chars))) * 4;

    const at = await ok(c.post("/api/bmo/preview", req(chars)));
    expect([at.estTokens, at.maxInputTokens]).toEqual([limit, limit]);
    const accepted = await c.post("/api/bmo/run", { ...req(chars), hash: at.hash });
    expect(accepted.status).not.toBe(413);
    expect(sent()).toBe(1);

    const over = await ok(c.post("/api/bmo/preview", req(chars + 4)));
    expect([over.estTokens, over.maxInputTokens]).toEqual([limit + 1, limit]);
    const refused = await c.post("/api/bmo/run", { ...req(chars + 4), hash: over.hash });
    expect(refused.status).toBe(413);
    expect(refused.json().detail).toContain(`at most ${limit.toLocaleString("en-US")} fit`);
    expect(sent()).toBe(1);
  });

  it.each([
    ["the chat", { task: "ask", text: "What talks to the database?", diagram: EXPLAIN.diagram, lens: "architect" }, "Name the objects you mean"],
    ["an import level", { task: "import-level", level: "c2" }, "The model as text, the intake and the feedback always go in whole"],
  ])("%s over the window is refused with the size, the window, its source and what to narrow", async (_what, sel, narrow) => {
    const { sent, c } = app({ ...OLLAMA, contextWindows: { "ollama/m": 1_024 } });
    await ok(c.post("/api/import/scan"));
    const pv = await ok(c.post("/api/bmo/preview", sel));
    const r = await c.post("/api/bmo/run", { ...sel, hash: pv.hash });
    expect(r.status, r.text).toBe(413);
    const detail = r.json().detail as string;
    for (const fact of [`about ${(pv.estTokens as number).toLocaleString("en-US")} tokens`, "1,024 tokens (set in the BMO settings)", "a larger context window", narrow])
      expect(detail).toContain(fact);
    expect(sent()).toBe(0);
  });

  it("the Import page's handoff route refuses a prompt over the window typed for the handoff, and writes nothing", async () => {
    const { dir, c } = app({ enabled: true, backend: "handoff", contextWindows: { handoff: 1_024 } });
    await ok(c.post("/api/import/scan"));
    const prompt = path.join(dir, "architecture", "import", "handoff", "prompt.md");
    const r = await c.post("/api/import/handoff", { task: "import-level", level: "c2" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("1,024 tokens (set in the BMO settings)");
    expect(fs.existsSync(prompt)).toBe(false);
    writeBmo(dir, { enabled: true, backend: "handoff", contextWindows: { handoff: 200_000 } });
    await ok(c.post("/api/import/handoff", { task: "import-level", level: "c2" }));
    expect(fs.existsSync(prompt)).toBe(true);
  });
});

describe("a preview gone stale", () => {
  const base = { ...OLLAMA, contextWindows: { "ollama/m": 32_768 }, keepAliveSeconds: 60 };

  it.each([
    ["another window", { contextWindows: { "ollama/m": 32_000 } }],
    ["no window", { contextWindows: undefined }],
    ["another reply share", { maxOutputTokens: 1_000 }],
    ["another keep-alive", { keepAliveSeconds: 0 }],
    ["no keep-alive", { keepAliveSeconds: undefined }],
  ])("%s between preview and run: 409 and nothing is sent", async (_what, change) => {
    const { dir, sent, c } = app(base);
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    expect((await ok(c.post("/api/bmo/preview", EXPLAIN))).hash).toBe(pv.hash);
    writeBmo(dir, { ...base, ...change });
    const r = await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash });
    expect(r.status, r.text).toBe(409);
    expect(r.json().stale).toBe(true);
    expect(sent()).toBe(0);
    writeBmo(dir, base);
    await ok(c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash }));
    expect(sent()).toBe(1);
  });
});

describe("an openai-compatible server through the API", () => {
  it("gets no key when none is named, whatever keys are stored", async () => {
    const { calls, sent, c } = app({ enabled: true, backend: "direct", provider: "openai-compatible", model: "qwen3", endpoint: "http://127.0.0.1:8080/v1/" });
    for (const provider of ["openai", "anthropic", "openai-compatible"]) await ok(c.post("/api/credentials", { name: `${provider}-key`, provider, value: `sk-PLANTED-${provider}-0123456789` }));
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    expect(pv).toMatchObject({ limits: null, destination: { provider: "openai-compatible", model: "qwen3", host: "127.0.0.1:8080" } });
    await ok(c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash }));
    expect(sent()).toBe(1);
    expect(calls.map((x) => x.url)).toEqual(["http://127.0.0.1:8080/v1/chat/completions"]);
    expect(calls[0]!.headers).not.toHaveProperty("authorization");
    expect(JSON.stringify(calls)).not.toContain("PLANTED");
  });
});

describe("POST /api/bmo/runtime", () => {
  const servers: http.Server[] = [];
  afterEach(() => {
    for (const s of servers.splice(0)) {
      s.closeAllConnections();
      s.close();
    }
  });
  const serve = async (h: http.RequestListener) => {
    const s = http.createServer(h);
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  };
  const PAGE = "INTERNAL-ADMIN-PAGE";
  /** A project on Ollama at `endpoint`, over a real connection. */
  const at = (endpoint: string) => {
    const dir = demoDir();
    writeBmo(dir, { ...OLLAMA, endpoint });
    return client(dir);
  };
  const reasonOf = async (r: Promise<Res>) => {
    const res = await r;
    expect(res.status, res.text).toBe(200);
    expect(res.text).not.toContain(PAGE);
    expect(res.json()).toMatchObject({ window: null, loaded: null, gpuPercent: null, loadedContext: null });
    return res.json().reason as string;
  };

  it("a server that is down, slow, redirects or sends HTML gives a reason with none of its text", async () => {
    const gone = await serve((_, res) => res.end());
    servers.at(-1)!.close();
    expect(await reasonOf(at(gone).post("/api/bmo/runtime", {}))).toMatch(/^dp could not reach Ollama at 127\.0\.0\.1:\d+, or it gave no answer in time\.$/);
    const html = await serve((_, res) => res.writeHead(200, { "content-type": "text/html" }).end(`<html>${PAGE}</html>`));
    expect(await reasonOf(at(html).post("/api/bmo/runtime", {}))).toMatch(/did not answer in the format Ollama uses/);
    let followed = 0;
    const target = await serve((_, res) => {
      followed++;
      res.end(PAGE);
    });
    const redirect = await serve((_, res) => res.writeHead(302, { location: `${target}/${PAGE}` }).end(PAGE));
    expect(await reasonOf(at(redirect).post("/api/bmo/runtime", {}))).toMatch(/could not reach/);
    expect(followed).toBe(0);
    const slow = await serve(() => {});
    expect(await reasonOf(at(slow).post("/api/bmo/runtime", {}))).toMatch(/gave no answer in time/);
  }, 15_000);

  it("needs bmo.settings, is refused on a read-only server, and a refused request makes no call", async () => {
    const dir = demoDir();
    writeBmo(dir, OLLAMA);
    let calls = 0;
    const fetch: Fetch = () => {
      calls++;
      return Promise.resolve(new Response("{}", { status: 200 }));
    };
    const c = client(dir, { fetch, users: true });
    expect((await c.post("/api/bmo/runtime", {})).status).toBe(401);
    expect((await (await c.as("engineer")).post("/api/bmo/runtime", {})).status).toBe(403);
    expect((await client(dir, { fetch, readOnly: true, users: true }).post("/api/bmo/runtime", {})).status).toBe(401);
    const signedOut = demoDir();
    writeBmo(signedOut, OLLAMA);
    expect((await client(signedOut, { fetch, readOnly: true }).post("/api/bmo/runtime", {})).status).toBe(403);
    expect(calls).toBe(0);
    await ok((await c.as("architect")).post("/api/bmo/runtime", {}));
    expect(calls).toBe(2);
  });

  it("answers at the hub and for a project of it, only with bmo.settings, and asks nothing while LLM use is off", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir, [
      { name: "boss", role: "architect" },
      { name: "eng", role: "engineer" },
    ]);
    writeBmo(dir, OLLAMA);
    let calls = 0;
    const fetch: Fetch = (url) => {
      calls++;
      const body = url.endsWith("/api/show") ? { model_info: { "x.context_length": 8_192 } } : { models: [] };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    };
    const base = new Client("", {}, createHubApp(dir, { fetch }).app);
    const boss = await base.as("boss");
    const eng = await base.as("eng");
    const onProject = (c: Client) => c.header("X-DP-Project", "payments");
    for (const c of [eng, onProject(eng)]) expect((await c.post("/api/bmo/runtime", {})).status).toBe(403);
    expect(calls).toBe(0);
    for (const c of [boss, onProject(boss)]) expect(await ok(c.post("/api/bmo/runtime", {}))).toMatchObject({ window: 8_192, loaded: false });
    expect(calls).toBe(4);
    expect((await boss.post("/api/bmo/runtime", { endpoint: "http://127.0.0.1:1" })).status).toBe(422);
    writeBmo(dir, { ...OLLAMA, enabled: false });
    for (const c of [boss, onProject(boss)]) expect((await ok(c.post("/api/bmo/runtime", {}))).reason).toBe(LLM_OFF);
    expect(calls).toBe(4);
  });
});
