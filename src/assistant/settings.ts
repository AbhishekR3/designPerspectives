/**
 * BMO's server-side settings (plan section 5, owner answers 3 and 4): whether BMO may call a model itself,
 * which provider, model and endpoint, which stored credential, and the limits of a run. Who may run it is the project
 * permission `bmo.run` of each role (src/core/roles.ts); who may change these settings is the hub permission `bmo.settings`.
 *
 *   <hub or project>/.dp/bmo.json    mode 0600, next to `.dp/credentials.json` (SEC-06): the same folder the
 *                                    `CredentialStore` is given (the hub in a hub, else the project)
 *
 * Not in the sidecar and not in git: an engineer can edit a draft's sidecar, and an endpoint there would send
 * the key and the code excerpts to another host. Changed with `bmo.settings` only (the routes check that).
 *
 * Before Wave 26 the file also said who may run BMO: `allowedRoles` (and per hub project `projects.<id>.allowedRoles`).
 * Those fields are still read, and moved into the roles once (`migrateAllowedRoles`, run when a server that may write
 * starts): a preset role a list leaves out loses `bmo.run` in the affected project(s); then the file is written again
 * without them. Only that move, finished for every project the file covers, removes them: a settings change never sends
 * them (it is refused) and keeps them exactly as they are in the file (`writeSettings`), so the old restriction holds until
 * `bmo.run` has taken its place everywhere.
 *
 * The endpoint decides where the key and the code go, so it is the security core of this file:
 * - Claude API and OpenAI API: the host is pinned (api.anthropic.com, api.openai.com); `endpoint` is refused
 *   unless `allowCustomEndpoint: true` is also set;
 * - Ollama: `http://127.0.0.1:11434` by default; another endpoint is allowed;
 * - a server that speaks the OpenAI chat API (`openai-compatible`, Wave 14a): the person gives its address (a `/v1` at the
 *   end is accepted); one that is not this computer needs `allowCustomEndpoint: true` and a named credential;
 * - any endpoint is http(s) with no user name or password, query or fragment, and a host that is not loopback
 *   (127.0.0.0/8, ::1, localhost) must use https.
 * Claude Code on this computer (`claude-code`, COD-20) has no address and no key: dP starts the person's own program (claudeBackend.ts), once
 * somebody chose it here for this folder (claudeAccept.ts); an `endpoint` or a `credential` with it is refused.
 *
 * The key is only ever sent to the configured provider's host; Ollama gets no key, and an `openai-compatible` server gets one
 * only when the settings name the credential (`credential`): dp never picks one for an address a person typed.
 *
 * The command backend's `command` is read from this file, but counts only once it was accepted on this machine for this
 * folder (commandAccept.ts): a cloned or copied folder can bring a file with any command, and `routeFor` gives no route for one.
 */

import { createHash } from "node:crypto";
import { baseOf, checkServiceUrl, isLinkLocal, isLoopback } from "../core/hosts.js";
import fs from "node:fs";
import path from "node:path";
import { logError } from "../core/logContext.js";
import { ModelError } from "../core/modelEdits.js";
import { removePermission } from "../core/roles.js";
import { ensureGitignored } from "../core/users.js";
import { atomicWrite, isObj } from "../core/util.js";
import { DEFAULT_RUN_SECONDS } from "./backend.js";
import { choosesClaude, claudeReady } from "./claudeAccept.js";
import { isCommandAccepted, NOT_ACCEPTED } from "./commandAccept.js";
import type { CredentialStore } from "../core/credentials.js";
import { knownWindow, windowFor, windowKey, WINDOW_LIMITS, type WindowTarget } from "./contextWindow.js";
import { LLM_OFF, NEEDS_LLM } from "../shared/types.js";
import type { BmoWindow, FieldError, Role } from "../shared/types.js";

export { LLM_OFF, NEEDS_LLM };

export const BMO_SETTINGS_FILE = path.join(".dp", "bmo.json");
export const PROVIDERS = ["claude-code", "anthropic", "openai", "ollama", "openai-compatible"] as const;
export type Provider = (typeof PROVIDERS)[number];
/** The providers dP calls over HTTP itself. */
export type ApiProvider = Exclude<Provider, "claude-code">;
export const BACKENDS = ["handoff", "direct", "command"] as const;
export type BackendKind = (typeof BACKENDS)[number];
export const ROLES: readonly Role[] = ["architect", "engineer", "viewer"];

/** The host each cloud provider is pinned to, and Ollama's default address. An `openai-compatible` server has none: the person gives it; nor has Claude Code. */
export const PROVIDER_BASE = {
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com",
  ollama: "http://127.0.0.1:11434",
} as const satisfies Partial<Record<Provider, string>>;

/** The model used when the settings name none (a local server has no default: the person names its model). The one for the Claude API
 *  is the result of dp's comparison of three models (COD-10; "Choosing a model" in the user guide). */
export const DEFAULT_MODEL: Record<Provider, string | null> = {
  "claude-code": "claude-sonnet-5-6",
  anthropic: "claude-sonnet-5-6",
  openai: "gpt-6-astra",
  ollama: null,
  "openai-compatible": null,
};

/** Largest output a run may ask for (the cloud providers' current maximum). */
export const MAX_OUTPUT_LIMIT = 128_000;

/** The longest a model may be kept loaded after a run (seconds): a day. */
export const KEEP_ALIVE_MAX = 86_400;

/** The most windows the settings keep (one per model the person typed one for). */
export const CONTEXT_WINDOWS_MAX = 50;

