/**
 * Files on this computer (Wave 16b): who may open them from the page, and the dialog that references one.
 * dp keeps only the path text of a reference and never copies or reads the file.
 */

import { createContext, useContext, useState, type ReactNode } from "react";
import { Modal } from "../panels/formParts";
import { Icon } from "./icons";
import { errorMessage } from "./notify";
import { CodeOffContext } from "./codeOff";

const LocalFilesContext = createContext<{ canOpen: boolean }>({ canOpen: false });

/**
 * Says whether this request may open files on this computer (`state.can.openLocal`; outside it, nothing opens), and why the
 * project has no code to read, while it has none (`codeOff`, read with `useCodeOff`).
 */
export function LocalFilesProvider({ canOpen, codeOff = null, children }: { canOpen: boolean; codeOff?: string | null; children: ReactNode }) {
  return (
    <CodeOffContext.Provider value={codeOff}>
      <LocalFilesContext.Provider value={{ canOpen }}>{children}</LocalFilesContext.Provider>
    </CodeOffContext.Provider>
  );
}

export const useLocalFiles = () => useContext(LocalFilesContext);

/** The last part of a path, the name a reference starts with. */
export const lastPart = (p: string): string =>
  p
    .trim()
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() ?? "";

/**
 * "Reference a file on this computer": a button and a small dialog with a path and a name. `onAdd` gets the path and
 * name; the server checks the path text and its sentence is shown as it comes.
 */
export function ReferenceLocalButton({
  onAdd,
  disabled,
  className = "small",
  note,
}: {
  onAdd(local: { local: string; name: string }): unknown;
  disabled?: boolean;
  className?: string;
  /** What happens to the path where this reference is kept, one more sentence in the dialog. */
  note?: string;
}) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setOpen(false);
    setPath("");
    setName("");
    setNameTouched(false);
    setError(null);
  };
  const save = async () => {
    const p = path.trim();
    if (!p) {
      setError("Type the path of the file.");
      return;
    }
    setBusy(true);
    try {
      const done = await onAdd({ local: p, name: (nameTouched ? name.trim() : "") || lastPart(p) });
      if (done !== false) close();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => setOpen(true)} data-testid="reference-local-button">
        <Icon name="file" size={12} /> Reference a file on this computer
      </button>
      {open && (
        <Modal title="Reference a file on this computer" onClose={close} testId="reference-local-dialog">
          <p className="muted small">
            dp keeps the path only and never copies the file. A teammate's computer may not have it. On a Mac, select the file in Finder, then press Option-Command-C to copy its path.
          </p>
          {note && (
            <p className="muted small" data-testid="reference-local-note">
              {note}
            </p>
          )}
          <label className="field">
            <span>Path</span>
            <input
              type="text"
              value={path}
              data-typed={path.trim() ? "true" : undefined}
              placeholder="~/Documents/report.pdf"
              autoFocus
              onChange={(e) => {
                setPath(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => e.key === "Enter" && void save()}
              data-testid="reference-local-path"
            />
          </label>
          <label className="field">
            <span>Name</span>
            <input
              type="text"
              value={nameTouched ? name : lastPart(path)}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              onKeyDown={(e) => e.key === "Enter" && void save()}
              data-testid="reference-local-name"
            />
          </label>
          {error && (
            <p className="error small" role="alert" data-testid="reference-local-error">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" onClick={close}>
              Cancel
            </button>
            <button type="button" className="primary" disabled={busy} onClick={() => void save()} data-testid="reference-local-save">
              Add
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
