/** Remove a project from the hub (Wave 24): step 1 keeps the files; step 2 is a separate confirmation that lists every path that would be deleted. */

import { useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { errorMessage, notify } from "../common/notify";
import { Modal } from "../panels/formParts";
import { insideHub, startChoice } from "../startChoice";
import type { ProjectRemovalPreview } from "../types";

export function RemoveProjectDialog({ project, onClose, onRemoved }: { project: { id: string; name: string }; onClose(): void; onRemoved(): Promise<void> | void }) {
  const [preview, setPreview] = useState<ProjectRemovalPreview | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const loadPreview = () =>
    api.removalPreview(project.id).then(
      (p) => (setPreview(p), true),
      (x) => (setErr(errorMessage(x)), false),
    );
  useEffect(() => {
    void loadPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const remove = (body: { deleteFiles?: boolean; paths?: string[] }) => {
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
          setStep(2);
        }
      })
      .finally(() => setBusy(false));
  };

  const name = project.name || project.id;
  const cancel = (
    <button type="button" className="ghost" onClick={onClose} data-testid="remove-project-cancel">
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
      <Modal title={`Remove ${name} from this hub?`} onClose={onClose} testId="remove-project-dialog">
        {err ? error : <p className="muted">Loading…</p>}
        <div className="modal-actions">{cancel}</div>
      </Modal>
    );
  }

  if (step === 1) {
    return (
      <Modal title={`Remove ${name} from this hub?`} onClose={onClose} testId="remove-project-dialog">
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
          <button type="button" onClick={() => setStep(2)} disabled={busy} data-testid="remove-project-delete-files">
            Also delete the files…
          </button>
          <button type="button" className="primary" data-autofocus disabled={busy} onClick={() => remove({})} data-testid="remove-project-confirm">
            Remove from this hub
          </button>
        </div>
      </Modal>
    );
  }

  const back = (
    <button type="button" className="ghost" onClick={() => (setErr(null), setStep(1))} disabled={busy} data-testid="remove-project-back">
      Back
    </button>
  );
  return (
    <Modal title={`Delete the files of ${name}?`} onClose={onClose} testId="remove-project-dialog">
      {preview.refused ? (
        <>
          <p className="error-text" data-testid="remove-project-refused">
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
          <p>
            {preview.whole ? (
              <>
                dp created this folder, so all of it goes: <code>{preview.folder}</code>.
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
          <ul className="remove-project-paths" data-testid="remove-project-paths">
            {preview.paths.map((p) => (
              <li key={p}>
                <code>{p}</code>
              </li>
            ))}
          </ul>
          <p>
            <strong>This cannot be undone.</strong>
          </p>
          {error}
          <div className="modal-actions">
            {back}
            {cancel}
            <button type="button" className="danger" disabled={busy} onClick={() => remove({ deleteFiles: true, paths: preview.paths })} data-testid="remove-project-delete">
              Delete these files and remove
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
