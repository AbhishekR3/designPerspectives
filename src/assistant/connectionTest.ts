/**
 * The connection test for a stored credential (Wave 23): one request to the provider, no retry, that says
 * whether the key is accepted. It sends the model-list request: one free call (the model list, no tokens).
 * The key goes only to the provider's pinned address (Ollama, which gets none: the address in the BMO settings when they name
 * one; a server that speaks the OpenAI chat API: the address the BMO settings pair with exactly this credential, else no call
 * is made), redirects are not followed, and nothing in the answer, a log or an error holds the value.
 *
 * A git token (github, gitlab, other; Wave 17c) is tested by git itself: `git ls-remote` with this token only, at the remote it was
 * chosen for (DRF-07), and at no other address.
 */

import { ModelError } from "../core/modelEdits.js";
import type { CredentialStore } from "../core/credentials.js";
import { testGitToken } from "../core/gitPush.js";
import { GIT_TOKENS, isGitTokenProvider, NO_TOKEN_HOST } from "../shared/gitTokens.js";
import type { CredentialProvider, CredentialTestAnswer, CredentialTestResult } from "../shared/types.js";
import { choosesClaude, claudeReady } from "./claudeAccept.js";
import { testChosenClaude } from "./claudeBackend.js";
import { ANTHROPIC_VERSION, cleanError, keyAskedFor, NAME_A_CREDENTIAL, readCapped, type DirectFetch } from "./providerBackend.js";
import { credentialFor, destination, effectiveModel, needsNoKey, PROVIDER_BASE, readSettings, type BmoSettings } from "./settings.js";

export interface TestRequest {
  base: string;
  path: string;
  headers: Record<string, string>;
}

export interface Tester {
  /** The provider's name in sentences. */
  label: string;
  /** Where the test of the stored credential `name` goes; null: nowhere, since the BMO settings (`s`; null: they cannot be read) pair no address with it. */
  base(s: BmoSettings | null, name: string): string | null;
  path: string;
  headers(key: string): Record<string, string>;
  /** No key is needed (Ollama): the credential only has to open. */
  keyless?: boolean;
}

const bearer = (key: string): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {});

