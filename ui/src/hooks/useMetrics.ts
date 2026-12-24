// Model metrics (Wave 7, COD-12), for the page, the metric overlays and the panel of an element. One instance, in App.
// The server computes them at each request and stores nothing, so they are asked only while something shows them, and again
// when the model, its version or the compared version changes. The code scan's figures are asked by the tab that shows them.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, requestedCompare, requestedModel } from "../api";
import { inSnapshot, isExport } from "../exportMode";
import { errorMessage } from "../common/notify";
import type { AppState, MetricsResponse, ScanMetricsResponse } from "../types";

export interface MetricsApi {
  /** False in a static export that holds no metrics: then nothing about them is shown, and nothing is asked. */
  shown: boolean;
  /** The figures of the version on screen; null until they are known. */
  data: MetricsResponse | null;
  /** Why the last load failed. */
  error: string | null;
  reload(): void;
}

/**
 * `watching`: the Metrics page, a metric overlay or filter, or the panel of a system, container or component shows the figures.
 * `opening`: a version or a diagram is being opened (`loading` of useModel).
 */
export function useMetrics(state: AppState | null, watching: boolean, opening: boolean): MetricsApi {
  const shown = !isExport() || inSnapshot("/metrics");
  const wanted = !!state && shown && watching;
  // Which version an answer is of: one of another project or version is dropped, and never shown for the one on screen.
  const of = state ? `${state.root}|${state.model.ref}|${state.compare?.against ?? ""}` : "";
  const stamp = state ? `${of}|${state.version}` : "";
  const ofRef = useRef(of);
  ofRef.current = of;
  const stampRef = useRef(stamp);
  stampRef.current = stamp;
  const shownRef = useRef<{ model: string; compare: string } | null>(null);
  shownRef.current = state ? { model: state.model.ref, compare: state.compare?.against ?? "" } : null;
  /** An answer went to a version that was being opened. If that one fails to open, nothing else changes, so the figures are asked again then. */
  const dropped = useRef(false);
  const [held, setHeld] = useState<{ of: string; data: MetricsResponse } | null>(null);
  const [failed, setFailed] = useState<{ of: string; text: string } | null>(null);
  // One request at a time: asked for again meanwhile, it runs once more when this one is done.
  const running = useRef(false);
  const again = useRef(false);
  /** The model and version the figures held are of, so that opening the page again does not ask for the same ones. */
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
        const asked = ofRef.current;
        const at = stampRef.current;
        // While another version is being opened, requests go to that one already: its answer is not for what is still shown.
        const forShown = () => requestedModel() === shownRef.current?.model && (requestedCompare() ?? "") === shownRef.current?.compare;
        const sent = forShown();
        try {
          const data = await api.metrics();
          if (sent && asked === ofRef.current) {
            have.current = at;
            setHeld({ of: asked, data });
            setFailed(null);
          }
        } catch (e) {
          if (sent && asked === ofRef.current) setFailed({ of: asked, text: errorMessage(e) });
        }
        if (!sent) {
          if (forShown()) again.current = true;
          else dropped.current = true;
        }
      } while (again.current);
      running.current = false;
    })();
  }, []);

  useEffect(() => {
    if (wanted && have.current !== stamp) reload();
  }, [wanted, stamp, reload]);
  useEffect(() => {
    if (opening || !wanted || !dropped.current) return;
    dropped.current = false;
    if (have.current !== stampRef.current) reload();
  }, [opening, wanted, reload]);

  return {
    shown,
    data: held && held.of === of ? held.data : null,
    error: failed && failed.of === of ? failed.text : null,
    reload,
  };
}

/** The figures of the last code scan: asked when the tab that shows them opens (and when the model changes under it). */
export function useScanMetrics(of: string): { data: ScanMetricsResponse | null; error: string | null; reload(): void } {
  const [held, setHeld] = useState<{ of: string; data: ScanMetricsResponse | null; error: string | null } | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    api.metricsScan().then(
      (data) => live && setHeld({ of, data, error: null }),
      (e: unknown) => live && setHeld({ of, data: null, error: errorMessage(e) }),
    );
    return () => {
      live = false;
    };
  }, [of, turn]);
  const mine = held && held.of === of ? held : null;
  return { data: mine?.data ?? null, error: mine?.error ?? null, reload: useCallback(() => setTurn((t) => t + 1), []) };
}
