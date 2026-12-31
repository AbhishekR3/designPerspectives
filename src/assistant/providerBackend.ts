/**
 * The direct backend (COD-02, plan section 5): dp calls a model itself, opt in, through one of four
 * providers: the Claude API, the OpenAI API, Ollama on this computer, or a server of the person's own that speaks
 * the OpenAI chat API (`openai-compatible`, Wave 14a). Plain `fetch` (injectable), no SDK, no new dependency: each
 * provider is one small request shape.
 *
 * Common rules:
 * - the address comes from the settings only (settings.ts pins the cloud hosts and checks every endpoint);
 *   nothing in a prompt or an answer can change the URL, the headers or which files are read;
 * - `redirect: "error"`: the key never follows an answer to another address; a 3xx is an error;
 * - one deadline (`timeoutSeconds`) for the whole run, combined with the caller's signal;
 * - ONE retry on 429, 5xx or a network error, after `retry-after` (at most 10 s) or 1 s; for Ollama also at once, with twice
 *   the `num_ctx` (never over the model's window), when the one dp asked for was too small;
 * - a request body over `MAX_REQUEST_BYTES` is refused before anything is sent;
 * - structured output is requested with the task's schema, adapted to what each provider accepts
 *   (`providerSchema`), and the answer is turned back into the original shape (`restoreAnswer`); the task's
 *   own `validate` still checks it;
 * - errors carry the provider's message cut to 300 characters, never a header, the key or the prompt; a server at an
 *   address a person typed is not repeated at all (`openai-compatible`: the status only; Ollama: only its own error shape);
 * - a prompt the model's server refuses as too long is `too-large` with the window to try (`tooLongReply`), and so is a local
 *   server's answer to a prompt it seems to have cut without saying so (`checkWholePromptRead`).
 *
 * `logRun` keeps a record of each run in `.dp/bmo/runs/<n>.json` (not in `architecture/`: prompts hold code
 * excerpts): the task, the template and prompt version, the prompt's hash, provider, model, host, the sampling
 * asked for, who, when, the conversation, the evaluation run, usage, outcome, the files sent with their sizes, the context pack (hash,
 * blocks, what was left out) and the citation counts; the prompt itself only with `keepPrompts`.
 *
 * Sampling (Q1.4): temperature 0 where the API takes it and a seed where it has one (`samplingFor`); nothing
 * promises that a run can be repeated.
 */

import fs from "node:fs";
import path from "node:path";
import { ensureGitignored } from "../core/users.js";
import { atomicWrite, isObj, type Fetch } from "../core/util.js";
import { BmoError, estimateTokens, type Backend, type BmoRequest, type BmoResult } from "./backend.js";
import { claudeBackend } from "./claudeBackend.js";
import { knownWindow, suggestedWindow, WINDOW_LIMITS } from "./contextWindow.js";
import { credentialFor, destination, effectiveModel, MAX_OUTPUT_LIMIT, needsNoKey, type ApiProvider, type BmoSettings, type Credentials } from "./settings.js";
import type { BmoMaskedItem, BmoNotMaskedItem, BmoRunLimits } from "../shared/types.js";

/** The `fetch` the direct backend uses (the global `fetch` fits; tests inject a stub). */
export type DirectFetch = (
  url: string,
  init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string; signal: AbortSignal; redirect: "error" },
) => Promise<{
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  body?: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(reason?: unknown): Promise<void> } } | null;
  text(): Promise<string>;
}>;

export interface DirectOptions {
  /** The folder that holds `.dp/bmo.json`: Claude Code runs only where somebody chose it for this folder (claudeAccept.ts). */
  root?: string;
  fetch?: DirectFetch;
  /** Waiting before the retry (tests pass one that does not wait). */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
export const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_RETRY_WAIT_MS = 10_000;
const ERROR_TEXT = 300;

/** The path added to the base address, per provider. */
export const PROVIDER_PATH: Record<ApiProvider, string> = {
  anthropic: "/v1/messages",
  openai: "/v1/chat/completions",
  ollama: "/api/chat",
  "openai-compatible": "/v1/chat/completions",
};

const PROVIDER_NAME: Record<ApiProvider, string> = { anthropic: "The Claude API", openai: "The OpenAI API", ollama: "Ollama", "openai-compatible": "The model server" };

/** A model server of the person's own. It takes the JSON Schema nearly as it is (no strict form to turn back), temperature 0
 *  and a seed, and may cut a prompt that is too long without saying so. */
const isOwnServer = (provider: ApiProvider | string | null | undefined): boolean => provider === "ollama" || provider === "openai-compatible";

/** API version sent to the Claude API (verified 2026-11-16 against the claude-api reference). */
export const ANTHROPIC_VERSION = "2026-10-21";
/** Server-side refusal fallback (beta): the API re-runs a declined request on a fallback model it chooses. */
const ANTHROPIC_FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** The models that take it (claude-api reference, 2026-12-27). The default model has to be one of them. */
const ANTHROPIC_FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-6", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-6", "claude-sonnet-5-5"]);
/**
 * Room for thinking, added to the cap of the reply (tokens). Both cloud APIs count what a model thinks toward the limit of the output, and
 * their current models always think: with a task's own cap alone (2,000 to 4,000 for a text) an answer of normal length is cut off, and
 * billed all the same. It is a limit and no cost: only what the model writes is billed (what that comes to: COD-16 in docs/decisions.md).
 * - Claude: in dp's comparison (December 2026, form enforced) 4 of the 153 answers of Claude Sonnet 5.6 and 39 of those of Claude Haiku
 *   5.5 were longer than the task's cap; the most thinking in one answer was 8,494 tokens. This is about twice that.
 * - OpenAI: its guide says to keep at least 25,000 tokens for reasoning and output together (developers.openai.com, 2026-12-27). Not measured.
 * A local server gets none: its window is small, and every token kept for the output is taken from the prompt.
 */
const THINKING_ROOM = { anthropic: 16_000, openai: 24_000 } as const;
/** The most dp asks of a Claude model it does not know (a dated snapshot, a gateway's own name): what the largest task asked for before there was room for thinking. */
const UNKNOWN_CLAUDE_OUTPUT = 32_000;

// ------------------------------------------------------------------ schemas

type S = Record<string, unknown>;

/** Keywords each provider's structured output does not accept; they are left out (validate still checks them). */
const DROP: Record<ApiProvider, Set<string>> = {
  // Claude API (claude-api reference, 2026-11-16): no numerical or string constraints, no complex array
  // constraints, additionalProperties only false. `pattern` is not in its supported list, so it is left out.
  anthropic: new Set([
    "$schema",
    "$id",
    "title",
    "minLength",
    "maxLength",
    "pattern",
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "multipleOf",
    "minItems",
    "maxItems",
    "uniqueItems",
    "prefixItems",
    "propertyNames",
    "minProperties",
    "maxProperties",
    "patternProperties",
  ]),
  // OpenAI strict mode (developers.openai.com structured outputs, "Supported schemas", 2026-11-16): strings
  // keep pattern and format, numbers their bounds, arrays minItems and maxItems; nothing else.
  openai: new Set(["$schema", "$id", "title", "minLength", "maxLength", "uniqueItems", "prefixItems", "propertyNames", "minProperties", "maxProperties", "patternProperties"]),
  // Ollama takes a JSON Schema as `format`; only the document's own metadata is left out (and see OLLAMA_MAX_ITEMS).
  ollama: new Set(["$schema", "$id"]),
  // A server that speaks the OpenAI chat API: as Ollama (checked 2026-12-22 against Ollama's own /v1); most build the same kind of grammar.
  "openai-compatible": new Set(["$schema", "$id"]),
};