export interface BmoSettings {
  /** "Use an LLM" (COD-10). Off: nothing builds a prompt, sends one or writes a handoff file; BMO's fixed commands still work. */
  enabled: boolean;
  backend: BackendKind;
  provider?: Provider;
  model?: string;
  /** Base address (scheme, host, optional port and path prefix); the provider's path is added to it. */
  endpoint?: string;
  /** Needed for an `endpoint` with the Claude API or the OpenAI API (a gateway or proxy of the team's own), and for an `openai-compatible` server that is not this computer. */
  allowCustomEndpoint?: boolean;
  /** Name in the credentials store; without it, the first usable credential of the provider (never for `openai-compatible`: no name, no key). */
  credential?: string;
  /**
   * The command backend (Wave 25b): the person's own agent program, as a list of arguments (no shell). dp runs it with the
   * prompt on its standard input (commandBackend.ts). Only ever this configured list: nothing from the model, the code or
   * a request is added to it. `timeoutSeconds`: the time for one run (default: the settings' `timeoutSeconds`).
   */
  command?: BmoCommand;
  /** Read from a file written before Wave 26 (the roles that could run BMO); moved into `bmo.run` once, never taken from a request. */
  allowedRoles?: Role[];
  /** Read from a file written before Wave 26 (per hub project `allowedRoles`); moved into `bmo.run` once, never taken from a request. */
  projects?: Record<string, { allowedRoles: Role[] }>;
  /** Digest budget per run (estimated tokens). */
  passBudgetTokens: number;
  /** Cap on the output tokens of a run (each task asks for its own amount; the lower one is used). */
  maxOutputTokens?: number;
  /** The context windows a person typed (tokens), by `windowKey` (contextWindow.ts): `<provider>/<model>`, `handoff` or
   *  `command/<hash of its arguments>`. Kept per model, so one typed for a model never counts for another. For Ollama it is also the cap on `num_ctx`. */
  contextWindows?: Record<string, number>;
  /** Ollama only: how long the model stays loaded after a run (seconds; 0: unloaded at once). Absent: not sent, Ollama's own setting counts. */
  keepAliveSeconds?: number;
  /** Time for one run, both attempts included (default `DEFAULT_RUN_SECONDS`). */
  timeoutSeconds: number;
  /** Prices the person entered (per million tokens, in their currency); there are no built-in prices. */
  pricePerMTok?: { input: number; output: number };
  /** Keep the prompt text in the run log (default false: prompts hold code excerpts). */
  keepPrompts: boolean;
  /** Claude API only: let the API answer a refusal with another model (server-side fallback, beta). Default true. */
  anthropicFallback: boolean;
}

/** The command backend's program and arguments (argv[0] a bare program name looked up on PATH, or an absolute path). */
export interface BmoCommand {
  argv: string[];
  timeoutSeconds?: number;
}

/** Limits of a configured command: arguments, characters per argument, and the timeout in seconds. */
export const COMMAND_LIMITS = { maxArgs: 32, maxArgChars: 4096, minTimeout: 5, maxTimeout: 1800 } as const;

export const DEFAULT_SETTINGS: BmoSettings = Object.freeze({
  enabled: true,
  backend: "handoff",
  passBudgetTokens: 100_000,
  timeoutSeconds: DEFAULT_RUN_SECONDS,
  keepPrompts: false,
  anthropicFallback: true,
}) as BmoSettings;

export const defaultSettings = (): BmoSettings => ({ ...DEFAULT_SETTINGS });

/** The fields a file written before Wave 26 may hold: dp reads them (to move them into the roles), keeps them as they are on
 *  every other write, and removes them only when the move has finished for every project. */
export const LEGACY_KEYS = ["allowedRoles", "projects"] as const;

/**
 * Room in a prompt for what is not the code digest: the fixed system text, the task's instructions and the model
 * as text. Measured on 2026-11-16 (estimated tokens, outside the digest): 3k–10k for the demo, 21k–30k with 300
 * more containers and 600 relationships. Half the budget is used when that is more, so the default budget keeps
 * its old limit (1.5 × 100k).
 */
export const RUN_HEADROOM_TOKENS = 32_000;

/** The size (estimated tokens) over which a run is refused as too large: the digest budget plus room for the rest. */
export const runTokenLimit = (passBudgetTokens: number): number => passBudgetTokens + Math.max(Math.ceil(passBudgetTokens / 2), RUN_HEADROOM_TOKENS);

const KEYS = new Set([
  "enabled",
  "backend",
  "provider",
  "model",
  "endpoint",
  "allowCustomEndpoint",
  "credential",
  "command",
  "allowedRoles",
  "projects",
  "passBudgetTokens",
  "maxOutputTokens",
  "contextWindows",
  "keepAliveSeconds",
  "timeoutSeconds",
  "pricePerMTok",
  "keepPrompts",
  "anthropicFallback",
]);
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,199}$/;
const CREDENTIAL_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const PROJECT_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

export { isLinkLocal, isLoopback };

/** What a person does to allow an address of their own: the page's box, or the option of the command. */
const ALLOW_CUSTOM = 'tick "Allow a custom endpoint" in the BMO settings, or give dp bmo set the option --allow-custom-endpoint';

/**
 * Check an endpoint for a provider. Returns the normalised base (no trailing slash) or an error message.
 * The rules are the same whether the endpoint is the default or a custom one, so a default can never be weaker.
 */
