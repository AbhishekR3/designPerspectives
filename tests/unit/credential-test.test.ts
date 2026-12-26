/** Test connection for a stored credential (SEC-06, Wave 23): one free request per provider, works / refused / can't reach / locked, "last tested" stored, the value never in an answer. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { testCredential, testDirectRoute } from "../../src/assistant/connectionTest.js";
import { ANTHROPIC_VERSION, type DirectFetch } from "../../src/assistant/providerBackend.js";
import { parseSettings, writeSettings } from "../../src/assistant/settings.js";
import { CredentialStore, fixedKey, KEY_FILE, keySource } from "../../src/core/credentials.js";
import type { Fetch } from "../../src/core/util.js";
import { client, demoDir, tmpDir } from "./helpers.js";

const KEY = "plainsecretvalue-QZXW0123456789";
const keys = fixedKey("test-key");
const stateOf = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, ".dp", "credentials.json"), "utf-8")).credentials;

interface Call {
  url: string;
  method?: string;
  headers: Record<string, string>;
  body?: string;
}
type Reply = { status?: number; body?: string; throws?: Error; hang?: boolean; headers?: Record<string, string> };

/** A fake provider: answers `reply` and records every call. */
function fake(reply: Reply | (() => Reply)) {
  const calls: Call[] = [];
  const f: DirectFetch = (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, ...(init.body !== undefined ? { body: init.body } : {}) });
    const r = typeof reply === "function" ? reply() : reply;
    if (r.hang) return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true }));
    if (r.throws) return Promise.reject(r.throws);
    const status = r.status ?? 200;
    const text = r.body ?? "{}";
    return Promise.resolve({ ok: status >= 200 && status < 300, status, headers: { get: (n: string) => r.headers?.[n.toLowerCase()] ?? null }, text: async () => text });
  };
  return { f, calls };
}

function store(provider = "anthropic", name = "cred"): { s: CredentialStore; dir: string } {
  const dir = tmpDir();
  const s = new CredentialStore(dir, { keys });
  s.add({ name, provider, value: KEY });
  return { s, dir };
}
const run = (s: CredentialStore, dir: string, f: DirectFetch, o: { timeoutMs?: number; name?: string } = {}) =>
  testCredential(s, o.name ?? "cred", { fetch: f, root: dir, ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) });

describe("test connection: what the answer says", () => {
  it("a 2xx answer is works", async () => {
    const { s, dir } = store();
    const { f } = fake({ status: 200, body: '{"data":[]}' });
    expect(await run(s, dir, f)).toMatchObject({ name: "cred", result: "works", saved: true });
  });

  for (const status of [401, 402, 403]) {
    it(`HTTP ${status} is refused`, async () => {
      const { s, dir } = store();
      const a = await run(s, dir, fake({ status, body: `{"error":"bad key ${KEY}"}` }).f);
      expect(a.result).toBe("refused");
      expect(a.reason).toContain(String(status));
      expect(JSON.stringify(a)).not.toContain(KEY);
    });
  }

  const unreachable: [string, Reply][] = [
    ["a thrown error", { throws: new Error("connect ECONNREFUSED") }],
    ["a redirect (302)", { status: 302, headers: { location: "https://elsewhere.invalid/" } }],
    ["HTTP 404", { status: 404 }],
    ["HTTP 429", { status: 429 }],
    ["HTTP 500", { status: 500 }],
    ["HTTP 503", { status: 503 }],
  ];
  for (const [what, reply] of unreachable) {
    it(`${what} is unreachable`, async () => {
      const { s, dir } = store();
      const a = await run(s, dir, fake(reply).f);
      expect(a.result).toBe("unreachable");
      expect(a.reason.length).toBeGreaterThan(0);
    });
  }

  it("a timeout is unreachable and says it gave no answer in time", async () => {
    const { s, dir } = store();
    const a = await run(s, dir, fake({ hang: true }).f, { timeoutMs: 30 });
    expect(a.result).toBe("unreachable");
    expect(a.reason).toMatch(/in time/);
  });

  it("a value sealed with another key is locked, and no call is made", async () => {
    const { s, dir } = store();
    const other = new CredentialStore(dir, { keys: fixedKey("another key") });
    const { f, calls } = fake({});
    const a = await run(other, dir, f);
    expect(a).toMatchObject({ result: "locked", saved: true });
    expect(calls).toHaveLength(0);
    expect(s.list().credentials[0]!.lastTested?.result).toBe("locked");
  });

  it("the key never reaches the reason: not from a thrown message, a body, or the status text", async () => {
    for (const reply of [
      { throws: new Error(`socket hang up while sending ${KEY}`) },
      { status: 500, body: `internal error for ${KEY}` },
      { status: 401, body: `invalid x-api-key: ${KEY}` },
    ] as Reply[]) {
      const { s, dir } = store();
      const a = await run(s, dir, fake(reply).f);
      expect(JSON.stringify(a), JSON.stringify(reply)).not.toContain(KEY);
      expect(fs.readFileSync(path.join(dir, ".dp", "credentials.json"), "utf-8")).not.toContain(KEY);
    }
  });
});

