/** Wave 1: what the providers get and what a run records: the citation schema through each provider's form, temperature and seed in each request body, the run log's fixed record, the conversation selector, and the checks of a cited answer from any backend (direct JSON, a fence, the handoff's result.json). No network. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BmoError, type Backend, type BmoRequest } from "../../src/assistant/backend.js";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { handoffBackend, handoffDir, RESULT_FILE, writeHandoff } from "../../src/assistant/handoffBackend.js";
import { CITED_TEXT_SCHEMA, PROMPT_VERSION, templateRef } from "../../src/assistant/prompts.js";
import { BMO_SEED, directBackend, providerSchema, restoreAnswer, runsDir, samplingFor, toProviderValue, type DirectFetch } from "../../src/assistant/providerBackend.js";
import { BmoInvalid, destinationOf, parseSelectors, planAsk, planTask, previewOf, runBmo, type BmoEnv, type Selectors } from "../../src/assistant/runTask.js";
import { defaultSettings, parseSettings, type BmoSettings } from "../../src/assistant/settings.js";
import { answerSchema, extractJson, MAX_TEXT_ANSWER, preview, TASKS } from "../../src/assistant/tasks.js";
import { CredentialStore, fixedKey } from "../../src/core/credentials.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { demoDir, tmpDir } from "./helpers.js";

// ------------------------------------------------------------------ fixtures

const KEY = "sk-test-PLANTED-KEY-0123456789-QZXW";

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

function stub(body: string) {
  const calls: { url: string; init: Parameters<DirectFetch>[1] }[] = [];
  const fetch: DirectFetch = (url, init) => {
    calls.push({ url, init });
    return Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve(body) });
  };
  return { fetch, sleep: () => Promise.resolve(), calls };
}

const sse = (events: unknown[]): string => events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const claudeBody = (text: string): string =>
  sse([
    { type: "message_start", message: { id: "m", type: "message", model: "claude-sonnet-5-6", usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
    { type: "message_stop" },
  ]);
const openaiBody = (content: string): string =>
  JSON.stringify({
    id: "c",
    model: "gpt-4o",
    choices: [{ index: 0, message: { role: "assistant", content, refusal: null }, finish_reason: "stop" }],
    usage: { prompt_tokens: 3, completion_tokens: 1 },
  });
const ollamaBody = (content: string): string => JSON.stringify({ model: "m", message: { role: "assistant", content }, done: true, done_reason: "stop", prompt_eval_count: 3, eval_count: 1 });

const req = (over: Partial<BmoRequest> = {}): BmoRequest => ({ system: "SYSTEM", user: "USER", maxOutputTokens: 4000, task: "explain", schema: CITED_TEXT_SCHEMA, ...over });

/** An answer in the contract, with optional parts present and absent. */
const SAMPLE = {
  statements: [
    { text: "The API Application serves the API.", cites: [{ kind: "model", ref: "api-application", quote: "JSON/HTTPS" }] },
    {
      text: "It hashes passwords.",
      cites: [
        { kind: "file", ref: "src/security.py", lines: "10-12" },
        { kind: "decision", ref: "0005" },
      ],
    },
    { text: "A general remark.", cites: [] },
  ],
  unknowns: ["Which database holds the users?"],
};

function walk(node: unknown, visit: (n: Record<string, unknown>, at: string) => void, at = "$"): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach((x, i) => walk(x, visit, `${at}[${i}]`));
  const n = node as Record<string, unknown>;
  visit(n, at);
  for (const [k, v] of Object.entries(n)) walk(v, visit, `${at}.${k}`);
}

// ------------------------------------------------------------------ the citation schema in each provider's form