/** Ollama writes a list's bounds out in its grammar: above about 1,000 items it fails ("failed to parse grammar",
 *  Ollama 0.40.23, 2026-12-17; 1,000 works, 2,000 fails), so a larger `maxItems` is left out (validate still checks it). */
const OLLAMA_MAX_ITEMS = 1000;

const isMapNode = (s: S): boolean => isObj(s.additionalProperties);

function adapt(provider: ApiProvider, node: unknown): unknown {
  if (!isObj(node)) return node;
  const strict = !isOwnServer(provider);
  if (strict && isMapNode(node)) {
    // A map (name → value) cannot be described when every object must have additionalProperties false, so it
    // becomes a list of {key, value} pairs; restoreAnswer turns it back.
    const out: S = {
      type: "array",
      description: `${typeof node.description === "string" ? node.description + " " : ""}Written as a list of {"key", "value"} pairs, each key once.`,
      items: {
        type: "object",
        properties: { key: { type: "string" }, value: adapt(provider, node.additionalProperties) },
        required: ["key", "value"],
        additionalProperties: false,
      },
    };
    if (provider === "openai" && typeof node.maxProperties === "number") out.maxItems = node.maxProperties;
    return out;
  }
  const out: S = {};
  for (const [k, v] of Object.entries(node)) {
    if (DROP[provider].has(k)) continue;
    if (!strict && k === "maxItems" && typeof v === "number" && v > OLLAMA_MAX_ITEMS) continue;
    if (k === "properties" && isObj(v)) out.properties = Object.fromEntries(Object.entries(v).map(([p, s]) => [p, adapt(provider, s)]));
    else if (k === "$defs" && isObj(v)) out.$defs = Object.fromEntries(Object.entries(v).map(([p, s]) => [p, adapt(provider, s)]));
    else if ((k === "oneOf" || k === "anyOf" || k === "allOf") && Array.isArray(v)) out[strict && k === "oneOf" ? "anyOf" : k] = v.map((s) => adapt(provider, s));
    else if (k === "items") {
      // The tuple form: replaced below for the strict providers. Ollama's schema converter refuses `items: false`
      // ("false schema is not supported", Ollama 0.13 with gemma3:1b, 2026-12-17) and keeps prefixItems with
      // minItems/maxItems, which say the same; validate still checks the length.
      if (v === false) continue;
      out.items = adapt(provider, v);
    } else if (k === "const" && provider === "openai") out.enum = [v];
    else out[k] = v;
  }
  if (strict && Array.isArray(node.prefixItems) && node.prefixItems.length > 0) {
    // A tuple ([a, b]) becomes a list of the first item's kind; OpenAI keeps the length through min/maxItems.
    out.items = adapt(provider, node.prefixItems[0]);
  }
  if (strict && (node.type === "object" || isObj(node.properties))) {
    out.additionalProperties = false;
    if (provider === "openai" && isObj(out.properties)) {
      // Every property must be required; an optional one may be null instead (and is dropped again on the way back).
      const req = new Set(Array.isArray(node.required) ? (node.required as string[]) : []);
      const props = out.properties as S;
      for (const p of Object.keys(props)) if (!req.has(p)) props[p] = { anyOf: [props[p], { type: "null" }] };
      out.required = Object.keys(props);
    }
  }
  return out;
}

/** The answer schema in the form a provider's structured output accepts (see `DROP` and `adapt`). */
export function providerSchema(provider: ApiProvider, schema: object): S {
  return adapt(provider, schema) as S;
}

function resolve(root: S, node: S): S {
  let n = node;
  for (let i = 0; i < 20 && typeof n.$ref === "string"; i++) {
    const m = /^#\/\$defs\/([^/]+)$/.exec(n.$ref);
    const defs = root.$defs;
    const next = m && isObj(defs) ? defs[m[1]!] : undefined;
    if (!isObj(next)) return n;
    n = next;
  }
  return n;
}

function branchFor(root: S, branches: unknown[], value: unknown): S | undefined {
  const objs = branches.filter(isObj).map((b) => resolve(root, b));
  if (!isObj(value)) return undefined;
  return objs.find((b) => isObj(b.properties) && Object.entries(b.properties).every(([k, s]) => !isObj(s) || !("const" in s) || value[k] === s.const));
}

/** One step of turning an answer back: pairs into maps; for OpenAI, nulls of optional properties dropped. */
function back(provider: ApiProvider, root: S, node: unknown, value: unknown): unknown {
  if (!isObj(node)) return value;
  const n = resolve(root, node);
  if (isMapNode(n)) {
    if (!Array.isArray(value) || !value.every((p) => isObj(p) && typeof p.key === "string")) return value;
    const out: S = {};
    for (const p of value as S[]) out[p.key as string] = back(provider, root, n.additionalProperties, p.value);
    return out;
  }
  const alts = Array.isArray(n.oneOf) ? n.oneOf : Array.isArray(n.anyOf) ? n.anyOf : null;
  if (alts) {
    const b = branchFor(root, alts, value);
    return b ? back(provider, root, b, value) : value;
  }
  if (isObj(n.properties) && isObj(value)) {
    const req = new Set(Array.isArray(n.required) ? (n.required as string[]) : []);
    const out: S = {};
    for (const [k, v] of Object.entries(value)) {
      const ps = (n.properties as S)[k];
      if (ps === undefined) out[k] = v;
      else if (v === null && provider === "openai" && !req.has(k)) continue;
      else out[k] = back(provider, root, ps, v);
    }
    return out;
  }
  if (Array.isArray(value) && isObj(n.items)) return value.map((v) => back(provider, root, n.items, v));
  return value;
}

/** An answer written against `providerSchema` turned back into the original schema's shape (text that is not JSON is returned as is). */
export function restoreAnswer(provider: ApiProvider, schema: object, text: string): string {
  if (isOwnServer(provider)) return text;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return text;
  }
  return JSON.stringify(back(provider, schema as S, schema, v));
}

/** The opposite of `restoreAnswer`, for a value of the original schema (used by the tests to show both describe the same data). */
export function toProviderValue(provider: ApiProvider, schema: object, value: unknown): unknown {
  const root = schema as S;
  const fwd = (node: unknown, v: unknown): unknown => {
    if (!isObj(node) || isOwnServer(provider)) return v;
    const n = resolve(root, node);
    if (isMapNode(n)) return isObj(v) ? Object.entries(v).map(([key, x]) => ({ key, value: fwd(n.additionalProperties, x) })) : v;
    const alts = Array.isArray(n.oneOf) ? n.oneOf : Array.isArray(n.anyOf) ? n.anyOf : null;
    if (alts) {
      const b = branchFor(root, alts, v);
      return b ? fwd(b, v) : v;
    }
    if (isObj(n.properties) && isObj(v)) {
      const out: S = {};
      for (const [k, ps] of Object.entries(n.properties)) {
        if (k in v) out[k] = fwd(ps, v[k]);
        else if (provider === "openai") out[k] = null;
      }
      return out;
    }
    if (Array.isArray(v) && isObj(n.items)) return v.map((x) => fwd(n.items, x));
    return v;
  };
  return fwd(schema, value);
}

// ------------------------------------------------------------------ sampling (Q1.4)

/** The seed sent where the API has one (OpenAI, the local servers). A seed makes a repeat more likely, never certain. */
export const BMO_SEED = 1;