export function checkEndpoint(provider: ApiProvider, endpoint: string | undefined, allowCustom: boolean): { base: string } | { error: string } {
  if (provider === "openai-compatible" && endpoint === undefined) return { error: "Give the address of the server (for example http://127.0.0.1:8080)." };
  const raw = endpoint ?? PROVIDER_BASE[provider as keyof typeof PROVIDER_BASE];
  if (endpoint !== undefined && (provider === "anthropic" || provider === "openai") && !allowCustom) {
    return { error: `The ${provider === "anthropic" ? "Claude API" : "OpenAI API"} is reached at ${PROVIDER_BASE[provider]} only; for another endpoint, ${ALLOW_CUSTOM}.` };
  }
  try {
    const u = checkServiceUrl(raw, "endpoint");
    if (provider !== "openai-compatible") return { base: baseOf(u) };
    if (!allowCustom && !isLoopback(u.hostname)) return { error: `For a server that is not this computer (127.0.0.1, ::1, localhost), ${ALLOW_CUSTOM}.` };
    // These servers write their address with or without /v1; dp adds it to the path itself.
    return { base: baseOf(u).replace(/\/v1$/, "") };
  } catch (e) {
    if (e instanceof ModelError) return { error: e.message };
    throw e;
  }
}

function roles(v: unknown, at: string, errors: FieldError[]): Role[] | undefined {
  if (!Array.isArray(v) || v.some((r) => typeof r !== "string" || !(ROLES as readonly string[]).includes(r))) {
    errors.push({ pointer: at, message: `A list of roles: ${ROLES.join(", ")}.` });
    return undefined;
  }
  return [...new Set(v as Role[])];
}

function int(v: unknown, at: string, min: number, max: number, errors: FieldError[]): number | undefined {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    errors.push({ pointer: at, message: `A whole number from ${min} to ${max}.` });
    return undefined;
  }
  return v;
}

function bool(v: unknown, at: string, errors: FieldError[]): boolean | undefined {
  if (typeof v !== "boolean") {
    errors.push({ pointer: at, message: "true or false." });
    return undefined;
  }
  return v;
}

/**
 * A configured command, strictly: only `argv` and `timeoutSeconds`; 1 to 32 arguments of 1 to 4096 characters with no NUL
 * and no line break; argv[0] a bare program name (no `/`, not `.` or `..`) or a normalised absolute path (no `.` or `..`
 * segments). A relative path is refused: it would be looked up from the folder the command runs in.
 */
function parseCommand(v: unknown, errors: FieldError[]): BmoCommand | undefined {
  const shape = '{"argv": ["program", "argument", ...], "timeoutSeconds"?: n}';
  if (!isObj(v) || Object.keys(v).some((k) => k !== "argv" && k !== "timeoutSeconds")) {
    errors.push({ pointer: "/command", message: `Only ${shape}.` });
    return undefined;
  }
  const L = COMMAND_LIMITS;
  const argv = v.argv;
  if (!Array.isArray(argv) || argv.length < 1 || argv.length > L.maxArgs) {
    errors.push({ pointer: "/command/argv", message: `A list of 1 to ${L.maxArgs} arguments, the program first.` });
    return undefined;
  }
  let bad = false;
  argv.forEach((a, i) => {
    if (typeof a !== "string" || a.length < 1 || a.length > L.maxArgChars || a.includes("\0") || a.includes("\n") || a.includes("\r")) {
      errors.push({ pointer: `/command/argv/${i}`, message: `Text of 1 to ${L.maxArgChars} characters, on one line.` });
      bad = true;
    }
  });
  if (bad) return undefined;
  const program = argv[0] as string;
  if (program.startsWith("/")) {
    if (path.posix.normalize(program) !== program || program.endsWith("/") || program.split("/").some((seg) => seg === "." || seg === "..")) {
      errors.push({ pointer: "/command/argv/0", message: "An absolute path written plainly: no ./, ../, // or a / at the end." });
      return undefined;
    }
  } else if (program.includes("/") || program === "." || program === "..") {
    errors.push({ pointer: "/command/argv/0", message: "A program name (found on PATH) or an absolute path that starts with /; not a relative path." });
    return undefined;
  }
  const out: BmoCommand = { argv: [...(argv as string[])] };
  if (v.timeoutSeconds !== undefined) {
    const n = int(v.timeoutSeconds, "/command/timeoutSeconds", L.minTimeout, L.maxTimeout, errors);
    if (n === undefined) return undefined;
    out.timeoutSeconds = n;
  }
  return out;
}

/** The typed windows, strictly: each name a `windowKey` (a provider and a model name, `handoff` or `command/<hash>`), each value a
 *  whole number in `WINDOW_LIMITS`. Names are kept sorted, so the file reads the same whatever order they were typed in. */
function parseWindows(v: unknown, errors: FieldError[]): Record<string, number> | undefined {
  const shape = 'An object: "<provider>/<model>", "handoff" or "command/<hash of its arguments>" to a number of tokens.';
  if (!isObj(v)) {
    errors.push({ pointer: "/contextWindows", message: shape });
    return undefined;
  }
  const names = Object.keys(v).sort();
  if (names.length > CONTEXT_WINDOWS_MAX) {
    errors.push({ pointer: "/contextWindows", message: `At most ${CONTEXT_WINDOWS_MAX} windows.` });
    return undefined;
  }
  const out: [string, number][] = [];
  for (const k of names) {
    const at = `/contextWindows/${k.replace(/~/g, "~0").replace(/\//g, "~1")}`;
    const slash = k.indexOf("/");
    const named = k === "handoff" || /^command\/[0-9a-f]{16}$/.test(k) || (slash > 0 && (PROVIDERS as readonly string[]).includes(k.slice(0, slash)) && MODEL_RE.test(k.slice(slash + 1)));
    if (!named) errors.push({ pointer: at, message: shape });
    else {
      const n = int(v[k], at, WINDOW_LIMITS.min, WINDOW_LIMITS.max, errors);
      if (n !== undefined) out.push([k, n]);
    }
  }
  return out.length ? Object.fromEntries(out) : undefined;
}

