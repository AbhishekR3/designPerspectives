/**
 * The BMO section of the credentials page (COD-02, `bmo.settings` only): whether BMO may call a model itself, which one,
 * with which stored key, and the limits (who may run it is the `bmo.run` permission of each role). Saved to the server's own settings file, outside git.
 * The server checks every field; its answers are shown at the field.
 */

import { UnsavedGuard } from "../common/UnsavedGuard";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { routeSaved } from "../common/bmoConnect";
import { keptKey } from "../common/credentialText";
import { errorMessage, notify } from "../common/notify";
import { BmoClaudeFields } from "./BmoClaudeFields";
import { BmoRoute } from "./BmoRoute";
import { chosenWindow, ContextWindowField, HandoffWindowField, OllamaStatus } from "./BmoRuntimeFields";
import { settingsNeed } from "../common/visibilityText";
import type { BmoProvider, BmoRuntime, BmoSettingsData, BmoStatus, CredentialInfo, FieldError } from "../types";

/** The providers dP calls itself; Claude Code is a way of its own on this page. */
type Called = Exclude<BmoProvider, "claude-code">;
const PROVIDER_LABEL: Record<Called, string> = {
  anthropic: "Claude API",
  openai: "OpenAI API",
  ollama: "Ollama (on a machine you run)",
  "openai-compatible": "Another server that speaks the OpenAI API",
};
/** The host each provider goes to on its own; another server has none, the person gives its address. */
const PINNED_HOST: Record<Called, string | null> = { anthropic: "api.anthropic.com", openai: "api.openai.com", ollama: "127.0.0.1:11434", "openai-compatible": null };

/** The address is empty, not readable, or this computer: no custom-endpoint box, and no key needed. */
function thisComputer(address: string | undefined): boolean {
  try {
    const host = new URL(address ?? "").hostname;
    return host === "localhost" || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host);
  } catch {
    return true;
  }
}

/** JSON with every object's keys in order, so that a value typed away and back again is no change. */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/** The host a prompt would go to with these settings (the endpoint's, else the provider's own). */
function hostOf(s: BmoSettingsData): string | null {
  if (!s.provider || s.provider === "claude-code") return null;
  if (s.endpoint && (s.provider === "ollama" || s.provider === "openai-compatible" || s.allowCustomEndpoint)) {
    try {
      return new URL(s.endpoint).host;
    } catch {
      return s.endpoint;
    }
  }
  return PINNED_HOST[s.provider];
}

/** The field of a server error pointer (`/pricePerMTok`, `/endpoint`). */
const fieldOf = (pointer: string) => pointer.split("/")[1] ?? "";