/** What a run asks for: temperature and seed, or null where the request leaves it out (the run log records both). */
export interface Sampling {
  temperature: number | null;
  seed: number | null;
}

/**
 * OpenAI models known to take `temperature` and `seed` on Chat Completions. Reasoning models may refuse sampling
 * settings, and the current reference does not say which do (checked 2026-12-18: the model page of the default
 * `gpt-6-astra` lists it as a reasoning model; the Chat Completions reference says support varies by model), so only
 * these older non-reasoning families get them [Training]; every other model gets neither and the log says null.
 */
const OPENAI_SAMPLING_MODELS = /^(gpt-4o|gpt-4\.1)(?:-|$)/;

/**
 * Temperature 0 where the API takes it and a seed where it has one (Q1.4; nothing promises a repeatable run).
 * - Claude API: none. On the API version dp sends (2026-10-21) a Messages request with `temperature`, `top_p` or
 *   `top_k` is refused (400) on every model, and the API has no seed (claude-api reference, checked 2026-12-18).
 * - OpenAI: temperature 0 and `BMO_SEED` for the models in `OPENAI_SAMPLING_MODELS` only.
 * - Ollama: `options.temperature` 0 and `options.seed` (docs.ollama.com /api/chat ModelOptions, checked 2026-12-18).
 * - A server that speaks the OpenAI chat API: `temperature` 0 and `seed` (checked 2026-12-22 against Ollama's own /v1).
 * - Anything else (the handoff, a fake backend): none.
 */
export function samplingFor(provider: ApiProvider | string | null | undefined, model: string | null | undefined): Sampling {
  if (isOwnServer(provider)) return { temperature: 0, seed: BMO_SEED };
  if (provider === "openai" && model && OPENAI_SAMPLING_MODELS.test(model)) return { temperature: 0, seed: BMO_SEED };
  return { temperature: null, seed: null };
}

// ------------------------------------------------------------------ requests

interface Call {
  url: string;
  headers: Record<string, string>;
  body: S;
  parse(text: string): BmoResult;
  /** Ollama: the context size asked for (`num_ctx`). */
  numCtx?: number;
  /** Ollama: the same request with twice the `num_ctx` (at most the model's window), when this one asked for less than the window. */
  wider?: Call;
}

/** Thrown by an attempt that may be tried once more. */
class Retryable extends Error {
  constructor(
    readonly waitMs: number,
    readonly final: BmoError,
  ) {
    super(final.message);
  }
}

/** Thrown by an attempt that ran out of context; it is tried once more only when the call has a `wider` form. */
class OutOfContext extends Error {
  constructor(readonly final: BmoError) {
    super(final.message);
  }
}

const cut = (s: string) => (s.length > ERROR_TEXT ? `${s.slice(0, ERROR_TEXT)}…` : s);
/** A message that may leave dp: the key and anything shaped like one replaced, cut short. */
export function cleanError(s: string, key: string): string {
  let t = s;
  if (key) t = t.split(key).join("[key]");
  return cut(t.replace(/\b(sk|key)-[A-Za-z0-9_*.-]{6,}/g, "[key]"));
}

/** A server `Fetch` (tests stub it) as the `fetch` the direct backend and the connection test use. */
export function directFetchOf(f: Fetch): DirectFetch {
  return async (url, init) => {
    const r = await f(url, init);
    const headers = (r as { headers?: { get(name: string): string | null } }).headers;
    // The body stream lets readCapped stop at its byte cap instead of buffering the whole answer.
    const body = (r as { body?: Awaited<ReturnType<DirectFetch>>["body"] }).body;
    return { ok: r.ok, status: r.status, ...(headers ? { headers } : {}), ...(body ? { body } : {}), text: async () => (r.text ? r.text() : JSON.stringify(await r.json())) };
  };
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The answer's text, read as a stream and cut off at `max` bytes: a server that sends more than that (or never
 * stops) is not read to the end. A declared length over the limit is refused before reading. Falls back to `text()` for
 * a response without a readable body (tests).
 */
export async function readCapped(res: Awaited<ReturnType<DirectFetch>>, max: number, who: string): Promise<string> {
  const declared = Number(res.headers?.get("content-length") ?? "");
  const tooLarge = () => new BmoError("too-large", `The answer from ${who} is too large.`);
  if (Number.isFinite(declared) && declared > max) throw tooLarge();
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf-8") > max) throw tooLarge();
    return text;
  }
  const decoder = new TextDecoder();
  let total = 0;
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value?.byteLength ?? 0;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    if (value) out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

/** The provider's own error message from an error body (`{error: {message}}` or `{error: "..."}`). */
function providerMessage(body: string): string {
  const j = jsonOrNull(body);
  if (isObj(j)) {
    const e = j.error;
    if (typeof e === "string") return e;
    if (isObj(e) && typeof e.message === "string") return e.message;
    if (typeof j.message === "string") return j.message;
  }
  return "";
}

/** An answer cut off at the output limit; `who` names what stopped ("Ollama", "The Claude API"). Marked `cutOff`, so the evaluation tells it from other failures. */
export const cutOffError = (who: string): BmoError =>
  new BmoError("invalid-output", `The answer was cut off at the output limit (${who} stopped before it was complete). Ask for less, or raise the output limit.`, { cutOff: true });
/** An answer that stopped at the output limit (`sent`: the limit in the request, when it is not the reply's cap). When the context window set that limit, raising `maxOutputTokens` changes nothing, so the text does not say it. */
function cutOff(provider: ApiProvider, limits?: BmoRunLimits, sent = limits?.replyTokens ?? 0): BmoError {
  if (!limits || sent < Math.floor(limits.window.tokens / 4)) return cutOffError(PROVIDER_NAME[provider]);
  return new BmoError(
    "invalid-output",
    `The answer was cut off (${PROVIDER_NAME[provider]} stopped before it was complete): the model's context window of ${fmt(limits.window.tokens)} tokens leaves ${fmt(sent)} for the reply. Ask for less, or use a model with a larger context window.`,
    { cutOff: true },
  );
}
const refused = (provider: ApiProvider, detail?: string) => new BmoError("refused", `${PROVIDER_NAME[provider]} declined to answer${detail ? ` (${cut(detail)})` : ""}.`);

// ------------------------------------------------------------------ the context window (Wave 14a)

const fmt = (n: number): string => n.toLocaleString("en-US");
const promptTokens = (req: Pick<BmoRequest, "system" | "user">): number => estimateTokens(req.system) + estimateTokens(req.user);

/** An answer that stopped because the context window was full, not at the output limit: raising that limit would not help. */
const windowFull = (windowTokens?: number): BmoError =>
  new BmoError("invalid-output", `The answer was cut off: the model's context window${windowTokens ? ` (${fmt(windowTokens)} tokens)` : ""} was full. Send a smaller prompt or ask for less.`, {
    cutOff: true,
  });

/** Whether a local server stopped at the end of its context: it wrote clearly fewer tokens than it was allowed to (at the output
 *  limit the two are the same, measured on Ollama 0.40.23; the 10% is for servers that count a little differently). */
const stoppedAtWindow = (written: number | undefined, maxOut: number): boolean => written !== undefined && written < maxOut * 0.9;

/** What a server says about a prompt that is too long, in its own token counts (null: it gives none). */
interface TooLong {
  tokens: number | null;
  window: number | null;
}

