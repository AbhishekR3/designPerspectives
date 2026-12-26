/**
 * Where each project's commits go (DRF-07), for the History page. Asked one after another, never all at once: each costs the server
 * several git commands. Asked again whenever `history` is another answer (after a commit, a push or a changed remote); what was there
 * shows until the new answer comes. With several projects, one repository is asked once.
 */

import { useEffect, useState } from "react";
import { api } from "../api";
import { errorMessage } from "../common/notify";
import type { HistoryList, PushState } from "../types";

export type PushLoad = { state: PushState; error?: undefined } | { state?: undefined; error: string };

export function usePushStates(history: HistoryList | null, isHub: boolean): { states: ReadonlyMap<string, PushLoad>; loading: boolean } {
  const [states, setStates] = useState<ReadonlyMap<string, PushLoad>>(new Map());
  const [asked, setAsked] = useState<HistoryList | null>(null);
  useEffect(() => {
    if (!history) return;
    let live = true;
    const put = (project: string, load: PushLoad) => setStates((m) => new Map(m).set(project, load));
    void (async () => {
      const covered = new Set<string>();
      for (const p of history.projects) {
        if (!p.git || covered.has(p.project)) continue;
        try {
          const state = await api.pushState(isHub ? p.project : null);
          if (!live) return;
          put(p.project, { state });
          if (history.projects.length > 1) for (const other of state.repository?.projects ?? []) if (other !== p.project) covered.add(other);
        } catch (e) {
          if (!live) return;
          put(p.project, { error: errorMessage(e) });
        }
      }
      setAsked(history);
    })();
    return () => void (live = false);
  }, [history, isHub]);
  return { states, loading: !!history && asked !== history };
}
