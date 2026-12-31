/** Stage S8: the direct backend (src/assistant/providerBackend.ts) against a local stub: request shapes, answers, errors, retries, schemas, run log. No network. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CredentialStore, fixedKey } from "../../src/core/credentials.js";
import { IMPORT_SCHEMA, parseImportFile } from "../../src/import/schema.js";
import { BmoError, estimateTokens, type BmoRequest } from "../../src/assistant/backend.js";
import { limitsFor } from "../../src/assistant/contextWindow.js";
import {
  ANTHROPIC_VERSION,
  directBackend,
  logRun,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  ollamaContext,
  providerSchema,
  restoreAnswer,
  RUNS_KEPT,
  runsDir,
  toProviderValue,
  type DirectFetch,
} from "../../src/assistant/providerBackend.js";
import { DECISION_SCHEMA } from "../../src/assistant/prompts.js";
import { DEFAULT_MODEL, parseSettings, type BmoSettings } from "../../src/assistant/settings.js";
import { tmpDir } from "./helpers.js";
import { sampleImport } from "./importFixture.js";

const KEY = "sk-ant-PLANTED-SECRET-KEY-0123456789-QZXW";
/** Everything a test saw (errors, results, requests' error paths) is checked for the key at the end of each test that collects. */
const seen: string[] = [];

function settings(v: Record<string, unknown>): BmoSettings {
  const r = parseSettings({ enabled: true, backend: "direct", ...v });
  if (!r.settings) throw new Error(JSON.stringify(r.errors));
  return r.settings;
}

function creds(provider: string) {
  const s = new CredentialStore(tmpDir(), { keys: fixedKey("test-key") });
  s.add({ name: "llm", provider, value: KEY });
  return s;
}

interface Reply {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
  throws?: Error;
  /** Wait for the request's signal to abort, then fail as fetch does. */
  hang?: boolean;
}

function stub(replies: Reply[]) {
  const calls: { url: string; init: Parameters<DirectFetch>[1] }[] = [];
  const fetch: DirectFetch = (url, init) => {
    calls.push({ url, init });
    const r = replies.shift() ?? { status: 500, body: "{}" };
    if (r.hang) {
      return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
    }
    if (r.throws) return Promise.reject(r.throws);
    const status = r.status ?? 200;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (n: string) => r.headers?.[n.toLowerCase()] ?? null },
      text: () => Promise.resolve(r.body ?? ""),
    });
  };
  const waits: number[] = [];
  const sleep = (ms: number) => {
    waits.push(ms);
    return Promise.resolve();
  };
  return { fetch, sleep, calls, waits };
}

const req = (over: Partial<BmoRequest> = {}): BmoRequest => ({ system: "SYSTEM-TEXT", user: "USER-TEXT", maxOutputTokens: 32_000, task: "explain", ...over });

async function fails(p: Promise<unknown>): Promise<BmoError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(BmoError);
    seen.push((e as Error).message, JSON.stringify(e), String(e));
    return e as BmoError;
  }
  throw new Error("expected a BmoError");
}