/** The part of an error body that is looked at for the words of a "too long" reply. */
const TOO_LONG_TEXT = 8_192;
const TOKENS = String.raw`(\d[\d,]{2,10})`;
const CONTEXT = String.raw`(?:context[ _-]?(?:length|size|window|limit)|maximum model length|max_seq_len|n_ctx)`;
const NAMES_CONTEXT = new RegExp(CONTEXT, "i");
const SAYS_OVER = /exceed|too long|too large|(?:longer|larger|greater|more) than|overflow|maximum context length is/i;
const UNDER = new RegExp(`(?:\\d|tokens) ?> ?${TOKENS}\\b`);
const WINDOW_IS = new RegExp(`${CONTEXT}(?: is| of|:)?(?: only| at most)? ?\\(?${TOKENS}\\b`, "i");
const PROMPT_IS = new RegExp(`(?:request(?!ed)|prompt|input|messages)\\D{0,30}${TOKENS} (?:input )?tokens`, "i");
/** A token count a server gave: a whole number up to the largest window there can be, else null. */
const tokenCount = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= WINDOW_LIMITS.max ? v : null);
const countIn = (re: RegExp, text: string): number | null => tokenCount(Number(re.exec(text)?.[1]?.replace(/,/g, "")));

/**
 * Whether an error answer means "the prompt is too long for the model": by its code or type first (OpenAI and vLLM
 * `context_length_exceeded`, llama-server `exceed_context_size_error` with its counts), else by its words, since the Claude
 * API, Ollama and most local servers only say it in a sentence. Null: something else. Only numbers are taken from the body.
 */
function tooLongReply(status: number, body: string): TooLong | null {
  const j = body.length <= MAX_REQUEST_BYTES ? jsonOrNull(body) : null;
  const e: S = isObj(j) ? (isObj(j.error) ? j.error : j) : {};
  const coded = [e.type, e.code].some((c) => c === "context_length_exceeded" || c === "exceed_context_size_error");
  // Of a JSON answer only its message: another part of it can repeat the request, whose words say nothing about the error.
  const text = (isObj(j) ? providerMessage(body) || (typeof j.detail === "string" ? j.detail : "") : body).slice(0, TOO_LONG_TEXT);
  if (!coded) {
    if (![400, 413, 422, 500].includes(status)) return null;
    if (!/prompt is too long/i.test(text) && !(NAMES_CONTEXT.test(text) && SAYS_OVER.test(text))) return null;
  }
  // "... 208310 tokens > 200000 maximum", else "maximum context length is 4096 tokens", "available context size (2048 tokens)".
  const window = tokenCount(e.n_ctx) ?? countIn(UNDER, text) ?? countIn(WINDOW_IS, text);
  const tokens = tokenCount(e.n_prompt_tokens) ?? countIn(PROMPT_IS, text);
  return { window, tokens: tokens !== null && (window === null || tokens > window) ? tokens : null };
}

const SMALLER_PROMPT = "Send a smaller prompt.";

/** What to do about a prompt that is too long. `refused`: the context that was too small, the known window unless dp asked for less (Ollama); null: not known. */
function windowAdvice(limits: BmoRunLimits | undefined, server: number | null, refused: number | null = limits?.window.tokens ?? null): { text: string; suggested: number | null } {
  const suggested = suggestedWindow(refused, server);
  if (suggested !== null) return { suggested, text: `Set the ${limits ? "" : "model's "}context window to ${fmt(suggested)} or lower in the BMO settings, or send a smaller prompt.` };
  return { suggested, text: limits ? SMALLER_PROMPT : "Set the model's context window in the BMO settings, or send a smaller prompt." };
}

/** The `too-large` error of a prompt the model's server did not take whole; `limit` null: nobody gave a number. */
function tooLargeError(message: string, req: BmoRequest, estTokens: number, limit: number | null, suggested: number | null): BmoError {
  return new BmoError("too-large", message, { tooLarge: { estTokens, limit, limits: req.limits ?? null, narrow: "", ...(suggested !== null ? { suggestedWindow: suggested } : {}) } });
}

/** A prompt the server refused as too long, in plain words: who refused it, its size and the window to try. */
function refusedAsTooLong(provider: ApiProvider, model: string, req: BmoRequest, call: Call, said: TooLong): BmoError {
  // Ollama's number is news only when it is below the num_ctx dp asked for: the model's own maximum, since Ollama lowers num_ctx to it.
  const server = said.window !== null && said.window < (call.numCtx ?? Infinity) ? said.window : null;
  const tokens = said.tokens ?? promptTokens(req);
  // A context that could still have been doubled says nothing about the window (the one retry went to another failure). One that
  // could not does: it was the whole window, or about three times the estimate, so the model reads less than it (a window typed too high).
  const advice = call.wider && server === null ? { suggested: null, text: SMALLER_PROMPT } : windowAdvice(req.limits, server, call.numCtx);
  const reads = server !== null ? `; it reads at most ${fmt(server)}` : "";
  const message = `${PROVIDER_NAME[provider]} refused the prompt as too long for ${model}: it is about ${fmt(tokens)} tokens${reads}. ${advice.text}`;
  return tooLargeError(message, req, tokens, server ?? call.numCtx ?? req.limits?.window.tokens ?? null, advice.suggested);
}

/**
 * Refuse a local server's answer when it says it read less than half of what dp estimates it was sent: it cut the prompt
 * without an error (Ollama's /v1 does: a 60,000-token prompt came back as 16,387 with a 200). Approximate: dp's estimate is
 * bytes ÷ 4 and was measured 30% low, so a small cut is not noticed. A missing count or 0 is "not reported": no check.
 * `read`: the server's count. Asked before a cut-off answer is told, since the cut prompt is then the thing to fix.
 */
function checkWholePromptRead(provider: ApiProvider, req: BmoRequest, read: number | undefined): void {
  const sent = promptTokens(req);
  if (!isOwnServer(provider) || read === undefined || read <= 0 || read >= sent / 2) return;
  const advice = windowAdvice(req.limits, read);
  const message = `${PROVIDER_NAME[provider]} seems to have read only part of the prompt (about ${fmt(read)} of ${fmt(sent)} tokens), so its answer is not used. ${advice.text}`;
  throw tooLargeError(message, req, sent, read, advice.suggested);
}

// ------------------------------------------------------------------ one request shape per provider

/**
 * The limit of the output a cloud API is sent: the reply's cap and the room for thinking, but never more than the settings allow, the model
 * can write, or a quarter of the window. The APIs refuse a limit over what the model can write, so a Claude model that dp does not know gets
 * room up to `UNKNOWN_CLAUDE_OUTPUT` only, and an OpenAI model that dp does not know, or that does not reason, gets none.
 */
function withThinkingRoom(provider: "anthropic" | "openai", reply: number, model: string, req: BmoRequest, s: BmoSettings): number {
  const known = knownWindow(provider, model);
  if (provider === "openai" && (!known || OPENAI_SAMPLING_MODELS.test(model))) return reply;
  const quarter = req.limits ? Math.floor(req.limits.window.tokens / 4) : Infinity;
  const most = Math.min(s.maxOutputTokens ?? MAX_OUTPUT_LIMIT, known?.output ?? UNKNOWN_CLAUDE_OUTPUT, quarter);
  return Math.max(reply, Math.min(reply + THINKING_ROOM[provider], most));
}