/**
 * Strict reading of a settings object: unknown keys are refused, every field is checked, the endpoint rules
 * apply. Missing fields take their defaults. Returns the settings, or the field errors (JSON pointers).
 */
export function parseSettings(value: unknown): { settings?: BmoSettings; errors: FieldError[] } {
  const errors: FieldError[] = [];
  if (!isObj(value)) return { errors: [{ pointer: "", message: "The BMO settings must be a JSON object." }] };
  for (const k of Object.keys(value)) if (!KEYS.has(k)) errors.push({ pointer: `/${k}`, message: `Unknown setting "${k}".` });
  const s = defaultSettings();
  const v = value;
  if (v.enabled !== undefined) s.enabled = bool(v.enabled, "/enabled", errors) ?? false;
  if (v.backend !== undefined) {
    if (typeof v.backend === "string" && (BACKENDS as readonly string[]).includes(v.backend)) s.backend = v.backend as BackendKind;
    else errors.push({ pointer: "/backend", message: `One of: ${BACKENDS.join(", ")}.` });
  }
  if (v.provider !== undefined) {
    if (typeof v.provider === "string" && (PROVIDERS as readonly string[]).includes(v.provider)) s.provider = v.provider as Provider;
    else errors.push({ pointer: "/provider", message: `One of: ${PROVIDERS.join(", ")}.` });
  }
  if (v.model !== undefined) {
    if (typeof v.model === "string" && MODEL_RE.test(v.model)) s.model = v.model;
    else errors.push({ pointer: "/model", message: "A model name: letters, digits and . _ : / @ - (up to 200)." });
  }
  if (v.allowCustomEndpoint !== undefined) {
    const b = bool(v.allowCustomEndpoint, "/allowCustomEndpoint", errors);
    if (b !== undefined) s.allowCustomEndpoint = b;
  }
  if (v.endpoint !== undefined) {
    if (typeof v.endpoint !== "string" || !v.endpoint || v.endpoint.length > 500) errors.push({ pointer: "/endpoint", message: "A web address (up to 500 characters)." });
    else if (s.provider === undefined) errors.push({ pointer: "/endpoint", message: "An endpoint needs a provider." });
    else s.endpoint = v.endpoint;
  }
  if (s.provider === "claude-code") {
    for (const k of ["endpoint", "allowCustomEndpoint", "credential"] as const)
      if (v[k] !== undefined) errors.push({ pointer: `/${k}`, message: "Claude Code runs on this computer with its own sign-in: it takes no address and no credential." });
  } else if (s.provider !== undefined) {
    const c = checkEndpoint(s.provider, s.endpoint, s.allowCustomEndpoint === true);
    if ("error" in c) errors.push({ pointer: "/endpoint", message: c.error });
  }
  if (v.credential !== undefined) {
    if (typeof v.credential === "string" && CREDENTIAL_RE.test(v.credential)) s.credential = v.credential;
    else errors.push({ pointer: "/credential", message: "The name of a stored credential." });
  }
  if (v.command !== undefined) {
    const c = parseCommand(v.command, errors);
    if (c) s.command = c;
  }
  if (s.backend === "command" && !s.command && !errors.some((e) => e.pointer.startsWith("/command"))) {
    errors.push({ pointer: "/command", message: 'The command backend needs a command: {"argv": ["program", "argument", ...]}.' });
  }
  if (v.allowedRoles !== undefined) {
    const r = roles(v.allowedRoles, "/allowedRoles", errors);
    if (r) s.allowedRoles = r;
  }
  if (v.projects !== undefined) {
    if (!isObj(v.projects)) errors.push({ pointer: "/projects", message: 'An object: project ID to {"allowedRoles": [...]}.' });
    else {
      const projects: Record<string, { allowedRoles: Role[] }> = {};
      for (const [id, p] of Object.entries(v.projects)) {
        const at = `/projects/${id.replace(/~/g, "~0").replace(/\//g, "~1")}`;
        if (!PROJECT_RE.test(id)) errors.push({ pointer: at, message: "A project ID." });
        else if (!isObj(p) || Object.keys(p).some((k) => k !== "allowedRoles") || p.allowedRoles === undefined) errors.push({ pointer: at, message: 'Only {"allowedRoles": [...]}.' });
        else {
          const r = roles(p.allowedRoles, `${at}/allowedRoles`, errors);
          if (r) projects[id] = { allowedRoles: r };
        }
      }
      s.projects = projects;
    }
  }
  if (v.passBudgetTokens !== undefined) s.passBudgetTokens = int(v.passBudgetTokens, "/passBudgetTokens", 1_000, 2_000_000, errors) ?? s.passBudgetTokens;
  if (v.maxOutputTokens !== undefined) {
    const n = int(v.maxOutputTokens, "/maxOutputTokens", 256, MAX_OUTPUT_LIMIT, errors);
    if (n !== undefined) s.maxOutputTokens = n;
  }
  if (v.contextWindows !== undefined) {
    const w = parseWindows(v.contextWindows, errors);
    if (w) s.contextWindows = w;
  }
  if (v.keepAliveSeconds !== undefined) {
    const n = int(v.keepAliveSeconds, "/keepAliveSeconds", 0, KEEP_ALIVE_MAX, errors);
    if (n !== undefined) s.keepAliveSeconds = n;
  }
  if (v.timeoutSeconds !== undefined) s.timeoutSeconds = int(v.timeoutSeconds, "/timeoutSeconds", 1, 3_600, errors) ?? s.timeoutSeconds;
  if (v.pricePerMTok !== undefined) {
    const p = v.pricePerMTok;
    const ok = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 10_000;
    if (!isObj(p) || Object.keys(p).some((k) => k !== "input" && k !== "output") || !ok(p.input) || !ok(p.output)) {
      errors.push({ pointer: "/pricePerMTok", message: '{"input": n, "output": n}: prices per million tokens, 0 to 10000.' });
    } else s.pricePerMTok = { input: p.input as number, output: p.output as number };
  }
  if (v.keepPrompts !== undefined) s.keepPrompts = bool(v.keepPrompts, "/keepPrompts", errors) ?? false;
  if (v.anthropicFallback !== undefined) s.anthropicFallback = bool(v.anthropicFallback, "/anthropicFallback", errors) ?? true;
  return errors.length ? { errors } : { settings: s, errors };
}