function sse(events: unknown[]): string {
  return events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

function claudeStream(text: string, stop = "end_turn", extra: unknown[] = []): string {
  return sse([
    { type: "message_start", message: { id: "msg_1", type: "message", model: "claude-sonnet-5-6", usage: { input_tokens: 100, cache_read_input_tokens: 20, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
    { type: "content_block_stop", index: 0 },
    ...extra,
    { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
    { type: "ping" },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: text.slice(0, 3) } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: text.slice(3) } },
    { type: "content_block_stop", index: 1 },
    { type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 42 } },
    { type: "message_stop" },
  ]);
}

const openaiAnswer = (content: string | null, finish = "stop", refusal: string | null = null) =>
  JSON.stringify({
    id: "c1",
    model: "gpt-6-astra",
    choices: [{ index: 0, message: { role: "assistant", content, refusal }, finish_reason: finish }],
    usage: { prompt_tokens: 120, completion_tokens: 30 },
  });

const ollamaAnswer = (content: string, done = "stop") =>
  JSON.stringify({ model: "qwen3:32b", message: { role: "assistant", content }, done: true, done_reason: done, prompt_eval_count: 90, eval_count: 15 });

const SAMPLE_DECISION = {
  title: "Split the ledger",
  context: "Writes are slow.",
  decision: "Move writes.",
  alternatives: [{ name: "Keep", whyNot: "Coupled." }, { name: "Other" }],
  affects: ["ledger"],
};

describe("Claude API", () => {
  const s = settings({ provider: "anthropic", credential: "llm", maxOutputTokens: 20_000 });

  it("sends the exact request: pinned URL, key in x-api-key, version, streaming, JSON schema output, fallback", async () => {
    const st = stub([{ body: claudeStream('{"title":"x"}') }]);
    const out = await directBackend(s, creds("anthropic"), st).run(req({ schema: DECISION_SCHEMA }));
    expect(st.calls).toHaveLength(1);
    const { url, init } = st.calls[0]!;
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({
      "content-type": "application/json",
      accept: "text/event-stream",
      "x-api-key": KEY,
      "anthropic-version": ANTHROPIC_VERSION,
      "anthropic-beta": "server-side-fallback-2026-07-01",
    });
    expect(ANTHROPIC_VERSION).toBe("2026-10-21");
    const body = JSON.parse(init.body!);
    expect(body).toEqual({
      model: "claude-sonnet-5-6",
      max_tokens: 20_000,
      stream: true,
      system: "SYSTEM-TEXT",
      messages: [{ role: "user", content: "USER-TEXT" }],
      output_config: { format: { type: "json_schema", schema: providerSchema("anthropic", DECISION_SCHEMA) } },
      fallbacks: "default",
    });
    expect(body).not.toHaveProperty("temperature");
    expect(init.body).not.toContain(KEY);
    expect(out).toEqual({ text: '{"title":"x"}', usage: { inputTokens: 120, outputTokens: 42 }, model: "claude-sonnet-5-6" });
  });

  it("leaves out the schema for text tasks and the fallback when turned off or for other models", async () => {
    const st = stub([{ body: claudeStream("Plain text.") }, { body: claudeStream("Again.") }]);
    await directBackend(settings({ provider: "anthropic", anthropicFallback: false }), creds("anthropic"), st).run(req({ maxOutputTokens: 2000 }));
    await directBackend(settings({ provider: "anthropic", model: "claude-haiku-5-5" }), creds("anthropic"), st).run(req());
    for (const c of st.calls) {
      expect(c.init.headers).not.toHaveProperty("anthropic-beta");
      expect(JSON.parse(c.init.body!)).not.toHaveProperty("output_config");
      expect(JSON.parse(c.init.body!)).not.toHaveProperty("fallbacks");
    }
    expect(JSON.parse(st.calls[1]!.init.body!).model).toBe("claude-haiku-5-5");
  });

  it("asks for the fallback with the default model and the other current ones that take it", async () => {
    const named = [undefined, "claude-sonnet-5-6", "claude-opus-5-6", "claude-opus-5-5"];
    const st = stub(named.map(() => ({ body: claudeStream("Plain text.") })));
    for (const model of named) await directBackend(settings({ provider: "anthropic", ...(model ? { model } : {}) }), creds("anthropic"), st).run(req());
    expect(st.calls.map((c) => [JSON.parse(c.init.body!).model, c.init.headers["anthropic-beta"], JSON.parse(c.init.body!).fallbacks])).toEqual(
      named.map((model) => [model ?? DEFAULT_MODEL.anthropic, "server-side-fallback-2026-07-01", "default"]),
    );
  });

  it("leaves room for the model's thinking above the reply's cap, inside the limits a person set", async () => {
    const limits = (tokens: number, replyTokens: number): BmoRequest["limits"] => ({ window: { tokens, source: "typed" }, inputTokens: 1000, replyTokens, spareTokens: 100 });
    const cases: [string, Partial<BmoSettings>, Partial<BmoRequest>, number][] = [
      ["the task's cap and 16,000", {}, { maxOutputTokens: 3000 }, 19_000],
      ["the settings' limit is over everything", { maxOutputTokens: 5000 }, { maxOutputTokens: 3000 }, 5000],
      ["a settings' limit under the task's cap", { maxOutputTokens: 2000 }, { maxOutputTokens: 3000 }, 2000],
      ["what the model can write", {}, { maxOutputTokens: 120_000 }, 128_000],
      ["a quarter of a typed window", {}, { maxOutputTokens: 3000, limits: limits(40_000, 3000) }, 10_000],
      ["a window so small that the reply is cut already", {}, { maxOutputTokens: 3000, limits: limits(8000, 2000) }, 2000],
      ["a model dP does not know: a text has its room", { model: "claude-of-a-gateway" }, { maxOutputTokens: 3000 }, 19_000],
      ["a model dP does not know: a level asks for no more than before", { model: "claude-of-a-gateway" }, { maxOutputTokens: 32_000 }, 32_000],
      ["the usual window", {}, { maxOutputTokens: 3000, limits: limits(1_000_000, 3000) }, 19_000],
    ];
    for (const [what, set, over, want] of cases) {
      const st = stub([{ body: claudeStream("Plain text.") }]);
      await directBackend(settings({ provider: "anthropic", ...set }), creds("anthropic"), st).run(req(over));
      expect(JSON.parse(st.calls[0]!.init.body!).max_tokens, what).toBe(want);
    }
  });

  it("an answer that never fitted the schema is not used, even when it can be read, and is not sent again", async () => {
    for (const text of ['{"title":"x"}', '{"ti', ""]) {
      const st = stub([{ body: claudeStream(text, "schema_enforcement_failed") }]);
      const e = await fails(directBackend(s, creds("anthropic"), st).run(req({ schema: DECISION_SCHEMA })));
      expect([e.kind, st.calls.length]).toEqual(["invalid-output", 1]);
      expect(e.message).toBe("The Claude API could not put its answer in the form dP asks for, so nothing of it is used. Asking again can work; this try is billed too.");
    }
  });

  it("with a schema the answer is the last text; without one it is all of the text", async () => {
    const msg = {
      type: "message",
      model: "m",
      content: [
        { type: "text", text: "One moment. " },
        { type: "text", text: '{"title":"x"}' },
        { type: "text", text: " " },
      ],
      stop_reason: "end_turn",
      usage: {},
    };
    const st = stub([{ body: JSON.stringify(msg) }, { body: JSON.stringify(msg) }]);
    const b = directBackend(s, creds("anthropic"), st);
    expect((await b.run(req({ schema: DECISION_SCHEMA }))).text).toBe('{"title":"x"}');
    expect((await b.run(req())).text).toBe('One moment. {"title":"x"}');
  });

  it("reads a plain JSON message too, and only the text after a fallback switch", async () => {
    const msg = {
      type: "message",
      model: "claude-opus-4-8",
      content: [
        { type: "text", text: "declined part" },
        { type: "fallback", from: { model: "a" }, to: { model: "b" } },
        { type: "text", text: "Answer." },
      ],
      stop_reason: "end_turn",
      usage: { input_tokens: 5, output_tokens: 6 },
    };
    const st = stub([{ body: JSON.stringify(msg) }]);
    expect(await directBackend(s, creds("anthropic"), st).run(req())).toEqual({ text: "Answer.", usage: { inputTokens: 5, outputTokens: 6 }, model: "claude-opus-4-8" });
  });

  it("maps a refusal, a cut-off and a malformed answer", async () => {
    const st = stub([
      { body: claudeStream("partial", "refusal", [{ type: "message_delta", delta: { stop_details: { type: "refusal", category: "cyber" } } }]) },
      { body: claudeStream('{"ti', "max_tokens") },
      { body: "data: {not json\n\n" },
      { body: sse([{ type: "ping" }]) },
      { body: sse([{ type: "message_start", message: { model: "m" } }]) },
    ]);
    const b = directBackend(s, creds("anthropic"), st);
    const r = await fails(b.run(req()));
    expect(r.kind).toBe("refused");
    expect(r.message).toMatch(/declined.*cyber/);
    const c = await fails(b.run(req()));
    expect(c.kind).toBe("invalid-output");
    expect(c.message).toMatch(/cut off/);
    expect((await fails(b.run(req()))).kind).toBe("invalid-output");
    expect((await fails(b.run(req()))).kind).toBe("invalid-output");
    expect((await fails(b.run(req()))).message).toMatch(/ended before it was complete/);
  });

  it("retries once on an overloaded error inside the stream", async () => {
    const st = stub([
      {
        body: sse([
          { type: "message_start", message: {} },
          { type: "error", error: { type: "overloaded_error", message: "Overloaded" } },
        ]),
      },
      { body: claudeStream("ok") },
    ]);
    expect((await directBackend(s, creds("anthropic"), st).run(req())).text).toBe("ok");
    expect(st.calls).toHaveLength(2);
  });

  it("sends the key to a custom endpoint only when allowed, and to that host only", async () => {
    const st = stub([{ body: claudeStream("ok") }]);
    await directBackend(settings({ provider: "anthropic", endpoint: "https://gw.example.com/claude/", allowCustomEndpoint: true }), creds("anthropic"), st).run(req());
    expect(st.calls[0]!.url).toBe("https://gw.example.com/claude/v1/messages");
  });
});

describe("OpenAI API", () => {
  const s = settings({ provider: "openai" });

  it("leaves room for reasoning with a model dP knows to reason, and with no other", async () => {
    const cases: [Partial<BmoSettings>, number][] = [
      [{}, 27_000],
      [{ model: "gpt-6-luna", maxOutputTokens: 9000 }, 9000],
      [{ model: "gpt-4o" }, 3000],
      [{ model: "gpt-4.1-mini" }, 3000],
      [{ model: "a-model-dp-does-not-know" }, 3000],
    ];
    for (const [set, want] of cases) {
      const st = stub([{ body: openaiAnswer("Plain text.") }]);
      await directBackend(settings({ provider: "openai", ...set }), creds("openai"), st).run(req({ maxOutputTokens: 3000 }));
      expect(JSON.parse(st.calls[0]!.init.body!).max_completion_tokens, JSON.stringify(set)).toBe(want);
    }
  });

  it("sends the exact request: pinned URL, Bearer key, developer message, strict JSON schema", async () => {
    const st = stub([{ body: openaiAnswer(JSON.stringify(toProviderValue("openai", DECISION_SCHEMA, SAMPLE_DECISION))) }]);
    const out = await directBackend(s, creds("openai"), st).run(req({ schema: DECISION_SCHEMA, maxOutputTokens: 4000 }));
    const { url, init } = st.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.headers).toEqual({ "content-type": "application/json", authorization: `Bearer ${KEY}` });
    expect(JSON.parse(init.body!)).toEqual({
      model: "gpt-6-astra",
      messages: [
        { role: "developer", content: "SYSTEM-TEXT" },
        { role: "user", content: "USER-TEXT" },
      ],
      max_completion_tokens: 28_000,
      store: false,
      response_format: { type: "json_schema", json_schema: { name: "dp_answer", strict: true, schema: providerSchema("openai", DECISION_SCHEMA) } },
    });
    expect(init.body).not.toContain(KEY);
    // The nulls of optional fields are dropped again, so the task's validate sees the original shape.
    expect(JSON.parse(out.text)).toEqual(SAMPLE_DECISION);
    expect(out.usage).toEqual({ inputTokens: 120, outputTokens: 30 });
    expect(out.model).toBe("gpt-6-astra");
  });

  it("maps a refusal, a content filter, a cut-off and a malformed answer", async () => {
    const st = stub([
      { body: openaiAnswer(null, "stop", "I can't help with that.") },
      { body: openaiAnswer("x", "content_filter") },
      { body: openaiAnswer('{"a', "length") },
      { body: "<html>" },
      { body: openaiAnswer(null) },
    ]);
    const b = directBackend(s, creds("openai"), st);
    expect((await fails(b.run(req()))).kind).toBe("refused");
    expect((await fails(b.run(req()))).kind).toBe("refused");
    const cut = await fails(b.run(req()));
    expect([cut.kind, cut.message]).toEqual(["invalid-output", expect.stringMatching(/cut off/)]);
    expect((await fails(b.run(req()))).kind).toBe("invalid-output");
    expect((await fails(b.run(req()))).kind).toBe("invalid-output");
  });
});