function anthropicCall(base: string, model: string, key: string, req: BmoRequest, maxOut: number, s: BmoSettings): Call {
  // Verified 2026-11-16 (claude-api reference: curl/examples.md, shared/tool-use-concepts.md, error-codes.md):
  // POST /v1/messages, headers x-api-key and anthropic-version 2026-10-21; JSON output with
  // output_config.format {type: "json_schema", schema}; max_tokens up to 128K, where long outputs call for
  // streaming, so this asks for a stream (SSE) and assembles it; usage input_tokens/output_tokens (+ cache
  // fields); stop_reason "refusal" and "max_tokens"; errors {type: "error", error: {type, message}}.
  // Read again 2026-12-27 for claude-sonnet-5-6 and claude-opus-5-6: they always think (dp sends no `thinking` and no effort, so
  // the default, medium, counts), and an answer that never fits the schema ends with stop_reason "schema_enforcement_failed".
  const headers: Record<string, string> = { "content-type": "application/json", accept: "text/event-stream", "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION };
  // No temperature and no seed: see samplingFor.
  const body: S = { model, max_tokens: maxOut, stream: true, system: req.system, messages: [{ role: "user", content: req.user }] };
  if (req.schema) body.output_config = { format: { type: "json_schema", schema: providerSchema("anthropic", req.schema) } };
  if (s.anthropicFallback && ANTHROPIC_FALLBACK_MODELS.has(model)) {
    headers["anthropic-beta"] = ANTHROPIC_FALLBACK_BETA;
    body.fallbacks = "default";
  }
  return { url: `${base}${PROVIDER_PATH.anthropic}`, headers, body, parse: (text) => parseAnthropic(text, req, maxOut) };
}

/** The Claude API's answer: a server-sent event stream (or one JSON message, from a proxy that does not stream). */
export function parseAnthropic(text: string, req: Pick<BmoRequest, "schema" | "limits">, maxOut?: number): BmoResult {
  const blocks: { type: string; text: string }[] = [];
  let stop: string | null = null;
  let model: string | undefined;
  let detail: string | undefined;
  const usage: { input?: number; cacheW?: number; cacheR?: number; output?: number } = {};
  const takeUsage = (u: unknown) => {
    if (!isObj(u)) return;
    usage.input = num(u.input_tokens) ?? usage.input;
    usage.cacheW = num(u.cache_creation_input_tokens) ?? usage.cacheW;
    usage.cacheR = num(u.cache_read_input_tokens) ?? usage.cacheR;
    usage.output = num(u.output_tokens) ?? usage.output;
  };
  const streamError = (e: unknown): never => {
    const type = isObj(e) && typeof e.type === "string" ? e.type : "";
    const err = new BmoError("backend", `The Claude API failed while answering${type ? ` (${type})` : ""}: ${cut(isObj(e) && typeof e.message === "string" ? e.message : "no message")}`);
    if (type === "overloaded_error" || type === "api_error") throw new Retryable(1000, err);
    throw err;
  };
  const trimmed = text.trimStart();
  if (trimmed.startsWith("{")) {
    const m = jsonOrNull(trimmed);
    if (!isObj(m)) throw new BmoError("invalid-output", "The Claude API sent an answer that is not JSON.");
    if (m.type === "error") streamError(m.error);
    if (!Array.isArray(m.content)) throw new BmoError("invalid-output", "The Claude API sent a message with no content.");
    for (const b of m.content) if (isObj(b) && typeof b.type === "string") blocks.push({ type: b.type, text: typeof b.text === "string" ? b.text : "" });
    stop = typeof m.stop_reason === "string" ? m.stop_reason : null;
    model = typeof m.model === "string" ? m.model : undefined;
    if (isObj(m.stop_details) && typeof m.stop_details.category === "string") detail = m.stop_details.category;
    takeUsage(m.usage);
  } else {
    let sawStart = false;
    for (const chunk of text.split(/\r?\n\r?\n/)) {
      const data = chunk
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).replace(/^ /, ""))
        .join("\n");
      if (!data) continue;
      const ev = jsonOrNull(data);
      if (!isObj(ev)) throw new BmoError("invalid-output", "The Claude API sent an event that is not JSON.");
      switch (ev.type) {
        case "message_start":
          sawStart = true;
          if (isObj(ev.message)) {
            if (typeof ev.message.model === "string") model = ev.message.model;
            takeUsage(ev.message.usage);
          }
          break;
        case "content_block_start": {
          const i = num(ev.index);
          const b = ev.content_block;
          if (i !== undefined && isObj(b) && typeof b.type === "string") blocks[i] = { type: b.type, text: typeof b.text === "string" ? b.text : "" };
          break;
        }
        case "content_block_delta": {
          const i = num(ev.index);
          const d = ev.delta;
          if (i !== undefined && blocks[i] && isObj(d) && d.type === "text_delta" && typeof d.text === "string") blocks[i]!.text += d.text;
          break;
        }
        case "message_delta":
          if (isObj(ev.delta)) {
            if (typeof ev.delta.stop_reason === "string") stop = ev.delta.stop_reason;
            if (isObj(ev.delta.stop_details) && typeof ev.delta.stop_details.category === "string") detail = ev.delta.stop_details.category;
          }
          takeUsage(ev.usage);
          break;
        case "error":
          streamError(ev.error);
          break;
        default:
          break; // ping, content_block_stop, message_stop, and event types added later
      }
    }
    if (!sawStart) throw new BmoError("invalid-output", "The Claude API sent no message.");
  }
  if (stop === "refusal") throw refused("anthropic", detail);
  if (stop === "max_tokens") throw cutOff("anthropic", req.limits, maxOut);
  if (stop === "model_context_window_exceeded") throw windowFull(req.limits?.window.tokens);
  // What it holds can be empty or cut short. It is not sent again by itself: this try is billed, and a person confirms each run.
  if (stop === "schema_enforcement_failed")
    throw new BmoError("invalid-output", "The Claude API could not put its answer in the form dP asks for, so nothing of it is used. Asking again can work; this try is billed too.");
  if (stop === null) throw new BmoError("invalid-output", "The Claude API's answer ended before it was complete.");
  // After a server-side fallback, only the text after the last switch point is the answer.
  const lastFallback = blocks.reduce((at, b, i) => (b?.type === "fallback" ? i : at), -1);
  const texts = blocks.slice(lastFallback + 1).flatMap((b) => (b?.type === "text" && b.text.trim() ? [b.text] : []));
  // With a schema the JSON is the last text block (claude-api reference, "When output doesn't match the schema").
  const out = req.schema ? (texts.at(-1) ?? "") : texts.join("");
  if (!out.trim()) throw new BmoError("invalid-output", "The Claude API sent no text.");
  const inputTokens = usage.input === undefined && usage.cacheW === undefined && usage.cacheR === undefined ? undefined : (usage.input ?? 0) + (usage.cacheW ?? 0) + (usage.cacheR ?? 0);
  const result: BmoResult = { text: req.schema ? restoreAnswer("anthropic", req.schema, out) : out, usage: {} };
  if (inputTokens !== undefined) result.usage!.inputTokens = inputTokens;
  if (usage.output !== undefined) result.usage!.outputTokens = usage.output;
  if (model) result.model = model;
  return result;
}

