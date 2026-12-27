/**
 * One digest of the code (COD-13): its text, its summaries, and what a person decides about them. A person decides about the summary they saw: where
 * another one is there by now the server refuses, and what is there now is read again.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { notDecidedText } from "../common/digestsText";
import { errorMessage, notify } from "../common/notify";
import type { DigestResponse } from "../types";

/** `remove`: the accepted summary, which is a file of the project; `discard`: the one that waits. */
export type SummaryDecision = "accept" | "discard" | "remove";

export interface DigestApi {
  /** Stays while it is read again. */
  got: DigestResponse | null;
  /** Why the last look failed. */
  error: string | null;
  /** What is being decided. It ends when `got` says what is there after it. */
  busy: SummaryDecision | null;
  /** What the last decision did, or why it did nothing; both null before the first one and while one is under way. */
  done: SummaryDecision | null;
  refused: string | null;
  /** While one is under way nothing happens. */
  decide(what: SummaryDecision, hash: string): Promise<void>;
}

/** `changes`: another one when something else changed this digest. `onDecided`: after each decision, also one that was refused. */
export function useDigest({ id, name }: { id: string; name: string }, changes: number, onDecided: () => void): DigestApi {
  const [got, setGot] = useState<DigestResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<SummaryDecision | null>(null);
  const [done, setDone] = useState<SummaryDecision | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const underWay = useRef<AbortController | null>(null);
  const deciding = useRef(false);
  /** What shows this digest is still there. */
  const alive = useRef(false);
  const decided = useRef(onDecided);
  decided.current = onDecided;

  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const load = useCallback(async () => {
    underWay.current?.abort();
    const mine = new AbortController();
    underWay.current = mine;
    try {
      const answer = await api.digest(id, mine.signal);
      if (mine.signal.aborted) return;
      setGot(answer);
      setError(null);
    } catch (e) {
      if (!mine.signal.aborted) setError(errorMessage(e));
    }
  }, [id]);
  useEffect(() => {
    // What was decided here before is not about what is there now.
    setDone(null);
    setRefused(null);
    void load();
    return () => underWay.current?.abort();
  }, [load, changes]);

  const decide = useCallback(
    async (what: SummaryDecision, hash: string) => {
      if (deciding.current) return;
      deciding.current = true;
      // A look that began before says nothing of what is decided now.
      underWay.current?.abort();
      const mine = new AbortController();
      underWay.current = mine;
      setBusy(what);
      setDone(null);
      setRefused(null);
      try {
        const answer = await api.digestSummary(id, { do: what === "accept" ? "accept" : "discard", hash });
        if (!mine.signal.aborted) {
          setGot(answer);
          setError(null);
        } else if (alive.current) await load(); // A look began meanwhile, for something else that changed. It can have read what was there before.
        setDone(what);
      } catch (e) {
        const why = errorMessage(e);
        if (alive.current) {
          setRefused(why);
          await load();
        } else notify.error(notDecidedText(name, what, why));
      }
      deciding.current = false;
      setBusy(null);
      decided.current();
    },
    [id, name, load],
  );
  return { got, error, busy, done, refused, decide };
}
