/**
 * Where each project's commits go (DRF-07), for the History page. Asked one after another, never all at once: each costs the server
 * several git commands. Asked again whenever `history` is another answer (after a commit, a push or a changed remote); what was there
 * shows until the new answer comes. With several projects, one repository is asked once.
 */

import { useEffect, useState } from "react";
import { api } from "../api";
import { errorMessage } from "../common/notify";
import { isPlain, learnt } from "../common/pushText";
import type { HistoryList, PushLook, PushState } from "../types";

export type PushLoad = { state: PushState; error?: undefined } | { state?: undefined; error: string };

export function usePushStates(history: HistoryList | null, isHub: boolean): ReadonlyMap<string, PushLoad> {
  const [states, setStates] = useState<ReadonlyMap<string, PushLoad>>(new Map());
  useEffect(() => {
    if (!history) return;
    let live = true;
    const put = (project: string, load: PushLoad) => setStates((m) => new Map(m).set(project, load));
    void (async () => {
      const covered = new Set<string>();
      for (const p of history.projects) {
        // Pushing is for someone who sees the whole project: the server would refuse the question.
        if (!p.git || p.partial || covered.has(p.project)) continue;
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
    })();
    return () => void (live = false);
  }, [history, isHub]);
  return states;
}

/** Ask the remote. dp notes what it answers, so when that says more than `line` does, `onLearnt` is called, for the page to ask for its lines again. */
export async function askRemote(project: string | null, line: PushState, onLearnt: () => void): Promise<PushLook> {
  const look = await api.pushLook(project);
  // Without waiting for it, and also when the dialog is closed by now. When it fails, the line stays as it is.
  if (look.ok || isPlain(look.code))
    void api.pushState(project).then(
      (now) => learnt(line, now) && onLearnt(),
      () => {},
    );
  return look;
}