/** The raw text of the settings file, or null when there is none (the credential backup keeps it as it is). */
export function readSettingsText(root: string): string | null {
  try {
    return fs.readFileSync(settingsFile(root), "utf-8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

const settingsFile = (root: string) => path.join(path.resolve(root), BMO_SETTINGS_FILE);

/** The settings of a hub or project folder (defaults when there is no file). Throws `ModelError` for a bad file. */
export function readSettings(root: string): BmoSettings {
  const file = settingsFile(root);
  let text: string;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return defaultSettings();
    throw e;
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new ModelError(`${BMO_SETTINGS_FILE} is not valid JSON.`);
  }
  const { settings, errors } = parseSettings(doc);
  if (!settings) throw new ModelError(`${BMO_SETTINGS_FILE}: ${errors.map((e) => `${e.pointer || "/"}: ${e.message}`).join("; ")}`);
  // dp writes `enabled` every time; a file without it was written while "off" was the default (0.6.0 and
  // earlier left the default out), so it keeps meaning off. With no file at all, LLM use is on.
  if (isObj(doc) && !("enabled" in doc)) settings.enabled = false;
  return settings;
}

/** `enabled` and what differs from the defaults are written, in a fixed key order (`readSettings` reads a file without
 *  `enabled` as off). The fields of before Wave 26 (`allowedRoles`, `projects`) are written only as `legacy` gives them
 *  (kept from the file, or what is left of them after a move that did not finish). */
function toFile(s: BmoSettings, legacy: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const d = DEFAULT_SETTINGS;
  for (const k of KEYS) {
    if ((LEGACY_KEYS as readonly string[]).includes(k)) {
      if (legacy[k] !== undefined) out[k] = legacy[k];
      continue;
    }
    const v = s[k as keyof BmoSettings];
    if (v === undefined) continue;
    if (k === "enabled") {
      out[k] = v;
      continue;
    }
    if (v === d[k as keyof BmoSettings]) continue;
    out[k] = v;
  }
  return out;
}

/**
 * The fields of before Wave 26 as the file at `root` holds them (raw values, to write back unchanged), and as read. Empty
 * when there is no file or it has none. ModelError when the file may hold them but they cannot be read (text that is not
 * JSON but names `allowedRoles`, or fields that are not valid): writing over it would drop a restriction nobody moved.
 */
function legacyOnDisk(root: string): { raw: Record<string, unknown>; parsed: Pick<BmoSettings, (typeof LEGACY_KEYS)[number]> } {
  const text = readSettingsText(root);
  if (text === null) return { raw: {}, parsed: {} };
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    doc = null;
  }
  const fix = `remove or fix "allowedRoles" (and "projects") in ${BMO_SETTINGS_FILE} by hand first, or start a server that may write so they move into the roles' \`bmo.run\``;
  if (!isObj(doc)) {
    if (text.includes("allowedRoles")) throw new ModelError(`${BMO_SETTINGS_FILE} is not valid JSON and may still say who may run BMO (from before Wave 26): ${fix}.`);
    return { raw: {}, parsed: {} };
  }
  const raw: Record<string, unknown> = {};
  for (const k of LEGACY_KEYS) if (doc[k] !== undefined) raw[k] = doc[k];
  if (!Object.keys(raw).length) return { raw, parsed: {} };
  const { settings, errors } = parseSettings(raw);
  if (!settings)
    throw new ModelError(`${BMO_SETTINGS_FILE} says who may run BMO (from before Wave 26) in a form that is not valid (${errors.map((e) => `${e.pointer}: ${e.message}`).join("; ")}): ${fix}.`);
  return { raw, parsed: { allowedRoles: settings.allowedRoles, projects: settings.projects } };
}

/**
 * Check and write the settings (atomic, mode 0600, in a 0700 folder; `.dp/` is added to .gitignore). The fields of before
 * Wave 26 (`allowedRoles`, `projects`) are never taken from `input`: they are kept exactly as the file holds them, since
 * only `migrateAllowedRoles`, once it has finished for every project, may remove them. The settings returned are what
 * the file now says (the kept fields included).
 */
export function writeSettings(root: string, input: unknown): BmoSettings {
  const { settings, errors } = parseSettings(input);
  if (!settings) throw new ModelError(errors.map((e) => `${e.pointer || "/"}: ${e.message}`).join("; "));
  for (const k of LEGACY_KEYS) delete settings[k];
  const kept = legacyOnDisk(root);
  const file = settingsFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  atomicWrite(file, JSON.stringify(toFile(settings, kept.raw), null, 2) + "\n", 0o600);
  ensureGitignored(root);
  for (const k of LEGACY_KEYS) if (kept.parsed[k] !== undefined) Object.assign(settings, { [k]: kept.parsed[k] });
  return settings;
}

/** Throws a `ModelError` unless `text` is a valid settings file (used before a backup is written or restored). */
export function checkSettingsText(text: string): void {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ModelError("The BMO settings in this backup are not valid: the text is not JSON.");
  }
  const { settings, errors } = parseSettings(value);
  if (!settings) throw new ModelError(`The BMO settings in this backup are not valid: ${errors.map((e) => `${e.pointer || "/"}: ${e.message}`).join("; ")}`);
}

