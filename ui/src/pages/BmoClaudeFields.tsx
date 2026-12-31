/** The part of the BMO settings for Claude Code (COD-20): what dP found on its computer, the model, and what happens to a prompt. */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CLAUDE_ADDS, CLAUDE_GOES, CLAUDE_MODELS } from "../../../src/shared/claudeWords";
import { api } from "../api";
import { errorMessage } from "../common/notify";

interface Props {
  model: string | undefined;
  /** The model used when none is chosen. */
  fallback: string | null;
  onModel(model: string | undefined): void;
  error: ReactNode;
  /** The saved settings choose it and nobody here said yes to this program for this folder (it was cloned or copied, or the program moved): the way to do so. Null: nothing to say. */
  accept: { run(): void; busy: boolean } | null;
}

export function BmoClaudeFields({ model, fallback, onModel, error, accept }: Props) {
  const [found, setFound] = useState<{ ready: boolean; text: string } | null>(null);
  const asked = useRef(0);
  const look = useCallback(() => {
    const n = ++asked.current;
    setFound(null);
    const say = (ready: boolean, text: string) => n === asked.current && setFound({ ready, text });
    api.bmoClaude().then(
      (c) => say(c.ready, [c.reason, c.program && `${c.program}${c.version ? `, version ${c.version}` : ""}.`].filter(Boolean).join(" ")),
      (e) => say(false, errorMessage(e)),
    );
  }, []);
  useEffect(look, [look]);
  // Its button goes with the question: the keyboard goes to the next one.
  const again = useRef<HTMLButtonElement>(null);
  const waited = useRef(false);
  const waits = accept !== null;
  useEffect(() => {
    if (waited.current && !waits && document.activeElement === document.body) again.current?.focus();
    waited.current = waits;
  }, [waits]);
  const chosen = model ?? "";
  const known = CLAUDE_MODELS.some((m) => m.id === chosen);
  return (
    <div data-testid="bmo-claude">
      <div className="row wrap">
        <p className={found && !found.ready ? "warn-note small" : "small"} role="status" data-testid="bmo-claude-found">
          {found ? found.text : "Looking for Claude Code…"}
        </p>
        <button type="button" onClick={look} ref={again} data-testid="bmo-claude-look">
          Look again
        </button>
      </div>
      {accept && (
        <div data-testid="bmo-claude-not-chosen">
          <p className="warn-note small">Nobody said yes to this claude program for this folder on this computer yet, so BMO does not use your plan.</p>
          <button type="button" onClick={accept.run} disabled={accept.busy} aria-busy={accept.busy} data-testid="bmo-claude-accept">
            Use it on this computer
          </button>
        </div>
      )}
      <div className="field">
        <label htmlFor="bmo-claude-model">Model</label>
        <select id="bmo-claude-model" value={chosen} onChange={(e) => onModel(e.target.value || undefined)} aria-describedby="bmo-claude-model-error" data-testid="bmo-claude-model">
          <option value="">{CLAUDE_MODELS.find((m) => m.id === fallback)?.label ?? "The usual one"} (the usual choice)</option>
          {CLAUDE_MODELS.filter((m) => m.id !== fallback || m.id === chosen).map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}: {m.hint}
            </option>
          ))}
          {chosen && !known && <option value={chosen}>{chosen}</option>}
        </select>
        <span id="bmo-claude-model-error">{error}</span>
      </div>
      <p className="bmo-direct-statement" data-testid="bmo-direct-statement">
        Each prompt goes to {CLAUDE_GOES} {CLAUDE_ADDS} You see the files and the prompt before anything is sent, and each run is logged on this computer.
      </p>
    </div>
  );
}
