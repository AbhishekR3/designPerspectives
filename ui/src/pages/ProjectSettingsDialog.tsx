/** A project's settings in a hub (HUB-04): its code folder. The words and rules are in common/projectSettingsText.ts. */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api } from "../api";
import { confirmDialog } from "../common/dialogs";
import { errorMessage, notify } from "../common/notify";
import { changeEffects, codeChange, CONFIRM_BUTTON, CONFIRM_TEXT, NOT_CHOSEN, OWN_FOLDER_BUTTON, saveCodeFolder } from "../common/projectSettingsText";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { Modal } from "../panels/formParts";
import { codeFolderHint } from "../startChoice";
import { ONLY_INSIDE_HUB } from "../../../src/shared/codeFolderWords";
import type { HubProjectSettings } from "../types";

export function ProjectSettingsDialog({ project, onClose, onSaved }: { project: { id: string; name: string }; onClose(): void; onSaved(): void }) {
  const uid = useId();
  const [settings, setSettings] = useState<HubProjectSettings | null>(null);
  const [typed, setTyped] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // nothing is sent twice, and the dialog stays while a request runs
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  const load = useCallback(() => {
    setLoadError(null);
    api.projectSettings(project.id).then(
      (s) => {
        setSettings(s);
        setTyped(s.codeRoot ?? "");
      },
      (e) => setLoadError(errorMessage(e)),
    );
  }, [project.id]);
  useEffect(load, [load]);

  // The field arrives after the dialog does: it takes the focus then, unless the person has moved on already.
  const loaded = settings !== null;
  useEffect(() => {
    if (!loaded) return;
    const at = document.activeElement;
    if (!at || at === document.body || at === cancel.current || at.closest(".modal-head")) input.current?.focus();
  }, [loaded]);

  const change = settings ? codeChange(settings, typed) : null;
  const dirty = !!change?.changed;
  const confirmLeave = useUnsavedGuard(dirty, { scope: "dialog", message: "The code folder you typed is not saved.", onDiscard: onClose });
  const guard = () => (running.current ? Promise.resolve(false) : confirmLeave());

  const save = (codeRoot: string | null) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setErr(null);
    setSaved(false);
    saveCodeFolder(codeRoot, (body) => api.saveProjectSettings(project.id, body), confirmDialog)
      .then((answer) => {
        if (!answer) return setErr(NOT_CHOSEN);
        onSaved();
        // A folder that still cannot be used is said here; otherwise there is nothing left to show.
        if (!answer.problem) {
          notify.success("Code folder saved.");
          return onClose();
        }
        setSettings(answer);
        setTyped(answer.codeRoot ?? "");
        setSaved(true);
        input.current?.focus(); // "Confirm this folder" may be gone with what it confirmed
      })
      .catch((e) => setErr(errorMessage(e)))
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  };

  const name = project.name || project.id;
  return (
    <Modal title={`Settings of ${name}`} onClose={onClose} guard={guard} testId="project-settings-dialog">
      <form
        className="settings-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (change?.changed) save(change.codeRoot);
        }}
      >
        {!settings && !loadError && <p className="muted">Loading…</p>}
        {loadError && (
          <>
            <p className="error-text" role="alert">
              The settings could not be read: {loadError}
            </p>
            <button type="button" onClick={load} autoFocus>
              Try again
            </button>
          </>
        )}
        {settings && (
          <>
            <p data-testid="project-settings-now">
              Code folder now: <code>{settings.codeFolder}</code>
              {settings.codeRoot === null && " (the project's own folder)"}
            </p>
            {settings.problem && (
              <p className="warn-note" id={`${uid}-problem`} data-testid="project-settings-problem">
                No code: {settings.problem}
              </p>
            )}
            {settings.sharedWith.length > 0 && (
              <p className="small" data-testid="project-settings-shared">
                Also read by: {settings.sharedWith.join(", ")}.
              </p>
            )}
            {settings.toConfirm && settings.anywhere && !dirty && (
              <>
                <p className="small" id={`${uid}-confirm`}>
                  {CONFIRM_TEXT}
                </p>
                <button type="button" onClick={() => save(settings.codeRoot)} aria-disabled={busy || undefined} aria-describedby={`${uid}-confirm`} data-testid="project-settings-confirm">
                  {CONFIRM_BUTTON}
                </button>
              </>
            )}
            <label className="field">
              <span>Code folder</span>
              <input
                ref={input}
                value={typed}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setSaved(false);
                  setErr(null);
                }}
                readOnly={busy}
                spellCheck={false}
                aria-label="Code folder"
                aria-invalid={err ? true : undefined}
                aria-describedby={[err && `${uid}-error`, `${uid}-hint`, settings.problem && `${uid}-problem`, !settings.anywhere && `${uid}-elsewhere`].filter(Boolean).join(" ")}
                data-testid="project-settings-code"
              />
              <span id={`${uid}-hint`}>{codeFolderHint(settings.anywhere)}</span>
            </label>
            {!settings.anywhere && (
              <p className="small" id={`${uid}-elsewhere`} data-testid="project-settings-elsewhere">
                {ONLY_INSIDE_HUB}
              </p>
            )}
            {typed !== "" && (
              <button
                type="button"
                onClick={() => {
                  if (running.current) return;
                  setTyped("");
                  setErr(null);
                  input.current?.focus(); // this button is gone with the text
                }}
                data-testid="project-settings-own"
              >
                {OWN_FOLDER_BUTTON}
              </button>
            )}
            {/* The regions are always there, so that a screen reader says what comes into them. Two of them: a status region is read whole, and "Saving…" must not read the list again. */}
            <div role="status" data-testid="project-settings-effects-region">
              {dirty && (
                <>
                  <p className="small">If you save:</p>
                  <ul className="small" data-testid="project-settings-effects">
                    {changeEffects(settings.plannedCode).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            <div role="status" data-testid="project-settings-status">
              {busy && <p className="muted small">Saving…</p>}
              {saved && <p className="small">Saved.{settings.problem && <span className="sr-only"> No code: {settings.problem}</span>}</p>}
            </div>
          </>
        )}
        {err && (
          <p className="error-text" role="alert" id={`${uid}-error`} data-testid="project-settings-error">
            {err}
          </p>
        )}
        <div className="modal-actions">
          {settings && !dirty && (
            <span className="muted small start-missing" id={`${uid}-unchanged`}>
              Nothing changed yet.
            </span>
          )}
          <button ref={cancel} type="button" className="ghost" onClick={() => void guard().then((ok) => ok && onClose())} aria-disabled={busy || undefined} data-testid="project-settings-cancel">
            {dirty ? "Cancel" : "Close"}
          </button>
          {settings && (
            <button
              type="submit"
              className="primary"
              aria-disabled={busy || !dirty || undefined}
              aria-busy={busy || undefined}
              aria-describedby={dirty ? undefined : `${uid}-unchanged`}
              data-testid="project-settings-save"
            >
              Save
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