describe("the citation schema through each provider", () => {
  it("is what a text task asks for, and the handoff writes it as schema.json", () => {
    expect(answerSchema("text")).toBe(CITED_TEXT_SCHEMA);
    expect(CITED_TEXT_SCHEMA).toMatchObject({ required: ["statements", "unknowns"], additionalProperties: false });
    expect(JSON.stringify(CITED_TEXT_SCHEMA)).toContain('"enum":["model","file","decision","note","doc","fact","sticky","comment","attachment"]');
    for (const id of ["explain", "ask", "challenge", "draft-summary"] as const) expect(TASKS[id].output).toBe("text");
  });

  it("Claude: no string, length or pattern limits (the API takes none), no list bounds, objects closed", () => {
    const s = providerSchema("anthropic", CITED_TEXT_SCHEMA);
    const text = JSON.stringify(s);
    for (const k of ["pattern", "minLength", "maxLength", "maxItems", "minItems"]) expect(text, k).not.toContain(`"${k}"`);
    walk(s, (n) => {
      if (n.type === "object") expect(n.additionalProperties).toBe(false);
    });
    expect(text).toContain('"enum":["model","file","decision","note","doc","fact","sticky","comment","attachment"]');
  });

  it("OpenAI: every property required, the optional ones may be null, objects closed, the pattern and list bounds kept", () => {
    const s = providerSchema("openai", CITED_TEXT_SCHEMA);
    const text = JSON.stringify(s);
    expect(text).toContain('"pattern"');
    expect(text).toContain('"maxItems":60');
    expect(text).not.toContain('"minLength"');
    walk(s, (n, at) => {
      if (n.type === "object") {
        expect(n.additionalProperties, at).toBe(false);
        expect([...(n.required as string[])].sort(), at).toEqual(Object.keys(n.properties as object).sort());
      }
    });
    const cite = ((s.properties as Record<string, any>).statements.items.properties.cites.items as Record<string, any>).properties as Record<string, any>;
    expect(cite.lines).toEqual({ anyOf: [expect.objectContaining({ type: "string" }), { type: "null" }] });
    expect(cite.quote.anyOf).toContainEqual({ type: "null" });
    expect(cite.kind).toMatchObject({ enum: ["model", "file", "decision", "note", "doc", "fact", "sticky", "comment", "attachment"] });
  });

  it("Ollama and a server that speaks the OpenAI chat API: the schema as it is", () => {
    expect(providerSchema("ollama", CITED_TEXT_SCHEMA)).toEqual(CITED_TEXT_SCHEMA);
    expect(providerSchema("openai-compatible", CITED_TEXT_SCHEMA)).toEqual(CITED_TEXT_SCHEMA);
  });

  it("an answer written in each provider's form comes back as the original answer", () => {
    for (const provider of ["anthropic", "openai", "ollama", "openai-compatible"] as const) {
      const wire = toProviderValue(provider, CITED_TEXT_SCHEMA, SAMPLE);
      const back = JSON.parse(restoreAnswer(provider, CITED_TEXT_SCHEMA, JSON.stringify(wire)));
      expect(back, provider).toEqual(SAMPLE);
    }
    // OpenAI writes the absent optional parts as null; they are dropped on the way back, nothing else.
    const wire = toProviderValue("openai", CITED_TEXT_SCHEMA, SAMPLE) as typeof SAMPLE;
    expect(wire.statements[2]!.cites).toEqual([]);
    expect((wire.statements[0]!.cites[0] as Record<string, unknown>).lines).toBeNull();
    const text = restoreAnswer("openai", CITED_TEXT_SCHEMA, JSON.stringify(wire));
    expect(text).not.toContain("null");
    // Text that is not JSON is passed on unchanged for the answer check to refuse.
    expect(restoreAnswer("openai", CITED_TEXT_SCHEMA, "Not JSON.")).toBe("Not JSON.");
  });

  it("the direct backends return the restored answer for a text task", async () => {
    const cases: [string, BmoSettings, (c: string) => string][] = [
      ["anthropic", settings({ provider: "anthropic" }), claudeBody],
      ["openai", settings({ provider: "openai", model: "gpt-4o" }), openaiBody],
      ["ollama", settings({ provider: "ollama", model: "qwen3:32b" }), ollamaBody],
      ["openai-compatible", settings({ provider: "openai-compatible", model: "qwen3", endpoint: "http://127.0.0.1:8080" }), openaiBody],
    ];
    for (const [provider, s, body] of cases) {
      const st = stub(body(JSON.stringify(toProviderValue(provider as never, CITED_TEXT_SCHEMA, SAMPLE))));
      const out = await directBackend(s, creds(provider), st).run(req());
      expect(JSON.parse(out.text), provider).toEqual(SAMPLE);
    }
  });
});

