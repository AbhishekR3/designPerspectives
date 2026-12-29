/**
 * "Files that open on this computer" (Wave 16b, SEC-03): the file types dp asks the system to open for a reference to a
 * file on this computer. Shown only where opening is possible for this request (dp runs on this computer, one project,
 * from a browser there). Someone who manages people adds or removes types; the never list cannot be changed.
 */

import { useEffect, useState } from "react";
import { NEVER_GROUPS, neverReason, OPEN_TYPE_RE, words } from "../../../src/shared/openLists";
import { api } from "../api";
import { notify, run } from "../common/notify";
import type { OpenTypes } from "../types";

const clean = (t: string) => t.trim().replace(/^\./, "").toLowerCase();

export function OpenTypesSection() {
  const [info, setInfo] = useState<OpenTypes | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    api.openTypes().then(
      (t) => {
        if (gone) return;
        setInfo(t);
        setAdded(t.added);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, []);
  if (!info || !info.canOpen) return null;
  const dirty = JSON.stringify(added) !== JSON.stringify(info.added);
  // A list dp did not save on this computer (a clone, a copy, a file edited by hand) or one it cannot use is saved as it is
  // shown: that is what makes it count here, so Save is offered without a change.
  const canSaveNow = dirty || !info.accepted || info.problem !== null;
  const add = () => {
    const e = clean(typed);
    if (!e) return;
    const why = neverReason(e);
    if (why) return setError(why);
    if (!OPEN_TYPE_RE.test(e)) return setError("A file type is 1 to 16 lower-case letters and digits, without the dot, like drawio.");
    if (info.builtIn.includes(e) || added.includes(e)) return setError(`.${e} opens already.`);
    setError(null);
    setAdded([...added, e].sort());
    setTyped("");
  };
  const save = async () => {
    const t = await run(() => api.saveOpenTypes(added));
    if (t) {
      setInfo(t);
      setAdded(t.added);
      notify.success("Saved the file types that open.");
    }
  };
  return (
    <section className="open-types" data-testid="open-types">
      <h3>Files that open on this computer</h3>
      <p className="muted small">
        When someone clicks Open on a file they referenced, dp asks this computer to open it in its own app. Only these types open. The added types are kept on this computer, not in git.
      </p>
      {info.problem && (
        <p className="warn-note" data-testid="open-types-problem">
          {info.problem}
        </p>
      )}
      <p className="small">
        <strong>Built in:</strong> {info.builtIn.map((e) => `.${e}`).join(" ")}
      </p>
      <p className="small">
        <strong>Added here:</strong> {added.length === 0 && <span className="muted">nothing yet</span>}
        {added.map((e) => (
          <span key={e} className="chip" data-testid={`open-type-${e}`}>
            .{e}
            {info.canSave && (
              <button type="button" className="icon" aria-label={`Remove .${e}`} onClick={() => setAdded(added.filter((x) => x !== e))}>
                ×
              </button>
            )}
          </span>
        ))}
      </p>
      {info.canSave ? (
        <div className="row">
          <input
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder="drawio"
            aria-label="File type to add"
            data-testid="open-types-input"
          />
          <button type="button" onClick={add} data-testid="open-types-add">
            Add
          </button>
          <button type="button" className="primary" onClick={() => void save()} disabled={!canSaveNow} data-testid="open-types-save">
            Save
          </button>
        </div>
      ) : (
        <p className="muted small">Someone who manages people in this project can change these types.</p>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <details data-testid="open-types-never">
        <summary>Never opened</summary>
        <p className="muted small">This list is built in. A project cannot change it.</p>
        <ul className="small">
          {NEVER_GROUPS.map((g) => (
            <li key={g.why}>
              <strong>{g.why}.</strong>{" "}
              {words(g.exts)
                .map((e) => `.${e}`)
                .join(" ")}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
