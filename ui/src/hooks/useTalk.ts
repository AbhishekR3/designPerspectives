/**
 * The server state of "Talk it through" (Wave 20): the rounds and what the person's own talk holds. Reads and changes go one after
 * another, so a change is made on the `rev` the one before it left, and no read that was under way undoes what a change answered.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, ApiError } from "../api";
import { errorMessage } from "../common/notify";
import type { TalkChange } from "../common/talkText";
import type { BmoTalk } from "../types";

/** `left`: the talk is deleted, and the files written for the person's agent stay in this folder. */
export type TalkAnswer = { ok: true; talk: BmoTalk; left?: string } | { ok: false; message: string };

export interface TalkApi {
  data: BmoTalk | null;
  loadError: string | null;
  busy: boolean;
  /** Reads the talk again; what was read, or null when it could not be. */
  load(): Promise<BmoTalk | null>;
  change(c: TalkChange): Promise<TalkAnswer>;
  /** Deletes the conversation: every answer of this person goes. */
  startAgain(): Promise<TalkAnswer>;
}

/** `version`: changes when the main model may have, because the plan follows it. */
export function useTalk(version: string): TalkApi {
  const [data, setData] = useState<BmoTalk | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef<BmoTalk | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** False once the page is gone (also with another project): what still waits in the queue is not sent. */
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const take = useCallback((talk: BmoTalk) => {
    latest.current = talk;
    flushSync(() => {
      setData(talk);
      setLoadError(null);
    });
  }, []);
  const read = useCallback(async (): Promise<BmoTalk | null> => {
    if (!alive.current) return null;
    try {
      const talk = await api.talk();
      take(talk);
      return talk;
    } catch (e) {
      setLoadError(errorMessage(e));
      return null;
    }
  }, [take]);
  const queued = useCallback(<T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(work);
    queue.current = next.catch(() => undefined);
    return next;
  }, []);
  const load = useCallback(() => queued(read), [queued, read]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const inTurn = useCallback(
    (work: () => Promise<TalkAnswer>): Promise<TalkAnswer> =>
      queued(async () => {
        if (!alive.current) return { ok: false, message: "The page was left before this was saved." };
        setBusy(true);
        try {
          return await work();
        } finally {
          setBusy(false);
        }
      }),
    [queued],
  );

  const change = useCallback(
    (c: TalkChange) =>
      inTurn(async () => {
        try {
          const talk = await api.talkChange({ ...c, rev: latest.current?.rev ?? 0 });
          take(talk);
          return { ok: true, talk };
        } catch (e) {
          // Changed in another tab: what is there now is read, and the person tries again.
          if (e instanceof ApiError && e.status === 409) await read();
          return { ok: false, message: errorMessage(e) };
        }
      }),
    [inTurn, take, read],
  );

  const startAgain = useCallback(
    () =>
      inTurn(async () => {
        const id = latest.current?.conversation;
        let left: string | undefined;
        try {
          if (id) left = (await api.bmoDeleteConversation(id)).left;
        } catch (e) {
          // 404: another window started again already. What is there now is read.
          if (!(e instanceof ApiError && e.status === 404)) return { ok: false, message: errorMessage(e) };
        }
        const talk = await read();
        return talk ? { ok: true, talk, left } : { ok: false, message: "The talk could not be read again." };
      }),
    [inTurn, read],
  );

  return { data, loadError, busy, load, change, startAgain };
}
