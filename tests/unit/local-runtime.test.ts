/** Wave 14a: what the local runtime says about the settings' model (src/assistant/localRuntime.ts): the window from /api/show, loaded and GPU share from /api/ps, odd answers, no call when it cannot matter. No network but one stand-in server. */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { readRuntime, reportedWindow } from "../../src/assistant/localRuntime.js";
import type { DirectFetch } from "../../src/assistant/providerBackend.js";
import { LLM_OFF, parseSettings, type BmoSettings } from "../../src/assistant/settings.js";

function settings(v: Record<string, unknown> = {}): BmoSettings {
  const r = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "gemma3:1b", ...v });
  if (!r.settings) throw new Error(JSON.stringify(r.errors));
  return r.settings;
}

type Reply = { status?: number; body?: unknown; throws?: Error; hang?: boolean; length?: number };

/** A stand-in Ollama: one reply per path (a string body is sent as it is), and every call recorded. */
function fake(replies: { show?: Reply; ps?: Reply }) {
  const calls: { url: string; init: Parameters<DirectFetch>[1] }[] = [];
  const fetch: DirectFetch = (url, init) => {
    calls.push({ url, init });
    const r = (url.endsWith("/api/show") ? replies.show : replies.ps) ?? { status: 500, body: "" };
    if (r.hang) return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true }));
    if (r.throws) return Promise.reject(r.throws);
    const status = r.status ?? 200;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (n: string) => (n.toLowerCase() === "content-length" && r.length ? String(r.length) : null) },
      text: () => Promise.resolve(typeof r.body === "string" ? r.body : JSON.stringify(r.body)),
    });
  };
  return { fetch, calls };
}

const show = (info: unknown, rest: object = {}): Reply => ({ body: { license: "LICENSE TEXT", modelfile: "FROM x", model_info: info, ...rest } });
const GEMMA = { "general.architecture": "gemma3", "gemma3.context_length": 32_768, "gemma3.embedding_length": 1152 };
const loaded = (over: object = {}) => ({ name: "gemma3:1b", model: "gemma3:1b", size: 1000, size_vram: 1000, context_length: 4096, expires_at: "2026-12-22T17:31:46Z", ...over });
const ps = (...models: unknown[]): Reply => ({ body: { models } });

describe("the window Ollama reports", () => {
  it("is read with one POST that holds the model's name and nothing else", async () => {
    const f = fake({ show: show(GEMMA) });
    expect(await reportedWindow(settings(), f)).toBe(32_768);
    expect(f.calls).toHaveLength(1);
    const { url, init } = f.calls[0]!;
    expect(url).toBe("http://127.0.0.1:11434/api/show");
    expect(init).toMatchObject({ method: "POST", headers: { "content-type": "application/json" }, redirect: "error" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body!)).toEqual({ model: "gemma3:1b" });
    const custom = fake({ show: show(GEMMA) });
    await reportedWindow(settings({ endpoint: "https://gpu.example.com/ollama/" }), custom);
    expect(custom.calls[0]!.url).toBe("https://gpu.example.com/ollama/api/show");
  });

  it("makes no call when it cannot matter: off, another backend or provider, no model, a window typed for this model", async () => {
    const cases: Record<string, unknown>[] = [
      { enabled: false },
      { backend: "handoff" },
      { backend: "command", command: { argv: ["agent"] } },
      { provider: "anthropic", model: "claude-sonnet-5-6" },
      { provider: "openai-compatible", endpoint: "http://127.0.0.1:8080" },
      { provider: undefined },
      { model: undefined },
      { contextWindows: { "ollama/gemma3:1b": 8192 } },
    ];
    for (const c of cases) {
      const f = fake({ show: show(GEMMA) });
      expect(await reportedWindow(settings(c), f), JSON.stringify(c)).toBeNull();
      expect(f.calls, JSON.stringify(c)).toHaveLength(0);
    }
    // One typed for another model does not count for this one.
    const f = fake({ show: show(GEMMA) });
    expect(await reportedWindow(settings({ contextWindows: { "ollama/other": 8192 } }), f)).toBe(32_768);
    // An address the settings would refuse (put in by hand) is not called.
    const bad = fake({ show: show(GEMMA) });
    expect(await reportedWindow({ ...settings(), endpoint: "http://169.254.169.254" }, bad)).toBeNull();
    expect(bad.calls).toHaveLength(0);
  });

  it("is taken from the model's own architecture, or from the only context length there is", async () => {
    const at = async (info: unknown) => reportedWindow(settings(), fake({ show: show(info) }));
    expect(await at({ ...GEMMA, "clip.context_length": 77 })).toBe(32_768);
    expect(await at({ "llama.context_length": 8192 })).toBe(8192);
    expect(await at({ "general.architecture": "new", "llama.context_length": 8192 })).toBe(8192);
    expect(await at({ "llama.context_length": 8192, "clip.context_length": 2048 })).toBeNull();
    expect(await at({ "general.architecture": "llama", "llama.context_length": "8192" })).toBeNull();
    for (const n of [0, -1, 1023, 8192.5, 10_000_001, null, true, [8192]]) expect(await at({ ...GEMMA, "gemma3.context_length": n }), String(n)).toBeNull();
    for (const info of [undefined, null, [], "x", {}, { "general.architecture": "__proto__" }]) expect(await at(info), JSON.stringify(info)).toBeNull();
  });

  it("is null, never an error, for every answer that is not Ollama's", async () => {
    const cases: Record<string, Reply> = {
      "not JSON": { body: "<html>INTERNAL-ADMIN-PAGE</html>" },
      "a list": { body: [GEMMA] },
      null: { body: "null" },
      "an unknown model": { status: 404, body: { error: "model 'gemma3:1b' not found" } },
      "a server error": { status: 500, body: { model_info: GEMMA } },
      "a redirect": { status: 302, body: { model_info: GEMMA } },
      "no connection": { throws: new TypeError("fetch failed") },
      "a refused redirect": { throws: new TypeError("unexpected redirect") },
      "too long, declared": { ...show(GEMMA), length: 1024 * 1024 + 1 },
      "too long": show(GEMMA, { license: "x".repeat(1024 * 1024) }),
    };
    for (const [what, reply] of Object.entries(cases)) expect(await reportedWindow(settings(), fake({ show: reply })), what).toBeNull();
    expect(await reportedWindow(settings(), fake({ show: show(GEMMA, { license: "x".repeat(1000 * 1024) }) }))).toBe(32_768);
  });

  it("is not waited for longer than the time limit", async () => {
    const t0 = Date.now();
    expect(await reportedWindow(settings(), { ...fake({ show: { hang: true } }), timeoutMs: 30 })).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1500);
  });
});