/** Like `writeSettings`, but keeps the bytes of `text` as they are (a restored file compares "same" afterwards). */
export function writeSettingsText(root: string, text: string): void {
  checkSettingsText(text);
  const file = settingsFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  atomicWrite(file, text, 0o600);
  ensureGitignored(root);
}

// ------------------------------------------------------------------ what a run needs

/** The credentials store as BMO uses it (a `CredentialStore`, or a stand-in in tests). */
export type Credentials = Pick<CredentialStore, "list" | "get">;

/** The command a run of the command backend uses, with its timeout in seconds (the command's own, else the settings'), or null. */
export const effectiveCommand = (s: BmoSettings): { argv: string[]; timeoutSeconds: number } | null =>
  s.backend === "command" && s.command ? { argv: [...s.command.argv], timeoutSeconds: s.command.timeoutSeconds ?? s.timeoutSeconds } : null;

/** The model a run uses: the one named, or the provider's default (null: none, a local server needs one). */
export const effectiveModel = (s: BmoSettings): string | null => (s.provider ? (s.model ?? DEFAULT_MODEL[s.provider]) : null);

/** A short hash of a command's arguments (not its timeout): the model it runs is one of them, so its window belongs to the whole list. */
const argvId = (argv: readonly string[]): string => createHash("sha256").update(JSON.stringify(argv), "utf-8").digest("hex").slice(0, 16);

/** What decides the context window with these settings (contextWindow.ts). */
export const windowTarget = (s: BmoSettings): WindowTarget => ({ backend: s.backend, provider: s.provider ?? null, model: effectiveModel(s), command: s.command ? argvId(s.command.argv) : null });

/** The context window of the model these settings use; `reported`: what the local runtime says of it (localRuntime.ts). Null: "limit not set". */
export const windowOf = (s: BmoSettings, reported: number | null = null): BmoWindow | null => windowFor(windowTarget(s), s.contextWindows, reported);

/** What a run is planned with for the context window: the window, and the caps on the reply besides the task's own (`limitsFor`). */
export interface WindowOptions {
  window: BmoWindow | null;
  replyCaps: { settings: number | null; model: number | null };
}

/**
 * The window and the reply caps of a run with these settings: the one way every caller finds them. `handoff`: the prompt is
 * written for the person's own agent, whatever the settings' backend is, so the window typed for `handoff` counts. The settings'
 * `maxOutputTokens` caps the reply only where dp makes the call: an agent of the person's own never hears of it.
 */
export function windowOptionsOf(s: BmoSettings, o: { reported?: number | null; handoff?: boolean } = {}): WindowOptions {
  const t: BmoSettings = o.handoff ? { ...s, backend: "handoff" } : s;
  const model = effectiveModel(t);
  const known = t.backend === "direct" && t.provider && model ? knownWindow(t.provider, model) : null;
  return { window: windowOf(t, o.reported ?? null), replyCaps: { settings: t.backend === "direct" ? (t.maxOutputTokens ?? null) : null, model: known?.output ?? null } };
}

/** The base address a run goes to (checked again), or null without a provider, with a bad endpoint, or with Claude Code (a program and no address). */
export function destination(s: BmoSettings): string | null {
  if (!s.provider || s.provider === "claude-code") return null;
  const c = checkEndpoint(s.provider, s.endpoint, s.allowCustomEndpoint === true);
  return "base" in c ? c.base : null;
}

/** Whether a run needs no key with these settings: Claude Code (its own sign-in), Ollama, and an `openai-compatible` server on this computer when no
 *  credential is named. */
export function needsNoKey(s: BmoSettings): boolean {
  if (s.provider === "ollama" || s.provider === "claude-code") return true;
  if (s.provider !== "openai-compatible" || s.credential) return false;
  const base = destination(s);
  return base !== null && isLoopback(new URL(base).hostname);
}

/** The stored credential a run would use (name only; never the value), and whether it can be read. */
export function credentialFor(s: BmoSettings, creds: Credentials): { name: string; usable: boolean } | null {
  if (!s.provider || s.provider === "ollama" || s.provider === "claude-code") return null;
  // The address is one a person typed: only the credential they named for it goes there, never one dp picks.
  if (s.provider === "openai-compatible" && !s.credential) return null;
  let list;
  try {
    list = creds.list().credentials;
  } catch {
    return null;
  }
  if (s.credential) {
    const c = list.find((x) => x.name === s.credential);
    return c ? { name: c.name, usable: c.provider === s.provider && !c.locked } : null;
  }
  const c = list.find((x) => x.provider === s.provider && !x.locked);
  return c ? { name: c.name, usable: true } : null;
}