// ------------------------------------------------------------------ sampling in each request body

describe("temperature and seed in each request", () => {
  it("the Claude API gets neither (the API refuses temperature on the version dp sends, and has no seed)", async () => {
    for (const model of [undefined, "claude-haiku-5-5", "claude-sonnet-5-5"]) {
      const st = stub(claudeBody("{}"));
      await directBackend(settings({ provider: "anthropic", ...(model ? { model } : {}) }), creds("anthropic"), st).run(req());
      const body = JSON.parse(st.calls[0]!.init.body!);
      for (const k of ["temperature", "seed", "top_p", "top_k"]) expect(body, `${model} ${k}`).not.toHaveProperty(k);
    }
    expect(samplingFor("anthropic", "claude-sonnet-5-6")).toEqual({ temperature: null, seed: null });
  });

  it("OpenAI: the default model gets neither; a gpt-4o or gpt-4.1 model gets temperature 0 and the seed", async () => {
    const send = async (model?: string) => {
      const st = stub(openaiBody("{}"));
      await directBackend(settings({ provider: "openai", ...(model ? { model } : {}) }), creds("openai"), st).run(req());
      return JSON.parse(st.calls[0]!.init.body!);
    };
    const def = await send();
    expect(def.model).toBe("gpt-6-astra");
    expect(def).not.toHaveProperty("temperature");
    expect(def).not.toHaveProperty("seed");
    for (const m of ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"]) {
      const b = await send(m);
      expect(b.temperature, m).toBe(0);
      expect(b.seed, m).toBe(BMO_SEED);
      expect(samplingFor("openai", m)).toEqual({ temperature: 0, seed: BMO_SEED });
    }
    for (const m of ["gpt-6-astra", "gpt-5", "o3", "gpt-4"]) {
      const b = await send(m);
      expect(b, m).not.toHaveProperty("temperature");
      expect(b, m).not.toHaveProperty("seed");
      expect(samplingFor("openai", m)).toEqual({ temperature: null, seed: null });
    }
  });

  it("Ollama: options.temperature 0 and options.seed", async () => {
    const st = stub(ollamaBody("{}"));
    await directBackend(settings({ provider: "ollama", model: "qwen3:32b" }), creds("ollama"), st).run(req());
    const body = JSON.parse(st.calls[0]!.init.body!);
    expect(body.options.temperature).toBe(0);
    expect(body.options.seed).toBe(BMO_SEED);
    expect(Number.isInteger(BMO_SEED)).toBe(true);
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("seed");
    expect(samplingFor("ollama", "anything")).toEqual({ temperature: 0, seed: BMO_SEED });
  });

  it("a server that speaks the OpenAI chat API: temperature 0 and the seed, for every model", () => {
    for (const m of ["anything", "gpt-6-astra", null]) expect(samplingFor("openai-compatible", m)).toEqual({ temperature: 0, seed: BMO_SEED });
  });

  it("the handoff and a plugged-in backend ask for nothing", () => {
    expect(samplingFor("handoff", null)).toEqual({ temperature: null, seed: null });
    expect(samplingFor("fake", null)).toEqual({ temperature: null, seed: null });
    expect(samplingFor(null, null)).toEqual({ temperature: null, seed: null });
  });
});

// ------------------------------------------------------------------ the run log

function env(dir = demoDir()): BmoEnv {
  const project = new Project(dir);
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk } };
}

const ASK = (over: Partial<Selectors> = {}): Selectors => ({ task: "ask", text: "What does [Sign In Controller] do?", refs: ["sign-in-controller"], lens: "architect", ...over });
const ANSWER = citedAnswer(
  [
    { text: "The Sign In Controller lets customers sign in.", cites: [{ kind: "model", ref: "sign-in-controller" }] },
    { text: "The Security Component hashes passwords." },
    { text: "That is a common design." },
  ],
  ["Which database holds the users?"],
);