describe("test connection: the one request", () => {
  it("anthropic: one GET to the pinned model list with the key and the version header, no body, no redirects", async () => {
    const { s, dir } = store("anthropic");
    const seen: { redirect?: string; signal?: unknown }[] = [];
    const { f, calls } = fake({});
    const wrapped: DirectFetch = (url, init) => (seen.push({ redirect: init.redirect, signal: init.signal }), f(url, init));
    await run(s, dir, wrapped);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ url: "https://api.anthropic.com/v1/models", method: "GET", headers: { "x-api-key": KEY, "anthropic-version": ANTHROPIC_VERSION } });
    expect(seen[0]!.redirect).toBe("error");
    expect(seen[0]!.signal).toBeInstanceOf(AbortSignal);
  });

  it("openai: one GET to the pinned model list with a bearer token", async () => {
    const { s, dir } = store("openai");
    const { f, calls } = fake({});
    await run(s, dir, f);
    expect(calls).toEqual([{ url: "https://api.openai.com/v1/models", method: "GET", headers: { authorization: `Bearer ${KEY}` } }]);
  });

  it("ollama: one GET to the local default address with no key header", async () => {
    const { s, dir } = store("ollama");
    const { f, calls } = fake({});
    expect((await run(s, dir, f)).result).toBe("works");
    expect(calls).toEqual([{ url: "http://127.0.0.1:11434/api/tags", method: "GET", headers: {} }]);
  });

  it("ollama: uses the address in .dp/bmo.json when the BMO provider is ollama, and still sends no key", async () => {
    const { s, dir } = store("ollama");
    writeSettings(dir, { enabled: true, backend: "direct", provider: "ollama", model: "qwen3:32b", endpoint: "http://127.0.0.1:19999" });
    const { f, calls } = fake({});
    await run(s, dir, f);
    expect(calls).toEqual([{ url: "http://127.0.0.1:19999/api/tags", method: "GET", headers: {} }]);
    expect(JSON.stringify(calls)).not.toContain(KEY);
  });

  it("ollama: a BMO endpoint is ignored when BMO uses another provider", async () => {
    const { s, dir } = store("ollama");
    writeSettings(dir, { enabled: true, backend: "direct", provider: "anthropic", model: "claude-sonnet-5-5" });
    const { f, calls } = fake({});
    await run(s, dir, f);
    expect(calls[0]!.url).toBe("http://127.0.0.1:11434/api/tags");
  });

  it("anthropic: a BMO endpoint never redirects the key", async () => {
    const { s, dir } = store("anthropic");
    writeSettings(dir, { enabled: true, backend: "direct", provider: "ollama", model: "qwen3:32b", endpoint: "http://127.0.0.1:19999" });
    const { f, calls } = fake({});
    await run(s, dir, f);
    expect(calls[0]!.url).toBe("https://api.anthropic.com/v1/models");
  });

  it("makes exactly one call per test, even on failure (no retry)", async () => {
    const { s, dir } = store();
    for (const reply of [{ status: 500 }, { status: 429 }, { throws: new Error("x") }] as Reply[]) {
      const { f, calls } = fake(reply);
      await run(s, dir, f);
      expect(calls).toHaveLength(1);
    }
  });

  it("github, gitlab and other have no test without the folders their remotes are in: refused, no call; an unknown name too", async () => {
    for (const provider of ["github", "gitlab", "other"]) {
      const { s, dir } = store(provider);
      const { f, calls } = fake({});
      await expect(run(s, dir, f)).rejects.toThrow(/no connection test/i);
      expect(calls).toHaveLength(0);
    }
    const { s, dir } = store();
    await expect(run(s, dir, fake({}).f, { name: "missing" })).rejects.toThrow(/missing/);
  });
});