describe("Ollama", () => {
  const s = settings({ provider: "ollama", model: "qwen3:32b" });

  it("sends the exact request to 127.0.0.1:11434 with no key at all", async () => {
    const st = stub([{ body: ollamaAnswer('{"title":"t"}') }]);
    const c = creds("ollama");
    const out = await directBackend(s, c, st).run(req({ schema: DECISION_SCHEMA, maxOutputTokens: 2000 }));
    const { url, init } = st.calls[0]!;
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(init.redirect).toBe("error");
    expect(init.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.stringify(init)).not.toContain(KEY);
    const body = JSON.parse(init.body!);
    expect(body).toMatchObject({
      model: "qwen3:32b",
      messages: [
        { role: "system", content: "SYSTEM-TEXT" },
        { role: "user", content: "USER-TEXT" },
      ],
      stream: false,
      format: providerSchema("ollama", DECISION_SCHEMA),
      options: { num_predict: 2000 },
    });
    expect(body.options.num_ctx).toBe(ollamaContext(estimateTokens("SYSTEM-TEXT") + estimateTokens("USER-TEXT"), 2000, null));
    expect(out).toEqual({ text: '{"title":"t"}', usage: { inputTokens: 90, outputTokens: 15 }, model: "qwen3:32b" });
    expect(c.list().credentials[0]!.lastUsed).toBeNull(); // the store was not even read for a value
  });

  it("maps a cut-off, an error body and a malformed answer; a custom endpoint is used", async () => {
    const st = stub([{ body: ollamaAnswer("{", "length") }, { status: 404, body: JSON.stringify({ error: "model 'nope' not found" }) }, { body: "nope" }, { body: ollamaAnswer("hi") }]);
    const b = directBackend(s, creds("ollama"), st);
    expect((await fails(b.run(req({ maxOutputTokens: 15 })))).message).toMatch(/cut off at the output limit/);
    const e = await fails(b.run(req()));
    expect([e.kind, e.message]).toEqual(["backend", "Ollama answered 404: model 'nope' not found"]);
    expect((await fails(b.run(req()))).kind).toBe("invalid-output");
    const st2 = stub([{ body: ollamaAnswer("hi") }]);
    await directBackend(settings({ provider: "ollama", model: "m", endpoint: "https://gpu.example.com/ollama" }), creds("ollama"), st2).run(req());
    expect(st2.calls[0]!.url).toBe("https://gpu.example.com/ollama/api/chat");
  });
});