async function runWith(e: BmoEnv, sel: Selectors, answer: string, dest: { provider: string; model: string | null; host: string | null }, s: BmoSettings = defaultSettings()) {
  const backend = fakeBackend({ [sel.task]: answer });
  const plan = sel.task === "ask" ? planAsk(e, sel) : planTask(e, sel);
  const pv = previewOf(plan, s, dest);
  const dpDir = path.join(e.project.root, ".dp");
  const result = await runBmo({ env: e, settings: s, backend, dest, dpDir, who: "ada" }, plan, pv.hash);
  const files = fs.readdirSync(runsDir(dpDir)).sort((a, b) => parseInt(a) - parseInt(b));
  const record = JSON.parse(fs.readFileSync(path.join(runsDir(dpDir), files.at(-1)!), "utf-8"));
  return { backend, plan, pv, result, record };
}

describe("the run log", () => {
  it("a text run records template, prompt version, sampling, pack and citation counts, in one fixed key order", async () => {
    const e = env();
    const { record, plan, pv, result } = await runWith(e, ASK(), ANSWER, { provider: "ollama", model: "qwen3:32b", host: "127.0.0.1:11434" });
    expect(Object.keys(record)).toEqual([
      "task",
      "template",
      "promptVersion",
      "promptHash",
      "provider",
      "model",
      "host",
      "sampling",
      "who",
      "when",
      "usage",
      "outcome",
      "attachments",
      "pack",
      "citations",
    ]);
    expect(record.task).toBe("ask");
    expect(record.template).toBe(templateRef(plan.template));
    expect(record.template).toMatch(/^ask@\d+$/);
    expect(record.promptVersion).toBe(PROMPT_VERSION);
    expect(record.sampling).toEqual({ temperature: 0, seed: BMO_SEED });
    expect(Object.keys(record.sampling)).toEqual(["temperature", "seed"]);
    expect(record.pack.hash).toBe(pv.pack.hash);
    expect(Object.keys(record.pack)).toEqual(["hash", "blocks", "leftOut"]);
    expect(record.pack.blocks[0]).toEqual({ name: "manifest", items: 1, tokens: expect.any(Number), budget: null });
    expect(Object.keys(record.pack.blocks[0])).toEqual(["name", "items", "tokens", "budget"]);
    expect(record.pack.leftOut.every((l: object) => Object.keys(l).join() === "what,reason")).toBe(true);
    expect(record.citations).toEqual({ total: 3, cited: 1, partly: 0, general: 1, heldBack: 1 });
    expect(Object.keys(record.citations)).toEqual(["total", "cited", "partly", "general", "heldBack"]);
    expect(result.output === "text" && result.answer.counts).toEqual(record.citations);
    expect(record.outcome).toBe("ok");
    // No prompt in the record unless the settings keep prompts, and never an answer.
    expect(record).not.toHaveProperty("prompt");
    expect(JSON.stringify(record)).not.toContain("hashes passwords");
  });

  it("sampling is null for a provider whose request leaves it out, and the record still has the key", async () => {
    const e = env();
    for (const [provider, model] of [
      ["anthropic", "claude-sonnet-5-6"],
      ["openai", "gpt-6-astra"],
    ] as const) {
      const { record } = await runWith(e, ASK(), ANSWER, { provider, model, host: null });
      expect(record.sampling, provider).toEqual({ temperature: null, seed: null });
    }
    const { record } = await runWith(e, ASK(), ANSWER, { provider: "openai", model: "gpt-4o", host: null });
    expect(record.sampling).toEqual({ temperature: 0, seed: BMO_SEED });
  });

  it("a run that fails the answer check is logged as invalid with no citation counts", async () => {
    const e = env();
    const backend = fakeBackend({ ask: "Just some prose." });
    const plan = planAsk(e, ASK());
    const dest = { provider: "fake", model: null, host: null };
    const pv = previewOf(plan, defaultSettings(), dest);
    const dpDir = path.join(e.project.root, ".dp");
    await expect(runBmo({ env: e, settings: defaultSettings(), backend, dest, dpDir, who: null }, plan, pv.hash)).rejects.toBeInstanceOf(BmoInvalid);
    const rec = JSON.parse(fs.readFileSync(path.join(runsDir(dpDir), "1.json"), "utf-8"));
    expect(rec.outcome).toBe("invalid");
    expect(rec).not.toHaveProperty("citations");
    expect(rec.template).toMatch(/^ask@/);
    expect(rec.pack.hash).toBe(pv.pack.hash);
  });

  it("the conversation selector is recorded for ask, never placed in the prompt, and does not change the prompt hash", async () => {
    const e = env();
    const conv = "conv-7f3a-unique";
    const dest = { provider: "fake", model: null, host: null };
    const a = await runWith(e, ASK({ conversation: conv }), ANSWER, dest);
    const b = await runWith(e, ASK(), ANSWER, dest);
    expect(a.record.conversation).toBe(conv);
    // Fixed place in the key order: after "when", before "usage".
    const keys = Object.keys(a.record);
    expect(keys.indexOf("conversation")).toBe(keys.indexOf("when") + 1);
    expect(b.record).not.toHaveProperty("conversation");
    expect(a.pv.system).not.toContain(conv);
    expect(a.pv.user).not.toContain(conv);
    expect(JSON.stringify(a.pv.pack)).not.toContain(conv);
    expect(a.backend.calls[0]!.system).not.toContain(conv);
    expect(a.backend.calls[0]!.user).not.toContain(conv);
    expect(a.pv.hash).toBe(b.pv.hash);
    expect(a.pv.pack.hash).toBe(b.pv.pack.hash);
  });

  it("the conversation selector is checked strictly and only for ask", () => {
    for (const ok of ["a", "conv-1", "0123456789012345678901234567890123456789"]) expect(parseSelectors({ task: "ask", text: "q", conversation: ok }).conversation).toBe(ok);
    for (const bad of ["", "Conv-1", "conv_1", "a b", "01234567890123456789012345678901234567890", "../x", 5, null]) {
      expect(() => parseSelectors({ task: "ask", text: "q", conversation: bad }), String(bad)).toThrow(/conversation/);
    }
    expect(() => parseSelectors({ task: "explain", element: "x", lens: "architect", conversation: "c1" })).toThrow(/only for the task "ask"/);
  });
});

