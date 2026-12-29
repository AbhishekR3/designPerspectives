/** What an agent changed in the draft shown (Wave 36, DRF-03): one run of it, read again whenever the draft on screen is, and the two ways to undo it. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, isStale } from "../api";
import { errorMessage } from "../common/notify";
import { ratingsSent } from "../common/rateOne";
import type { AgentChangesResponse, AppState, TakeOutResponse } from "../types";

export interface AgentChanges {
  data: AgentChangesResponse | null;
  error: string | null;
  /** Another run of the list. */
  pickRun(run: number): void;
  /**
   * What the page shows, once everything the person changed here is stored and read again: only then is a change of the draft that it does not
   * show somebody else's.
   */
  whenCalm(): Promise<AgentChangesResponse | null>;
  /** The same run with what taking out one change would do. Shown too when the draft is another one by now. */
  ask(take: string): Promise<{ answer: AgentChangesResponse; stale: boolean }>;
  /** Take one change out. "stale": the draft was another one by then, and nothing was done. Null: refused, and the app has said why. */
  takeOut(key: string, of: AgentChangesResponse): Promise<TakeOutResponse | "stale" | null>;
  putBack(of: AgentChangesResponse): Promise<"done" | "stale" | null>;
}

export function useAgentChanges({
  draftId,
  state,
  settled,
  mutate,
}: {
  draftId: string;
  state: AppState;
  /** No edit of this page is on its way (`useModel`). */
  settled: boolean;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
}): AgentChanges {
  const [data, setData] = useState<AgentChangesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wanted, setWanted] = useState<number | undefined>(undefined);
  /** The state that the data on screen was asked for after. */
  const [answered, setAnswered] = useState<AppState | null>(null);
  const newest = useRef(0);
  const shown = useRef(data);
  shown.current = data;

  useEffect(() => {
    const count = newest;
    const my = ++count.current;
    api.agentChanges(draftId, wanted).then(
      (r) => {
        if (my !== newest.current) return;
        setData(r);
        setError(null);
        setAnswered(state);
      },
      (e: unknown) => {
        if (my !== newest.current) return;
        // The run that was chosen is not kept any more: the newest one is shown.
        if (wanted !== undefined && e instanceof ApiError && e.status === 404) return setWanted(undefined);
        setError(errorMessage(e));
        setAnswered(state);
      },
    );
    return () => void count.current++;
  }, [draftId, state, wanted]);

  const calm = settled && answered === state;
  const isCalm = useRef(calm);
  isCalm.current = calm;
  const waiting = useRef<(() => void)[]>([]);
  useEffect(() => {
    if (!calm) return;
    const go = waiting.current;
    waiting.current = [];
    for (const f of go) f();
  }, [calm]);
  const whenCalm = useCallback(async () => {
    await ratingsSent();
    if (!isCalm.current) await new Promise<void>((done) => waiting.current.push(done));
    return shown.current;
  }, []);

  const ask = async (take: string) => {
    const before = shown.current;
    const answer = await api.agentChanges(draftId, before?.run ?? undefined, take);
    const stale = answer.version !== before?.version;
    if (stale) setData(answer);
    return { answer, stale };
  };

  /** One change of the draft, whose refusal as stale is the caller's to tell. */
  const change = async <T>(fn: () => Promise<T>): Promise<T | "stale" | null> => {
    let out: T | "stale" | null = null;
    await mutate(async () => {
      try {
        out = await fn();
      } catch (e) {
        if (!isStale(e)) throw e;
        out = "stale";
      }
    });
    return out;
  };

  return {
    data,
    error,
    pickRun: setWanted,
    whenCalm,
    ask,
    takeOut: (key, of) => change(() => api.takeOut(draftId, { run: of.run!, keys: [key], version: of.version })),
    putBack: async (of) => {
      const r = await change(() => api.putBack(draftId, { run: of.run!, version: of.version }));
      return r && r !== "stale" ? "done" : r;
    },
  };
}
