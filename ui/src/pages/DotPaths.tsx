/**
 * "Dot files dp may read" (Wave 5b, SEC-02): the files and folders whose name starts with a dot that dp reads as code, read
 * only and masked. Someone who manages people adds or removes entries; the never list cannot be changed. The server judges
 * an entry; nothing is shown when it refuses the request.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import { errorMessage, notify } from "../common/notify";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import type { DotPaths } from "../types";

export function DotPathsSection({ project }: { project: string | null }) {
  const [info, setInfo] = useState<DotPaths | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const section = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // The place of an entry just removed: its button is gone, so the next one (else the field) takes the keyboard.
  const removed = useRef<number | null>(null);
  useLayoutEffect(() => {
    const at = removed.current;
    if (at === null) return;
    removed.current = null;
    const buttons = section.current?.querySelectorAll<HTMLButtonElement>(".chip button");
    (buttons?.[Math.min(at, buttons.length - 1)] ?? input.current)?.focus();
  }, [added]);
  const dirty = !!info && JSON.stringify(added) !== JSON.stringify(info.added);
  useUnsavedGuard(dirty, { scope: "page:people", message: "The changes to the dot files dp may read are not saved.", onDiscard: () => info && setAdded(info.added) });
  useEffect(() => {
    let gone = false;
    api.dotPaths(project).then(
      (d) => {
        if (gone) return;
        setInfo(d);
        setAdded(d.added);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [project]);
  if (!info) return null;
  // A list dp did not save on this computer, or one it cannot use, is saved as it is shown: that makes it count here.
  const canSaveNow = dirty || !info.accepted || info.problem !== null;
  const add = () => {
    const e = typed.trim();
    if (!e) return;
    if (added.includes(e)) return setError(`${e} is in the list already.`);
    setError(null);
    setAdded([...added, e].sort());
    setTyped("");
  };
  // The server judges each entry; its refusal stays beside the list until the list changes.
  const save = async () => {
    try {
      const d = await api.saveDotPaths(added, project);
      setInfo(d);
      setAdded(d.added);
      setError(null);
      // Save turns off now: the keyboard goes to the field beside it.
      input.current?.focus();
      notify.success("Saved the dot files dp may read.");
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <section className="open-types" data-testid="dot-paths" ref={section}>
      <h3>Dot files dp may read</h3>
      <p className="muted small">
        dp reads no file or folder whose name starts with a dot, except these. They are read only, and secret values in them are masked. Added entries count on this computer only.
      </p>
      {info.problem && (
        <p className="warn-note" data-testid="dot-paths-problem">
          {info.problem}
        </p>
      )}
      <p className="small">
        <strong>Built in:</strong> {info.builtIn.join(" ")}
      </p>
      <p className="small">
        <strong>Added here:</strong> {added.length === 0 && <span className="muted">nothing yet</span>}{" "}
        {added.map((e, i) => (
          <span key={e} className="chip" data-testid={`dot-path-${e}`}>
            {e}
            {info.canSave && (
              <button
                type="button"
                className="icon"
                aria-label={`Remove ${e}`}
                onClick={() => {
                  setError(null);
                  removed.current = i;
                  setAdded(added.filter((x) => x !== e));
                }}
              >
                ×
              </button>
            )}
          </span>
        ))}
      </p>
      {info.canSave ? (
        <>
          <p className="muted small" id="dot-paths-hint">
            <code>.circleci/</code> for a folder, <code>.tool-versions</code> for a file.
          </p>
          <div className="row">
            <input
              ref={input}
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => e.key === "Enter" && add()}
              placeholder=".circleci/"
              aria-label="Dot file or folder to add"
              aria-describedby="dot-paths-hint"
              data-testid="dot-paths-input"
            />
            <button type="button" onClick={add} data-testid="dot-paths-add">
              Add
            </button>
            <button type="button" className="primary" onClick={() => void save()} disabled={!canSaveNow} data-testid="dot-paths-save">
              Save
            </button>
          </div>
        </>
      ) : (
        <p className="muted small">Someone who manages people in this project can change these.</p>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <details data-testid="dot-paths-never">
        <summary>Never read</summary>
        <p className="muted small">This list is built in. A project cannot change it.</p>
        <ul className="small">
          {info.never.map((n) => (
            <li key={n}>
              <code>{n}</code>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
