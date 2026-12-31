/**
 * The context window of the model BMO uses (Wave 14a, COD-09): how much it can read and write in one request, where dp
 * knows that from, and what a run may therefore send. Pure: no file, no network (`localRuntime.ts` asks a local server).
 *
 * The window is found in this order, and the first one counts:
 *   1. typed: `contextWindows` in the BMO settings, kept per model, so a window typed for one model never counts for another;
 *   2. reported: what the local runtime says about the model (Ollama only);
 *   3. table: `KNOWN_WINDOWS`, the published windows of known model ids of the two cloud APIs;
 *   4. none: "limit not set". dp then refuses at the settings' budget as before, and never on the window.
 *
 * What a run may send with a window: the window, minus the tokens kept for the reply, minus a margin for the estimate
 * (dp counts bytes ÷ 4, not the model's own tokens). `limitsFor` is the only place that works this out (it needs no plan, so
 * Wave 33 can split work with it), and `tooLargeText` the only text that refuses a prompt for its size.
 */

import type { BmoRunLimits, BmoWindow, BmoWindowSource } from "../shared/types.js";

/** The limits of a window a person may type (tokens). */
export const WINDOW_LIMITS = { min: 1_024, max: 10_000_000 } as const;

/** Where a window was found, in words that follow its number. */
export const WINDOW_SOURCE_WORDS: Record<BmoWindowSource, string> = {
  typed: "set in the BMO settings",
  reported: "reported by Ollama",
  table: "from dP's table of known models",
};

/** The published limits of a model: its context window and the most it can write in one reply (tokens). */
export interface KnownWindow {
  window: number;
  output: number;
}

const M1: KnownWindow = { window: 1_000_000, output: 128_000 };
/** Claude Code reaches the same models as the API; for the ones dP offers with it, it reports these limits itself (2.1.358, 2026-12-30). */
const CLAUDE_CODE = { "claude-sonnet-5-6": M1, "claude-opus-5-6": M1, "claude-haiku-5-5": M1 } as const;
const GPT6: KnownWindow = { window: 1_050_000, output: 128_000 };
const GPT41: KnownWindow = { window: 1_047_576, output: 32_768 };
const GPT4O: KnownWindow = { window: 128_000, output: 16_384 };

/**
 * The published windows, by provider and exact model id; checked against the vendors' model pages on 2026-12-22
 * (platform.claude.com/docs, developers.openai.com/api/docs/models). An id that is not here (a dated snapshot, a newer model)
 * has no known window: a person can type one.
 */
export const KNOWN_WINDOWS: Readonly<Record<string, Readonly<Record<string, KnownWindow>>>> = {
  "claude-code": CLAUDE_CODE,
  anthropic: {
    "claude-fable-5-2": M1,
    "claude-fable-5-1": M1,
    "claude-fable-5": M1,
    "claude-mythos-5-2": M1,
    "claude-mythos-5-1": M1,
    "claude-mythos-5": M1,
    "claude-opus-5-6": M1,
    "claude-opus-5-5": M1,
    "claude-opus-5": M1,
    "claude-opus-4-8": M1,
    "claude-opus-4-7": M1,
    "claude-opus-4-6": M1,
    "claude-sonnet-5-6": M1,
    "claude-sonnet-5-5": M1,
    "claude-sonnet-5": M1,
    "claude-sonnet-4-6": M1,
    "claude-haiku-5-5": M1,
    "claude-haiku-4-5": { window: 200_000, output: 64_000 },
  },
  openai: {
    "gpt-6.3-astra": GPT6,
    "gpt-6.2-sol": GPT6,
    "gpt-6-astra": GPT6,
    "gpt-6-luna": GPT6,
    "gpt-4.1": GPT41,
    "gpt-4.1-mini": GPT41,
    "gpt-4.1-nano": GPT41,
    "gpt-4o": GPT4O,
    "gpt-4o-mini": GPT4O,
  },
};

const own = <T>(o: Readonly<Record<string, T>> | undefined, k: string): T | undefined => (o && Object.hasOwn(o, k) ? o[k] : undefined);

/** The published limits of a model, or null when dp does not know the id. */
export const knownWindow = (provider: string, model: string): KnownWindow | null => own(own(KNOWN_WINDOWS, provider), model) ?? null;

/** What decides a window: how BMO reaches the model, and which model it is. */
export interface WindowTarget {
  backend: "handoff" | "direct" | "command";
  provider?: string | null;
  model?: string | null;
  /** The command backend: a short hash of the argument list (settings.ts), so a window typed for one command never counts for another. */
  command?: string | null;
}

