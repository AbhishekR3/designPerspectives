/**
 * The window part of the BMO settings (Wave 14a): the context window of the model or route chosen now, and for Ollama how long
 * a model stays loaded and what the runtime reports about it (window, share on the GPU).
 */

import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { errorMessage } from "../common/notify";
import { WINDOW_SOURCE } from "../common/RequestSize";
import type { BmoRuntime, BmoSettingsData, BmoStatus, BmoWindow } from "../types";

const n = (v: number): string => v.toLocaleString("en-US");

interface Chosen {
  /** The name the window is typed under, or null: there is nothing to type it for yet, and `why` says so. */
  key: string | null;
  why?: string;
}

/** The window key of what the form shows now, saved or not. The command backend's is a hash only the server makes. */
export function chosenWindow(form: BmoSettingsData, saved: BmoSettingsData | null, status: BmoStatus): Chosen {
  if (form.backend === "handoff") return { key: "handoff" };
  if (form.backend === "command") {
    const same = saved?.backend === "command" && JSON.stringify(form.command?.argv) === JSON.stringify(saved.command?.argv);
    return same && status.windowKey ? { key: status.windowKey } : { key: null, why: "Save the command first; then its window can be typed." };
  }
  if (!form.provider) return { key: null, why: "Choose a provider first." };
  // The provider's default model is known from the status, for the saved provider with no model typed.
  const fallback = saved?.backend === "direct" && saved.provider === form.provider && !saved.model ? status.model : null;
  const model = form.model?.trim() || fallback;
  if (model) return { key: `${form.provider}/${model}` };
  // A server at the person's own address has no default model that dp knows.
  if (form.provider === "openai-compatible") return { key: null, why: "Name a model first." };
  return { key: null, why: "Name a model first (or save without one, to use the provider’s default); then its window can be typed." };
}

interface WindowProps {
  /** The name the window is typed under (`chosenWindow`), and why there is none. */
  windowKey: string | null;
  why?: string;
  typed: number | undefined;
  status: BmoStatus;
  /** What the runtime reported for the saved Ollama model, when Check was pressed and it gave a window. */
  reported: number | null;
  /** Check was pressed for the saved Ollama model. */
  checked?: boolean;
  ollama: boolean;
  error: string;
  onChange(tokens: number | undefined): void;
}

export function ContextWindowField({ windowKey, why, typed, status, reported, checked, ollama, error, onChange }: WindowProps) {
  const saved = windowKey !== null && windowKey === status.windowKey;
  const known: BmoWindow | null = saved ? status.window : null;
  const now = (): string => {
    if (typed !== undefined) {
      const over = reported !== null && typed > reported ? ` That is more than Ollama reports for the model (${n(reported)}): a long prompt can then be refused by Ollama.` : "";
      return `${n(typed)} tokens, ${WINDOW_SOURCE.typed}${known?.source === "typed" && known.tokens === typed ? "" : " once saved"}.${over}`;
    }
    if (reported !== null) return `${n(reported)} tokens, ${WINDOW_SOURCE.reported}.`;
    if (known && known.source !== "typed") return `${n(known.tokens)} tokens, ${WINDOW_SOURCE[known.source]}.`;
    if (ollama && checked) return "limit not set: not typed, and Ollama gave no window for the model.";
    if (ollama) return "not typed. What Ollama reports counts at a run; press Check to see it.";
    if (saved && !known) return "limit not set.";
    return "not typed. Save to see what dp knows for this.";
  };
  return (
    <div className="field">
      <label htmlFor="bmo-window">Context window (tokens)</label>
      <input
        id="bmo-window"
        type="number"
        step="any"
        inputMode="numeric"
        value={typed ?? ""}
        disabled={windowKey === null}
        onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        aria-describedby="bmo-window-help bmo-window-now bmo-window-error"
        aria-invalid={error ? true : undefined}
        data-testid="bmo-window"
      />
      <span className="muted small" id="bmo-window-help">
        How much the model can read and write in one request, 1,024 to 10,000,000. Leave empty if you do not know it.
        {ollama && " Ollama is asked for no more than this."}
      </span>
      <span className="small" id="bmo-window-now" data-testid="bmo-window-now">
        {windowKey === null ? why : `Counts now: ${now()}`}
      </span>
      <span id="bmo-window-error">
        {error && (
          <span className="field-error" role="alert" data-testid="bmo-error-contextWindows">
            {error}
          </span>
        )}
      </span>
    </div>
  );
}