describe("the state of the model in the runtime", () => {
  const read = (replies: { show?: Reply; ps?: Reply }, over: Record<string, unknown> = {}) => {
    const f = fake(replies);
    return readRuntime(settings(over), f).then((r) => ({ r, calls: f.calls }));
  };

  it("loaded: the window, the GPU share and the context it is loaded with; two calls, no key and no prompt", async () => {
    const { r, calls } = await read({ show: show(GEMMA), ps: ps({ name: "other:1b", size: 1 }, loaded({ size: 1000, size_vram: 666 })) });
    expect(r).toEqual({
      provider: "ollama",
      model: "gemma3:1b",
      window: 32_768,
      loaded: true,
      gpuPercent: 67,
      loadedContext: 4096,
      reason: "The model is loaded.",
    });
    expect(calls.map((c) => [c.init.method, c.url, c.init.body])).toEqual([
      ["POST", "http://127.0.0.1:11434/api/show", '{"model":"gemma3:1b"}'],
      ["GET", "http://127.0.0.1:11434/api/ps", undefined],
    ]);
    for (const c of calls) {
      expect(c.init.redirect).toBe("error");
      expect(c.init.headers).not.toHaveProperty("authorization");
    }
  });

  it("the GPU share: 0 to 100, and null when the sizes do not say it", async () => {
    for (const [sizes, want] of [
      [{ size_vram: 0 }, 0],
      [{ size_vram: 1000 }, 100],
      [{ size_vram: 1001 }, 100],
      [{ size_vram: -5 }, 0],
      [{ size: 0 }, null],
      [{ size: undefined }, null],
      [{ size: "1000" }, null],
      [{ size: -1 }, null],
      [{ size_vram: undefined }, null],
      [{ size_vram: "1000" }, null],
    ] as const) {
      const { r } = await read({ show: show(GEMMA), ps: ps(loaded(sizes)) });
      expect([r.loaded, r.gpuPercent, r.reason], JSON.stringify(sizes)).toEqual([true, want, "The model is loaded."]);
    }
    for (const context_length of [undefined, 0, "4096", 1.5]) expect((await read({ show: show(GEMMA), ps: ps(loaded({ context_length })) })).r.loadedContext).toBeNull();
  });

  it('finds the model with and without ":latest", in any letter case, and no other tag', async () => {
    const is = async (model: string, entry: object) => (await read({ show: show(GEMMA), ps: ps(loaded(entry)) }, { model })).r.loaded;
    expect(await is("gemma3", { name: "gemma3:latest", model: "gemma3:latest" })).toBe(true);
    expect(await is("gemma3:latest", { name: "gemma3", model: "gemma3" })).toBe(true);
    expect(await is("Gemma3", { name: "gemma3:latest", model: undefined })).toBe(true);
    expect(await is("gemma3", { name: undefined, model: "gemma3:latest" })).toBe(true);
    expect(await is("host:5000/a/gemma3", { name: "host:5000/a/gemma3:latest", model: 5 })).toBe(true);
    expect(await is("gemma3", {})).toBe(false);
    expect(await is("gemma3:1b", { name: "gemma3:latest", model: "gemma3:latest" })).toBe(false);
  });

  it("a hostile model name of almost a megabyte costs no time", async () => {
    const name = `${":".repeat(900_000)}/`;
    const t = Date.now();
    expect((await read({ show: show(GEMMA), ps: ps(loaded({ name, model: undefined })) })).r.loaded).toBe(false);
    expect(Date.now() - t).toBeLessThan(1_000);
  });

  it("not loaded: says that dp loads it only when a run needs it", async () => {
    for (const answer of [ps(), ps(null, 5, "gemma3:1b", { name: 3 })]) {
      expect((await read({ show: show(GEMMA), ps: answer })).r).toEqual({
        provider: "ollama",
        model: "gemma3:1b",
        window: 32_768,
        loaded: false,
        gpuPercent: null,
        loadedContext: null,
        reason: "The model is not loaded now: dp loads a model only when a run needs it.",
      });
    }
  });

  it("not there, not reachable, or not Ollama: each in its own words, nothing of an answer repeated", async () => {
    const PAGE = "INTERNAL-ADMIN-PAGE";
    const down = { throws: new TypeError(`connect ${PAGE}`) };
    const cases: [string, { show?: Reply; ps?: Reply }, string, number | null, true?][] = [
      ["no model", { show: { status: 404, body: { error: `model '${PAGE}' not found` } }, ps: ps() }, 'Ollama at 127.0.0.1:11434 has no model "gemma3:1b".', null, true],
      ["down", { show: down, ps: down }, "dp could not reach Ollama at 127.0.0.1:11434, or it gave no answer in time.", null, true],
      ["another service", { show: { status: 404, body: PAGE }, ps: { status: 404, body: PAGE } }, "The server at 127.0.0.1:11434 did not answer in the format Ollama uses.", null, true],
      ["odd lists", { show: { body: { note: PAGE } }, ps: { body: { models: PAGE } } }, "The server at 127.0.0.1:11434 did not answer in the format Ollama uses.", null],
      ["no list", { show: show(GEMMA), ps: { body: PAGE } }, "Ollama did not say whether the model is loaded.", 32_768],
    ];
    // `unusable`: a run would fail now, so `dp bmo status` does not say that one is possible.
    for (const [what, replies, reason, window, unusable] of cases) {
      const { r } = await read(replies);
      expect(r, what).toEqual({ provider: "ollama", model: "gemma3:1b", window, loaded: null, gpuPercent: null, loadedContext: null, reason, ...(unusable ? { unusable } : {}) });
    }
    const slow = await readRuntime(settings(), { ...fake({ show: { hang: true }, ps: { hang: true } }), timeoutMs: 30 });
    expect(slow.reason).toMatch(/gave no answer in time/);
  });

  it("makes no call when there is nothing to ask", async () => {
    for (const [over, reason] of [
      [{ enabled: false }, LLM_OFF],
      [{ backend: "handoff" }, "Not asked: with these BMO settings dp calls no model itself."],
      [{ provider: undefined }, "No provider is chosen in the BMO settings."],
      [{ provider: "anthropic", model: undefined }, "Not reported: only Ollama says it."],
      [{ provider: "openai-compatible", endpoint: "http://127.0.0.1:8080" }, "Not reported: only Ollama says it."],
      [{ model: undefined }, "Name the model to use in the BMO settings."],
    ] as const) {
      const { r, calls } = await read({ show: show(GEMMA), ps: ps(loaded()) }, over);
      expect(r).toMatchObject({ window: null, loaded: null, gpuPercent: null, loadedContext: null, reason });
      expect(calls).toHaveLength(0);
    }
  });
});