function openaiCall(base: string, model: string, key: string, req: BmoRequest, maxOut: number): Call {
  // Verified 2026-11-16 (developers.openai.com: Chat Completions create reference, structured outputs guide):
  // POST /v1/chat/completions, Authorization: Bearer; `developer` messages for instructions;
  // max_completion_tokens (max_tokens is deprecated); response_format {type: "json_schema", json_schema:
  // {name, strict, schema}} with every property required, additionalProperties false, optional as a union with
  // null; choices[0].message.content / .refusal; finish_reason "length" and "content_filter"; usage
  // prompt_tokens/completion_tokens. Not verified: `store: false` (a long-documented field, kept as the safe choice).
  const body: S = {
    model,
    messages: [
      { role: "developer", content: req.system },
      { role: "user", content: req.user },
    ],
    max_completion_tokens: maxOut,
    store: false,
  };
  const sampling = samplingFor("openai", model);
  if (sampling.temperature !== null) body.temperature = sampling.temperature;
  if (sampling.seed !== null) body.seed = sampling.seed;
  if (req.schema) body.response_format = { type: "json_schema", json_schema: { name: "dp_answer", strict: true, schema: providerSchema("openai", req.schema) } };
  return {
    url: `${base}${PROVIDER_PATH.openai}`,
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body,
    parse: (text) => parseOpenai(text, req, "openai", maxOut),
  };
}

function compatibleCall(base: string, model: string, key: string, req: BmoRequest, maxOut: number): Call {
  // The part of the Chat Completions API that local servers share: `system` (not `developer`), `max_tokens` (not
  // max_completion_tokens), no `store`. Checked 2026-12-22 against Ollama 0.40.23's own /v1/chat/completions, json_schema
  // response_format included; it takes `strict` with a schema that is not in OpenAI's strict form. The key goes only to a
  // server the settings name a credential for (`needsNoKey`).
  const sampling = samplingFor("openai-compatible", model);
  const body: S = {
    model,
    messages: [
      { role: "system", content: req.system },
      { role: "user", content: req.user },
    ],
    max_tokens: maxOut,
    stream: false,
    temperature: sampling.temperature,
    seed: sampling.seed,
  };
  if (req.schema) body.response_format = { type: "json_schema", json_schema: { name: "dp_answer", strict: true, schema: providerSchema("openai-compatible", req.schema) } };
  return {
    url: `${base}${PROVIDER_PATH["openai-compatible"]}`,
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body,
    parse: (text) => parseOpenai(text, req, "openai-compatible", maxOut),
  };
}

/** A chat completion, from the OpenAI API or from a server that speaks its chat API (of which nothing unexpected is repeated: the address is one a person typed). */
export function parseOpenai(text: string, req: BmoRequest, provider: "openai" | "openai-compatible", maxOut: number): BmoResult {
  const who = PROVIDER_NAME[provider];
  const own = isOwnServer(provider);
  const j = jsonOrNull(text);
  if (!isObj(j) || !Array.isArray(j.choices) || !isObj(j.choices[0])) throw new BmoError("invalid-output", `${who} sent an answer that is not a chat completion.`);
  const c = j.choices[0];
  const msg = isObj(c.message) ? c.message : {};
  const usage = isObj(j.usage) ? j.usage : {};
  const i = num(usage.prompt_tokens);
  const o = num(usage.completion_tokens);
  checkWholePromptRead(provider, req, i);
  if (typeof msg.refusal === "string" && msg.refusal) throw refused(provider, own ? undefined : msg.refusal);
  if (c.finish_reason === "content_filter") throw refused(provider, "content filter");
  if (c.finish_reason === "length") throw own && stoppedAtWindow(o, maxOut) ? windowFull(req.limits?.window.tokens) : cutOff(provider, req.limits, maxOut);
  if (typeof msg.content !== "string" || !msg.content.trim()) throw new BmoError("invalid-output", `${who} sent no text.`);
  const result: BmoResult = { text: req.schema ? restoreAnswer(provider, req.schema, msg.content) : msg.content, usage: {} };
  if (i !== undefined) result.usage!.inputTokens = i;
  if (o !== undefined) result.usage!.outputTokens = o;
  if (isModelName(j.model)) result.model = j.model;
  return result;
}

/** The most `num_ctx` asked for when no window is known. */
const OLLAMA_MAX_CTX = 262_144;
/** Room for an estimate that is too low: bytes ÷ 4 gave 5,790 for a JSON-like text of 7,558 tokens (gemma3:1b, 2026-12-22). */
const ESTIMATE_SLACK = 1.5;
/** Ollama loads the model again whenever `num_ctx` changes (measured 2026-12-22), so runs of a similar size ask for the same one. */
const CTX_STEP = 4_096;

/**
 * The `num_ctx` for a prompt of about `estimate` tokens and a reply of at most `maxOut`: both, with room for an estimate that is
 * too low and for the chat's own tokens, rounded up to a step and never over the model's window (null: not known).
 */
export function ollamaContext(estimate: number, maxOut: number, window: number | null): number {
  const need = Math.ceil(estimate * ESTIMATE_SLACK) + maxOut + 1024;
  return Math.min(window ?? OLLAMA_MAX_CTX, Math.ceil(need / CTX_STEP) * CTX_STEP);
}

function ollamaCall(base: string, model: string, req: BmoRequest, maxOut: number, s: BmoSettings): Call {
  // Verified 2026-11-16 (docs.ollama.com: /api/chat, structured outputs, errors): POST /api/chat with model,
  // messages, stream false, `format` a JSON schema, options.num_predict; message.content, done, done_reason,
  // prompt_eval_count, eval_count; errors {error: "..."}. options.temperature and options.seed: checked 2026-12-18
  // (ModelOptions of /api/chat). Measured 2026-12-22 on 0.40.23:
  // - a prompt over num_ctx is cut with a 200 unless `truncate` is false (then a 400);
  // - with `shift` left on, a reply that reaches the end of num_ctx drops the start of the prompt; with false it stops
  //   (done_reason "length"), so both are sent as false;
  // - done_reason is "length" at num_predict too, with eval_count = num_predict; num_ctx over the model's maximum is lowered to it;
  // - prompt_eval_count is the full count, also for a cached prompt.
  const sampling = samplingFor("ollama", model);
  const window = req.limits?.window.tokens ?? null;
  const numCtx = ollamaContext(promptTokens(req), maxOut, window);
  const most = window ?? OLLAMA_MAX_CTX;
  const body: S = {
    model,
    messages: [
      { role: "system", content: req.system },
      { role: "user", content: req.user },
    ],
    stream: false,
    truncate: false,
    shift: false,
    options: { num_predict: maxOut, num_ctx: numCtx, temperature: sampling.temperature, seed: sampling.seed },
  };
  if (s.keepAliveSeconds !== undefined) body.keep_alive = s.keepAliveSeconds;
  if (req.schema) body.format = providerSchema("ollama", req.schema);
  const callFor = (ctx: number): Call => ({
    url: `${base}${PROVIDER_PATH.ollama}`,
    headers: { "content-type": "application/json" },
    body: { ...body, options: { ...(body.options as S), num_ctx: ctx } },
    parse: (text) => parseOllama(text, req, maxOut, ctx),
    numCtx: ctx,
  });
  return { ...callFor(numCtx), ...(numCtx < most ? { wider: callFor(Math.min(most, numCtx * 2)) } : {}) };
}

/** What an Ollama error says, when the body is exactly `{"error": "<short text>"}`; otherwise "" (the body is not repeated). */
function ollamaErrorText(body: string): string {
  const j = jsonOrNull(body);
  return isObj(j) && Object.keys(j).length === 1 && typeof j.error === "string" && j.error.length <= 300 ? j.error : "";
}

const NOT_EXPECTED = "The model server did not answer in the expected format.";