export function BmoSettings({
  credentials,
  projects = [],
  asked,
}: {
  /** Null: this person does not see the credentials. The one that is set stays, and is named. */
  credentials: CredentialInfo[] | null;
  projects?: { id: string; name: string }[];
  /** How often the address asked for this part of the page: each time its heading takes the focus. */
  asked: number;
}) {
  const [status, setStatus] = useState<BmoStatus | null>(null);
  const [form, setForm] = useState<BmoSettingsData | null>(null);
  const [saved, setSaved] = useState("");
  const [price, setPrice] = useState({ input: "", output: "" });
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** What Check last reported (Ollama); dropped when the provider, model or address changes. */
  const [runtime, setRuntime] = useState<BmoRuntime | null>(null);

  /** Show these settings in the form, as saved. */
  const show = useCallback((settings: BmoSettingsData) => {
    // allowedRoles and projects are legacy (read from an old file, kept by the server until moved): never shown, never sent.
    const { allowedRoles: _roles, projects: _projects, ...current } = settings;
    setForm(current);
    setPrice({ input: settings.pricePerMTok ? String(settings.pricePerMTok.input) : "", output: settings.pricePerMTok ? String(settings.pricePerMTok.output) : "" });
  }, []);
  const adopt = useCallback(
    (s: BmoStatus) => {
      setStatus(s);
      if (s.settings) {
        show(s.settings);
        const { allowedRoles: _roles, projects: _projects, ...current } = s.settings;
        setSaved(JSON.stringify(current));
      }
    },
    [show],
  );
  useEffect(() => {
    api.bmoHub().then(adopt, (e) => setLoadError(errorMessage(e)));
  }, [adopt]);
  const heading = useRef<HTMLHeadingElement>(null);
  const loaded = form !== null;
  useEffect(() => {
    if (!asked || !loaded) return;
    heading.current?.scrollIntoView({ block: "start" });
    heading.current?.focus({ preventScroll: true });
  }, [asked, loaded]);

  if (loadError)
    return (
      <p className="error-text" data-testid="bmo-settings-error">
        Could not load the BMO settings: {loadError}
      </p>
    );
  if (!status) return <p className="muted">Loading the BMO settings…</p>;
  if (!form || !status.canAdmin) {
    return (
      <>
        <p className="muted" data-testid="bmo-settings-readonly">
          {settingsNeed("the BMO settings", !!status.partial)} LLM use is {status.enabled ? "on" : "off"} here.
        </p>
        <BmoRoute status={status} projects={projects} />
      </>
    );
  }

  const set = <K extends keyof BmoSettingsData>(k: K, v: BmoSettingsData[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const err = (field: string) => errors.filter((e) => fieldOf(e.pointer) === field);
  // A function, not a component made here: a component of its own each render would mount the alert again at every key.
  const fieldError = (field: string) => {
    const es = err(field);
    return es.length ? (
      <span className="field-error" role="alert" data-testid={`bmo-error-${field}`}>
        {es.map((e) => e.message).join(" ")}
      </span>
    ) : null;
  };
  const shown = ["enabled", "backend", "provider", "model", "endpoint", "credential", "command", "passBudgetTokens", "pricePerMTok"];
  const claude = form.backend === "direct" && form.provider === "claude-code";
  const direct = form.backend === "direct" && !claude;
  const command = form.backend === "command";
  const argv = form.command?.argv ?? [];
  /** Change the command's arguments or timeout (the server checks every one when the settings are saved). */
  const setCommand = (next: { argv?: string[]; timeoutSeconds?: number | undefined }) =>
    setForm((f) => {
      if (!f) return f;
      const c = { argv: next.argv ?? f.command?.argv ?? [], timeoutSeconds: "timeoutSeconds" in next ? next.timeoutSeconds : f.command?.timeoutSeconds };
      const out = { ...f, command: { argv: c.argv, ...(c.timeoutSeconds !== undefined ? { timeoutSeconds: c.timeoutSeconds } : {}) } };
      return out;
    });
  // Another way may still have it: "Direct" then starts with no provider.
  const provider = form.provider === "claude-code" ? undefined : form.provider;
  const defaultModel = provider ? status.defaultModels[provider] : null;
  const host = hostOf(form);
  const keys = credentials?.filter((c) => c.provider === provider) ?? [];
  const savedSettings = saved ? (JSON.parse(saved) as BmoSettingsData) : null;
  const ollama = direct && provider === "ollama";
  const compatible = provider === "openai-compatible";
  const local = thisComputer(form.endpoint);
  const chosen = chosenWindow(form, savedSettings, status);
  const typed = chosen.key ? form.contextWindows?.[chosen.key] : undefined;
  /** Change the window of the model chosen now; the other models keep theirs. */
  const setWindow = (key: string, tokens: number | undefined) =>
    setForm((f) => {
      if (!f) return f;
      const windows = { ...f.contextWindows };
      if (tokens === undefined) delete windows[key];
      else windows[key] = tokens;
      const out: BmoSettingsData = { ...f, contextWindows: windows };
      if (!Object.keys(windows).length) delete out.contextWindows;
      return out;
    });
  /** The window errors this field shows: the list as a whole, or the entry of the model chosen now. */
  const windowPointers = ["/contextWindows", ...(chosen.key ? [`/contextWindows/${chosen.key.replace(/~/g, "~0").replace(/\//g, "~1")}`] : [])];
  const other = errors.filter((e) => {
    const field = fieldOf(e.pointer);
    if (field === "command") return !command;
    if (field === "keepAliveSeconds") return !ollama;
    if (field === "contextWindows") return !windowPointers.includes(e.pointer) && !(chosen.key !== "handoff" && e.pointer === "/contextWindows/handoff");
    return !shown.includes(field);
  });
  /** Check asks about the saved model, so it waits for a save when the form names another one. */
  const unsavedModel =
    savedSettings?.backend !== "direct" ||
    savedSettings.provider !== provider ||
    (savedSettings.model ?? "") !== (form.model ?? "").trim() ||
    (savedSettings.endpoint ?? "") !== (form.endpoint ?? "").trim();
  const body = (): BmoSettingsData => {
    const out: BmoSettingsData = { ...form };
    const i = price.input.trim();
    const o = price.output.trim();
    if (i || o) out.pricePerMTok = { input: Number(i || 0), output: Number(o || 0) };
    else delete out.pricePerMTok;
    for (const k of ["model", "endpoint", "credential"] as const) if (typeof out[k] === "string" && !out[k]!.trim()) delete out[k];
    // Empty argument fields are left out (an argument is 1 to 4096 characters); a command with none is kept only for the
    // command backend, where the server says it is missing.
    if (out.command) {
      const args = out.command.argv.filter((a) => a !== "");
      if (!args.length && out.backend !== "command") delete out.command;
      else out.command = { argv: args, ...(out.command.timeoutSeconds !== undefined ? { timeoutSeconds: out.command.timeoutSeconds } : {}) };
    }
    return out;
  };
  /** Another way to reach an LLM. What belongs to one provider alone goes with it, and what was saved for the way chosen now comes back. */
  const go = (way: "claude" | "direct") =>
    setForm((f) => {
      if (!f) return f;
      const { provider: _p, model, endpoint: _e, allowCustomEndpoint: _a, credential: _c, ...rest } = f;
      const s = savedSettings;
      if (way === "claude") {
        const kept = s?.provider === "claude-code" ? s.model : model?.startsWith("claude-") ? model : undefined;
        return { ...rest, backend: "direct", provider: "claude-code", ...(kept ? { model: kept } : {}) };
      }
      if (f.provider !== "claude-code") return { ...f, backend: "direct" };
      if (!s?.provider || s.provider === "claude-code") return { ...rest, backend: "direct" };
      const back = Object.fromEntries((["provider", "model", "endpoint", "allowCustomEndpoint", "credential"] as const).flatMap((k) => (k in s ? [[k, s[k]]] : [])));
      return { ...rest, ...back, backend: "direct" };
    });
  const dirty = !savedSettings || stable(body()) !== stable(savedSettings);
  /** The saved command was not accepted on this machine (a cloned or copied folder brought it): shown as it is, never
   *  edited in place, until the person accepts it or replaces it. */
  const savedCommand = savedSettings?.command;
  const unaccepted = command && !!status.commandAcceptance && !status.commandAcceptance.accepted && JSON.stringify(form.command) === JSON.stringify(savedCommand);
  const accept = async (a: BmoStatus["commandAcceptance"], done: string) => {
    if (!a) return;
    setBusy(true);
    try {
      const next = await api.bmoAcceptCommand(a.hash);
      routeSaved(next);
      adopt(next);
      notify.success(done);
    } catch (e) {
      notify.error(errorMessage(e));
      // The command changed since it was shown (409): show the one there is now.
      api.bmoHub().then(adopt, () => {});
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      const next = await api.bmoHubSettings(body());
      setErrors([]);
      routeSaved(next);
      adopt(next);
      notify.success("Saved the BMO settings.");
    } catch (e) {
      if (e instanceof ApiError && Array.isArray(e.data?.errors)) setErrors(e.data!.errors as FieldError[]);
      else notify.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <form
        className="home-box bmo-settings"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        data-testid="bmo-settings"
      >
        <UnsavedGuard
          dirty={dirty}
          scope="page:credentials"
          message="The BMO settings are not saved."
          onDiscard={() => {
            show(JSON.parse(saved) as BmoSettingsData);
            setErrors([]);
          }}
        />
        <div>
          <h2 ref={heading} tabIndex={-1}>
            BMO
          </h2>
          <p className="muted small">
            BMO is the assistant that explains diagrams, challenges them, proposes decisions and drafts a model from code or a description. Nothing is sent until you connect an LLM and confirm a
            preview. With &ldquo;Use an LLM&rdquo; off, no prompt is built, sent or written for your own agent; BMO&rsquo;s fixed commands still work. What it makes is always a proposal: a draft you
            review.
          </p>
        </div>
        {status.problem && (
          <p className="warn-note" data-testid="bmo-settings-problem">
            The settings file has a problem, so the defaults are shown: {status.problem}
          </p>
        )}
        <label className="check">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set("enabled", e.target.checked)} data-testid="bmo-enabled" />
          Use an LLM
        </label>
        <p className="muted small" data-testid="bmo-enabled-note">
          Off: BMO answers with its commands (find, help, show, notes, decisions about); nothing is sent.
        </p>
        {fieldError("enabled")}

        <fieldset className="field bmo-choice">
          <legend>How BMO works</legend>
          <label className="check">
            <input type="radio" name="bmo-backend" checked={claude} onChange={() => go("claude")} data-testid="bmo-backend-claude" />
            <span>
              <strong>Claude Code.</strong> BMO answers with your own Claude plan, through the claude program on the computer that runs dP. There is no key to store.
            </span>
          </label>
          <label className="check">
            <input type="radio" name="bmo-backend" checked={form.backend === "handoff"} onChange={() => set("backend", "handoff")} data-testid="bmo-backend-handoff" />
            <span>
              <strong>Handoff.</strong> BMO writes the prompt and files; you run them in your own coding agent and bring the result back. dp sends nothing anywhere.
            </span>
          </label>
          <label className="check">
            <input type="radio" name="bmo-backend" checked={direct} onChange={() => go("direct")} data-testid="bmo-backend-direct" />
            <span>
              <strong>Direct.</strong> dp calls a model for you, with a key stored on the Credentials page.
            </span>
          </label>
          <label className="check">
            <input
              type="radio"
              name="bmo-backend"
              checked={command}
              onChange={() => setForm((f) => (f ? { ...f, backend: "command", command: f.command && f.command.argv.length ? f.command : { ...(f.command ?? {}), argv: [""] } } : f))}
              data-testid="bmo-backend-command"
            />
            <span>
              <strong>Command.</strong> dp runs your own agent program on the machine dp runs on, with the prompt on its standard input, and reads its answer.
            </span>
          </label>
          {fieldError("backend")}
        </fieldset>

        {claude && (
          <BmoClaudeFields
            model={form.model}
            fallback={status.defaultModels["claude-code"]}
            onModel={(m) =>
              setForm((f) => {
                if (!f) return f;
                const { model: _m, ...rest } = f;
                return m ? { ...rest, model: m } : rest;
              })
            }
            error={fieldError("model")}
            accept={status.claudeAcceptance?.accepted === false && !dirty ? { run: () => void accept(status.claudeAcceptance, "BMO uses Claude Code on this computer now."), busy } : null}
          />
        )}
        {direct && (
          <>
            <div className="bmo-grid">
              <label className="field">
                <span>Provider</span>
                <select
                  value={provider ?? ""}
                  onChange={(e) => {
                    const v = e.target.value as Called | "";
                    setForm((f) => {
                      if (!f) return f;
                      const next = { ...f };
                      if (v) next.provider = v;
                      else delete next.provider;
                      // The key and the address belong to the provider they were set for: a key must never go to another one's address.
                      delete next.credential;
                      delete next.endpoint;
                      delete next.allowCustomEndpoint;
                      // Who does not see the credentials cannot choose this one again: back at the saved provider it is as saved.
                      if (!credentials && v && v === savedSettings?.provider)
                        return { ...next, ...Object.fromEntries((["credential", "endpoint", "allowCustomEndpoint"] as const).flatMap((k) => (k in savedSettings ? [[k, savedSettings[k]]] : []))) };
                      return next;
                    });
                  }}
                  data-testid="bmo-provider"
                >
                  <option value="">Choose a provider…</option>
                  {(Object.keys(PROVIDER_LABEL) as Called[]).map((p) => (
                    <option key={p} value={p}>
                      {PROVIDER_LABEL[p]}
                    </option>
                  ))}
                </select>
                {fieldError("provider")}
              </label>
              <div className="field">
                <label htmlFor="bmo-model">{compatible || provider === "ollama" ? "Model (required)" : "Model"}</label>
                <input
                  id="bmo-model"
                  aria-describedby="bmo-model-help bmo-model-error"
                  aria-invalid={err("model").length ? true : undefined}
                  value={form.model ?? ""}
                  onChange={(e) => set("model", e.target.value)}
                  placeholder={
                    provider === "ollama"
                      ? "A model you have pulled"
                      : compatible
                        ? "The model’s name on your server"
                        : defaultModel
                          ? `Leave empty for the default, ${defaultModel}`
                          : "Leave empty for the provider's default"
                  }
                  aria-required={compatible || provider === "ollama" || undefined}
                  data-testid="bmo-model"
                />
                <span className="muted small" id="bmo-model-help">
                  Letters, digits and . _ : / @ - only.
                </span>
                <span id="bmo-model-error">{fieldError("model")}</span>
              </div>
            </div>
            <p className="muted small" data-testid="bmo-run-timeout">
              dp waits {form.timeoutSeconds} seconds for an answer; <code>&quot;timeoutSeconds&quot;</code> in <code>.dp/bmo.json</code> sets another time.
            </p>
            <div className="field">
              <label htmlFor="bmo-endpoint">{compatible ? "Address (required)" : "Endpoint"}</label>
              <input
                id="bmo-endpoint"
                aria-describedby="bmo-endpoint-help bmo-endpoint-compatible bmo-endpoint-where bmo-endpoint-error"
                aria-invalid={err("endpoint").length ? true : undefined}
                value={form.endpoint ?? ""}
                onChange={(e) => set("endpoint", e.target.value)}
                placeholder={!provider ? "Choose a provider first" : compatible ? "http://127.0.0.1:8080" : `Leave empty to use ${PINNED_HOST[provider]}`}
                disabled={!provider}
                aria-required={compatible || undefined}
                data-testid="bmo-endpoint"
              />
              <span className="muted small" id="bmo-endpoint-help">
                {compatible
                  ? "Your server’s address, with or without /v1. It must start with https://, or http:// for this computer; no user name, query or fragment. An address that is not this computer also needs the box below and a named key. "
                  : "The Claude API and the OpenAI API go to their own hosts. Another address is allowed for Ollama, or when you also allow a custom endpoint below. It must start with https://, or http:// for this computer; no user name, query or fragment. "}
                Link-local and cloud-metadata addresses (169.254.x.x, fe80::) are refused.
              </span>
              {compatible && (
                <span className="muted small" id="bmo-endpoint-compatible" data-testid="bmo-compatible-help">
                  dp reads no window or GPU share from such a server, so type the window below. For Ollama itself, choose the Ollama provider: dp can then read its window and stop a prompt that would
                  be cut.
                </span>
              )}
              <span className="muted small" id="bmo-endpoint-where" data-testid="bmo-endpoint-note">
                The endpoint is contacted by the server that runs dp, not by your browser: “127.0.0.1” means the server’s own computer, and the server can reach whatever machines it can reach.
              </span>
              <span id="bmo-endpoint-error">{fieldError("endpoint")}</span>
            </div>
            {provider && provider !== "ollama" && (!compatible || !local || form.allowCustomEndpoint === true) && (
              <>
                <label className="check">
                  <input
                    type="checkbox"
                    aria-describedby={form.allowCustomEndpoint === true ? "bmo-custom-endpoint-key" : undefined}
                    checked={form.allowCustomEndpoint === true}
                    onChange={(e) => set("allowCustomEndpoint", e.target.checked)}
                    data-testid="bmo-custom-endpoint"
                  />
                  Allow a custom endpoint (your own {compatible ? "server on another computer" : "gateway or proxy"})
                </label>
                {/* Always there, so that the tick is answered for a screen reader too. */}
                <p className="muted small" role="status" id="bmo-custom-endpoint-key">
                  {form.allowCustomEndpoint === true && "The prompts and the key below go to that address."}
                </p>
              </>
            )}
            {provider === "ollama" ? (
              <p className="muted small">Ollama needs no key.</p>
            ) : !credentials ? (
              <div className="field" role="group" aria-labelledby="bmo-credential-label">
                <span id="bmo-credential-label">Key to use</span>
                {/* Another provider changes it. */}
                <p className="small bmo-kept-key" role="status" data-testid="bmo-credential-kept">
                  {keptKey(form, savedSettings)}
                </p>
                {fieldError("credential")}
              </div>
            ) : (
              <div className="field">
                <label htmlFor="bmo-credential">Key to use</label>
                <select
                  id="bmo-credential"
                  aria-describedby="bmo-credential-help bmo-credential-error"
                  aria-invalid={err("credential").length ? true : undefined}
                  value={form.credential ?? ""}
                  onChange={(e) => set("credential", e.target.value)}
                  disabled={!provider}
                  data-testid="bmo-credential"
                >
                  <option value="">{compatible ? "No key (this computer only)" : "The first key stored for this provider"}</option>
                  {keys.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {provider && keys.length === 0 && (
                  <span className="muted small" id="bmo-credential-help">
                    No key is stored for this provider yet. {compatible ? "A server on this computer needs none. To add one, use" : "Add one in"} the table above, choosing the provider “
                    {PROVIDER_LABEL[provider]}”.
                  </span>
                )}
                <span id="bmo-credential-error">{fieldError("credential")}</span>
              </div>
            )}
            <p className="bmo-direct-statement" data-testid="bmo-direct-statement">
              <strong>What “direct” means:</strong> dp sends the prompt and the listed file excerpts to {host ?? (compatible ? "your server" : "the provider you choose")}
              {provider === "ollama" || (compatible && !form.credential) ? "" : " with your key"}. You see the files and the prompt before anything is sent, and each run is logged on this server.
            </p>
          </>
        )}

        {ollama && (
          <div className="field">
            <label htmlFor="bmo-keep-alive">Keep the model loaded after a run (seconds)</label>
            <input
              id="bmo-keep-alive"
              type="number"
              step="any"
              inputMode="numeric"
              value={form.keepAliveSeconds ?? ""}
              onChange={(e) =>
                setForm((f) => {
                  if (!f) return f;
                  const next: BmoSettingsData = { ...f, keepAliveSeconds: Number(e.target.value) };
                  if (e.target.value === "") delete next.keepAliveSeconds;
                  return next;
                })
              }
              placeholder="Ollama's own setting"
              aria-describedby="bmo-keep-alive-help bmo-keep-alive-error"
              aria-invalid={err("keepAliveSeconds").length ? true : undefined}
              data-testid="bmo-keep-alive"
            />
            <span className="muted small" id="bmo-keep-alive-help">
              0 to 86,400; 0 unloads it at once. Empty: Ollama&rsquo;s own setting.
            </span>
            <span id="bmo-keep-alive-error">{fieldError("keepAliveSeconds")}</span>
          </div>
        )}

        {command && (
          <fieldset className="field bmo-command" data-testid="bmo-command">
            <legend>The command</legend>
            <p className="warn-note small" data-testid="bmo-command-warning">
              Anyone who can change BMO settings can make dp run this program on the machine dp runs on.
            </p>
            <p className="muted small">
              One field per argument, the program first: a program name found on PATH, or an absolute path that starts with /. dp starts it with no shell, so ; $( ) * and quotes are passed as they
              are; nothing from the model, the code or a question is ever added. It runs in the project&rsquo;s BMO handoff folder with a cleaned environment (no keys or tokens), gets the prompt on
              its standard input, and its answer is read from its standard output or a result.json it writes there.
            </p>
            {unaccepted && (
              <div className="bmo-command-unaccepted" data-testid="bmo-command-unaccepted">
                <p className="warn-note small" data-testid="bmo-command-not-accepted">
                  This command was not set on this machine (a cloned or copied folder can bring one), so dp will not run it. Check every argument below; accepting it lets dp run this program here with
                  BMO&rsquo;s prompt. A copy of this folder at another path needs its own accept.
                </p>
                <ol className="bmo-command-args" data-testid="bmo-command-readonly">
                  {argv.map((a, i) => (
                    <li key={i}>
                      <code>{a}</code>
                    </li>
                  ))}
                </ol>
                <p className="muted small">Most seconds one run may take: {form.command?.timeoutSeconds ?? `${form.timeoutSeconds} (the run timeout)`}</p>
                <div className="row">
                  <button
                    type="button"
                    onClick={() => void accept(status.commandAcceptance, "Accepted the command on this machine.")}
                    disabled={busy || dirty}
                    aria-busy={busy}
                    data-testid="bmo-command-accept"
                  >
                    Accept this command
                  </button>
                  <button type="button" onClick={() => setCommand({ argv: [""], timeoutSeconds: undefined })} disabled={busy} data-testid="bmo-command-replace">
                    Replace it
                  </button>
                  {dirty && <span className="muted small">Save or discard your other changes first.</span>}
                </div>
              </div>
            )}
            {!unaccepted && (
              <>
                <ol className="bmo-command-args">
                  {argv.map((a, i) => (
                    <li key={i} className="row">
                      <input
                        value={a}
                        onChange={(e) => setCommand({ argv: argv.map((x, j) => (j === i ? e.target.value : x)) })}
                        placeholder={i === 0 ? "Program, e.g. my-agent or /usr/local/bin/my-agent" : "Argument"}
                        aria-label={i === 0 ? "Program" : `Argument ${i}`}
                        data-testid="bmo-command-arg"
                      />
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => setCommand({ argv: argv.filter((_, j) => j !== i) })}
                        aria-label={i === 0 ? "Remove the program" : `Remove argument ${i}`}
                        data-testid="bmo-command-remove"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ol>
                <div className="row">
                  <button type="button" onClick={() => setCommand({ argv: [...argv, ""] })} disabled={argv.length >= 32} data-testid="bmo-command-add">
                    Add an argument
                  </button>
                </div>
                <label className="field">
                  <span>Most seconds one run may take</span>
                  <input
                    type="number"
                    min={5}
                    max={1800}
                    step={1}
                    value={form.command?.timeoutSeconds ?? ""}
                    onChange={(e) => setCommand({ timeoutSeconds: e.target.value === "" ? undefined : Number(e.target.value) })}
                    placeholder={`${form.timeoutSeconds} (the run timeout)`}
                    data-testid="bmo-command-timeout"
                  />
                  <span className="muted small">5 to 1800. Past it, dp stops the program. Leave empty for the run timeout.</span>
                </label>
              </>
            )}
            {fieldError("command")}
          </fieldset>
        )}

        {/* dP knows the windows of Claude Code's models. */}
        {!claude && (
          <ContextWindowField
            windowKey={chosen.key}
            why={chosen.why}
            typed={typed}
            status={status}
            reported={ollama && !unsavedModel ? (runtime?.window ?? null) : null}
            checked={!unsavedModel && runtime !== null}
            ollama={ollama}
            error={errors
              .filter((e) => windowPointers.includes(e.pointer))
              .map((e) => e.message)
              .join(" ")}
            onChange={(tokens) => chosen.key && setWindow(chosen.key, tokens)}
          />
        )}
        {ollama && (
          <OllamaStatus blocked={unsavedModel ? "Save the provider, model and address first." : null} about={JSON.stringify([form.provider, form.model, form.endpoint])} onResult={setRuntime} />
        )}
        {direct && provider && !ollama && (
          <p className="muted small" data-testid="bmo-runtime-none">
            Window and GPU share from a local runtime: not reported.
          </p>
        )}
        {form.backend !== "handoff" && (
          <HandoffWindowField
            typed={form.contextWindows?.handoff}
            saved={savedSettings?.contextWindows?.handoff}
            error={errors
              .filter((e) => e.pointer === "/contextWindows/handoff")
              .map((e) => e.message)
              .join(" ")}
            onChange={(tokens) => setWindow("handoff", tokens)}
          />
        )}

        <p className="muted small" data-testid="bmo-who-runs">
          Who may run BMO is the <code>bmo.run</code> permission of each role. Set it on the Roles tab of People and permissions, or in <code>architecture/roles.json</code> and{" "}
          <code>dp roles accept</code>. Tasks that make a draft also need the right to create one.
        </p>

        <div className="bmo-grid">
          <div className="field">
            <label htmlFor="bmo-budget">Most BMO reads in one pass (tokens)</label>
            <input
              id="bmo-budget"
              aria-describedby="bmo-budget-help bmo-budget-error"
              aria-invalid={err("passBudgetTokens").length ? true : undefined}
              type="number"
              min={1000}
              max={2000000}
              step={1000}
              value={form.passBudgetTokens}
              onChange={(e) => set("passBudgetTokens", Number(e.target.value))}
              data-testid="bmo-budget"
            />
            <span className="muted small" id="bmo-budget-help">
              1,000 to 2,000,000. Files that do not fit are listed as left out. When the context window is not known, a run larger than this plus room for the model (half of it, at least 32,000) is
              refused.
            </span>
            <span id="bmo-budget-error">{fieldError("passBudgetTokens")}</span>
          </div>
          {/* A run of Claude Code counts toward a plan: nothing to work out from prices. */}
          {!claude && (
            <div className="field">
              <span>Price per million tokens (optional)</span>
              <div className="row">
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={price.input}
                  onChange={(e) => setPrice((p) => ({ ...p, input: e.target.value }))}
                  placeholder="Input"
                  aria-label="Price per million input tokens"
                  data-testid="bmo-price-in"
                />
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={price.output}
                  onChange={(e) => setPrice((p) => ({ ...p, output: e.target.value }))}
                  placeholder="Output"
                  aria-label="Price per million output tokens"
                  data-testid="bmo-price-out"
                />
              </div>
              <span className="muted small">In your own currency. Only used to estimate a cost; no prices are built in.</span>
              {fieldError("pricePerMTok")}
            </div>
          )}
        </div>

        {other.length > 0 && (
          <p className="error-text small" role="alert" data-testid="bmo-error-other">
            {other.map((e) => `${e.pointer || "/"}: ${e.message}`).join("; ")}
          </p>
        )}
        <div className="row">
          <button type="submit" disabled={!dirty || busy} aria-busy={busy} data-testid="bmo-save">
            Save
          </button>
          {!dirty && <span className="muted small">Saved</span>}
        </div>
      </form>
      <BmoRoute status={status} projects={projects} />
    </>
  );
}