describe("over a real connection", () => {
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

  it("does not follow a redirect to another address", async () => {
    let reached = 0;
    const other = await serve((_, res) => {
      reached++;
      res.end(JSON.stringify({ model_info: GEMMA, models: [] }));
    });
    const endpoint = await serve((q, res) => res.writeHead(307, { location: other + q.url }).end());
    expect(await reportedWindow(settings({ endpoint }))).toBeNull();
    expect((await readRuntime(settings({ endpoint }))).reason).toMatch(/could not reach/);
    expect(reached).toBe(0);
  });

  it("stops at the size cap and at the time limit when the answer never ends", async () => {
    let sent = 0;
    const endless = await serve((_, res) => {
      const more = () => {
        while (!res.destroyed && sent < 64 * 1024 * 1024) {
          sent += 65_536;
          if (!res.write("x".repeat(65_536))) return void res.once("drain", more);
        }
      };
      more();
    });
    expect(await reportedWindow(settings({ endpoint: endless }))).toBeNull();
    expect(sent).toBeLessThan(32 * 1024 * 1024);
    const stalled = await serve((_, res) => void res.write("{"));
    const t0 = Date.now();
    expect(await reportedWindow(settings({ endpoint: stalled }), { timeoutMs: 100 })).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1800);
  });
});
