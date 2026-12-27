/** Remove a project from the hub (Wave 24): step 1 keeps the files; step 2 is a separate confirmation that lists every path that would be deleted. */

import { useEffect, useId, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { errorMessage, notify } from "../common/notify";
import { historyLine } from "../common/projectSettingsText";
import { Modal } from "../panels/formParts";
import { insideHub, startChoice } from "../startChoice";
import type { ProjectRemovalPreview } from "../types";

export function RemoveProjectDialog({ project, onClose, onRemoved }: { project: { id: string; name: string }; onClose(): void; onRemoved(): Promise<void> | void }) {
  const [preview, setPreview] = useState<ProjectRemovalPreview | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // nothing is sent twice, and the dialog stays while a request runs
  const close = () => {
    if (!running.current) onClose();
  };
  const [err, setErr] = useState<string | null>(null);
  const uid = useId();
  const keep = useRef<HTMLButtonElement>(null);
  const files = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const shown = useRef<1 | 2 | null>(null);
  // What had the focus is gone when the list arrives and with each step: it goes to a button of what is shown now.
  const view = preview ? step : null;
  useEffect(() => {
    const before = shown.current;
    shown.current = view;
    if (view === null || view === before) return;
    if (view === 2) cancelRef.current?.focus();
    else if (before === 2) files.current?.focus();
    else if (!document.activeElement || document.activeElement === document.body) keep.current?.focus();
  }, [view]);

  const loadPreview = () =>
    api.removalPreview(project.id).then(
      (p) => (setPreview(p), true),
      (x) => (setErr(errorMessage(x)), false),
    );
  useEffect(() => {
    void loadPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const remove = (body: { deleteFiles?: boolean; paths?: string[]; historyState?: string | null }) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setErr(null);
    api
      .removeProject(project.id, body)
      .then(async (a) => {
        if (a.failed.length > 0) notify.error(`${project.name} was removed from this hub, but these files could not be deleted: ${a.failed.map((f) => `${f.path} (${f.error})`).join("; ")}`);
        else notify.success(`${project.name} was removed from this hub.`);
        await onRemoved();
        onClose();
      })
      .catch(async (x) => {
        setErr(errorMessage(x));
        if (x instanceof ApiError && x.status === 409) {
          await loadPreview();
          // Only a request that deletes files goes on to the list of them: "Remove from this hub" stays where it was.
          if (body.deleteFiles) setStep(2);
        }
      })
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  };

  const name = project.name || project.id;
  const cancel = (
    <button
      ref={cancelRef}
      type="button"
      className="ghost"
      onClick={close}
      aria-disabled={busy || undefined}
      aria-describedby={view === 2 ? [`${uid}-what`, !preview?.refused && `${uid}-paths`, !preview?.refused && preview?.history && `${uid}-history`].filter(Boolean).join(" ") : undefined}
      data-testid="remove-project-cancel"
    >
      Cancel
    </button>
  );
  const error = err && (
    <p className="error-text" role="alert" data-testid="remove-project-error">
      {err}
    </p>
  );

  if (!preview) {
    return (
      <Modal title={`Remove ${name} from this hub?`} onClose={close} testId="remove-project-dialog">
        {err ? error : <p className="muted">Loading…</p>}
        <div className="modal-actions">{cancel}</div>
      </Modal>
    );
  }

  if (step === 1) {
    return (
      <Modal title={`Remove ${name} from this hub?`} onClose={close} testId="remove-project-dialog">
        <p data-testid="remove-project-keep-text">
          The project leaves this hub's list. Its files stay in <code>{preview.folder}</code>.{" "}
          {preview.folder === project.id ? (
            <>
              To add it back, use New project with the ID <code>{project.id}</code>; dp asks before it uses the model there.
            </>
          ) : insideHub(preview.folder) ? (
            <>
              To add it back, use New project and choose “{startChoice("adopt").label}”. If the folder is not listed there, list it in <code>hub.json</code> again.
            </>
          ) : (
            <>
              New project cannot point at that folder: to add it back, list it in <code>hub.json</code> again.
            </>
          )}
        </p>
        {preview.onlyPeopleIAdd && (
          <p data-testid="remove-project-only-people">
            It was made with “Only people I add”. To add it back the same way, tick “Only people I add” in New project: the people who had a role of their own there get it back.
          </p>
        )}
        {error}
        <div className="modal-actions">
          {cancel}
          <button ref={files} type="button" onClick={() => !running.current && setStep(2)} aria-disabled={busy || undefined} data-testid="remove-project-delete-files">
            Also delete the files…
          </button>
          <button ref={keep} type="button" className="primary" data-autofocus aria-disabled={busy || undefined} onClick={() => remove({})} data-testid="remove-project-confirm">
            Remove from this hub
          </button>
        </div>
      </Modal>
    );
  }

  const back = (
    <button type="button" className="ghost" onClick={() => !running.current && (setErr(null), setStep(1))} aria-disabled={busy || undefined} data-testid="remove-project-back">
      Back
    </button>
  );
  return (
    <Modal title={`Delete the files of ${name}?`} onClose={close} testId="remove-project-dialog">
      {preview.refused ? (
        <>
          <p className="error-text" id={`${uid}-what`} data-testid="remove-project-refused">
            {preview.refused}
          </p>
          <p>The project can still be removed from the hub with its files kept.</p>
          <div className="modal-actions">
            {back}
            {cancel}
          </div>
        </>
      ) : (
        <>
          <p id={`${uid}-what`}>
            {preview.whole ? (
              <>
                dp created this folder, so all of it goes, also code and other files that you put in it: <code>{preview.folder}</code>.
              </>
            ) : preview.codeInside ? (
              <>
                {preview.codeInside === preview.folder ? (
                  "This folder is also the project's code folder"
                ) : (
                  <>
                    The project's code folder <code>{preview.codeInside}</code> is in this folder
                  </>
                )}
                , so only these go; the folder and everything else in it stay: <code>{preview.folder}</code>.
              </>
            ) : preview.repositoryInside ? (
              <>
                {preview.repositoryInside.found ? "Another git repository is in this folder" : "This folder holds more than dp looked through"} (<code>{preview.repositoryInside.folder}</code>), so
                only these go; the folder and everything else in it stay: <code>{preview.folder}</code>.
              </>
            ) : preview.madeByDp ? (
              <>
                dp created this folder, but it is outside the hub, so only these go; the folder and everything else in it stay: <code>{preview.folder}</code>.
              </>
            ) : (
              <>
                This folder was not made by dp, so only these go; the folder and everything else in it stay: <code>{preview.folder}</code>.
              </>
            )}
          </p>
          <ul className="remove-project-paths" id={`${uid}-paths`} data-testid="remove-project-paths">
            {preview.paths.map((p) => (
              <li key={p}>
                <code>{p}</code>
              </li>
            ))}
          </ul>
          {preview.history && (
            <p id={`${uid}-history`} data-testid="remove-project-history">
              {historyLine(preview.history)}
            </p>
          )}
          <p>
            <strong>This cannot be undone.</strong>
          </p>
          {error}
          <div className="modal-actions">
            {back}
            {cancel}
            <button
              type="button"
              className="danger"
              aria-disabled={busy || undefined}
              // Null also says "no history was shown", so that one made since is noticed.
              onClick={() => remove({ deleteFiles: true, paths: preview.paths, historyState: preview.history?.goes ? preview.history.state : null })}
              data-testid="remove-project-delete"
            >
              Delete these files and remove
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