describe("test connection: a server that speaks the OpenAI chat API", () => {
  const OWN = { enabled: true, backend: "direct", provider: "openai-compatible", model: "qwen3", endpoint: "https://gpu.example.com/llm/v1", allowCustomEndpoint: true };
  const direct = async (over: object, reply: Reply, provider = "openai-compatible") => {
    const { s, dir } = store(provider);
    const { settings, errors } = parseSettings({ ...OWN, ...over });
    if (!settings) throw new Error(JSON.stringify(errors));
    const { f, calls } = fake(reply);
    const r = await testDirectRoute(settings, s, { fetch: f, root: dir });
    expect(JSON.stringify(r)).not.toContain(KEY);
    return { r, calls };
  };

  it("a stored key goes to the address in the BMO settings only when they name exactly this credential", async () => {
    const { s, dir } = store("openai-compatible");
    writeSettings(dir, { ...OWN, credential: "cred" });
    const { f, calls } = fake({});
    expect(await run(s, dir, f)).toMatchObject({ result: "works", saved: true });
    expect(calls).toEqual([{ url: "https://gpu.example.com/llm/v1/models", method: "GET", headers: { authorization: `Bearer ${KEY}` } }]);
  });

  it("without that pairing no call is made, nothing is recorded and the answer says where to choose it", async () => {
    const cases: (object | null)[] = [
      null, // no settings
      { ...OWN, credential: "another" },
      { ...OWN, credential: undefined },
      { enabled: true, backend: "direct", provider: "openai", credential: "cred" },
    ];
    for (const c of cases) {
      const { s, dir } = store("openai-compatible");
      if (c) writeSettings(dir, c);
      const { f, calls } = fake({});
      await expect(run(s, dir, f), JSON.stringify(c)).rejects.toThrow(
        'Choose "cred" in the BMO settings first, with the address of your model server: dp sends a stored key only to the address it is chosen for.',
      );
      expect(calls).toHaveLength(0);
      expect(s.list().credentials[0]!.lastTested).toBeNull();
    }
    const { s, dir } = store("openai-compatible");
    fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), "{ not json");
    const { f, calls } = fake({});
    await expect(run(s, dir, f)).rejects.toThrow(/Choose "cred"/);
    expect(calls).toHaveLength(0);
  });

  it("BMO's route test: a server on this computer needs no key, and gets none that nobody named", async () => {
    const local = { endpoint: "http://127.0.0.1:8080", allowCustomEndpoint: undefined };
    const ok = await direct(local, {});
    expect(ok.r).toEqual({ result: "works", reason: "The model server answered at 127.0.0.1:8080." });
    expect(ok.calls).toEqual([{ url: "http://127.0.0.1:8080/v1/models", method: "GET", headers: {} }]);
    expect((await direct(local, { status: 401, body: "PAGE" })).r).toEqual({
      result: "refused",
      reason: "The model server asks for a key (HTTP 401). Name the stored credential to use for it in the BMO settings.",
    });
    expect((await direct(local, { status: 404, body: "PAGE" })).r).toEqual({ result: "unreachable", reason: "127.0.0.1:8080 answered HTTP 404." });
  });

  it("BMO's route test: with a named credential the key goes along; without one, a server elsewhere is not called", async () => {
    const named = await direct({ credential: "cred" }, {});
    // The key went to an address a person typed, so the answer names it.
    expect(named.r).toEqual({ result: "works", reason: "The server at gpu.example.com accepted the key." });
    expect((await direct({ credential: "cred" }, { status: 401 })).r).toEqual({ result: "refused", reason: "The server at gpu.example.com refused the key (HTTP 401)." });
    expect(named.calls).toEqual([{ url: "https://gpu.example.com/llm/v1/models", method: "GET", headers: { authorization: `Bearer ${KEY}` } }]);
    for (const [over, provider, result, reason] of [
      [{}, "openai-compatible", "refused", "The model server is not this computer, so name the stored credential to use for it in the BMO settings."],
      [{ credential: "gone" }, "openai-compatible", "refused", 'There is no credential "gone".'],
      [{ credential: "cred" }, "openai", "locked", expect.stringContaining("is for another provider")],
    ] as const) {
      const { r, calls } = await direct(over, {}, provider);
      expect(r).toEqual({ result, reason });
      expect(calls).toHaveLength(0);
    }
  });

  it("BMO's route test for Ollama: no key, and no word of one", async () => {
    const o = { provider: "ollama", endpoint: "http://127.0.0.1:19999", allowCustomEndpoint: undefined };
    const ok = await direct(o, {}, "ollama");
    expect(ok.r).toEqual({ result: "works", reason: "Ollama answered at 127.0.0.1:19999." });
    expect(ok.calls).toEqual([{ url: "http://127.0.0.1:19999/api/tags", method: "GET", headers: {} }]);
    expect((await direct(o, { status: 500 }, "ollama")).r.reason).toBe("127.0.0.1:19999 answered HTTP 500.");
    expect((await direct(o, { status: 403 }, "ollama")).r.reason).toBe("Ollama asks for a key (HTTP 403). dp sends no key to Ollama.");
  });
});