/** The roles a settings file of before Wave 26 let run BMO, in a hub project or overall; null: the file has no such list
 *  (the usual case once `migrateAllowedRoles` has run). */
export const legacyAllowedRoles = (s: BmoSettings, project?: string | null): Role[] | null => (project && s.projects?.[project] ? s.projects[project].allowedRoles : (s.allowedRoles ?? null));

/**
 * Whether BMO may run directly now: LLM use on (`enabled`, else `LLM_OFF`), backend "direct", a provider and a model, a valid endpoint, and a usable
 * credential (Ollama needs none; Claude Code has to be on this computer and chosen here for `root`). Who may run it is `bmo.run`, checked by the
 * route. BMO is on by default but the backend is "handoff", so a reason that means "no LLM is connected" starts with `NEEDS_LLM`.
 */
export function canRun(s: BmoSettings, creds: Credentials, root?: string): { ok: true } | { ok: false; reason: string } {
  if (!s.enabled) return { ok: false, reason: LLM_OFF };
  if (s.backend === "command") return { ok: false, reason: "BMO runs your own agent program (the command backend); dP calls no model itself." };
  if (s.backend !== "direct") return { ok: false, reason: `${NEEDS_LLM} BMO hands prompts to your own coding agent; dP calls no model.` };
  if (!s.provider) return { ok: false, reason: `${NEEDS_LLM} No provider is chosen in the BMO settings.` };
  if (!effectiveModel(s)) return { ok: false, reason: `${NEEDS_LLM} Name the model to use in the BMO settings.` };
  if (s.provider === "claude-code") {
    const r = claudeReady(root);
    return r.ok ? { ok: true } : r;
  }
  if (!destination(s)) return { ok: false, reason: "The endpoint in the BMO settings is not allowed." };
  if (!needsNoKey(s)) {
    const c = credentialFor(s, creds);
    if (!c && s.provider === "openai-compatible" && !s.credential)
      return { ok: false, reason: `${NEEDS_LLM} The server is not this computer, so name the stored credential to use for it in the BMO settings.` };
    if (!c) return { ok: false, reason: `${NEEDS_LLM} ${s.credential ? `There is no credential "${s.credential}".` : `There is no stored credential for ${s.provider}.`}` };
    if (!c.usable) return { ok: false, reason: `The credential "${c.name}" cannot be used (another provider, or sealed with another key: DP_SECRET_KEY or dP's key file).` };
  }
  return { ok: true };
}

/** How BMO reaches an LLM now (Wave 25a): `direct` (dp calls the provider), `handoff` (dp writes the prompt to a file for the
 *  person's own agent or chat app and reads the answer back), `command` (Wave 25b: dp runs the person's own agent program,
 *  `command` in the settings) or `none`. */
export type BmoRoute = "direct" | "handoff" | "command" | "none";

/**
 * The route the settings give, and whether it is ready (settings only: who may run BMO is `bmo.run`, checked by the route).
 * LLM use off: `none` with LLM_OFF. Backend direct: `direct` when `canRun` passes, else `none` with its reason. Backend
 * handoff: `handoff`, always ready (dp calls nothing; the answer comes back by file or paste). Backend command: `command`
 * when a command is set (the parse refuses the backend without one) and was accepted on this machine for `root` (the folder
 * holding `.dp/bmo.json`), else `none` with the reason (NOT_ACCEPTED when it was not accepted).
 */
export function routeFor(s: BmoSettings, creds: Credentials, root: string): { route: BmoRoute; ready: { ok: true } | { ok: false; reason: string } } {
  if (!s.enabled) return { route: "none", ready: { ok: false, reason: LLM_OFF } };
  if (s.backend === "handoff") return { route: "handoff", ready: { ok: true } };
  if (s.backend === "command") {
    if (!s.command) return { route: "none", ready: { ok: false, reason: `${NEEDS_LLM} No command is set in the BMO settings.` } };
    // A command counts only when it was accepted on this machine for this folder (commandAccept.ts): one a cloned or copied
    // folder brought in its `.dp/bmo.json` is no route.
    return isCommandAccepted(root, s) ? { route: "command", ready: { ok: true } } : { route: "none", ready: { ok: false, reason: NOT_ACCEPTED } };
  }
  const r = canRun(s, creds, root);
  return r.ok ? { route: "direct", ready: r } : { route: "none", ready: r };
}

/**
 * Whether the person told dp about an LLM, so a page or `dp scan` may say how much it would read (COD-17). The handoff is always
 * ready, on a fresh install too, so it counts only with a context window typed for it.
 */
export function llmConfigured(s: BmoSettings, creds: Credentials, root: string): boolean {
  const { route } = routeFor(s, creds, root);
  return route === "direct" || route === "command" || (route === "handoff" && windowOf(s) !== null);
}

/**
 * The guard of every path that writes a prompt for the person's own agent (the Import page's handoff, `dp scan --prompt`):
 * the settings under `root` (the hub's in a hub), refused with `LLM_OFF` when "Use an LLM" is off. Call it before anything
 * is built or written. A settings file that cannot be read is refused too (its ModelError).
 */
export function requireLlmOn(root: string): BmoSettings {
  const s = readSettings(root);
  if (!s.enabled) throw new ModelError(LLM_OFF);
  return s;
}