/** Is what a server names as its model a name to keep? It is shown and logged, so a long text or one with control characters is not. */
const isModelName = (v: unknown): v is string => typeof v === "string" && /^[^\p{Cc}]{1,200}$/u.test(v);
/** An `openai-compatible` server that needs a key none was named for: dp never picks one (settings.ts). */
export const NAME_A_CREDENTIAL = "The model server is not this computer, so name the stored credential to use for it in the BMO settings.";
/** A server that asks for a key when none was sent (`who`: its name). Ollama never gets one, so naming one would not help there. */
export const keyAskedFor = (who: string, status: number): string =>
  `${who} asks for a key (HTTP ${status}). ${who === PROVIDER_NAME.ollama ? "dP sends no key to Ollama." : "Name the stored credential to use for it in the BMO settings."}`;

/** Ollama's answer to a request with `numCtx` as its context size (named as the window only when it was all of it). */
export function parseOllama(text: string, req: BmoRequest, maxOut: number, numCtx: number): BmoResult {
  const j = jsonOrNull(text);
  // Nothing of a reply in another shape is repeated: the endpoint is reached by the server, so a wrong address could otherwise show what is behind it.
  if (!isObj(j)) throw new BmoError("invalid-output", NOT_EXPECTED);
  const err = ollamaErrorText(text);
  if (err) throw new BmoError("backend", `Ollama failed: ${cut(err)}`);
  const i = num(j.prompt_eval_count);
  const o = num(j.eval_count);
  checkWholePromptRead("ollama", req, i);
  if (j.done_reason === "length") throw stoppedAtWindow(o, maxOut) ? new OutOfContext(windowFull(numCtx === req.limits?.window.tokens ? numCtx : undefined)) : cutOff("ollama", req.limits);
  const content = isObj(j.message) ? j.message.content : undefined;
  if (typeof content !== "string" || !content.trim()) throw new BmoError("invalid-output", NOT_EXPECTED);
  const result: BmoResult = { text: content, usage: {} };
  if (i !== undefined) result.usage!.inputTokens = i;
  if (o !== undefined) result.usage!.outputTokens = o;
  if (isModelName(j.model)) result.model = j.model;
  return result;
}

const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"));
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });

function retryAfterMs(h: string | null | undefined): number {
  if (!h) return 1000;
  const secs = Number(h);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, MAX_RETRY_WAIT_MS);
  const at = Date.parse(h);
  return Number.isFinite(at) ? Math.min(Math.max(at - Date.now(), 0), MAX_RETRY_WAIT_MS) : 1000;
}

/**
 * The direct backend for the provider in the settings. The settings are read once here; the key is read
 * from the credentials store on each run and sent only to the settings' destination.
 */
export function directBackend(settings: BmoSettings, credentials: Credentials, opts: DirectOptions = {}): Backend {
  const doFetch: DirectFetch = opts.fetch ?? ((url, init) => fetch(url, init));
  const sleep = opts.sleep ?? defaultSleep;
  const provider = settings.provider;
  if (provider === "claude-code") return claudeBackend(settings, opts.root);
  return {
    id: provider ? `direct:${provider}` : "direct",
    async run(req) {
      if (!settings.enabled || settings.backend !== "direct" || !provider) throw new BmoError("off", "Direct runs are not turned on in the BMO settings.");
      const base = destination(settings);
      if (!base) throw new BmoError("off", "The endpoint in the BMO settings is not allowed.");
      const model = effectiveModel(settings);
      if (!model) throw new BmoError("off", "Name the model to use in the BMO settings.");
      const host = new URL(base).host;
      let key = "";
      if (!needsNoKey(settings)) {
        const c = credentialFor(settings, credentials);
        const v = c?.usable ? credentials.get(c.name) : null;
        if (!v) {
          if (provider !== "openai-compatible") throw new BmoError("off", `There is no usable credential for ${PROVIDER_NAME[provider]}.`);
          throw new BmoError("off", settings.credential ? `The credential "${settings.credential}" cannot be used for the model server.` : NAME_A_CREDENTIAL);
        }
        key = v;
      }
      /** Every message that leaves this function goes through here: no key, cut short. */
      const clean = (s: string) => cleanError(s, key);
      const maxOut = Math.max(1, Math.min(req.maxOutputTokens, settings.maxOutputTokens ?? MAX_OUTPUT_LIMIT, req.limits?.replyTokens ?? MAX_OUTPUT_LIMIT, MAX_OUTPUT_LIMIT));
      const first = {
        anthropic: () => anthropicCall(base, model, key, req, withThinkingRoom("anthropic", maxOut, model, req, settings), settings),
        openai: () => openaiCall(base, model, key, req, withThinkingRoom("openai", maxOut, model, req, settings)),
        ollama: () => ollamaCall(base, model, req, maxOut, settings),
        "openai-compatible": () => compatibleCall(base, model, key, req, maxOut),
      }[provider]();
      // The address is the settings' destination and nothing else (a last check before the key goes out).
      if (new URL(first.url).host !== host) throw new BmoError("refused", "The request address does not match the settings.");
      if (Buffer.byteLength(JSON.stringify(first.body), "utf-8") > MAX_REQUEST_BYTES) {
        throw new BmoError("too-large", `The request is over ${MAX_REQUEST_BYTES / (1024 * 1024)} MB; lower the digest budget or split the work.`);
      }
      const timeoutMs = settings.timeoutSeconds * 1000;
      const signal = req.signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), req.signal]) : AbortSignal.timeout(timeoutMs);
      const stopped = () =>
        req.signal?.aborted ? new BmoError("backend", "The run was cancelled.") : new BmoError("backend", `${PROVIDER_NAME[provider]} gave no answer in ${settings.timeoutSeconds} seconds.`);

      const attempt = async (call: Call): Promise<BmoResult> => {
        let res;
        let text: string;
        try {
          res = await doFetch(call.url, { method: "POST", headers: call.headers, body: JSON.stringify(call.body), signal, redirect: "error" });
          text = await readCapped(res, MAX_RESPONSE_BYTES, host);
        } catch (e) {
          if (e instanceof BmoError) throw e;
          if (signal.aborted) throw stopped();
          throw new Retryable(1000, new BmoError("backend", `Could not reach ${host}.`));
        }
        if (res.status >= 300 && res.status < 400) throw new BmoError("backend", `${host} answered with a redirect (${res.status}); redirects are not followed.`);
        if (!res.ok) {
          const tooLong = tooLongReply(res.status, text);
          if (tooLong) throw new OutOfContext(refusedAsTooLong(provider, model, req, call, tooLong));
          // Ollama is on this computer or a machine the settings name: only its own error shape ({"error": "..."}) is repeated, never
          // another body. An `openai-compatible` server has no shape of its own, so nothing of its body is.
          const msg = provider === "ollama" ? ollamaErrorText(text) : provider === "openai-compatible" ? "" : providerMessage(text);
          if (res.status === 401 || res.status === 403)
            throw new BmoError("backend", key ? `${PROVIDER_NAME[provider]} refused the credential (${res.status}).` : keyAskedFor(PROVIDER_NAME[provider], res.status));
          const err = new BmoError("backend", clean(`${PROVIDER_NAME[provider]} answered ${res.status}${msg ? `: ${msg}` : ""}`));
          if (res.status === 429 || res.status >= 500) throw new Retryable(retryAfterMs(res.headers?.get("retry-after")), err);
          throw err;
        }
        try {
          return call.parse(text);
        } catch (e) {
          if (e instanceof OutOfContext) throw e;
          if (e instanceof Retryable) throw new Retryable(e.waitMs, new BmoError(e.final.kind, clean(e.final.message)));
          if (e instanceof BmoError) throw new BmoError(e.kind, clean(e.message), { cutOff: e.cutOff, tooLarge: e.tooLarge });
          throw new BmoError("invalid-output", `${PROVIDER_NAME[provider]} sent an answer that could not be read.`);
        }
      };

      const final = (e: unknown) => (e instanceof Retryable || e instanceof OutOfContext ? e.final : e);
      let second = first;
      try {
        return await attempt(first);
      } catch (e) {
        if (e instanceof OutOfContext && first.wider) {
          second = first.wider;
        } else {
          if (!(e instanceof Retryable)) throw final(e);
          try {
            await sleep(e.waitMs, signal);
          } catch {
            throw stopped();
          }
        }
      }
      try {
        return await attempt(second);
      } catch (e) {
        throw final(e);
      }
    },
  };
}