interface HandoffWindowProps {
  typed: number | undefined;
  /** The window as saved, or undefined. */
  saved: number | undefined;
  error: string;
  onChange(tokens: number | undefined): void;
}

/**
 * The window of the person's own agent or chat app, shown while the backend is another one: the Import page, `dp scan --prompt`
 * and the BMO sheet can write a prompt for it whatever the backend is, and it is seldom the model above.
 */
export function HandoffWindowField({ typed, saved, error, onChange }: HandoffWindowProps) {
  return (
    <div className="field">
      <label htmlFor="bmo-handoff-window">Context window of your own agent or chat app (tokens)</label>
      <input
        id="bmo-handoff-window"
        type="number"
        step="any"
        inputMode="numeric"
        value={typed ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        aria-describedby="bmo-handoff-window-help bmo-handoff-window-now bmo-handoff-window-error"
        aria-invalid={error ? true : undefined}
        data-testid="bmo-handoff-window"
      />
      <span className="muted small" id="bmo-handoff-window-help">
        For a prompt dp writes to a file for your own agent or chat app, on the Import page for example. 1,024 to 10,000,000; leave empty if you do not know it.
      </span>
      <span className="small" id="bmo-handoff-window-now" data-testid="bmo-handoff-window-now">
        Counts now: {typed === undefined ? "limit not set." : `${n(typed)} tokens, ${WINDOW_SOURCE.typed}${typed === saved ? "" : " once saved"}.`}
      </span>
      <span id="bmo-handoff-window-error">
        {error && (
          <span className="field-error" role="alert" data-testid="bmo-error-handoffWindow">
            {error}
          </span>
        )}
      </span>
    </div>
  );
}

interface RuntimeProps {
  /** Why Check cannot be pressed (the form is not saved), or null. */
  blocked: string | null;
  /** Changes when the provider, model or address does: the last answer is for another one. */
  about: string;
  onResult(r: BmoRuntime | null): void;
}

/** "Check": asks the local runtime about the saved model. No prompt is sent and no model is loaded. */
export function OllamaStatus({ blocked, about, onResult }: RuntimeProps) {
  const [result, setResult] = useState<BmoRuntime | { error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  useEffect(() => {
    asked.current++;
    setResult(null);
    setBusy(false);
    onResult(null);
  }, [about, onResult]);
  const off = busy || blocked !== null;
  const check = async () => {
    if (off) return;
    const mine = ++asked.current;
    // The last answer goes first, so that the live region says the next one even when it is the same.
    setResult(null);
    setBusy(true);
    try {
      const r = await api.bmoRuntime();
      if (mine !== asked.current) return;
      setResult(r);
      onResult(r);
    } catch (e) {
      if (mine !== asked.current) return;
      setResult({ error: errorMessage(e) });
      onResult(null);
    } finally {
      if (mine === asked.current) setBusy(false);
    }
  };
  return (
    <div className="bmo-runtime" data-testid="bmo-runtime">
      <div className="row wrap">
        <button
          type="button"
          onClick={() => void check()}
          // Not `disabled`: the button keeps the keyboard while it asks, and can be reached to hear why it is off.
          aria-disabled={off || undefined}
          aria-busy={busy}
          aria-describedby={blocked ? "bmo-runtime-blocked" : undefined}
          data-testid="bmo-runtime-check"
        >
          Check
        </button>
        <span className="muted small">Asks Ollama about the model. Nothing is sent to the model.</span>
      </div>
      {blocked && (
        <span className="muted small" id="bmo-runtime-blocked">
          {blocked}
        </span>
      )}
      <div className="small" aria-live="polite" data-testid="bmo-runtime-status">
        {!result && <p>{busy ? "Checking…" : "Ollama: not checked."}</p>}
        {result && "error" in result && <p className="error-text">Could not check: {result.error}</p>}
        {result && !("error" in result) && (
          <>
            <p>{result.reason}</p>
            <p>{result.window === null ? "Context window: not reported." : `Context window: ${n(result.window)} tokens, reported by Ollama.`}</p>
            <p>{result.gpuPercent === null ? "GPU share: not reported." : `GPU share about ${result.gpuPercent}%, as reported by Ollama. It can be too low.`}</p>
          </>
        )}
      </div>
    </div>
  );
}
