// An answer that the server computes from the version on screen and stores nowhere (the metrics, the characteristics table). It is
// asked only while something shows it, and again when the model, its version or the compared version changes.

import { useCallback, useEffect, useRef, useState } from "react";
import { requestedCompare, requestedModel } from "../api";
import { inSnapshot, isExport } from "../exportMode";
import { errorMessage } from "../common/notify";
import type { AppState } from "../types";

export interface VersionAnswer<T> {
  /** False in a static export that does not hold the answer: then nothing about it is shown, and nothing is asked. */
  shown: boolean;
  /** The answer for the version on screen; null until it is known. Compared with another version, the last answer stays until the new one is there. */
  data: T | null;
  /** The answer is of the model as it is on screen now (false while it is asked again after a change). */
  fresh: boolean;
  /** Why the last load failed. */
  error: string | null;
  reload(): void;
}

/**
 * `path`: the route, as a static export holds its answers. `ask`: the request, the same function at every render.
 * `watching`: something shows the answer. `opening`: a version or a diagram is being opened (`loading` of useModel).
 */
export function useVersionAnswer<T>(state: AppState | null, path: string, ask: () => Promise<T>, watching: boolean, opening: boolean): VersionAnswer<T> {
  const shown = !isExport() || inSnapshot(path);
  const wanted = !!state && shown && watching;
  // Which version an answer is of: one of another project or version is dropped, and never shown for the one on screen.
  const model = state ? `${state.root}|${state.model.ref}` : "";
  const of = state ? `${model}|${state.compare?.against ?? ""}` : "";
  const stamp = state ? `${of}|${state.version}` : "";
  const ofRef = useRef({ of, model });
  ofRef.current = { of, model };
  const stampRef = useRef(stamp);
  stampRef.current = stamp;
  const shownRef = useRef<{ model: string; compare: string } | null>(null);
  shownRef.current = state ? { model: state.model.ref, compare: state.compare?.against ?? "" } : null;
  /** An answer went to a version that was being opened. If that one fails to open, nothing else changes, so it is asked again then. */
  const dropped = useRef(false);
  const [held, setHeld] = useState<{ of: string; model: string; at: string; data: T } | null>(null);
  const [failed, setFailed] = useState<{ of: string; text: string } | null>(null);
  // One request at a time: asked for again meanwhile, it runs once more when this one is done.
  const running = useRef(false);
  const again = useRef(false);
  /** The model and version the answer held is of, so that opening a page again does not ask for the same one. */
  const have = useRef("");

  const reload = useCallback(() => {
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    void (async () => {
      do {
        again.current = false;
        const { of: asked, model } = ofRef.current;
        const at = stampRef.current;
        // While another version is being opened, requests go to that one already: its answer is not for what is still shown.
        const forShown = () => requestedModel() === shownRef.current?.model && (requestedCompare() ?? "") === shownRef.current?.compare;
        const sent = forShown();
        try {
          const data = await ask();
          if (sent && asked === ofRef.current.of) {
            have.current = at;
            setHeld({ of: asked, model, at, data });
            setFailed(null);
          }
        } catch (e) {
          if (sent && asked === ofRef.current.of) setFailed({ of: asked, text: errorMessage(e) });
        }
        if (!sent) {
          if (forShown()) again.current = true;
          else dropped.current = true;
        }
      } while (again.current);
      running.current = false;
    })();
  }, [ask]);

  useEffect(() => {
    if (wanted && have.current !== stamp) reload();
  }, [wanted, stamp, reload]);
  useEffect(() => {
    if (opening || !wanted || !dropped.current) return;
    dropped.current = false;
    if (have.current !== stampRef.current) reload();
  }, [opening, wanted, reload]);

  const error = failed && failed.of === of ? failed.text : null;
  return {
    shown,
    // The figures of a version are the same whatever it is compared with, so a page keeps what it shows, and what is typed on it.
    data: held && (held.of === of || (held.model === model && !error)) ? held.data : null,
    fresh: held?.at === stamp,
    error,
    reload,
  };
}
