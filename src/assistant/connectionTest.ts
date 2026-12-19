/**
 * The connection test for a stored credential (Wave 23): one request to the provider, no retry, that says
 * whether the key is accepted. It sends the model-list request: one free call (the model list, no tokens).
 * The key goes only to the provider's pinned address (Ollama: the address in the BMO settings when they name
 * one), redirects are not followed, and nothing in the answer, a log or an error holds the value.
 */

import { ModelError } from "../core/modelEdits.js";
import type { CredentialStore } from "../core/credentials.js";
import type { CredentialProvider, CredentialTestAnswer, CredentialTestResult } from "../shared/types.js";
import { ANTHROPIC_VERSION, cleanError, readCapped, type DirectFetch } from "./providerBackend.js";
import { credentialFor, destination, PROVIDER_BASE, readSettings, type BmoSettings } from "./settings.js";

export interface TestRequest {
  base: string;
  path: string;
  headers: Record<string, string>;
}

export interface Tester {
  /** The provider's name in sentences. */
  label: string;
  request(key: string, root: string): TestRequest;
  /** No key is needed (Ollama): the credential only has to open. */
  keyless?: boolean;
}

export const TESTERS: Partial<Record<CredentialProvider, Tester>> = {
  anthropic: {
    label: "the Claude API",
    request: (key) => ({ base: PROVIDER_BASE.anthropic, path: "/v1/models", headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION } }),
  },
  openai: {
    label: "the OpenAI API",
    request: (key) => ({ base: PROVIDER_BASE.openai, path: "/v1/models", headers: { authorization: `Bearer ${key}` } }),
  },
  ollama: {
    label: "Ollama",
    keyless: true,
    request: (_key, root) => {
      let base = PROVIDER_BASE.ollama;
      try {
        const s = readSettings(root);
        if (s.provider === "ollama") base = destination(s) ?? base;
      } catch {
        /* unreadable settings: the default address */
      }
      return { base, path: "/api/tags", headers: {} };
    },
  },
};

const PROVIDER_LABEL: Record<string, string> = { github: "GitHub", gitlab: "GitLab", other: "other" };

export async function testCredential(store: CredentialStore, name: string, opts: { fetch: DirectFetch; root: string; now?: () => Date; timeoutMs?: number }): Promise<CredentialTestAnswer> {
  const entry = store.list().credentials.find((c) => c.name === name);
  if (!entry) throw new ModelError(`There is no credential "${name}".`);
  const tester = TESTERS[entry.provider];
  if (!tester) throw new ModelError(`There is no connection test for ${PROVIDER_LABEL[entry.provider] ?? entry.provider} credentials.`);
  const at = () => (opts.now ?? (() => new Date()))().toISOString();
  const finish = (result: CredentialTestResult, reason: string, key: string): CredentialTestAnswer => {
    let saved = false;
    try {
      saved = store.recordTest(name, result);
    } catch {
      /* the result is still answered */
    }
    return { name, result, reason: cleanError(reason, key), at: at(), saved };
  };

  let key: string | null;
  try {
    key = store.peek(name);
  } catch {
    key = null;
  }
  if (key === null) return finish("locked", "The credential is sealed with another key, so dp cannot open it to test it.", "");
  const req = tester.request(tester.keyless ? "" : key, opts.root);
  const r = await probe(req, opts);
  return finish(r.result, r.reason, key);
}

/**
 * One GET of the test request: the address must stay on the request's base host, no redirects are followed, and nothing of
 * the answer is repeated.
 */
async function probe(req: TestRequest, opts: { fetch: DirectFetch; timeoutMs?: number }): Promise<{ result: CredentialTestResult; reason: string }> {
  const url = req.base.replace(/\/+$/, "") + req.path;
  const host = new URL(url).host;
  if (host !== new URL(req.base).host) return { result: "unreachable", reason: "The test address does not match the provider's address." };
  try {
    const res = await opts.fetch(url, { method: "GET", headers: req.headers, signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000), redirect: "error" });
    if (res.ok) {
      try {
        await res.body?.getReader?.().cancel();
      } catch {
        /* ignored */
      }
      return { result: "works", reason: "The provider accepted the key." };
    }
    // The body is not repeated: only its size is checked (64 KB), and the status says it.
    try {
      await readCapped(res, 64 * 1024, host);
    } catch {
      /* ignored */
    }
    const s = res.status;
    if (s === 401 || s === 402 || s === 403) return { result: "refused", reason: `The provider refused the key (HTTP ${s}).` };
    if (s >= 300 && s < 400) return { result: "unreachable", reason: `${host} answered with a redirect (HTTP ${s}); redirects are not followed.` };
    return { result: "unreachable", reason: `${host} answered HTTP ${s}, so the key could not be checked.` };
  } catch (e) {
    const timedOut = (e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError";
    const msg = timedOut ? "it gave no answer in time" : String((e as Error)?.message ?? e);
    return { result: "unreachable", reason: `dp could not reach ${host}: ${msg}.` };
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
  const tester = TESTERS[s.provider];
  const base = destination(s);
  if (!tester || !base) return { result: "refused", reason: "The endpoint in the BMO settings is not allowed." };
  let key = "";
  if (!tester.keyless) {
    const c = credentialFor(s, store);
    if (!c) return { result: "refused", reason: s.credential ? `There is no credential "${s.credential}".` : `There is no stored credential for ${tester.label}.` };
    let v: string | null;
    try {
      v = store.peek(c.name);
    } catch {
      v = null;
    }
    if (v === null || !c.usable)
      return { result: "locked", reason: `The credential "${c.name}" cannot be opened with this server's key (DP_SECRET_KEY or dp's key file), or is for another provider.` };
    key = v;
  }
  const r = await probe({ ...tester.request(key, opts.root), base }, opts);
  const reason = tester.keyless && r.result === "works" ? `${tester.label} answered at ${new URL(base).host}.` : r.reason;
  return { result: r.result, reason: cleanError(reason, key) };
}
