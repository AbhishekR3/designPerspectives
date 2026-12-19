/**
 * The BMO section of the credentials page (COD-02, `bmo.settings` only): whether BMO may call a model itself, which one,
 * with which stored key, and the limits (who may run it is the `bmo.run` permission of each role). Saved to the server's own settings file, outside git.
 * The server checks every field; its answers are shown at the field.
 */

import { UnsavedGuard } from "../common/UnsavedGuard";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { errorMessage, notify } from "../common/notify";
import { BmoRoute } from "./BmoRoute";
import type { BmoProvider, BmoSettingsData, BmoStatus, CredentialInfo, FieldError } from "../types";

const PROVIDER_LABEL: Record<BmoProvider, string> = { anthropic: "Claude API", openai: "OpenAI API", ollama: "Ollama (on a machine you run)" };
const PINNED_HOST: Record<BmoProvider, string> = { anthropic: "api.anthropic.com", openai: "api.openai.com", ollama: "127.0.0.1:11434" };

/** The host a prompt would go to with these settings (the endpoint's, else the provider's own). */
function hostOf(s: BmoSettingsData): string | null {
  if (!s.provider) return null;
  if (s.endpoint && (s.provider === "ollama" || s.allowCustomEndpoint)) {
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

export function BmoSettings({ credentials, projects = [] }: { credentials: CredentialInfo[]; projects?: { id: string; name: string }[] }) {
  const [status, setStatus] = useState<BmoStatus | null>(null);
  const [form, setForm] = useState<BmoSettingsData | null>(null);
  const [saved, setSaved] = useState("");
  const [price, setPrice] = useState({ input: "", output: "" });
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
          Changing the BMO settings needs the bmo.settings permission. LLM use is {status.enabled ? "on" : "off"} here.
        </p>
        <BmoRoute status={status} projects={projects} />
      </>
    );
  }

  const set = <K extends keyof BmoSettingsData>(k: K, v: BmoSettingsData[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const err = (field: string) => errors.filter((e) => fieldOf(e.pointer) === field);
  const Err = ({ field }: { field: string }) => {
    const es = err(field);
    return es.length ? (
      <span className="field-error" role="alert" data-testid={`bmo-error-${field}`}>
        {es.map((e) => e.message).join(" ")}
      </span>
    ) : null;
  };
  const shown = ["enabled", "backend", "provider", "model", "endpoint", "credential", "command", "passBudgetTokens", "pricePerMTok"];
  const other = errors.filter((e) => !shown.includes(fieldOf(e.pointer)) || (fieldOf(e.pointer) === "command" && form.backend !== "command"));
  const direct = form.backend === "direct";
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
  const provider = form.provider;
  const host = hostOf(form);
  const keys = credentials.filter((c) => c.provider === provider);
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
  const dirty = JSON.stringify(body()) !== saved;
  /** The saved command was not accepted on this machine (a cloned or copied folder brought it): shown as it is, never
   *  edited in place, until the person accepts it or replaces it. */
  const savedCommand = saved ? (JSON.parse(saved) as BmoSettingsData).command : undefined;
  const unaccepted = command && !!status.commandAcceptance && !status.commandAcceptance.accepted && JSON.stringify(form.command) === JSON.stringify(savedCommand);
  const accept = async () => {
    if (!status.commandAcceptance) return;
    setBusy(true);
    try {
      adopt(await api.bmoAcceptCommand(status.commandAcceptance.hash));
      notify.success("Accepted the command on this machine.");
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
          <h2>BMO</h2>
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
        <Err field="enabled" />

        <fieldset className="field bmo-choice">
          <legend>How BMO works</legend>
          <label className="check">
            <input type="radio" name="bmo-backend" checked={form.backend === "handoff"} onChange={() => set("backend", "handoff")} data-testid="bmo-backend-handoff" />
            <span>
              <strong>Handoff.</strong> BMO writes the prompt and files; you run them in your own coding agent and bring the result back. dp sends nothing anywhere.
            </span>
          </label>
          <label className="check">
            <input type="radio" name="bmo-backend" checked={direct} onChange={() => set("backend", "direct")} data-testid="bmo-backend-direct" />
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
          <Err field="backend" />
        </fieldset>

        {direct && (
          <>
            <div className="bmo-grid">
              <label className="field">
                <span>Provider</span>
                <select
                  value={provider ?? ""}
                  onChange={(e) => {
                    const v = e.target.value as BmoProvider | "";
                    setForm((f) => {
                      if (!f) return f;
                      const next = { ...f };
                      if (v) next.provider = v;
                      else delete next.provider;
                      delete next.credential;
                      return next;
                    });
                  }}
                  data-testid="bmo-provider"
                >
                  <option value="">Choose a provider…</option>
                  {(Object.keys(PROVIDER_LABEL) as BmoProvider[]).map((p) => (
                    <option key={p} value={p}>
                      {PROVIDER_LABEL[p]}
                    </option>
                  ))}
                </select>
                <Err field="provider" />
              </label>
              <label className="field">
                <span>Model</span>
                <input
                  value={form.model ?? ""}
                  onChange={(e) => set("model", e.target.value)}
                  placeholder={provider === "ollama" ? "A model you have pulled" : "Leave empty for the provider's default"}
                  data-testid="bmo-model"
                />
                <span className="muted small">Letters, digits and . _ : / @ - only.</span>
                <Err field="model" />
              </label>
            </div>
            <label className="field">
              <span>Endpoint</span>
              <input
                value={form.endpoint ?? ""}
                onChange={(e) => set("endpoint", e.target.value)}
                placeholder={provider ? `Leave empty to use ${PINNED_HOST[provider]}` : "Choose a provider first"}
                disabled={!provider}
                data-testid="bmo-endpoint"
              />
              <span className="muted small">
                The Claude API and the OpenAI API go to their own hosts. Another address is allowed for Ollama, or when you also allow a custom endpoint below. It must start with https://, or http://
                for this computer; no user name, query or fragment. Link-local and cloud-metadata addresses (169.254.x.x, fe80::) are refused.
              </span>
              <span className="muted small" data-testid="bmo-endpoint-note">
                The endpoint is contacted by the server that runs dp, not by your browser: “127.0.0.1” means the server’s own computer, and the server can reach whatever machines it can reach.
              </span>
              <Err field="endpoint" />
            </label>
            {provider && provider !== "ollama" && (
              <label className="check">
                <input type="checkbox" checked={form.allowCustomEndpoint === true} onChange={(e) => set("allowCustomEndpoint", e.target.checked)} data-testid="bmo-custom-endpoint" />
                Allow a custom endpoint (your own gateway or proxy)
              </label>
            )}
            {provider === "ollama" ? (
              <p className="muted small">Ollama needs no key.</p>
            ) : (
              <label className="field">
                <span>Key to use</span>
                <select value={form.credential ?? ""} onChange={(e) => set("credential", e.target.value)} disabled={!provider} data-testid="bmo-credential">
                  <option value="">The first key stored for this provider</option>
                  {keys.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {provider && keys.length === 0 && (
                  <span className="muted small">No key is stored for this provider yet. Add one in the table above, choosing the provider “{PROVIDER_LABEL[provider]}”.</span>
                )}
                <Err field="credential" />
              </label>
            )}
            <p className="bmo-direct-statement" data-testid="bmo-direct-statement">
              <strong>What “direct” means:</strong> dp sends the prompt and the listed file excerpts to {host ?? "the provider you choose"} with your key. You see the files and the prompt before
              anything is sent, and each run is logged on this server.
            </p>
          </>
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
                  <button type="button" className="primary" onClick={() => void accept()} disabled={busy || dirty} aria-busy={busy} data-testid="bmo-command-accept">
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
            <Err field="command" />
          </fieldset>
        )}

        <p className="muted small" data-testid="bmo-who-runs">
          Who may run BMO is the <code>bmo.run</code> permission of each role. Set it in People and permissions (coming soon); until then in <code>architecture/roles.json</code> and{" "}
          <code>dp roles accept</code>. Tasks that make a draft also need the right to create one.
        </p>

        <div className="bmo-grid">
          <label className="field">
            <span>Most BMO reads in one pass (tokens)</span>
            <input type="number" min={1000} max={2000000} step={1000} value={form.passBudgetTokens} onChange={(e) => set("passBudgetTokens", Number(e.target.value))} data-testid="bmo-budget" />
            <span className="muted small">
              1,000 to 2,000,000. Files that do not fit are listed as left out. A run larger than this plus room for the model (half of it, at least 32,000) is refused.
            </span>
            <Err field="passBudgetTokens" />
          </label>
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
            <Err field="pricePerMTok" />
          </div>
        </div>

        {other.length > 0 && (
          <p className="error-text small" role="alert" data-testid="bmo-error-other">
            {other.map((e) => `${e.pointer || "/"}: ${e.message}`).join("; ")}
          </p>
        )}
        <div className="row">
          <button type="submit" className="primary" disabled={!dirty || busy} aria-busy={busy} data-testid="bmo-save">
            Save
          </button>
          {!dirty && <span className="muted small">Saved</span>}
        </div>
      </form>
      <BmoRoute status={status} projects={projects} />
    </>
  );
}