describe("test connection: what is stored", () => {
  it("'last tested' is stored with the result; 'last used' is not touched", async () => {
    const { s, dir } = store();
    s.get("cred"); // stamps lastUsed
    const used = stateOf(dir)[0].lastUsed;
    expect(used).toBeTruthy();
    expect(s.list().credentials[0]!.lastTested).toBeNull();
    const a = await run(s, dir, fake({ status: 401 }).f);
    const entry = s.list().credentials[0]!;
    expect(entry.lastTested).toEqual({ at: expect.any(String), result: "refused" });
    expect(a.saved).toBe(true);
    expect(entry.lastUsed).toBe(used);
    await run(s, dir, fake({}).f);
    expect(s.list().credentials[0]!.lastTested!.result).toBe("works");
    expect(s.get("cred")).toBe(KEY); // still opens
  });

  it("a read-only store is tested but nothing is written: saved is false and the file is byte-identical", async () => {
    const { dir } = store();
    const file = path.join(dir, ".dp", "credentials.json");
    const before = fs.readFileSync(file);
    const ro = new CredentialStore(dir, { keys, readOnly: true });
    const a = await run(ro, dir, fake({}).f);
    expect(a).toMatchObject({ result: "works", saved: false });
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it("on a read-only server an architect can test; saved is false and credentials.json is byte-identical", async () => {
    const dir = demoDir();
    new CredentialStore(dir, { keys }).add({ name: "cred", provider: "anthropic", value: KEY });
    const file = path.join(dir, ".dp", "credentials.json");
    const before = fs.readFileSync(file);
    const { f } = fake({});
    const c = client(dir, { users: true, readOnly: true, keys, fetch: ((url, init) => f(url, init as never)) as Fetch });
    const r = await (await c.as("architect")).post("/api/credentials/cred/test");
    expect(r.status, r.text).toBe(200);
    expect(r.json()).toMatchObject({ result: "works", saved: false });
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });
});

describe("test connection: the route", () => {
  const asFetch = (f: DirectFetch): Fetch => ((url, init) => f(url, init as never)) as Fetch;

  it("answers name, result, reason, at and saved; the value is in no answer, no list and no log", async () => {
    const dir = demoDir();
    new CredentialStore(dir, { keys }).add({ name: "cred", provider: "anthropic", value: KEY });
    const { f, calls } = fake({ status: 401, body: `rejected ${KEY}` });
    const c = client(dir, { keys, fetch: asFetch(f) });
    const r = await c.post("/api/credentials/cred/test");
    expect(r.status, r.text).toBe(200);
    expect(r.json()).toMatchObject({ name: "cred", result: "refused", saved: true, at: expect.any(String) });
    expect(r.text).not.toContain(KEY);
    expect(calls).toHaveLength(1);
    const list = await c.get("/api/credentials");
    expect(list.json().credentials[0].lastTested.result).toBe("refused");
    expect(list.text).not.toContain(KEY);
  });

  it("404 for an unknown name, 422 for a git token that no project's remote names; no call either way", async () => {
    const dir = demoDir();
    const s = new CredentialStore(dir, { keys });
    s.add({ name: "gh", provider: "github", value: KEY });
    const { f, calls } = fake({});
    const c = client(dir, { keys, fetch: asFetch(f) });
    expect((await c.post("/api/credentials/nothing/test")).status).toBe(404);
    const r = await c.post("/api/credentials/gh/test");
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain('Choose "gh" for a project\'s remote first');
    expect(r.text).not.toContain(KEY);
    expect(calls).toHaveLength(0);
  });

  it("a locked credential answers locked and makes no call", async () => {
    const dir = demoDir();
    new CredentialStore(dir, { keys: fixedKey("older key") }).add({ name: "cred", provider: "openai", value: KEY });
    const { f, calls } = fake({});
    const r = await client(dir, { keys, fetch: asFetch(f) }).post("/api/credentials/cred/test");
    expect(r.json()).toMatchObject({ result: "locked" });
    expect(calls).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ the command line against a stand-in Ollama

const tsx = path.resolve("node_modules", ".bin", "tsx");
function dp(xdg: string, ...args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const env: Record<string, string | undefined> = { ...process.env, XDG_CONFIG_HOME: xdg };
    delete env.DP_SECRET_KEY;
    const child = spawn(tsx, ["src/cli.ts", ...args], { env: env as NodeJS.ProcessEnv });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

let server: http.Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

describe("dp credentials test", () => {
  it("exits 0 against a stand-in Ollama on this computer, then 1 once it is closed; it prints no value", async () => {
    const seen: http.IncomingMessage[] = [];
    server = http.createServer((req, res) => {
      seen.push(req);
      res.setHeader("content-type", "application/json");
      res.end('{"models":[]}');
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;

    const dir = tmpDir();
    const xdg = tmpDir();
    const ks = keySource({ env: null, dir: path.join(xdg, "dp") });
    new CredentialStore(dir, { keys: ks }).add({ name: "local", provider: "ollama", value: KEY });
    expect(fs.existsSync(path.join(xdg, "dp", KEY_FILE))).toBe(true);
    writeSettings(dir, { enabled: true, backend: "direct", provider: "ollama", model: "qwen3:32b", endpoint: `http://127.0.0.1:${port}` });

    const good = await dp(xdg, "credentials", "test", "local", dir);
    expect(good.status, good.stderr + good.stdout).toBe(0);
    expect(good.stdout).toContain("works");
    expect(seen).toHaveLength(1);
    expect(seen[0]!.method).toBe("GET");
    expect(seen[0]!.url).toBe("/api/tags");
    expect(seen[0]!.headers["x-api-key"]).toBeUndefined();
    expect(seen[0]!.headers.authorization).toBeUndefined();
    expect(stateOf(dir)[0].lastTested.result).toBe("works");

    await new Promise((r) => server!.close(r));
    server = null;
    const bad = await dp(xdg, "credentials", "test", "local", dir);
    expect(bad.status).toBe(1);
    expect(bad.stdout).toContain("unreachable");
    expect(good.stdout + good.stderr + bad.stdout + bad.stderr).not.toContain(KEY);
    expect(stateOf(dir)[0].lastTested.result).toBe("unreachable");
  });

  it("exits 1 for an unknown name and for a git token that no project's remote names", async () => {
    const dir = tmpDir();
    const xdg = tmpDir();
    new CredentialStore(dir, { keys: keySource({ env: null, dir: path.join(xdg, "dp") }) }).add({ name: "gh", provider: "github", value: KEY });
    expect((await dp(xdg, "credentials", "test", "nothing", dir)).status).toBe(1);
    const r = await dp(xdg, "credentials", "test", "gh", dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Choose "gh" for a project\'s remote first');
    expect(r.stderr).not.toContain(KEY);
  });
});