// ------------------------------------------------------------------ run log

export const RUNS_KEPT = 200;

export interface RunLogEntry {
  task: string;
  /** The template that built the prompt, `id@version` (Wave 1). */
  template?: string;
  /** PROMPT_VERSION of the dp that built the prompt. */
  promptVersion?: string;
  promptHash: string;
  provider: string;
  model: string | null;
  host: string | null;
  /** What the run asked for (`samplingFor`): null where the request left it out. */
  sampling?: Sampling;
  /** The model's context window and what it left for the prompt and the reply (Wave 14a), when it was known. */
  limits?: BmoRunLimits;
  /** Ollama only: how long the model was asked to stay loaded after the run (seconds), when the settings say so. */
  keepAliveSeconds?: number;
  /** The signed-in user (or null with sign-in off). */
  who: string | null;
  /** ISO time the run started. */
  when: string;
  /** The conversation the turn belongs to (the `conversation` selector of ask); never placed in the prompt. */
  conversation?: string;
  /**
   * The observed call the prompt was about (Wave 29), by its ID in the run log alone. Such a record never holds the prompt, whatever the settings
   * say, and of an error only its kind (`outcome`): what a provider writes can quote the prompt.
   */
  call?: string;
  /** The combined hash of the evaluation run (`dp bmo eval --yes-send`) this run was part of. */
  eval?: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  outcome: "ok" | "invalid" | BmoError["kind"];
  /** The error message (already free of keys), when the run failed. */
  error?: string;
  /** The file excerpts sent, by path and size. */
  attachments: { path: string; bytes: number }[];
  /** Wave 14b: the excerpts that a search by the words of the question found, by its rank, and the two figures of its formula (BM25). Not the words: a record holds nothing of the question. */
  search?: { k1: number; b: number; found: { path: string; first: number; lines: number; rank: number }[] };
  /** The context pack of this turn: its hash, its blocks and what was left out (no names of hidden items ever reach it). */
  pack?: { hash: string; blocks: { name: string; items: number; tokens: number; budget: number | null }[]; leftOut: { what: string; reason: string }[] };
  /** The citation counts of a text answer (verifyAnswer). */
  citations?: { total: number; cited: number; partly: number; general: number; heldBack: number };
  /**
   * Wave 25a: the values this prompt sent unmasked, by place only (file, line, key name, kind; never a value): by the
   * person's "send as it is" choice, and by the project's "not a secret" list (with the entry).
   */
  unmasked?: { sentAsIs: BmoMaskedItem[]; notMasked: BmoNotMaskedItem[] };
  /** The prompt itself; written only when `keepPrompts` is set (then it holds any value sent unmasked, as it was sent). */
  prompt?: { system: string; user: string };
}

export const runsDir = (dpDir: string): string => path.join(dpDir, "bmo", "runs");

/** Write one run record to `<dpDir>/bmo/runs/<n>.json` (mode 0600; `.dp/` is added to .gitignore) and keep the newest `RUNS_KEPT`. Returns the file. */
export function logRun(dpDir: string, entry: RunLogEntry, keepPrompts = false): string {
  const dir = runsDir(dpDir);
  // First, as this can be what makes `.dp/`: a run through the person's own agent needs no settings file.
  try {
    ensureGitignored(path.dirname(dpDir));
  } catch {
    // A .gitignore that cannot be written is no reason to lose the record.
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const nums = fs
    .readdirSync(dir)
    .map((f) => /^(\d{1,12})\.json$/.exec(f))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b);
  const n = (nums.at(-1) ?? 0) + 1;
  // One fixed key order (the optional keys only when given), so two records of the same run read the same.
  const record: Record<string, unknown> = { task: entry.task };
  if (entry.template !== undefined) record.template = entry.template;
  if (entry.promptVersion !== undefined) record.promptVersion = entry.promptVersion;
  record.promptHash = entry.promptHash;
  record.provider = entry.provider;
  record.model = entry.model;
  record.host = entry.host;
  if (entry.sampling) record.sampling = { temperature: entry.sampling.temperature, seed: entry.sampling.seed };
  if (entry.limits) {
    const l = entry.limits;
    record.limits = { window: { tokens: l.window.tokens, source: l.window.source }, inputTokens: l.inputTokens, replyTokens: l.replyTokens, spareTokens: l.spareTokens };
  }
  if (entry.keepAliveSeconds !== undefined) record.keepAliveSeconds = entry.keepAliveSeconds;
  record.who = entry.who;
  record.when = entry.when;
  if (entry.conversation !== undefined) record.conversation = entry.conversation;
  if (entry.call !== undefined) record.call = entry.call;
  if (entry.eval !== undefined) record.eval = entry.eval;
  record.usage = entry.usage ?? null;
  record.outcome = entry.outcome;
  if (entry.error) record.error = entry.call === undefined ? cut(entry.error) : entry.outcome;
  record.attachments = entry.attachments.map((a) => ({ path: a.path, bytes: a.bytes }));
  if (entry.search) {
    const { k1, b, found } = entry.search;
    record.search = { k1, b, found: found.map((f) => ({ path: f.path, first: f.first, lines: f.lines, rank: f.rank })) };
  }
  if (entry.pack) {
    record.pack = {
      hash: entry.pack.hash,
      blocks: entry.pack.blocks.map((b) => ({ name: b.name, items: b.items, tokens: b.tokens, budget: b.budget })),
      leftOut: entry.pack.leftOut.map((l) => ({ what: l.what, reason: l.reason })),
    };
  }
  if (entry.citations) {
    const c = entry.citations;
    record.citations = { total: c.total, cited: c.cited, partly: c.partly, general: c.general, heldBack: c.heldBack };
  }
  if (entry.unmasked) {
    const place = (m: BmoMaskedItem) => ({ file: m.file, line: m.line, ...(m.key !== undefined ? { key: m.key } : {}), kind: m.kind });
    record.unmasked = {
      sentAsIs: entry.unmasked.sentAsIs.map(place),
      notMasked: entry.unmasked.notMasked.map((m) => ({ ...place(m), entry: "pattern" in m.entry ? { pattern: m.entry.pattern } : { path: m.entry.path, key: m.entry.key } })),
    };
  }
  if (keepPrompts && entry.prompt && entry.call === undefined) record.prompt = { system: entry.prompt.system, user: entry.prompt.user };
  const file = path.join(dir, `${n}.json`);
  atomicWrite(file, JSON.stringify(record, null, 2) + "\n", 0o600);
  const all = [...nums, n];
  for (const old of all.slice(0, Math.max(0, all.length - RUNS_KEPT))) fs.rmSync(path.join(dir, `${old}.json`), { force: true });
  return file;
}