describe("a server that speaks the OpenAI chat API", () => {
  const LOCAL = { provider: "openai-compatible", model: "qwen3", endpoint: "http://127.0.0.1:8080/v1" };
  const s = settings(LOCAL);

  it("sends the exact request, with no key, to the address in the settings (a /v1 at its end is not doubled)", async () => {
    const st = stub([{ body: openaiAnswer(JSON.stringify(SAMPLE_DECISION)) }, { body: openaiAnswer("Plain text.") }]);
    const c = creds("openai-compatible");
    const b = directBackend(s, c, st);
    const out = await b.run(req({ schema: DECISION_SCHEMA, maxOutputTokens: 4000 }));
    const { url, init } = st.calls[0]!;
    expect(url).toBe("http://127.0.0.1:8080/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.headers).toEqual({ "content-type": "application/json" });
    const plain = {
      model: "qwen3",
      messages: [
        { role: "system", content: "SYSTEM-TEXT" },
        { role: "user", content: "USER-TEXT" },
      ],
      max_tokens: 4000,
      stream: false,
      temperature: 0,
      seed: 1,
    };
    expect(JSON.parse(init.body!)).toEqual({
      ...plain,
      response_format: { type: "json_schema", json_schema: { name: "dp_answer", strict: true, schema: providerSchema("ollama", DECISION_SCHEMA) } },
    });
    expect(out).toEqual({ text: JSON.stringify(SAMPLE_DECISION), usage: { inputTokens: 120, outputTokens: 30 }, model: "gpt-6-astra" });
    expect((await b.run(req({ maxOutputTokens: 4000 }))).text).toBe("Plain text.");
    expect(JSON.parse(st.calls[1]!.init.body!)).toEqual(plain);
    // A stored credential of this provider is not picked: nobody named it for this address.
    expect(JSON.stringify(st.calls)).not.toContain(KEY);
    expect(c.list().credentials[0]!.lastUsed).toBeNull();
  });

  it("sends the key only when the settings name the credential, and stops when the named one cannot be used", async () => {
    const st = stub([{ body: openaiAnswer("ok") }, { body: openaiAnswer("ok") }]);
    await directBackend(settings({ ...LOCAL, credential: "llm" }), creds("openai-compatible"), st).run(req());
    expect(st.calls[0]!.init.headers).toEqual({ "content-type": "application/json", authorization: `Bearer ${KEY}` });
    expect(st.calls[0]!.init.body).not.toContain(KEY);
    const remote = { ...LOCAL, endpoint: "https://gpu.example.com/llm", allowCustomEndpoint: true };
    await directBackend(settings({ ...remote, credential: "llm" }), creds("openai-compatible"), st).run(req());
    expect(st.calls[1]!.url).toBe("https://gpu.example.com/llm/v1/chat/completions");
    // Another provider's key, a name that is not there, and a server elsewhere with no name: no call.
    const other = await fails(directBackend(settings({ ...LOCAL, credential: "llm" }), creds("openai"), st).run(req()));
    expect([other.kind, other.message]).toEqual(["off", 'The credential "llm" cannot be used for the model server.']);
    expect((await fails(directBackend(settings({ ...LOCAL, credential: "gone" }), creds("openai-compatible"), st).run(req()))).kind).toBe("off");
    const unnamed = await fails(directBackend(settings(remote), creds("openai-compatible"), st).run(req()));
    expect([unnamed.kind, unnamed.message]).toEqual(["off", "The model server is not this computer, so name the stored credential to use for it in the BMO settings."]);
    expect(st.calls).toHaveLength(2);
  });

  it("repeats nothing of an error or an unexpected answer: the address is one a person typed", async () => {
    const ODD = "INTERNAL-ADMIN-PAGE token=abc123def456";
    const run = (r: Reply) => fails(directBackend(s, creds("openai-compatible"), stub([r, r])).run(req()));
    for (const body of [`<html>${ODD}</html>`, JSON.stringify({ error: { message: ODD } }), JSON.stringify({ error: ODD }), JSON.stringify({ message: ODD })]) {
      for (const status of [400, 404, 429, 500]) expect((await run({ status, body })).message).toBe(`The model server answered ${status}`);
      const e = await run({ body });
      expect([e.kind, e.message]).toEqual(["invalid-output", "The model server sent an answer that is not a chat completion."]);
    }
    for (const status of [401, 403]) {
      expect((await run({ status, body: ODD })).message).toBe(`The model server asks for a key (HTTP ${status}). Name the stored credential to use for it in the BMO settings.`);
    }
    const named = await fails(directBackend(settings({ ...LOCAL, credential: "llm" }), creds("openai-compatible"), stub([{ status: 401, body: ODD }])).run(req()));
    expect(named.message).toBe("The model server refused the credential (401).");
    const refusal = await run({ body: openaiAnswer(null, "stop", ODD) });
    expect([refusal.kind, refusal.message]).toEqual(["refused", "The model server declined to answer."]);
    expect((await run({ body: openaiAnswer("  ") })).message).toBe("The model server sent no text.");
    expect((await run({ throws: new TypeError(ODD) })).message).toBe("Could not reach 127.0.0.1:8080.");
  });

  it("takes an answer with no usage, and leaves out a model name that is not one line", async () => {
    const answer = (over: object) => JSON.stringify({ choices: [{ message: { content: "Hi." }, finish_reason: "stop" }], ...over });
    const st = stub([{ body: answer({}) }, { body: answer({ usage: null, model: "a\nb" }) }, { body: answer({ usage: { prompt_tokens: "9" }, model: "/models/qwen3.gguf" }) }]);
    const b = directBackend(s, creds("openai-compatible"), st);
    expect(await b.run(req())).toEqual({ text: "Hi.", usage: {} });
    expect(await b.run(req())).toEqual({ text: "Hi.", usage: {} });
    expect(await b.run(req())).toEqual({ text: "Hi.", usage: {}, model: "/models/qwen3.gguf" });
  });

  it("tells an answer cut off at the output limit from one that filled the context window", async () => {
    const cutAt = (completion_tokens: number) => JSON.stringify({ choices: [{ message: { content: "x" }, finish_reason: "length" }], usage: { prompt_tokens: 100, completion_tokens } });
    const st = stub([{ body: cutAt(1000) }, { body: cutAt(300) }]);
    const b = directBackend(s, creds("openai-compatible"), st);
    const limit = await fails(b.run(req({ maxOutputTokens: 1000 })));
    expect([limit.kind, limit.cutOff, limit.message]).toEqual(["invalid-output", true, expect.stringMatching(/cut off at the output limit \(The model server stopped/)]);
    const full = await fails(b.run(req({ maxOutputTokens: 1000 })));
    expect([full.kind, full.cutOff, full.message]).toEqual(["invalid-output", true, "The answer was cut off: the model's context window was full. Send a smaller prompt or ask for less."]);
  });
});

// ------------------------------------------------------------------ the context window (Wave 14a)

/** A request of about `tokens` estimated tokens, with the limits of a window when one is given. */
function sized(tokens: number, window?: number, over: Partial<BmoRequest> = {}): BmoRequest {
  const r = req({ system: "", user: "abcd".repeat(tokens), maxOutputTokens: 500, ...over });
  return window === undefined ? r : { ...r, limits: limitsFor({ tokens: window, source: "typed" }, { task: r.maxOutputTokens }) };
}

describe("a prompt the model's server refuses as too long", () => {
  const LOCAL = settings({ provider: "openai-compatible", model: "qwen3", endpoint: "http://127.0.0.1:8080" });
  const all: Record<string, BmoSettings> = {
    anthropic: settings({ provider: "anthropic" }),
    openai: settings({ provider: "openai" }),
    ollama: settings({ provider: "ollama", model: "qwen3:32b" }),
    "openai-compatible": LOCAL,
  };
  const send = async (provider: string, r: Reply, request: BmoRequest) => {
    const st = stub([r, r, r]);
    const e = await fails(directBackend(all[provider]!, creds(provider), st).run(request));
    return { e, calls: st.calls };
  };

  // [provider, status, error body, the size and window the server gives, the window suggested]
  const forms: [string, number, unknown, number | null, number | null, number][] = [
    ["anthropic", 400, { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 208310 tokens > 200000 maximum" } }, 208_310, 200_000, 200_000],
    [
      "anthropic",
      400,
      { type: "error", error: { type: "invalid_request_error", message: "input length and `max_tokens` exceed context limit: 188240 + 21333 > 200000, decrease input length" } },
      null,
      200_000,
      200_000,
    ],
    [
      "openai",
      400,
      { error: { message: "This model's maximum context length is 128000 tokens. However, your messages resulted in 130500 tokens.", type: "invalid_request_error", code: "context_length_exceeded" } },
      130_500,
      128_000,
      128_000,
    ],
    ["openai", 400, { error: { message: "Too much.", code: "context_length_exceeded" } }, null, null, 209_664],
    [
      "openai-compatible",
      400,
      { error: { code: 400, message: "the request exceeds the available context size, try increasing it", type: "exceed_context_size_error", n_prompt_tokens: 9001, n_ctx: 8192 } },
      9001,
      8192,
      8192,
    ],
    [
      "openai-compatible",
      400,
      { error: { message: "This model's maximum context length is 32,768 tokens. However, your prompt contains 40,000 input tokens.", type: "BadRequestError", code: 400 } },
      40_000,
      32_768,
      32_768,
    ],
    ["openai-compatible", 422, { detail: "The input (9000 tokens) is longer than the model's context length (4096 tokens)." }, 9000, 4096, 4096],
    ["openai-compatible", 500, { error: "the model is loaded with context length of only 4096 tokens, which is less than the prompt; the prompt is too long" }, null, 4096, 4096],
    ["ollama", 400, { error: "the prompt is longer than the context length currently available to the model; shorten the prompt" }, null, null, 209_664],
  ];

  it("is too-large, once, with the size, what the server reads and the window to set", async () => {
    for (const [provider, status, body, tokens, window, suggested] of forms) {
      // A known window of 262,144; Ollama's num_ctx is then all of it, so there is no wider one to try.
      const request = sized(180_000, 262_144);
      const { e, calls } = await send(provider, { status, body: JSON.stringify(body) }, request);
      const at = `${provider}: ${JSON.stringify(body)}`;
      expect(e.kind, at).toBe("too-large");
      expect(calls, at).toHaveLength(1);
      expect(e.message, at).toContain(
        ` tokens${window ? `; it reads at most ${window.toLocaleString("en-US")}` : ""}. Set the context window to ${suggested.toLocaleString("en-US")} or lower in the BMO settings`,
      );
      expect(e.message, at).toContain(`it is about ${(tokens ?? 180_000).toLocaleString("en-US")} tokens`);
      expect(e.tooLarge, at).toEqual({ estTokens: tokens ?? 180_000, limit: window ?? 262_144, limits: request.limits, narrow: "", suggestedWindow: suggested });
    }
  });

  it("says who refused it, in full", async () => {
    const { e } = await send("openai-compatible", { status: 400, body: JSON.stringify(forms[4]![2]) }, sized(6000));
    expect(e.message).toBe(
      "The model server refused the prompt as too long for qwen3: it is about 9,001 tokens; it reads at most 8,192. Set the model's context window to 8,192 or lower in the BMO settings, or send a smaller prompt.",
    );
  });

  it("with no window known and no number from the server: no facts are made up", async () => {
    const { e } = await send("openai-compatible", { status: 400, body: JSON.stringify({ error: { code: "context_length_exceeded" } }) }, sized(6000));
    expect(e.message).toBe("The model server refused the prompt as too long for qwen3: it is about 6,000 tokens. Set the model's context window in the BMO settings, or send a smaller prompt.");
    expect(e.tooLarge).toEqual({ estTokens: 6_000, limit: null, limits: null, narrow: "" });
  });

  it("an answer that only repeats the request's words is not a prompt that is too long", async () => {
    const said = "The context window is too long to explain, and the input exceeds the context length.";
    for (const body of [{ error: { message: "Bad value for seed." }, request: { messages: said } }, { detail: [{ msg: "field required", input: said }] }]) {
      const { e } = await send("openai-compatible", { status: 422, body: JSON.stringify(body) }, sized(100, 8192));
      expect([e.kind, e.tooLarge]).toEqual(["backend", undefined]);
    }
  });

  it("a reply cut at the quarter of the window it gets says so, not to raise a limit that would change nothing", async () => {
    const cut = { body: JSON.stringify({ message: { content: "x" }, done_reason: "length", prompt_eval_count: 1000, eval_count: 2048 }) };
    const ofWindow = (replyTokens: number) => ({ maxOutputTokens: 2048, limits: { window: { tokens: 8192, source: "typed" as const }, inputTokens: 5324, replyTokens, spareTokens: 820 } });
    const { e } = await send("ollama", cut, sized(1000, undefined, ofWindow(2048)));
    expect([e.kind, e.cutOff]).toEqual(["invalid-output", true]);
    expect(e.message).toBe(
      "The answer was cut off (Ollama stopped before it was complete): the model's context window of 8,192 tokens leaves 2,048 for the reply. Ask for less, or use a model with a larger context window.",
    );
    // With room for thinking, the limit that was sent counts and not the reply's cap.
    const claude = { maxOutputTokens: 3000, limits: { window: { tokens: 40_000, source: "typed" as const }, inputTokens: 33_000, replyTokens: 3000, spareTokens: 4000 } };
    const st = stub([{ body: claudeStream("x", "max_tokens") }, { body: claudeStream("x", "max_tokens") }]);
    expect((await fails(directBackend(settings({ provider: "anthropic" }), creds("anthropic"), st).run(req(claude)))).message).toContain("window of 40,000 tokens leaves 10,000 for the reply");
    expect((await fails(directBackend(settings({ provider: "anthropic", maxOutputTokens: 4000 }), creds("anthropic"), st).run(req(claude)))).message).toContain("raise the output limit");
    // The settings' own limit was the lower one: raising it helps.
    expect((await send("ollama", cut, sized(1000, undefined, ofWindow(2000)))).e.message).toContain("raise the output limit");
  });

  it("never repeats the body, and ignores numbers that cannot be a window", async () => {
    const ODD = "INTERNAL-ADMIN-PAGE";
    for (const body of [`${ODD}: context length exceeded ${ODD}`, JSON.stringify({ error: { type: "exceed_context_size_error", message: ODD, n_ctx: -5, n_prompt_tokens: 1.5 } })]) {
      const { e } = await send("openai-compatible", { status: 400, body }, sized(6000, 8192));
      expect(e.message).toContain("it is about 6,000 tokens. Set the context window to 6,400 or lower");
      expect(JSON.stringify([e.message, e.tooLarge])).not.toContain(ODD);
    }
  });

  it("other errors stay what they were, also when they speak of tokens or a context", async () => {
    for (const [status, message] of [
      [400, "max_tokens is too large: 200000. This model supports at most 128000 completion tokens."],
      [400, "Unknown parameter: context_length."],
      [429, "Request too large for this model on tokens per min: the context length is not the limit."],
      [404, "The model does not exist or its context length is too large."],
    ] as const) {
      const { e } = await send("openai", { status, body: JSON.stringify({ error: { message } }) }, sized(100, 8192));
      expect([e.kind, e.tooLarge], message).toEqual(["backend", undefined]);
    }
  });

  it("Claude's stop reason for a full window is a cut-off answer that names the window, not retried", async () => {
    const { e, calls } = await send("anthropic", { body: claudeStream("part", "model_context_window_exceeded") }, sized(100, 200_000));
    expect([e.kind, e.cutOff, e.message]).toEqual(["invalid-output", true, "The answer was cut off: the model's context window (200,000 tokens) was full. Send a smaller prompt or ask for less."]);
    expect(calls).toHaveLength(1);
  });
});

describe("an answer to a prompt that was cut without an error", () => {
  const ollama = settings({ provider: "ollama", model: "gemma3:1b" });
  const own = settings({ provider: "openai-compatible", model: "gemma3:1b", endpoint: "http://127.0.0.1:11434/v1" });
  const body = (prompt: unknown) => ({
    ollama: JSON.stringify({ message: { content: "Hi." }, done_reason: "stop", prompt_eval_count: prompt }),
    own: JSON.stringify({ choices: [{ message: { content: "Hi." }, finish_reason: "stop" }], usage: { prompt_tokens: prompt } }),
  });

  it("is refused when the server read less than half of dP's estimate, with a lower window to set", async () => {
    for (const [s, name, reply] of [
      [ollama, "Ollama", body(16_387).ollama],
      [own, "The model server", body(16_387).own],
    ] as const) {
      const st = stub([{ body: reply }, { body: reply }]);
      const request = sized(60_000, 131_072);
      const e = await fails(directBackend(s, creds("ollama"), st).run(request));
      expect([e.kind, e.message]).toEqual([
        "too-large",
        `${name} seems to have read only part of the prompt (about 16,387 of 60,000 tokens), so its answer is not used. Set the context window to 16,387 or lower in the BMO settings, or send a smaller prompt.`,
      ]);
      expect(e.tooLarge).toEqual({ estTokens: 60_000, limit: 16_387, limits: request.limits, narrow: "", suggestedWindow: 16_387 });
      expect(st.calls).toHaveLength(1);
    }
  });

  it("is taken from half on, and when the count is missing, 0 or not a number", async () => {
    for (const n of [3000, 3001, 6000, undefined, 0, -4, "12", null]) {
      expect((await directBackend(ollama, creds("ollama"), stub([{ body: body(n).ollama }])).run(sized(6000))).text, String(n)).toBe("Hi.");
      expect((await directBackend(own, creds("ollama"), stub([{ body: body(n).own }])).run(sized(6000))).text, String(n)).toBe("Hi.");
    }
    expect((await fails(directBackend(ollama, creds("ollama"), stub([{ body: body(2999).ollama }])).run(sized(6000)))).kind).toBe("too-large");
  });

  it("is told also when the answer was cut off: the prompt is the thing to fix", async () => {
    const cutOff = body(16_387).ollama.replace('"stop"', '"length"');
    expect((await fails(directBackend(ollama, creds("ollama"), stub([{ body: cutOff }])).run(sized(60_000)))).message).toMatch(/^Ollama seems to have read only part/);
  });

  it("is not checked for the cloud APIs, which refuse a prompt that is too long", async () => {
    const st = stub([{ body: openaiAnswer("fine") }]);
    expect((await directBackend(settings({ provider: "openai" }), creds("openai"), st).run(sized(6000))).text).toBe("fine");
  });
});

describe("Ollama's context size and how long the model stays loaded", () => {
  const s = settings({ provider: "ollama", model: "gemma3:1b" });
  const sent = (st: ReturnType<typeof stub>, i = 0) => JSON.parse(st.calls[i]!.init.body!);
  const OK = { body: JSON.stringify({ message: { content: "ok" }, done_reason: "stop", prompt_eval_count: 500, eval_count: 2 }) };
  const TOO_LONG = { status: 400, body: JSON.stringify({ error: "the prompt is longer than the context length currently available to the model" }) };

  it("never lets Ollama cut the prompt or shift it out, with or without a window", async () => {
    const st = stub([OK, OK]);
    const b = directBackend(s, creds("ollama"), st);
    await b.run(sized(100));
    await b.run(sized(100, 32_768));
    for (const i of [0, 1]) expect(sent(st, i)).toMatchObject({ truncate: false, shift: false });
  });

  it("keeps the model name a server gives only when it reads as a name", async () => {
    const say = (model: unknown) => stub([{ body: JSON.stringify({ model, message: { content: "ok" }, done_reason: "stop", prompt_eval_count: 500, eval_count: 2 }) }]);
    const model = async (m: unknown) => (await directBackend(s, creds("ollama"), say(m)).run(sized(100))).model;
    expect(await model("gemma3:1b")).toBe("gemma3:1b");
    for (const bad of ["\u001b]0;title\u0007", "a\nb", "x".repeat(201), "", 5, null]) expect(await model(bad)).toBeUndefined();
  });

  it("ollamaContext: half more than the estimate, the reply and a margin, in steps of 4,096, never over the window", () => {
    // [estimate, reply, window, num_ctx]
    for (const [est, out, window, want] of [
      [1000, 3000, 32_768, 8192],
      [5790, 3000, 32_768, 16_384],
      [20_000, 3000, 32_768, 32_768],
      [0, 3072, 32_768, 4096], // exactly one step
      [1, 3072, 32_768, 8192],
      [1000, 3000, null, 8192],
      [200_000, 3000, null, 262_144],
      [200_000, 3000, 1_000_000, 307_200],
      [1000, 3000, 5000, 5000], // a window that is not a whole step
      [1000, 500, 2048, 2048],
    ] as const)
      expect(ollamaContext(est, out, window), `${est} ${out} ${window}`).toBe(want);
    // Runs of a similar size ask for the same, so Ollama keeps the model loaded.
    expect(new Set([4000, 4500, 5000, 5400].map((n) => ollamaContext(n, 2000, 32_768)))).toEqual(new Set([12_288]));
  });

  it("asks for that context, with and without a window", async () => {
    const st = stub([OK, OK, OK]);
    const b = directBackend(s, creds("ollama"), st);
    await b.run(sized(900, 32_768));
    await b.run(sized(900, 2048));
    await b.run(sized(900));
    expect([0, 1, 2].map((i) => sent(st, i).options.num_ctx)).toEqual([4096, 2048, 4096]);
  });

  it("asks for no more output than the window leaves for the reply", async () => {
    const st = stub([OK]);
    const request = sized(100, 4096);
    await directBackend(s, creds("ollama"), st).run({ ...request, maxOutputTokens: 8000 });
    expect(sent(st).options.num_predict).toBe(request.limits!.replyTokens);
  });

  it("is asked once more with twice the context when it was too small, never over the window or the most dP asks for", async () => {
    for (const [request, contexts] of [
      [sized(400, 32_768), [4096, 8192]],
      [sized(400), [4096, 8192]],
      [sized(1000, 6000), [4096, 6000]],
      [sized(100_000), [151_552, 262_144]],
    ] as const) {
      const st = stub([TOO_LONG, { body: JSON.stringify({ message: { content: "ok" }, done_reason: "stop" }) }]);
      expect((await directBackend(s, creds("ollama"), st).run(request)).text).toBe("ok");
      expect(st.calls.map((_, i) => sent(st, i).options.num_ctx)).toEqual(contexts);
      expect({ ...sent(st, 1), options: null }).toEqual({ ...sent(st, 0), options: null });
      expect(st.waits).toEqual([]);
    }
    // A reply that reached the end of the smaller context (it wrote less than it may) is asked for again too.
    const cutShort = { body: JSON.stringify({ message: { content: "x" }, done_reason: "length", prompt_eval_count: 3900, eval_count: 196 }) };
    const st = stub([cutShort, OK]);
    expect((await directBackend(s, creds("ollama"), st).run(sized(400, 32_768))).text).toBe("ok");
    expect(sent(st, 1).options.num_ctx).toBe(8192);
    // Cut off again: the window is named only when the context asked for was all of it.
    const again = async (request: BmoRequest) => (await fails(directBackend(s, creds("ollama"), stub([cutShort, cutShort])).run(request))).message;
    expect(await again(sized(400, 32_768))).toBe("The answer was cut off: the model's context window was full. Send a smaller prompt or ask for less.");
    expect(await again(sized(1000, 6000))).toBe("The answer was cut off: the model's context window (6,000 tokens) was full. Send a smaller prompt or ask for less.");
  });

  it("that is the run's one retry, and there is none when the whole window was asked for", async () => {
    const twice = stub([TOO_LONG, TOO_LONG, OK]);
    expect((await fails(directBackend(s, creds("ollama"), twice).run(sized(400, 32_768)))).kind).toBe("too-large");
    expect(twice.calls).toHaveLength(2);
    const after = stub([{ status: 503 }, TOO_LONG, OK]);
    expect((await fails(directBackend(s, creds("ollama"), after).run(sized(400, 32_768)))).kind).toBe("too-large");
    expect(after.calls).toHaveLength(2);
    const whole = stub([TOO_LONG, OK]);
    expect((await fails(directBackend(s, creds("ollama"), whole).run(sized(1000, 2048)))).kind).toBe("too-large");
    expect(whole.calls).toHaveLength(1);
  });

  it("suggests a window below the context that was refused last, known window or not", async () => {
    const refused = async (request: BmoRequest, error: string, first?: Reply) => {
      const r = { status: 400, body: JSON.stringify({ error }) };
      return fails(directBackend(s, creds("ollama"), stub([first ?? r, r])).run(request));
    };
    const plain = "the prompt is longer than the context length currently available to the model";
    const WHO = "Ollama refused the prompt as too long for gemma3:1b: it is about";
    const known = sized(400, 32_768);
    const part = await refused(known, plain); // 4,096, then 8,192
    expect(part.message).toBe(`${WHO} 400 tokens. Set the context window to 6,400 or lower in the BMO settings, or send a smaller prompt.`);
    expect(part.tooLarge).toEqual({ estTokens: 400, limit: 8192, limits: known.limits, narrow: "", suggestedWindow: 6400 });
    const unknown = await refused(sized(400), plain);
    expect(unknown.message).toBe(`${WHO} 400 tokens. Set the model's context window to 6,400 or lower in the BMO settings, or send a smaller prompt.`);
    expect(unknown.tooLarge).toEqual({ estTokens: 400, limit: 8192, limits: null, narrow: "", suggestedWindow: 6400 });
    const small = sized(1000, 6000); // 4,096, then the whole window
    const whole = await refused(small, plain);
    expect(whole.message).toBe(`${WHO} 1,000 tokens. Set the context window to 4,608 or lower in the BMO settings, or send a smaller prompt.`);
    expect(whole.tooLarge).toEqual({ estTokens: 1000, limit: 6000, limits: small.limits, narrow: "", suggestedWindow: 4608 });
    // A number in Ollama's answer counts only below the context dp asked for: then it is the model's own maximum.
    const sentence = (n: number) => `request (9025 tokens) exceeds the available context size (${n} tokens), try increasing it`;
    expect((await refused(known, sentence(8192))).message).toBe(`${WHO} 9,025 tokens. Set the context window to 6,400 or lower in the BMO settings, or send a smaller prompt.`);
    expect((await refused(known, sentence(2048))).message).toBe(`${WHO} 9,025 tokens; it reads at most 2,048. Set the context window to 2,048 or lower in the BMO settings, or send a smaller prompt.`);
    // The retry went to a server error, so a larger context was never tried: no window is suggested.
    const busy = await refused(known, plain, { status: 503 });
    expect([busy.message, busy.tooLarge]).toEqual([`${WHO} 400 tokens. Send a smaller prompt.`, { estTokens: 400, limit: 4096, limits: known.limits, narrow: "" }]);
  });

  it("a window typed higher than the model has leads down to one that fits, by following the suggestions", async () => {
    // A stand-in that reads at most 8,192 tokens whatever num_ctx asks for, as Ollama does, and does not say so.
    const MAX = 8192;
    const asked: number[] = [];
    const fetch: DirectFetch = (_, init) => {
      const b = JSON.parse(init.body!);
      asked.push(b.options.num_ctx);
      const fits = estimateTokens(b.messages[1].content) <= Math.min(MAX, b.options.num_ctx);
      return Promise.resolve({ ok: fits, status: fits ? 200 : 400, text: () => Promise.resolve(fits ? OK.body : TOO_LONG.body) });
    };
    const run = (window: number) => directBackend(s, creds("ollama"), { fetch }).run(sized(10_000, window));
    const first = await fails(run(200_000));
    expect(asked).toEqual([20_480, 40_960]);
    expect(first.message).toBe(
      "Ollama refused the prompt as too long for gemma3:1b: it is about 10,000 tokens. Set the context window to 32,768 or lower in the BMO settings, or send a smaller prompt.",
    );
    const typed = [200_000];
    // Until dp itself refuses the prompt before anything is sent (what fits in the window is less than the prompt).
    while (sized(10_000, typed.at(-1)!).limits!.inputTokens >= 10_000) {
      const next = (await fails(run(typed.at(-1)!))).tooLarge!.suggestedWindow!;
      expect(next).toBeLessThan(typed.at(-1)!);
      typed.push(next);
      expect(typed.length).toBeLessThan(10);
    }
    expect(typed.at(-1)!).toBeGreaterThan(MAX);
  });

  it("keep_alive goes only when the settings give it, as a number of seconds (0 too)", async () => {
    for (const keepAliveSeconds of [undefined, 0, 600]) {
      const st = stub([OK]);
      await directBackend(settings({ provider: "ollama", model: "gemma3:1b", keepAliveSeconds }), creds("ollama"), st).run(req());
      if (keepAliveSeconds === undefined) expect(sent(st)).not.toHaveProperty("keep_alive");
      else expect(sent(st).keep_alive).toBe(keepAliveSeconds);
    }
    const st = stub([{ body: openaiAnswer("ok") }]);
    await directBackend(settings({ provider: "openai-compatible", model: "m", endpoint: "http://127.0.0.1:1", keepAliveSeconds: 60 }), creds("ollama"), st).run(req());
    expect(sent(st)).not.toHaveProperty("keep_alive");
  });
});

describe("errors, retries and limits", () => {
  const s = settings({ provider: "openai" });
  const ok = { body: openaiAnswer("fine") };

  it("401 is not retried and names no key", async () => {
    const st = stub([{ status: 401, body: JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } }) }]);
    const e = await fails(directBackend(s, creds("openai"), st).run(req()));
    expect([e.kind, e.message]).toEqual(["backend", "The OpenAI API refused the credential (401)."]);
    expect(st.calls).toHaveLength(1);
  });

  it("429 then success: one retry, after retry-after (capped at 10 s)", async () => {
    const st = stub([{ status: 429, headers: { "retry-after": "3" }, body: "{}" }, ok]);
    expect((await directBackend(s, creds("openai"), st).run(req())).text).toBe("fine");
    expect(st.calls).toHaveLength(2);
    expect(st.waits).toEqual([3000]);
    const st2 = stub([{ status: 503, headers: { "retry-after": "600" } }, ok]);
    await directBackend(s, creds("openai"), st2).run(req());
    expect(st2.waits).toEqual([10_000]);
  });

  it("500 twice is an error after exactly two calls; 400 is not retried; messages are cut to 300 characters", async () => {
    const st = stub([{ status: 500, body: JSON.stringify({ error: { message: "boom" } }) }, { status: 502, body: JSON.stringify({ error: { message: "x".repeat(1000) } }) }, ok]);
    const e = await fails(directBackend(s, creds("openai"), st).run(req()));
    expect(e.kind).toBe("backend");
    expect(e.message.length).toBeLessThanOrEqual(301);
    expect(st.calls).toHaveLength(2);
    const st2 = stub([{ status: 400, body: JSON.stringify({ error: { message: `bad request, key was ${KEY}` } }) }, ok]);
    const e2 = await fails(directBackend(s, creds("openai"), st2).run(req()));
    expect(e2.message).toBe("The OpenAI API answered 400: bad request, key was [key]");
    expect(st2.calls).toHaveLength(1);
  });

  it("a network error is retried once; two are an error that names only the host", async () => {
    const st = stub([{ throws: new TypeError(`fetch failed ${KEY}`) }, ok]);
    expect((await directBackend(s, creds("openai"), st).run(req())).text).toBe("fine");
    const st2 = stub([{ throws: new TypeError("fetch failed") }, { throws: new TypeError("fetch failed") }, ok]);
    const e = await fails(directBackend(s, creds("openai"), st2).run(req()));
    expect(e.message).toBe("Could not reach api.openai.com.");
    expect(st2.calls).toHaveLength(2);
  });

  it("a redirect is an error and is not followed or retried", async () => {
    const st = stub([{ status: 302, headers: { location: "https://evil.example.com/" } }, ok]);
    const e = await fails(directBackend(s, creds("openai"), st).run(req()));
    expect([e.kind, e.message]).toEqual(["backend", expect.stringMatching(/redirect \(302\)/)]);
    expect(st.calls).toHaveLength(1);
    expect(st.calls.every((c) => c.url.startsWith("https://api.openai.com/"))).toBe(true);
  });

  it("times out after timeoutSeconds, and a cancelled run says so", async () => {
    const st = stub([{ hang: true }]);
    const t0 = Date.now();
    const e = await fails(directBackend(settings({ provider: "openai", timeoutSeconds: 1 }), creds("openai"), st).run(req()));
    expect([e.kind, e.message]).toEqual(["backend", "The OpenAI API gave no answer in 1 seconds."]);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(st.calls).toHaveLength(1);
    const ac = new AbortController();
    const st2 = stub([{ hang: true }]);
    const p = directBackend(s, creds("openai"), st2).run(req({ signal: ac.signal }));
    ac.abort();
    expect((await fails(p)).message).toBe("The run was cancelled.");
  });

  it("refuses an oversized request before sending anything", async () => {
    const st = stub([ok]);
    const e = await fails(directBackend(s, creds("openai"), st).run(req({ user: "x".repeat(MAX_REQUEST_BYTES + 1) })));
    expect(e.kind).toBe("too-large");
    expect(st.calls).toHaveLength(0);
  });

  it("does nothing when off or without a usable credential", async () => {
    const st = stub([ok]);
    expect((await fails(directBackend(settings({ provider: "openai", enabled: false }), creds("openai"), st).run(req()))).kind).toBe("off");
    expect((await fails(directBackend(settings({ provider: "openai", backend: "handoff" }), creds("openai"), st).run(req()))).kind).toBe("off");
    expect((await fails(directBackend(settings({ provider: "openai" }), creds("anthropic"), st).run(req()))).kind).toBe("off");
    expect((await fails(directBackend(settings({ provider: "ollama" }), creds("ollama"), st).run(req()))).kind).toBe("off"); // no model
    expect(st.calls).toHaveLength(0);
  });

  it("never shows the planted key in any error seen in this file", () => {
    expect(seen.length).toBeGreaterThan(20);
    for (const m of seen) expect(m).not.toContain(KEY);
  });
});

// ------------------------------------------------------------------ schemas

type S = Record<string, unknown>;
const isObj = (v: unknown): v is S => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every schema node of a provider schema (through properties, items, anyOf, $defs). */
function nodes(s: unknown, out: S[] = []): S[] {
  if (!isObj(s)) return out;
  out.push(s);
  for (const k of ["properties", "$defs"]) if (isObj(s[k])) for (const v of Object.values(s[k] as S)) nodes(v, out);
  for (const k of ["anyOf", "oneOf", "allOf"]) if (Array.isArray(s[k])) for (const v of s[k] as unknown[]) nodes(v, out);
  if (isObj(s.items)) nodes(s.items, out);
  if (isObj(s.additionalProperties)) nodes(s.additionalProperties, out);
  return out;
}

/** A small validator for the keywords the provider schemas use. */
function valid(root: S, node: S, v: unknown, at = ""): string[] {
  let n = node;
  while (typeof n.$ref === "string") n = (root.$defs as S)[(n.$ref as string).replace("#/$defs/", "")] as S;
  if (Array.isArray(n.anyOf)) return (n.anyOf as S[]).some((b) => valid(root, b, v, at).length === 0) ? [] : [`${at}: no anyOf branch`];
  const errs: string[] = [];
  const t = v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;
  if (n.type !== undefined && n.type !== t && !(n.type === "number" && t === "integer")) return [`${at}: ${t} is not ${String(n.type)}`];
  if (Array.isArray(n.enum) && !n.enum.includes(v)) errs.push(`${at}: not in enum`);
  if ("const" in n && n.const !== v) errs.push(`${at}: not const`);
  if (typeof n.pattern === "string" && typeof v === "string" && !new RegExp(n.pattern).test(v)) errs.push(`${at}: pattern`);
  if (Array.isArray(v)) {
    if (typeof n.maxItems === "number" && v.length > n.maxItems) errs.push(`${at}: maxItems`);
    if (typeof n.minItems === "number" && v.length < n.minItems) errs.push(`${at}: minItems`);
    if (isObj(n.items)) v.forEach((x, i) => errs.push(...valid(root, n.items as S, x, `${at}/${i}`)));
  }
  if (isObj(v) && isObj(n.properties)) {
    for (const r of (n.required as string[]) ?? []) if (!(r in v)) errs.push(`${at}/${r}: required`);
    for (const [k, x] of Object.entries(v)) {
      const ps = (n.properties as S)[k];
      if (ps === undefined) {
        if (n.additionalProperties === false) errs.push(`${at}/${k}: not allowed`);
      } else errs.push(...valid(root, ps as S, x, `${at}/${k}`));
    }
  }
  return errs;
}

const NOT_FOR: Record<"anthropic" | "openai", string[]> = {
  anthropic: ["minLength", "maxLength", "pattern", "minimum", "maximum", "minItems", "maxItems", "prefixItems", "propertyNames", "maxProperties", "oneOf", "$schema", "$id"],
  openai: ["minLength", "maxLength", "prefixItems", "propertyNames", "maxProperties", "oneOf", "const", "$schema", "$id"],
};

describe("providerSchema", () => {
  const schemas: [string, object, unknown][] = [
    ["import file", IMPORT_SCHEMA, sampleImport()],
    ["decision", DECISION_SCHEMA, SAMPLE_DECISION],
  ];

  for (const provider of ["anthropic", "openai"] as const) {
    for (const [name, schema, sample] of schemas) {
      it(`${provider}, ${name}: keeps to the provider's restrictions`, () => {
        const ps = providerSchema(provider, schema);
        expect(ps.type).toBe("object");
        expect(ps).not.toHaveProperty("anyOf");
        for (const n of nodes(ps)) {
          for (const k of NOT_FOR[provider]) expect(n, `${provider} ${name} ${k}`).not.toHaveProperty(k);
          expect(n.items === false).toBe(false);
          if (n.type === "object" || isObj(n.properties)) {
            expect(n.additionalProperties).toBe(false);
            if (provider === "openai") expect([...((n.required as string[]) ?? [])].sort()).toEqual(Object.keys(n.properties as S).sort());
          } else expect(isObj(n.additionalProperties)).toBe(false);
        }
        expect(JSON.stringify(schema)).toBe(JSON.stringify(schema === IMPORT_SCHEMA ? IMPORT_SCHEMA : DECISION_SCHEMA)); // not changed in place
      });

      it(`${provider}, ${name}: describes the same data (there and back)`, () => {
        const ps = providerSchema(provider, schema);
        const pv = toProviderValue(provider, schema, sample);
        expect(valid(ps, ps, pv)).toEqual([]);
        const back = JSON.parse(restoreAnswer(provider, schema, JSON.stringify(pv)));
        expect(back).toEqual(sample);
        if (schema === IMPORT_SCHEMA) expect(parseImportFile(JSON.stringify(back)).errors).toEqual([]);
        // The original shape is not valid under the provider schema when it differs (maps, missing optionals).
        if (name === "import file") expect(valid(ps, ps, sample).length).toBeGreaterThan(0);
      });
    }
  }

  it("turns tags into key/value pairs for the strict providers and keeps them as a map for Ollama", () => {
    const tags = (s: S) => (((s.$defs as S).object as S).properties as S).tags as S;
    expect(tags(providerSchema("anthropic", IMPORT_SCHEMA))).toMatchObject({
      type: "array",
      items: { properties: { key: { type: "string" } }, required: ["key", "value"], additionalProperties: false },
    });
    const ot = tags(providerSchema("openai", IMPORT_SCHEMA));
    expect((ot.anyOf as S[])[0]).toMatchObject({ type: "array", maxItems: 50 });
    expect((ot.anyOf as S[])[1]).toEqual({ type: "null" });
    const ollama = providerSchema("ollama", IMPORT_SCHEMA);
    expect(ollama).not.toHaveProperty("$schema");
    expect(ollama).not.toHaveProperty("$id");
    expect(tags(ollama)).toEqual(tags(IMPORT_SCHEMA as S));
    // Everything else is kept, except what Ollama's grammar cannot take (found against Ollama 0.40.23): `items: false`
    // after a tuple, and a list bound above 1,000 items. validate still checks both.
    const allowed = (n: unknown): unknown => {
      if (Array.isArray(n)) return n.map(allowed);
      if (typeof n !== "object" || n === null) return n;
      return Object.fromEntries(
        Object.entries(n)
          .filter(([k, v]) => !(k === "items" && v === false) && !(k === "maxItems" && typeof v === "number" && v > 1000))
          .map(([k, v]) => [k, allowed(v)]),
      );
    };
    expect(providerSchema("openai-compatible", IMPORT_SCHEMA)).toEqual(ollama);
    expect({ ...ollama, $schema: IMPORT_SCHEMA.$schema, $id: IMPORT_SCHEMA.$id }).toEqual(allowed(IMPORT_SCHEMA));
    const text = JSON.stringify(ollama);
    expect(text).not.toContain('"items":false');
    expect([...text.matchAll(/"maxItems":(\d+)/g)].every((m) => Number(m[1]) <= 1000)).toBe(true);
    expect(text).toContain('"prefixItems"'); // the tuple itself stays
  });

  it("leaves text that is not JSON alone and keeps unknown keys for validate to refuse", () => {
    expect(restoreAnswer("openai", DECISION_SCHEMA, "not json")).toBe("not json");
    expect(JSON.parse(restoreAnswer("openai", DECISION_SCHEMA, JSON.stringify({ title: "t", extra: 1, alternatives: null })))).toEqual({ title: "t", extra: 1 });
  });

  it("restores an import answer end to end through the Claude adapter", async () => {
    const pv = toProviderValue("anthropic", IMPORT_SCHEMA, sampleImport());
    const st = stub([{ body: claudeStream(JSON.stringify(pv)) }]);
    const out = await directBackend(settings({ provider: "anthropic" }), creds("anthropic"), st).run(req({ schema: IMPORT_SCHEMA }));
    expect(JSON.parse(out.text)).toEqual(sampleImport());
  });
});

// ------------------------------------------------------------------ run log

describe("run log", () => {
  const entry = {
    task: "import-level",
    promptHash: "abc123",
    provider: "anthropic",
    model: "claude-sonnet-5-6",
    host: "api.anthropic.com",
    who: "ada",
    when: "2026-11-16T10:00:00.000Z",
    usage: { inputTokens: 10, outputTokens: 5 },
    outcome: "ok" as const,
    attachments: [{ path: "src/app.ts", bytes: 1234 }],
    prompt: { system: "SYSTEM-TEXT", user: `USER-TEXT with code` },
  };

  it("writes .dp/bmo/runs/<n>.json with mode 0600, without the prompt unless keepPrompts", () => {
    const dp = path.join(tmpDir(), ".dp");
    const f1 = logRun(dp, entry);
    expect(path.relative(dp, f1)).toBe(path.join("bmo", "runs", "1.json"));
    expect(fs.statSync(f1).mode & 0o777).toBe(0o600);
    const r1 = JSON.parse(fs.readFileSync(f1, "utf-8"));
    expect(r1).toEqual({
      task: "import-level",
      promptHash: "abc123",
      provider: "anthropic",
      model: "claude-sonnet-5-6",
      host: "api.anthropic.com",
      who: "ada",
      when: "2026-11-16T10:00:00.000Z",
      usage: { inputTokens: 10, outputTokens: 5 },
      outcome: "ok",
      attachments: [{ path: "src/app.ts", bytes: 1234 }],
    });
    expect(fs.readFileSync(f1, "utf-8")).not.toContain("USER-TEXT");
    const f2 = logRun(dp, { ...entry, outcome: "backend", error: "x".repeat(500) }, true);
    expect(path.basename(f2)).toBe("2.json");
    const r2 = JSON.parse(fs.readFileSync(f2, "utf-8"));
    expect(r2.prompt).toEqual(entry.prompt);
    expect(r2.error.length).toBeLessThanOrEqual(301);
  });

  it("keeps the newest runs only", () => {
    const dp = path.join(tmpDir(), ".dp");
    for (let i = 0; i < RUNS_KEPT + 5; i++) logRun(dp, entry);
    const files = fs.readdirSync(runsDir(dp)).sort((a, b) => parseInt(a) - parseInt(b));
    expect(files).toHaveLength(RUNS_KEPT);
    expect(files[0]).toBe("6.json");
    expect(files.at(-1)).toBe(`${RUNS_KEPT + 5}.json`);
  });

  it("holds no key after a failed run is logged", async () => {
    const dp = path.join(tmpDir(), ".dp");
    const st = stub([{ status: 400, body: JSON.stringify({ error: { message: `bad ${KEY}` } }) }]);
    const e = await fails(directBackend(settings({ provider: "openai" }), creds("openai"), st).run(req()));
    const f = logRun(dp, { ...entry, outcome: e.kind, error: e.message });
    expect(fs.readFileSync(f, "utf-8")).not.toContain(KEY);
  });
});

describe("the Ollama endpoint and what comes back from it", () => {
  const s = settings({ provider: "ollama", model: "qwen3:32b" });
  const GENERIC = "The model server did not answer in the expected format.";

  it("refuses link-local and cloud-metadata addresses, in every spelling the address parser knows", () => {
    for (const endpoint of [
      "http://169.254.169.254",
      "http://169.254.169.254/latest/meta-data",
      "https://169.254.169.254",
      "http://169.254.0.1:11434",
      "http://[fe80::1]:11434",
      "http://[febf::1]",
      "http://[::ffff:169.254.169.254]",
      "http://2852039166",
      "http://0xa9fea9fe",
      "http://metadata.google.internal",
    ]) {
      const r = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", endpoint });
      expect(r.settings, endpoint).toBeUndefined();
      expect(r.errors[0]!.pointer).toBe("/endpoint");
      expect(r.errors[0]!.message, endpoint).toMatch(/link-local|metadata/);
    }
    for (const endpoint of ["http://127.0.0.1:11434", "http://localhost:11434", "http://[::1]:11434", "https://gpu.example.com/ollama", "https://169.253.1.1", "https://[fec0::1]"]) {
      const r = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", endpoint });
      expect(r.errors, endpoint).toEqual([]);
    }
  });

  it("does not echo a reply that is not JSON or not in the expected shape", async () => {
    const page = "<html>INTERNAL-ADMIN-PAGE token=abc123def456</html>";
    for (const body of [page, JSON.stringify({ secret: "INTERNAL-ADMIN-PAGE", items: [1, 2] }), JSON.stringify([page]), JSON.stringify({ message: { content: 5 }, note: page }), ""]) {
      const e = await fails(directBackend(s, creds("ollama"), stub([{ body }])).run(req()));
      expect(e.message, body).toBe(GENERIC);
      expect(e.kind).toBe("invalid-output");
      expect(JSON.stringify(e)).not.toContain("INTERNAL-ADMIN-PAGE");
    }
    // An error in the shape Ollama uses is still told, short.
    const named = await fails(directBackend(s, creds("ollama"), stub([{ status: 404, body: JSON.stringify({ error: "model 'nope' not found" }) }])).run(req()));
    expect(named.message).toBe("Ollama answered 404: model 'nope' not found");
    // Any other error body: the status only.
    const other = await fails(directBackend(s, creds("ollama"), stub([{ status: 500, body: page }])).run(req()));
    expect(other.message).not.toContain("INTERNAL-ADMIN-PAGE");
    expect(other.message).toMatch(/500/);
    const other2 = await fails(directBackend(s, creds("ollama"), stub([{ status: 400, body: JSON.stringify({ message: "INTERNAL-ADMIN-PAGE", detail: "x" }) }])).run(req()));
    expect(other2.message).not.toContain("INTERNAL-ADMIN-PAGE");
  });

  it("reads the reply as a stream and stops at the size limit instead of reading it whole", async () => {
    let pulled = 0;
    let textCalled = false;
    const chunk = new Uint8Array(1024 * 1024).fill(97);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(chunk);
      },
    });
    const fetch: DirectFetch = () =>
      Promise.resolve({
        ok: true,
        status: 200,
        body,
        text: () => {
          textCalled = true;
          return Promise.resolve("");
        },
      } as never);
    const e = await fails(directBackend(s, creds("ollama"), { fetch, sleep: () => Promise.resolve() }).run(req()));
    expect(e.kind).toBe("too-large");
    expect(textCalled).toBe(false);
    expect(pulled).toBeLessThanOrEqual(MAX_RESPONSE_BYTES / (1024 * 1024) + 3);
  });

  it("a declared length over the limit is refused before reading", async () => {
    let read = false;
    const fetch: DirectFetch = () =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: (n: string) => (n.toLowerCase() === "content-length" ? String(MAX_RESPONSE_BYTES + 1) : null) },
        text: () => {
          read = true;
          return Promise.resolve("{}");
        },
      });
    expect((await fails(directBackend(s, creds("ollama"), { fetch }).run(req()))).kind).toBe("too-large");
    expect(read).toBe(false);
  });
});