export interface BmoPublicStatus {
  enabled: boolean;
  backend: BackendKind;
  provider: Provider | null;
  model: string | null;
  /** Host (and port) the prompt would go to, or null. */
  host: string | null;
  /** The stored credential's name (names are listed by the credentials API too); never its value or hint. */
  credential: string | null;
  hasCredential: boolean;
  passBudgetTokens: number;
  maxOutputTokens: number | null;
  /** The name the window is typed under in `contextWindows`, or null while no model or command is chosen. */
  windowKey: string | null;
  /** The window dp knows without a call (typed, or its table); null: not set. */
  window: BmoWindow | null;
  timeoutSeconds: number;
  pricePerMTok: { input: number; output: number } | null;
}

/** What a client may see of the settings: never a key or anything derived from one. */
export function publicStatus(s: BmoSettings, creds: Credentials): BmoPublicStatus {
  const base = destination(s);
  const c = credentialFor(s, creds);
  return {
    enabled: s.enabled,
    backend: s.backend,
    provider: s.provider ?? null,
    model: effectiveModel(s),
    host: base ? new URL(base).host : null,
    credential: c?.name ?? null,
    hasCredential: needsNoKey(s) || !!c?.usable,
    passBudgetTokens: s.passBudgetTokens,
    maxOutputTokens: s.maxOutputTokens ?? null,
    windowKey: windowKey(windowTarget(s)),
    window: windowOf(s),
    timeoutSeconds: s.timeoutSeconds,
    pricePerMTok: s.pricePerMTok ? { ...s.pricePerMTok } : null,
  };
}

/**
 * Cost of a run from the prices the person entered (null when none were entered: no built-in prices; null with Claude Code too, whose runs count
 * toward the limits of a plan).
 * `usage`: the run's token counts, or an estimate of input tokens (a number) before the run.
 */
export function estimateCost(s: BmoSettings, usage: { inputTokens?: number; outputTokens?: number } | number): { input: number; output: number; total: number } | null {
  if (!s.pricePerMTok || choosesClaude(s)) return null;
  const u = typeof usage === "number" ? { inputTokens: usage, outputTokens: 0 } : usage;
  const input = ((u.inputTokens ?? 0) * s.pricePerMTok.input) / 1_000_000;
  const output = ((u.outputTokens ?? 0) * s.pricePerMTok.output) / 1_000_000;
  return { input, output, total: input + output };
}

// ------------------------------------------------------------------ the move of `allowedRoles` into `bmo.run` (Wave 26)

/**
 * Once, when a server that may write starts: a settings file of before Wave 26 whose `allowedRoles` (overall, or per hub
 * project) leaves out a preset role takes `bmo.run` from that role in the affected projects (their `roles.json` and the
 * accepted copy, src/core/roles.ts `removePermission`), then is written again without the old fields, so it never runs
 * twice. `root`: the folder holding `.dp/bmo.json` (the hub, or the project); `projects`: every project that file
 * serves (ID null: a single project).
 *
 * A project that cannot be moved (its accepted roles cannot be used, or cannot be written; logged) keeps the move
 * unfinished: the old fields stay, so the BMO route keeps refusing there the roles the old list leaves out
 * (`legacyAllowedRoles`), and the next start tries again. In a hub, each project that was moved is recorded in the file
 * as `projects.<id>.allowedRoles` with all three roles: the old list no longer refuses anyone there (`bmo.run` decides),
 * and a later try takes nothing from its roles again (a person may have given `bmo.run` back meanwhile). A single project
 * has nothing to record: its file stays as it is. Returns the projects whose roles changed.
 */
export function migrateAllowedRoles(root: string, projects: readonly { id: string | null; root: string }[]): string[] {
  let s: BmoSettings;
  let raw: unknown;
  try {
    const text = readSettingsText(root);
    if (text === null) return [];
    raw = JSON.parse(text);
    s = readSettings(root);
  } catch {
    return []; // a file that cannot be read is reported by the BMO routes and changes nothing here
  }
  if (!isObj(raw) || !LEGACY_KEYS.some((k) => k in raw)) return [];
  const changed: string[] = [];
  const done: string[] = [];
  let failed = false;
  for (const p of projects) {
    const allowed = legacyAllowedRoles(s, p.id) ?? ROLES;
    const left = ROLES.filter((r) => !allowed.includes(r));
    if (left.length) {
      try {
        if (removePermission(p.root, left, "bmo.run")) changed.push(p.id ?? path.resolve(p.root));
      } catch (e) {
        failed = true;
        logError(
          `designPerspectives: could not move BMO's allowedRoles into the roles of ${p.id ?? p.root} (BMO keeps refusing there the roles it leaves out; the next start tries again): ${(e as Error).message}`,
        );
        continue;
      }
    }
    if (p.id !== null) done.push(p.id);
  }
  const file = settingsFile(root);
  if (!failed) {
    atomicWrite(file, JSON.stringify(toFile(s), null, 2) + "\n", 0o600);
    return changed;
  }
  const everyone = (id: string) => ROLES.every((r) => s.projects?.[id]?.allowedRoles.includes(r));
  const record = done.filter((id) => !everyone(id));
  if (!record.length) return changed;
  const projectsLeft: Record<string, { allowedRoles: Role[] }> = { ...(s.projects ?? {}) };
  for (const id of record) projectsLeft[id] = { allowedRoles: [...ROLES] };
  atomicWrite(file, JSON.stringify(toFile(s, { allowedRoles: s.allowedRoles, projects: projectsLeft }), null, 2) + "\n", 0o600);
  return changed;
}