/** The name of the window of the person's own agent or chat app, which counts for every prompt written for it, whatever the backend is. */
export const HANDOFF_KEY = "handoff";

/**
 * The name a window is typed under in `contextWindows`: `<provider>/<model>` for a model dp calls, `handoff` for the person's
 * own agent or chat app, `command/<hash of its arguments>` for their own agent program (its model is one of the arguments).
 * Null: no model or command is chosen yet, so there is nothing to type it for.
 */
export function windowKey(t: WindowTarget): string | null {
  if (t.backend === "handoff") return HANDOFF_KEY;
  if (t.backend === "command") return t.command ? `command/${t.command}` : null;
  return t.provider && t.model ? `${t.provider}/${t.model}` : null;
}

/** The window that counts for a target, by the order above; null: "limit not set". `reported`: what the local runtime said. */
export function windowFor(t: WindowTarget, typed: Readonly<Record<string, number>> | undefined, reported: number | null = null): BmoWindow | null {
  const key = windowKey(t);
  if (key === null) return null;
  const mine = own(typed, key);
  if (mine !== undefined) return { tokens: mine, source: "typed" };
  if (t.backend !== "direct") return null;
  if (reported !== null && t.provider === "ollama") return { tokens: reported, source: "reported" };
  const known = knownWindow(t.provider!, t.model!);
  return known ? { tokens: known.window, source: "table" } : null;
}

/**
 * What a run of a task may send and get back with a window. The reply gets the lowest of what the task asks for, the settings' `maxOutputTokens`, what the model
 * can write (the table) and a quarter of the window; a tenth of the window stays free for the estimate; the prompt gets the rest.
 */
export function limitsFor(window: BmoWindow, caps: { task: number; settings?: number | null; model?: number | null }): BmoRunLimits {
  const replyTokens = Math.max(1, Math.min(caps.task, caps.settings ?? Infinity, caps.model ?? Infinity, Math.floor(window.tokens / 4)));
  const spareTokens = Math.ceil(window.tokens / 10);
  return { window: { tokens: window.tokens, source: window.source }, inputTokens: Math.max(0, window.tokens - replyTokens - spareTokens), replyTokens, spareTokens };
}

const fmt = (n: number): string => n.toLocaleString("en-US");

/** A prompt that is too large, as data (`BmoError.tooLarge`): the estimate, the limit it is over (null: the model's own server
 *  refused it and gave no number), the limits a known window gives (null: the limit is the settings' budget), what to narrow
 *  for the task (a whole sentence), what did not go in although the task is about it and, when the model's own server refused
 *  the prompt, the lower window to try. */
export interface TooLarge {
  estTokens: number;
  limit: number | null;
  limits: BmoRunLimits | null;
  narrow: string;
  noRoomFor?: string;
  suggestedWindow?: number;
}

/** Why a prompt is refused for its size, before anything is sent, in one text for every route (the preview shows it too). */
export function tooLargeText(p: TooLarge & { limit: number }): string {
  const size = `The prompt is about ${fmt(p.estTokens)} tokens`;
  if (!p.limits)
    return `${size}; a run takes at most ${fmt(p.limit)} (the budget in the BMO settings plus room for the fixed text and the model). ${p.narrow} Or have the budget raised in the BMO settings.`;
  const w = p.limits.window;
  const what = p.noRoomFor
    ? `There is no room for ${p.noRoomFor}: the prompt is about ${fmt(p.estTokens)} tokens without it, and at most ${fmt(p.limit)} fit`
    : `${size}, and at most ${fmt(p.limit)} fit`;
  return `${what}. The model's context window is ${fmt(w.tokens)} tokens (${WINDOW_SOURCE_WORDS[w.source]}), less ${fmt(p.limits.replyTokens)} for the reply and ${fmt(p.limits.spareTokens)} as a margin. ${p.narrow} Or use a model with a larger context window.`;
}

/** The window to try after the model's own server said a prompt was too long: the server's number when it gave a usable one
 *  that is lower, else 80% of the current window; null when there is no lower window to suggest. */
export function suggestedWindow(current: number | null, server: number | null = null): number | null {
  const usable = (n: number) => Number.isInteger(n) && n >= WINDOW_LIMITS.min && n <= WINDOW_LIMITS.max;
  if (server !== null && usable(server) && (current === null || server < current)) return server;
  if (current === null) return null;
  const lower = Math.floor((current * 0.8) / 256) * 256;
  return usable(lower) && lower < current ? lower : null;
}
