/** Stage S8: BMO's server-side settings (src/assistant/settings.ts): file, strict parsing, endpoint rules, gates, public status, cost. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CredentialStore, fixedKey } from "../../src/core/credentials.js";
import { ModelError } from "../../src/core/modelEdits.js";
import {
  BMO_SETTINGS_FILE,
  canRun,
  checkEndpoint,
  defaultSettings,
  estimateCost,
  isLoopback,
  legacyAllowedRoles,
  parseSettings,
  publicStatus,
  readSettings,
  writeSettings,
  type BmoSettings,
} from "../../src/assistant/settings.js";
import { tmpDir } from "./helpers.js";

const KEY = "sk-ant-PLANTED-SECRET-KEY-0123456789-QZXW";

function settings(v: Record<string, unknown>): BmoSettings {
  const r = parseSettings(v);
  if (!r.settings) throw new Error(JSON.stringify(r.errors));
  return r.settings;
}

function store(entries: { name: string; provider: string; value?: string }[] = [{ name: "claude", provider: "anthropic" }]) {
  const dir = tmpDir();
  const s = new CredentialStore(dir, { keys: fixedKey("test-key") });
  for (const e of entries) s.add({ name: e.name, provider: e.provider, value: e.value ?? KEY });
  return s;
}

const errorsOf = (v: unknown) => parseSettings(v).errors;
const pointers = (v: unknown) => errorsOf(v).map((e) => e.pointer);

describe("BMO settings file", () => {
  it("has safe defaults when there is no file", () => {
    const s = readSettings(tmpDir());
    expect(s).toEqual(defaultSettings());
    expect(s.enabled).toBe(true);
    expect(s.backend).toBe("handoff");
    expect(s).not.toHaveProperty("allowedRoles"); // who may run BMO is `bmo.run` in each role (Wave 26)
    expect(s.passBudgetTokens).toBe(100_000);
    expect(s.timeoutSeconds).toBe(180);
    expect(s.keepPrompts).toBe(false);
  });

  it("is written atomically with mode 0600 in .dp/ (0700), enabled and what differs from the defaults, and read back", () => {
    const dir = tmpDir();
    const input = { enabled: true, backend: "direct", provider: "anthropic", credential: "claude", pricePerMTok: { input: 4, output: 20 } };
    // The role list of before Wave 26 is read but never written (it moved into `bmo.run`).
    const s = writeSettings(dir, { ...input, allowedRoles: ["architect"] });
    const file = path.join(dir, BMO_SETTINGS_FILE);
    expect(path.relative(dir, file)).toBe(path.join(".dp", "bmo.json"));
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
    // `enabled` is written every time, on or off.
    expect(JSON.parse(fs.readFileSync(file, "utf-8"))).toEqual(input);
    expect(readSettings(dir).enabled).toBe(true);
    writeSettings(dir, { enabled: false });
    expect(JSON.parse(fs.readFileSync(file, "utf-8"))).toEqual({ enabled: false });
    expect(readSettings(dir).enabled).toBe(false);
    writeSettings(dir, input);
    expect(readSettings(dir)).toEqual(s);
    expect(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("reads a file without enabled as off (written while off was the default), and no file as on", () => {
    const dir = tmpDir();
    expect(readSettings(dir).enabled).toBe(true);
    fs.mkdirSync(path.join(dir, ".dp"));
    // What 0.6.0's `dp bmo set --disabled` left after a direct setup: no `enabled` key.
    fs.writeFileSync(path.join(dir, BMO_SETTINGS_FILE), JSON.stringify({ backend: "direct", provider: "anthropic", credential: "claude" }));
    expect(readSettings(dir).enabled).toBe(false);
    fs.writeFileSync(path.join(dir, BMO_SETTINGS_FILE), "{}");
    expect(readSettings(dir).enabled).toBe(false);
    fs.writeFileSync(path.join(dir, BMO_SETTINGS_FILE), JSON.stringify({ enabled: true }));
    expect(readSettings(dir).enabled).toBe(true);
  });

  it("refuses to write bad settings and leaves the file alone", () => {
    const dir = tmpDir();
    writeSettings(dir, { enabled: true });
    expect(() => writeSettings(dir, { enabled: "yes" })).toThrow(ModelError);
    expect(readSettings(dir).enabled).toBe(true);
  });

  it("reads a broken file as an error, never as defaults", () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, ".dp"));
    fs.writeFileSync(path.join(dir, BMO_SETTINGS_FILE), "{not json");
    expect(() => readSettings(dir)).toThrow(/not valid JSON/);
    fs.writeFileSync(path.join(dir, BMO_SETTINGS_FILE), JSON.stringify({ enabled: true, endpoint: "https://x.example" }));
    expect(() => readSettings(dir)).toThrow(ModelError);
  });

  it("parses strictly: unknown keys and wrong values are field errors", () => {
    expect(pointers({ enabled: true, apiKey: "x" })).toEqual(["/apiKey"]);
    expect(pointers({ backend: "remote" })).toEqual(["/backend"]);
    expect(pointers({ provider: "gemini" })).toEqual(["/provider"]);
    expect(pointers({ allowedRoles: ["architect", "admin"] })).toEqual(["/allowedRoles"]);
    expect(pointers({ allowedRoles: "viewer" })).toEqual(["/allowedRoles"]);
    expect(pointers({ passBudgetTokens: 10 })).toEqual(["/passBudgetTokens"]);
    expect(pointers({ maxOutputTokens: 1_000_000 })).toEqual(["/maxOutputTokens"]);
    expect(pointers({ timeoutSeconds: 1.5 })).toEqual(["/timeoutSeconds"]);
    expect(pointers({ pricePerMTok: { input: 1 } })).toEqual(["/pricePerMTok"]);
    expect(pointers({ pricePerMTok: { input: 1, output: 2, cached: 3 } })).toEqual(["/pricePerMTok"]);
    expect(pointers({ model: "bad model name" })).toEqual(["/model"]);
    expect(pointers({ credential: "../x" })).toEqual(["/credential"]);
    expect(pointers({ keepPrompts: 1 })).toEqual(["/keepPrompts"]);
    expect(pointers({ projects: { payments: { allowedRoles: ["viewer"], extra: 1 } } })).toEqual(["/projects/payments"]);
    expect(pointers({ projects: { payments: { allowedRoles: ["root"] } } })).toEqual(["/projects/payments/allowedRoles"]);
    expect(pointers([])).toEqual([""]);
    expect(settings({ allowedRoles: ["viewer", "viewer"] }).allowedRoles).toEqual(["viewer"]);
    expect(settings({ allowedRoles: [] }).allowedRoles).toEqual([]);
  });
});

describe("endpoint rules", () => {
  it("pins the cloud hosts unless allowCustomEndpoint is also set", () => {
    expect(settings({ provider: "anthropic" }).endpoint).toBeUndefined();
    expect(pointers({ provider: "anthropic", endpoint: "https://gateway.example.com" })).toEqual(["/endpoint"]);
    expect(pointers({ provider: "openai", endpoint: "https://api.openai.com" })).toEqual(["/endpoint"]);
    expect(errorsOf({ provider: "anthropic", endpoint: "https://gateway.example.com" })[0]!.message).toMatch(/api\.anthropic\.com.*"Allow a custom endpoint".*--allow-custom-endpoint/);
    expect(pointers({ provider: "anthropic", endpoint: "https://gateway.example.com/anthropic", allowCustomEndpoint: true })).toEqual([]);
    expect(pointers({ provider: "openai", endpoint: "https://gateway.example.com", allowCustomEndpoint: true })).toEqual([]);
  });

  it("lets Ollama use another address; non-loopback hosts need https", () => {
    expect(checkEndpoint("ollama", undefined, false)).toEqual({ base: "http://127.0.0.1:11434" });
    expect(checkEndpoint("ollama", "http://localhost:11434/", false)).toEqual({ base: "http://localhost:11434" });
    expect(checkEndpoint("ollama", "http://127.8.9.10:8080", false)).toEqual({ base: "http://127.8.9.10:8080" });
    expect(checkEndpoint("ollama", "http://[::1]:11434", false)).toEqual({ base: "http://[::1]:11434" });
    expect(checkEndpoint("ollama", "https://ollama.example.com", false)).toEqual({ base: "https://ollama.example.com" });
    for (const bad of ["http://10.0.0.5:11434", "http://ollama.example.com", "http://128.0.0.1", "http://localhost.example.com", "http://[fe80::1]:11434"]) {
      expect(checkEndpoint("ollama", bad, false), bad).toHaveProperty("error");
    }
    expect(checkEndpoint("anthropic", "http://gateway.example.com", true)).toHaveProperty("error");
    expect(checkEndpoint("anthropic", "http://127.0.0.1:9000", true)).toEqual({ base: "http://127.0.0.1:9000" });
  });

  it("refuses credentials, queries, fragments and other schemes in an endpoint", () => {
    for (const bad of [
      "https://user:pass@gateway.example.com",
      "https://user@gateway.example.com",
      "https://gateway.example.com/?key=1",
      "https://gateway.example.com/?",
      "https://gateway.example.com/#x",
      "ftp://gateway.example.com",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(checkEndpoint("openai", bad, true), bad).toHaveProperty("error");
      expect(checkEndpoint("ollama", bad, false), bad).toHaveProperty("error");
    }
    expect(pointers({ endpoint: "https://x.example.com" })).toEqual(["/endpoint"]); // no provider
  });

  it("knows the loopback hosts", () => {
    for (const h of ["localhost", "LOCALHOST", "127.0.0.1", "127.255.255.254", "[::1]", "::1"]) expect(isLoopback(h), h).toBe(true);
    for (const h of ["10.0.0.1", "127.0.0.256", "localhost.example.com", "example.com", "[::2]", "0.0.0.0"]) expect(isLoopback(h), h).toBe(false);
  });
});

describe("the context windows and keep-alive settings (Wave 14a)", () => {
  const windows = (v: unknown) => pointers({ contextWindows: v });

  it("takes a model, the handoff or a command's hash, in whole tokens from 1,024 to 10,000,000, kept in name order", () => {
    const given = { "openai-compatible/org/m": 1_024, handoff: 10_000_000, "command/0123456789abcdef": 4_096 };
    expect(Object.keys(settings({ contextWindows: given }).contextWindows!)).toEqual(["command/0123456789abcdef", "handoff", "openai-compatible/org/m"]);
    expect(settings({ contextWindows: {} })).not.toHaveProperty("contextWindows");
    for (const v of [[], "8192", null, 8192]) expect(windows(v), JSON.stringify(v)).toEqual(["/contextWindows"]);
    for (const n of [1_023, 10_000_001, 8_192.5, "8192", null]) expect(windows({ handoff: n }), String(n)).toEqual(["/contextWindows/handoff"]);
  });

  it("refuses names that are not a model or a route, __proto__ and constructor included, and more than 50", () => {
    for (const name of ["__proto__", "constructor", "toString", "ollama", "ollama/", "/m", "nope/m", "command/xyz", "command/0123456789ABCDEF", "handoff/x"]) {
      expect(windows(JSON.parse(`{${JSON.stringify(name)}: 8192}`)), name).toEqual([`/contextWindows/${name.replace(/\//g, "~1")}`]);
    }
    expect(Object.prototype).not.toHaveProperty("handoff");
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`ollama/m${i}`, 8_192]));
    expect(Object.keys(settings({ contextWindows: many(50) }).contextWindows!)).toHaveLength(50);
    expect(windows(many(51))).toEqual(["/contextWindows"]);
  });

  it("keep-alive is a whole number of seconds from 0 to 86,400", () => {
    for (const n of [0, 86_400]) expect(settings({ keepAliveSeconds: n }).keepAliveSeconds).toBe(n);
    for (const n of [-1, 86_401, 1.5, "60", null]) expect(pointers({ keepAliveSeconds: n }), String(n)).toEqual(["/keepAliveSeconds"]);
  });

  it("an openai-compatible server: /v1 and /v1/ are accepted, elsewhere needs https and allowCustomEndpoint, and a model is required", () => {
    const at = (endpoint: string | undefined, allow = false) => checkEndpoint("openai-compatible", endpoint, allow);
    for (const tail of ["", "/", "/v1", "/v1/"]) expect(at(`http://127.0.0.1:8080${tail}`), tail).toEqual({ base: "http://127.0.0.1:8080" });
    expect(at("https://gpu.example.com/llm/v1/", true)).toEqual({ base: "https://gpu.example.com/llm" });
    for (const local of ["http://localhost:8080", "http://[::1]:8080"]) expect(at(local), local).toHaveProperty("base");
    for (const [endpoint, allow] of [
      [undefined, true],
      ["https://gpu.example.com", false],
      ["http://gpu.example.com", true],
      ["http://user:pass@127.0.0.1:8080", true],
    ] as const) {
      expect(at(endpoint, allow), String(endpoint)).toHaveProperty("error");
    }
    const s = settings({ enabled: true, backend: "direct", provider: "openai-compatible", endpoint: "http://127.0.0.1:8080" });
    expect(canRun(s, store())).toMatchObject({ ok: false, reason: expect.stringContaining("Name the model to use") });
    expect(canRun({ ...s, model: "m" }, store())).toEqual({ ok: true });
  });
});

describe("canRun gates", () => {
  const ready = { enabled: true, backend: "direct", provider: "anthropic", credential: "claude" };

  it("passes when everything is in place", () => {
    expect(canRun(settings(ready), store())).toEqual({ ok: true });
    expect(canRun(settings({ ...ready, credential: undefined }), store())).toEqual({ ok: true }); // first credential of the provider
  });

  it("refuses for each missing piece, with a reason", () => {
    const creds = store();
    const no = (v: Record<string, unknown>, c = creds) => {
      const r = canRun(settings(v), c);
      expect(r.ok).toBe(false);
      return r.ok ? "" : r.reason;
    };
    expect(no({ ...ready, enabled: false })).toBe("LLM use is off in the BMO settings.");
    expect(no({ ...ready, backend: "handoff" })).toMatch(/own coding agent/);
    expect(no({ enabled: true, backend: "direct" })).toMatch(/No provider/);
    expect(no({ ...ready, credential: "missing" })).toMatch(/no credential "missing"/);
    expect(no({ ...ready, credential: undefined }, store([]))).toMatch(/no stored credential/);
    expect(no({ ...ready, credential: "gh" }, store([{ name: "gh", provider: "github" }]))).toMatch(/cannot be used/);
    expect(no({ enabled: true, backend: "direct", provider: "ollama" })).toMatch(/Name the model to use/);
  });

  it("refuses a credential sealed with another key", () => {
    const dir = tmpDir();
    new CredentialStore(dir, { keys: fixedKey("first secret") }).add({ name: "claude", provider: "anthropic", value: KEY });
    const r = canRun(settings(ready), new CredentialStore(dir, { keys: fixedKey("second secret") }));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/sealed with another key/) });
  });

  it("needs no credential for Ollama", () => {
    expect(canRun(settings({ enabled: true, backend: "direct", provider: "ollama", model: "qwen3:32b" }), store([]))).toEqual({ ok: true });
  });

  it("does not look at the role lists of before Wave 26 (who may run is `bmo.run`, checked by the route); still reads them", () => {
    const creds = store();
    expect(canRun(settings({ ...ready, allowedRoles: [] }), creds).ok).toBe(true);
    const s = settings({ ...ready, allowedRoles: ["architect"], projects: { payments: { allowedRoles: ["viewer", "engineer"] } } });
    expect(canRun(s, creds).ok).toBe(true);
    expect(legacyAllowedRoles(s)).toEqual(["architect"]);
    expect(legacyAllowedRoles(s, "payments")).toEqual(["viewer", "engineer"]);
    expect(legacyAllowedRoles(s, "other")).toEqual(["architect"]);
    expect(legacyAllowedRoles(settings(ready))).toBeNull();
  });
});

describe("publicStatus and cost", () => {
  it("shows what a client may see and never the key or its hint", () => {
    const creds = store();
    const st = publicStatus(settings({ enabled: true, backend: "direct", provider: "anthropic", credential: "claude", pricePerMTok: { input: 4, output: 20 } }), creds);
    expect(st).toEqual({
      enabled: true,
      backend: "direct",
      provider: "anthropic",
      model: "claude-sonnet-5-6",
      host: "api.anthropic.com",
      credential: "claude",
      hasCredential: true,
      passBudgetTokens: 100_000,
      maxOutputTokens: null,
      windowKey: "anthropic/claude-sonnet-5-6",
      window: { tokens: 1_000_000, source: "table" },
      timeoutSeconds: 180,
      pricePerMTok: { input: 4, output: 20 },
    });
    const text = JSON.stringify(st);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(KEY.slice(-4));
    expect(text).not.toContain("••••");
    expect(JSON.stringify(publicStatus(defaultSettings(), creds))).not.toContain(KEY.slice(-4));
  });

  it("shows the destination host of a custom endpoint and the default for Ollama", () => {
    expect(publicStatus(settings({ provider: "openai", endpoint: "https://gw.example.com:8443/openai", allowCustomEndpoint: true }), store([])).host).toBe("gw.example.com:8443");
    const o = publicStatus(settings({ provider: "ollama", model: "llama4" }), store([]));
    expect(o.host).toBe("127.0.0.1:11434");
    expect(o.hasCredential).toBe(true);
    expect(o.credential).toBeNull();
  });

  it("estimates cost only from prices the person entered", () => {
    expect(estimateCost(defaultSettings(), { inputTokens: 1_000_000, outputTokens: 1 })).toBeNull();
    const s = settings({ pricePerMTok: { input: 4, output: 20 } });
    expect(estimateCost(s, { inputTokens: 500_000, outputTokens: 100_000 })).toEqual({ input: 2, output: 2, total: 4 });
    expect(estimateCost(s, 250_000)).toEqual({ input: 1, output: 0, total: 1 });
    expect(estimateCost(s, {})).toEqual({ input: 0, output: 0, total: 0 });
  });
});
