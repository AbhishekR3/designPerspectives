/**
 * What a local runtime says about the settings' model (Wave 14a, COD-09): its context window, whether it is loaded, and how
 * much of it is on the GPU. Only Ollama is asked, at the settings' own address.
 *
 * The rules are those of the direct backend (providerBackend.ts): the address comes from the settings only, no redirects, a
 * capped answer, one short deadline. Only the model's name is sent: no prompt, no key, and nothing that loads a model
 * (`/api/show` and `/api/ps` read, they do not run). The address can be anything a person typed, so nothing of an answer is
 * repeated: numbers are taken from the places Ollama puts them (measured on 0.40.23, 2026-12-22), everything else is "not reported".
 */

import { isObj } from "../core/util.js";
import type { BmoRuntime } from "../shared/types.js";
import { WINDOW_LIMITS } from "./contextWindow.js";
import { readCapped, type DirectFetch } from "./providerBackend.js";
import { destination, effectiveModel, LLM_OFF, windowOf, type BmoSettings } from "./settings.js";

export interface RuntimeOptions {
  fetch?: DirectFetch;
  timeoutMs?: number;
}

const TIMEOUT_MS = 2_000;
/** The most of an answer that is read: `/api/show` was 29 KB, most of it the license text, and some models have a longer one. */
const MAX_ANSWER_BYTES = 1024 * 1024;

/** An answer of the runtime: its status and JSON (null: not JSON), or null when it could not be reached or read in time. */
type Answer = { status: number; json: unknown } | null;

async function ask(base: string, path: string, body: object | null, opts: RuntimeOptions): Promise<Answer> {
  try {
    const url = `${base}${path}`;
    const { host } = new URL(base);
    if (new URL(url).host !== host) return null;
    const doFetch: DirectFetch = opts.fetch ?? ((u, init) => fetch(u, init));
    const res = await doFetch(url, {
      method: body ? "POST" : "GET",
      headers: body ? { "content-type": "application/json" } : {},
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
      redirect: "error",
    });
    const text = await readCapped(res, MAX_ANSWER_BYTES, host);
    try {
      return { status: res.status, json: JSON.parse(text) };
    } catch {
      return { status: res.status, json: null };
    }
  } catch {
    return null;
  }
}

const askShow = (base: string, model: string, opts: RuntimeOptions) => ask(base, "/api/show", { model }, opts);

/**
 * The context window in an `/api/show` answer, or null: `model_info["<general.architecture>.context_length"]`; without that
 * key, the only `*.context_length` there is (a model with a second one, for its image part, says nothing certain).
 */
function windowIn(a: Answer): number | null {
  const info = a?.status === 200 && isObj(a.json) ? a.json.model_info : null;
  if (!isObj(info)) return null;
  const arch = info["general.architecture"];
  let key = typeof arch === "string" ? `${arch}.context_length` : "";
  if (!Object.hasOwn(info, key)) {
    const all = Object.keys(info).filter((k) => k.endsWith(".context_length"));
    if (all.length !== 1) return null;
    key = all[0]!;
  }
  const v = info[key];
  return typeof v === "number" && Number.isInteger(v) && v >= WINDOW_LIMITS.min && v <= WINDOW_LIMITS.max ? v : null;
}

/** Ollama's name for a model: "gemma3" means "gemma3:latest", and letter case does not count. The tag is after the last slash
 *  (a registry's host may have a port). No regular expression: the name can be a megabyte long, and any server can send it. */
const fullName = (m: string): string => (m.includes(":", m.lastIndexOf("/") + 1) ? m : `${m}:latest`).toLowerCase();

/** What `/api/ps` says about the model: `loaded` null when the answer is not in Ollama's shape. */
function loadedIn(a: Answer, model: string): Pick<BmoRuntime, "loaded" | "gpuPercent" | "loadedContext"> {
  const models = a?.status === 200 && isObj(a.json) ? a.json.models : null;
  if (!Array.isArray(models)) return { loaded: null, gpuPercent: null, loadedContext: null };
  const m = models.find((x) => isObj(x) && [x.name, x.model].some((n) => typeof n === "string" && fullName(n) === fullName(model))) as Record<string, unknown> | undefined;
  if (!m) return { loaded: false, gpuPercent: null, loadedContext: null };
  const { size, size_vram: vram, context_length: ctx } = m;
  const share = typeof size === "number" && size > 0 && typeof vram === "number" ? Math.round((vram / size) * 100) : NaN;
  return {
    loaded: true,
    gpuPercent: Number.isFinite(share) ? Math.min(100, Math.max(0, share)) : null,
    loadedContext: typeof ctx === "number" && Number.isInteger(ctx) && ctx > 0 && ctx <= WINDOW_LIMITS.max ? ctx : null,
  };
}

/**
 * The window Ollama reports for the settings' model, or null. Never throws. No call is made unless it can matter: "Use an LLM"
 * on, backend "direct", provider Ollama with a model and an allowed address, and no window typed for that model.
 */
export async function reportedWindow(s: BmoSettings, opts: RuntimeOptions = {}): Promise<number | null> {
  const base = destination(s);
  const model = effectiveModel(s);
  if (!s.enabled || s.backend !== "direct" || s.provider !== "ollama" || !model || !base || windowOf(s)?.source === "typed") return null;
  return windowIn(await askShow(base, model, opts));
}

/** The state of the settings' model in the local runtime, for the settings page and `dp bmo status --runtime`. Never throws; no call while "Use an LLM" is off. */
export async function readRuntime(s: BmoSettings, opts: RuntimeOptions = {}): Promise<BmoRuntime> {
  const model = effectiveModel(s);
  const base = destination(s);
  const none = (reason: string, window: number | null = null): BmoRuntime => ({ provider: s.provider ?? null, model, window, loaded: null, gpuPercent: null, loadedContext: null, reason });
  if (!s.enabled) return none(LLM_OFF);
  if (s.backend !== "direct") return none("Not asked: with these BMO settings dp calls no model itself.");
  if (!s.provider) return none("No provider is chosen in the BMO settings.");
  if (s.provider !== "ollama") return none("Not reported: only Ollama says it.");
  if (!model) return none("Name the model to use in the BMO settings.");
  if (!base) return none("The endpoint in the BMO settings is not allowed.");
  const { host } = new URL(base);
  const [show, ps] = await Promise.all([askShow(base, model, opts), ask(base, "/api/ps", null, opts)]);
  const unusable = (reason: string): BmoRuntime => ({ ...none(reason), unusable: true });
  if (!show && !ps) return unusable(`dp could not reach Ollama at ${host}, or it gave no answer in time.`);
  // Ollama's own 404 is {"error": "model '...' not found"}; a 404 in another shape comes from something else at that address.
  if (show?.status === 404 && isObj(show.json) && typeof show.json.error === "string") return unusable(`Ollama at ${host} has no model "${model}".`);
  const window = windowIn(show);
  const at = loadedIn(ps, model);
  if (at.loaded === null && window === null) {
    const reason = `The server at ${host} did not answer in the format Ollama uses.`;
    // With an answer that is at least JSON a run may still work: nothing here says it would not.
    return [show, ps].some((a) => a?.status === 200 && isObj(a.json)) ? none(reason) : unusable(reason);
  }
  if (at.loaded === null) return none("Ollama did not say whether the model is loaded.", window);
  // The window and the GPU share are shown from their own fields, so the sentence does not say them again.
  const reason = at.loaded ? "The model is loaded." : "The model is not loaded now: dp loads a model only when a run needs it.";
  return { provider: s.provider, model, window, ...at, reason };
}