export const TESTERS: Partial<Record<CredentialProvider, Tester>> = {
  anthropic: {
    label: "the Claude API",
    base: () => PROVIDER_BASE.anthropic,
    path: "/v1/models",
    headers: (key) => ({ "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION }),
  },
  openai: { label: "the OpenAI API", base: () => PROVIDER_BASE.openai, path: "/v1/models", headers: bearer },
  ollama: {
    label: "Ollama",
    keyless: true,
    base: (s) => (s?.provider === "ollama" ? destination(s) : null) ?? PROVIDER_BASE.ollama,
    path: "/api/tags",
    headers: () => ({}),
  },
  "openai-compatible": {
    label: "the model server",
    // The address is one a person typed: a stored key goes there only when the settings name that key for it.
    base: (s, name) => (s?.provider === "openai-compatible" && s.credential === name ? destination(s) : null),
    path: "/v1/models",
    headers: bearer,
  },
};

const PROVIDER_LABEL: Record<string, string> = { github: "GitHub", gitlab: "GitLab", other: "other" };
const LOCKED = "The credential is sealed with another key, so dP cannot open it to test it.";

/** `git`: the project folders to look for a git token's remote in, in this order (`test`: a stand-in for asking it, in tests); without it there is no test for a git token. */
export async function testCredential(
  store: CredentialStore,
  name: string,
  opts: { fetch: DirectFetch; root: string; git?: { roots(): readonly string[]; test?: typeof testGitToken }; now?: () => Date; timeoutMs?: number },
): Promise<CredentialTestAnswer> {
  const entry = store.list().credentials.find((c) => c.name === name);
  if (!entry) throw new ModelError(`There is no credential "${name}".`);
  const seal = store.seal(name);
  const at = () => (opts.now ?? (() => new Date()))().toISOString();
  const finish = (result: CredentialTestResult, reason: string, key: string, record = true): CredentialTestAnswer => {
    let saved = false;
    try {
      saved = record && store.recordTest(name, result, seal);
    } catch {
      /* the result is still answered */
    }
    return { name, result, reason: cleanError(reason, key), at: at(), saved };
  };

  if (opts.git && isGitTokenProvider(entry.provider)) {
    // The host and then, with nothing in between, the value: a token goes only to the host it was saved with.
    const saved = store.forGit(name);
    const token = store.peek(name);
    if (!saved) throw new ModelError(`${NO_TOKEN_HOST} dP gives "${name}" to no other.`);
    if (token === null) return finish("locked", LOCKED, "");
    const r = await (opts.git.test ?? testGitToken)({ roots: opts.git.roots(), name, host: saved.host, user: GIT_TOKENS[saved.provider].user, token });
    if (!r) throw new ModelError(`Choose "${name}" for a project's remote first: dP sends a stored token only to the address it was chosen for.`);
    return finish(r.result, r.reason, token, r.record);
  }
  const tester = TESTERS[entry.provider];
  if (!tester) throw new ModelError(`There is no connection test for ${PROVIDER_LABEL[entry.provider] ?? entry.provider} credentials.`);

  let settings: BmoSettings | null = null;
  try {
    settings = readSettings(opts.root);
  } catch {
    /* unreadable settings: Ollama's default address, and no address for a server of the person's own */
  }
  const base = tester.base(settings, name);
  if (!base) throw new ModelError(`Choose "${name}" in the BMO settings first, with the address of your model server: dP sends a stored key only to the address it is chosen for.`);

  let key: string | null;
  try {
    key = store.peek(name);
  } catch {
    key = null;
  }
  if (key === null) return finish("locked", LOCKED, "");
  const r = await probe({ base, path: tester.path, headers: tester.headers(tester.keyless ? "" : key) }, opts);
  return finish(r.result, r.reason, key);
}

/**
 * One GET of the test request: the address must stay on the request's base host, no redirects are followed, and nothing of
 * the answer is repeated. `noKey`: the server's name when the request carries no key, so the reason does not speak of one.
 */
async function probe(req: TestRequest, opts: { fetch: DirectFetch; timeoutMs?: number; noKey?: string }): Promise<{ result: CredentialTestResult; reason: string }> {
  const url = req.base.replace(/\/+$/, "") + req.path;
  const host = new URL(url).host;
  if (host !== new URL(req.base).host) return { result: "unreachable", reason: "The test address does not match the provider's address." };
  // A key that went to an address a person typed: the answer names it, so a wrong address is seen.
  const own = Object.keys(req.headers).length > 0 && !Object.values(PROVIDER_BASE).some((b) => new URL(b).host === host);
  const who = own ? `The server at ${host}` : "The provider";
  try {
    const res = await opts.fetch(url, { method: "GET", headers: req.headers, signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000), redirect: "error" });
    if (res.ok) {
      try {
        await res.body?.getReader?.().cancel();
      } catch {
        /* ignored */
      }
      return { result: "works", reason: opts.noKey ? `${opts.noKey} answered at ${host}.` : `${who} accepted the key.` };
    }
    // The body is not repeated: only its size is checked (64 KB), and the status says it.
    try {
      await readCapped(res, 64 * 1024, host);
    } catch {
      /* ignored */
    }
    const s = res.status;
    if (s === 401 || s === 402 || s === 403) return { result: "refused", reason: opts.noKey ? keyAskedFor(opts.noKey, s) : `${who} refused the key (HTTP ${s}).` };
    if (s >= 300 && s < 400) return { result: "unreachable", reason: `${host} answered with a redirect (HTTP ${s}); redirects are not followed.` };
    return { result: "unreachable", reason: `${host} answered HTTP ${s}${opts.noKey ? "" : ", so the key could not be checked"}.` };
  } catch (e) {
    const timedOut = (e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError";
    const msg = timedOut ? "it gave no answer in time" : String((e as Error)?.message ?? e);
    return { result: "unreachable", reason: `dP could not reach ${host}: ${msg}.` };
  }
}

/**
 * Test BMO's direct route as the settings give it (Wave 25a, `POST /api/bmo/test`): the same one free call as the credential
 * test (the model list; Ollama's tags), to the settings' own address (a custom endpoint the settings allow included), with
 * the credential a run would use. Nothing is recorded in the credentials store, and the reason never holds the key.
 */
export async function testDirectRoute(
  s: BmoSettings,
  store: CredentialStore,
  opts: { fetch: DirectFetch; root: string; timeoutMs?: number },
): Promise<{ result: CredentialTestResult; reason: string }> {
  if (!s.provider) return { result: "refused", reason: "No provider is chosen in the BMO settings." };
  // It has no list to ask for: one tiny question, which also shows that no file gets into a prompt.
  if (s.provider === "claude-code") {
    if (!choosesClaude(s)) return { result: "refused", reason: "Claude Code is not chosen in the BMO settings." };
    const ready = claudeReady(opts.root);
    return ready.ok ? testChosenClaude(opts.root, ready.program, effectiveModel(s)!) : { result: "refused", reason: ready.reason };
  }
  const tester = TESTERS[s.provider];
  const base = destination(s);
  if (!tester || !base) return { result: "refused", reason: "The endpoint in the BMO settings is not allowed." };
  let key = "";
  const keyless = needsNoKey(s);
  if (!keyless) {
    const c = credentialFor(s, store);
    if (!c && s.provider === "openai-compatible" && !s.credential) return { result: "refused", reason: NAME_A_CREDENTIAL };
    if (!c) return { result: "refused", reason: s.credential ? `There is no credential "${s.credential}".` : `There is no stored credential for ${tester.label}.` };
    let v: string | null;
    try {
      v = store.peek(c.name);
    } catch {
      v = null;
    }
    if (v === null || !c.usable)
      return { result: "locked", reason: `The credential "${c.name}" cannot be opened with this server's key (DP_SECRET_KEY or dP's key file), or is for another provider.` };
    key = v;
  }
  const noKey = keyless ? `${tester.label[0]!.toUpperCase()}${tester.label.slice(1)}` : undefined;
  const r = await probe({ base, path: tester.path, headers: tester.headers(key) }, { ...opts, noKey });
  return { result: r.result, reason: cleanError(r.reason, key) };
}
