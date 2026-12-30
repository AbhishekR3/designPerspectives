// What the server finds for the search of the page (CAN-14): `useFind` everything but files first, once more for kinds that the others left
// no room for, then the files, which can take seconds; `useFindKind` all of one kind. Asked for once the typing has paused; an answer to an older text is dropped, and its request is ended.

import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { errorMessage } from "../common/notify";
import { askedFor, joined, tooFew, withMore, type LaterAnswer } from "../common/searchRows";

/** How long nothing is typed before the server is asked. */
const PAUSE_MS = 250;

interface Answer extends LaterAnswer {
  /** Why not every file was searched, in words. */
  note: string | null;
  error: string | null;
  /** The hits are there, and the files are. */
  hitsDone: boolean;
  filesDone: boolean;
  /** Nothing more is to come, whether or not it failed. */
  done: boolean;
}

export interface Find {
  answer: Answer;
  /** Something is still to come for this text. */
  searching: boolean;
}

const NOTHING: Answer = { hits: [], counts: {}, files: [], note: null, error: null, hitsDone: false, filesDone: false, done: false };

type Ask = (show: (more: Partial<Answer>) => void, signal: AbortSignal) => Promise<void>;

/** `key`: what is asked for, empty for nothing. `off`: ask nothing now. `pause`: how long it has to stand before it is asked for. */
function useAsked(key: string, off: boolean, pause: number, ask: Ask): Find {
  const [answer, setAnswer] = useState<Answer & { key: string }>({ ...NOTHING, key: "" });
  const now = useRef({ answer, pause, ask });
  now.current = { answer, pause, ask };
  useEffect(() => {
    const { answer: last, pause, ask } = now.current;
    if (!key || off || (last.key === key && last.done && !last.error)) return;
    const asked = new AbortController();
    const { signal } = asked;
    const go = async () => {
      let so = { ...NOTHING, key };
      const show = (more: Partial<Answer>) => {
        if (!signal.aborted) setAnswer((so = { ...so, ...more }));
      };
      try {
        await ask(show, signal);
        show({ done: true });
      } catch (e) {
        show({ error: errorMessage(e), done: true });
      }
    };
    const timer = window.setTimeout(() => void go(), pause);
    return () => {
      window.clearTimeout(timer);
      asked.abort();
    };
  }, [key, off]);
  return useMemo(() => {
    const here = answer.key === key ? answer : NOTHING;
    return { answer: here, searching: !!key && !off && !here.done };
  }, [answer, key, off]);
}

/** The files as an answer has them. */
const filesOf = async (text: string, all: boolean, signal: AbortSignal): Promise<Partial<Answer>> => {
  const { files, total, cut, problem } = await api.findFiles(text, all, signal);
  return { files, allFiles: total, filesDone: true, note: [problem, cut].filter(Boolean).join(" ") || null };
};

/** `text`: what is typed, without the spaces around it. `off`: ask nothing (a static export, a character that is still being composed). */
export function useFind(text: string, off: boolean): Find {
  return useAsked(text, off, PAUSE_MS, async (show, signal) => {
    const found = await api.find(text, null, signal);
    const few = tooFew(found);
    show({ ...(few.length ? withMore(found, await api.find(text, few, signal)) : { hits: found.hits, counts: found.counts }), hitsDone: true });
    if (!signal.aborted) show(await filesOf(text, false, signal));
  });
}

/** Everything of the group `kind` of the search, null for none. `at`: the text for which the kind was opened, which is asked for without a pause. */
export function useFindKind(text: string, kind: string | null, at: string | undefined, off: boolean): Find {
  return useAsked(text && kind ? JSON.stringify([kind, text]) : "", off, text === at ? 0 : PAUSE_MS, async (show, signal) => {
    const asked = kind ? askedFor(kind) : null;
    if (asked === "files") show(await filesOf(text, true, signal));
    else if (asked) show(joined(await Promise.all(asked.map((k) => api.find(text, [k], signal)))));
  });
}
