// Model metrics (Wave 7, COD-12), for the page, the metric overlays and the panel of an element. One instance, in App.
// The server computes them at each request and stores nothing (see `useVersionAnswer`). The code scan's figures are asked by the
// tab that shows them.

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { errorMessage } from "../common/notify";
import type { AppState, MetricsResponse, ScanMetricsResponse } from "../types";
import { useVersionAnswer, type VersionAnswer } from "./useVersionAnswer";

export type MetricsApi = VersionAnswer<MetricsResponse>;

/**
 * `watching`: the Metrics page, a metric overlay or filter, or the panel of a system, container or component shows the figures.
 * `opening`: a version or a diagram is being opened (`loading` of useModel).
 */
export function useMetrics(state: AppState | null, watching: boolean, opening: boolean): MetricsApi {
  return useVersionAnswer(state, "/metrics", api.metrics, watching, opening);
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