// ------------------------------------------------------------------ checking a cited answer

describe("an answer is a cited JSON object, whichever backend wrote it", () => {
  function planned() {
    const e = env();
    const p = planTask(e, { task: "explain", element: "sign-in-controller", lens: "engineer" });
    const built = preview(p.task, p.inputs, p.context);
    return { e, p, built };
  }
  const validate = (raw: string) => {
    const { p, built } = planned();
    return p.task.validate(raw, p.context, p.inputs, built);
  };
  const GOOD = citedAnswer([{ text: "The Sign In Controller lets customers sign in.", cites: [{ kind: "model", ref: "sign-in-controller" }] }]);

  it("a good answer, a fenced one and one after a line of prose are all read the same", () => {
    const plain = validate(GOOD);
    expect(plain).toMatchObject({ ok: true, output: "text", text: "- The Sign In Controller lets customers sign in." });
    for (const raw of ["```json\n" + GOOD + "\n```", "Here is the answer:\n\n" + GOOD, "```\n" + GOOD + "\n```\nHope it helps.", "﻿" + GOOD]) {
      const r = validate(raw);
      expect(r, raw.slice(0, 20)).toMatchObject({ ok: true });
      if (r.ok && r.output === "text" && plain.ok && plain.output === "text") expect(r.answer).toEqual(plain.answer);
    }
    expect(extractJson('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it("the text of the result is the shown statements as Markdown bullets, one per line; held-back claims are not in it", () => {
    const r = validate(
      citedAnswer([
        { text: "The Sign In Controller lets customers sign in.", cites: [{ kind: "model", ref: "sign-in-controller" }] },
        { text: "The Security Component is hidden.\nSecond line." },
        { text: "A general remark.\nover two lines" },
      ]),
    );
    expect(r.ok && r.output === "text" && r.text).toBe("- The Sign In Controller lets customers sign in.\n- A general remark. over two lines");
  });

  function refused(raw: string): { errors: { pointer: string; message: string }[]; pasteBack: string } {
    const r = validate(raw);
    expect(r.ok, raw.slice(0, 60)).toBe(false);
    if (r.ok) throw new Error("unreachable");
    expect(r.output).toBe("text");
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.pasteBack).toContain("dp could not use your answer (task explain");
    expect(r.pasteBack).toContain(`prompt ${PROMPT_VERSION}`);
    for (const e of r.errors) expect(r.pasteBack).toContain(e.message);
    return r;
  }

  it("not JSON, plain prose, an empty answer: refused with the text to paste back", () => {
    expect(refused("The Sign In Controller lets customers sign in.").errors[0]!.message).toMatch(/Not valid JSON/);
    expect(refused('{"statements": [').errors[0]!.message).toMatch(/Not valid JSON/);
    expect(refused("").errors[0]!.message).toBe("The answer is empty.");
    expect(refused("   \n").errors[0]!.message).toBe("The answer is empty.");
    expect(refused(JSON.stringify({ statements: [], unknowns: [] })).errors[0]!.message).toBe("The answer is empty.");
    expect(refused("[1, 2]").errors.length).toBeGreaterThan(0);
  });

  it('the old {"text": ...} shape is refused and says what an answer is now', () => {
    const r = refused(JSON.stringify({ text: "It serves the API." }));
    expect(r.errors[0]!.message).toMatch(/list of statements/);
    expect(r.errors[0]!.message).toContain('"statements"');
  });

  it("unknown fields, wrong types and too many items are refused with a pointer to each", () => {
    const stmt = { text: "A remark.", cites: [] as unknown[] };
    const cases: [string, unknown, string][] = [
      ["extra top-level field", { statements: [stmt], unknowns: [], note: "x" }, "/note"],
      ["extra statement field", { statements: [{ ...stmt, confidence: "high" }], unknowns: [] }, "/statements/0/confidence"],
      ["extra cite field", { statements: [{ ...stmt, cites: [{ kind: "model", ref: "a", url: "http://x" }] }], unknowns: [] }, "/statements/0/cites/0/url"],
      ["missing unknowns", { statements: [stmt] }, "/unknowns"],
      ["missing cites", { statements: [{ text: "A remark." }], unknowns: [] }, "/statements/0/cites"],
      ["statements not a list", { statements: "x", unknowns: [] }, "/statements"],
      ["text a number", { statements: [{ text: 5, cites: [] }], unknowns: [] }, "/statements/0/text"],
      ["empty text", { statements: [{ text: "  ", cites: [] }], unknowns: [] }, "/statements/0/text"],
      ["long text", { statements: [{ text: "x".repeat(2001), cites: [] }], unknowns: [] }, "/statements/0/text"],
      ["unknown kind", { statements: [{ text: "A", cites: [{ kind: "url", ref: "http://x" }] }], unknowns: [] }, "/statements/0/cites/0/kind"],
      ["no ref", { statements: [{ text: "A", cites: [{ kind: "model" }] }], unknowns: [] }, "/statements/0/cites/0/ref"],
      ["bad lines", { statements: [{ text: "A", cites: [{ kind: "file", ref: "a", lines: "a-b" }] }], unknowns: [] }, "/statements/0/cites/0/lines"],
      ["long quote", { statements: [{ text: "A", cites: [{ kind: "file", ref: "a", quote: "q".repeat(301) }] }], unknowns: [] }, "/statements/0/cites/0/quote"],
      ["61 statements", { statements: Array.from({ length: 61 }, () => stmt), unknowns: [] }, "/statements"],
      ["9 cites", { statements: [{ text: "A", cites: Array.from({ length: 9 }, () => ({ kind: "model", ref: "a" })) }], unknowns: [] }, "/statements/0/cites"],
      ["11 unknowns", { statements: [stmt], unknowns: Array.from({ length: 11 }, () => "q") }, "/unknowns"],
      ["unknowns not text", { statements: [stmt], unknowns: [3] }, "/unknowns/0"],
    ];
    for (const [name, value, pointerAt] of cases) {
      const r = refused(JSON.stringify(value));
      expect(
        r.errors.map((x) => x.pointer),
        name,
      ).toContain(pointerAt);
    }
  });

  it(`statements longer than ${MAX_TEXT_ANSWER} characters together are refused with the text to paste back; just under is read`, () => {
    const long = (n: number) => citedAnswer(Array.from({ length: n }, (_, i) => ({ text: `${i} ${"word ".repeat(400)}`.slice(0, 2000) })));
    const r = refused(long(60));
    expect(r.errors[0]).toMatchObject({ pointer: "/statements" });
    expect(r.errors[0]!.message).toMatch(/at most 100000 are read/);
    expect(validate(long(49)).ok).toBe(true);
  });

  it("an answer that is over the size limit is refused before it is parsed", () => {
    const r = validate("x".repeat(2 * 1024 * 1024 + 70 * 1024));
    expect(r.ok).toBe(false);
  });

  it("a refused answer through runBmo is a BmoInvalid with the paste-back text; the run is logged as invalid", async () => {
    const e = env();
    const dest = { provider: "fake", model: null, host: null };
    for (const answer of ["Plain prose.", JSON.stringify({ text: "old shape" }), JSON.stringify({ statements: [{ text: "A", cites: [], extra: 1 }], unknowns: [] })]) {
      const backend = fakeBackend({ explain: answer });
      const plan = planTask(e, { task: "explain", element: "sign-in-controller", lens: "engineer" });
      const pv = previewOf(plan, defaultSettings(), dest);
      const err = await runBmo({ env: e, settings: defaultSettings(), backend, dest, dpDir: path.join(e.project.root, ".dp"), who: null }, plan, pv.hash).catch((x: unknown) => x);
      expect(err).toBeInstanceOf(BmoInvalid);
      expect((err as BmoInvalid).pasteBack).toContain("dp could not use your answer");
      expect((err as BmoInvalid).errors.length).toBeGreaterThan(0);
    }
  });
});

// ------------------------------------------------------------------ the handoff

describe("a cited result.json from the handoff is checked like a direct answer", () => {
  function handoff(sel: Selectors) {
    const e = env();
    const settings = defaultSettings();
    const plan = sel.task === "ask" ? planAsk(e, sel, { variant: "handoff" }) : planTask(e, sel, { variant: "handoff" });
    const built = preview(plan.task, plan.inputs, plan.context);
    const manifest = writeHandoff(e.project.root, plan.task, built, { template: templateRef(plan.template) });
    const backend: Backend = handoffBackend(e.project.root);
    const dest = destinationOf(settings, backend);
    const write = (raw: string) => fs.writeFileSync(path.join(handoffDir(e.project.root), RESULT_FILE), raw);
    const run = () => runBmo({ env: e, settings, backend, dest, dpDir: path.join(e.project.root, ".dp"), who: null }, plan, previewOf(plan, settings, dest).hash);
    return { e, plan, built, manifest, write, run, dest };
  }

  const SEL: Selectors = { task: "explain", element: "api-application", lens: "engineer" };

  it("the folder says the template and the format; a good result is verified against the pack the prompt was built from", async () => {
    const h = handoff(SEL);
    expect(h.manifest.template).toBe(templateRef(h.plan.template));
    expect(h.dest.provider).toBe("handoff");
    const md = fs.readFileSync(path.join(handoffDir(h.e.project.root), "prompt.md"), "utf-8");
    expect(md).toContain(`(\`${h.manifest.template}\`)`);
    expect(md).toContain('"statements"');
    expect(JSON.parse(fs.readFileSync(path.join(handoffDir(h.e.project.root), "schema.json"), "utf-8"))).toEqual(CITED_TEXT_SCHEMA);
    h.write(
      citedAnswer(
        [
          { text: "The API Application serves the JSON API.", cites: [{ kind: "model", ref: "api-application", quote: "JSON/HTTPS API" }] },
          { text: "Decision 0005 lets the Payments Service use the main database.", cites: [{ kind: "decision", ref: "0005" }] },
          { text: "The Security Component is deployed twice." },
          { text: "It calls the Ghost Service.", cites: [{ kind: "model", ref: "ghost-service" }] },
          { text: "That is a common design." },
        ],
        ["Who owns it?"],
      ),
    );
    const r = await h.run();
    expect(r.output).toBe("text");
    if (r.output !== "text") return;
    expect(r.answer.template).toBe(h.manifest.template);
    expect(r.answer.shown.map((s) => s.status)).toEqual(["cited", "cited", "general"]);
    expect(r.answer.heldBack.map((s) => s.status)).toEqual(["no-citation", "bad-cite"]);
    expect(r.answer.heldBack[1]!.cites[0]).toMatchObject({ ok: false, problem: "not in this version of the model" });
    expect(r.answer.shown[0]!.cites[0]!.target).toMatchObject({ to: "object", id: "api-application" });
    expect(r.answer.shown[1]!.cites[0]!.target).toMatchObject({ to: "decision", id: "0005" });
    expect(r.answer.unknowns).toEqual(["Who owns it?"]);
    expect(r.text).toBe("- The API Application serves the JSON API.\n- Decision 0005 lets the Payments Service use the main database.\n- That is a common design.");
    const log = JSON.parse(fs.readFileSync(path.join(runsDir(path.join(h.e.project.root, ".dp")), "1.json"), "utf-8"));
    expect(log).toMatchObject({ provider: "handoff", sampling: { temperature: null, seed: null }, citations: { total: 5, cited: 2, general: 1, heldBack: 2 } });
  });

  it("a fenced result, the old shape and prose are refused or accepted exactly as for a direct answer", async () => {
    const good = citedAnswer([{ text: "It serves the API.", cites: [{ kind: "model", ref: "api-application" }] }]);
    const fenced = handoff(SEL);
    fenced.write("```json\n" + good + "\n```");
    expect((await fenced.run()).output).toBe("text");
    for (const raw of [JSON.stringify({ text: "It serves the API." }), "It serves the API.", "{}"]) {
      const h = handoff(SEL);
      h.write(raw);
      const err = await h.run().catch((x: unknown) => x);
      expect(err, raw).toBeInstanceOf(BmoInvalid);
      expect((err as BmoInvalid).pasteBack).toContain("dp could not use your answer");
    }
  });

  it("a result written for another prompt is refused, and a handoff with no result says so", async () => {
    const h = handoff(SEL);
    const err = await h.run().catch((x: unknown) => x);
    expect(err).toBeInstanceOf(BmoError);
    expect((err as BmoError).kind).toBe("off");
    h.write(citedAnswer([{ text: "A remark." }]));
    // The model changes (a new element), so the prompt differs from the one the folder was written for.
    const other = handoff({ ...SEL, element: "database" });
    other.write(citedAnswer([{ text: "A remark." }]));
    const mixed = { ...h, plan: other.plan };
    const err2 = await runBmo(
      { env: h.e, settings: defaultSettings(), backend: handoffBackend(h.e.project.root), dest: h.dest, dpDir: path.join(h.e.project.root, ".dp"), who: null },
      mixed.plan,
      previewOf(mixed.plan, defaultSettings(), h.dest).hash,
    ).catch((x: unknown) => x);
    expect(err2).toBeInstanceOf(BmoError);
    expect((err2 as BmoError).kind).toBe("refused");
  });

  it("the ask task through the handoff cites the same way", async () => {
    const h = handoff(ASK());
    h.write(citedAnswer([{ text: "The Sign In Controller lets customers sign in.", cites: [{ kind: "model", ref: "sign-in-controller" }] }]));
    const r = await h.run();
    expect(r.output === "text" && r.answer.counts).toEqual({ total: 1, cited: 1, partly: 0, general: 0, heldBack: 0 });
  });
});
