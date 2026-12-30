// What the server finds for the search of the page (CAN-14): first everything but files, then the files, which can take seconds.
// Asked for once the typing has paused; an answer to an older text is dropped, and its request is ended.

import { useEffect, useRef, useState } from "react";
import { api, FIND_LIMIT } from "../api";
import { errorMessage } from "../common/notify";
import type { LaterAnswer } from "../common/searchRows";

/** How long nothing is typed before the server is asked. */
const PAUSE_MS = 250;

interface Answer extends LaterAnswer {
  text: string;
  /** Why not every file was searched, in words. */
  note: string | null;
  error: string | null;
  done: boolean;
}

export interface Find {
  answer: LaterAnswer & Pick<Answer, "note">;
  /** Something is still to come for this text. */
  searching: boolean;
  error: string | null;
}

const NOTHING: Omit<Answer, "text"> = { hits: [], all: true, files: [], note: null, error: null, done: false };

/** `text`: what is typed, without the spaces around it. `off`: ask nothing (a static export, a character that is still being composed). */
export function useFind(text: string, off: boolean): Find {
  const [answer, setAnswer] = useState<Answer>({ ...NOTHING, text: "" });
  const last = useRef(answer);
  last.current = answer;
  useEffect(() => {
    if (!text || off || (last.current.text === text && last.current.done && !last.current.error)) return;
    const asked = new AbortController();
    const { signal } = asked;
    const ask = async () => {
      let so: Answer = { ...NOTHING, text };
      const show = (more: Partial<Answer>) => {
        if (!signal.aborted) setAnswer((so = { ...so, ...more }));
      };
      try {
        const { hits } = await api.find(text, signal);
        show({ hits, all: hits.length < FIND_LIMIT });
        if (signal.aborted) return;
        const { files, cut, problem } = await api.findFiles(text, signal);
        show({ files, note: [problem, cut].filter(Boolean).join(" ") || null, done: true });
      } catch (e) {
        show({ error: errorMessage(e), done: true });
      }
    };
    const timer = window.setTimeout(() => void ask(), PAUSE_MS);
    return () => {
      window.clearTimeout(timer);
      asked.abort();
    };
  }, [text, off]);
  const now = answer.text === text ? answer : { ...NOTHING, text };
  return { answer: now, searching: !!text && !off && !now.done, error: now.error };
}
