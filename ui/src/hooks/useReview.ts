// One design review (REC-05, Wave 31), for the Review page: its rows with what dp says about each, and the changes of them.
// The server runs dp's checks at each load, so it is asked again when the model, its version or its rules change, and when the rows
// changed on the checklist without this page. An answer or a note saved here changes its row from the server's reply: no check runs
// for it. Saves go one after another, each to the version it was made in; what was chosen meanwhile is sent when its turn comes,
// the last choice of a row only.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, madeIn, requestedModel, type MadeIn } from "../api";
import { errorMessage, run } from "../common/notify";
import { countRows, reviewStamp } from "../common/reviewText";
import type { ChecklistApi } from "./useChecklist";
import type { AppState, ChecklistItem, CommentKind, CommentTarget, DesignReviewRequest, DesignReviewResponse, DesignReviewRow } from "../types";

export interface ReviewApi {
  /** The review; what was loaded stays while it is asked again. */
  data: DesignReviewResponse | null;
  /** `data` was asked for in another version than the one on screen: what it says of the version does not hold now. */
  stale: boolean;
  /** Why the last load failed. */
  error: string | null;
  /** There is no such review; `data` is then what was there before somebody deleted it. */
  gone: boolean;
  loading: boolean;
  /** Ask again; resolves when the answer is there. */
  reload(): Promise<void>;
  /** The answer of a row as chosen, also while it is on its way to the server. */
  verdictOf(item: ChecklistItem): string | null;
  /** Answer a row, or take the answer back (null). Resolves false when it failed, or when another choice for the row followed. */
  answer(row: string, verdict: string | null): Promise<boolean>;
  /** "Does not apply", or ask the row again. */
  skip(row: string, on: boolean): Promise<boolean>;
  note(row: string, text: string): Promise<boolean>;
  /** Answer a row and set its note in one request ("Use this answer"). */
  use(row: string, verdict: string, note: string): Promise<boolean>;
  followUp(row: string, text: string): Promise<boolean>;
  comment(row: string, body: { text: string; kind: CommentKind; target?: CommentTarget; author?: string }): Promise<boolean>;
  /** Start a review: null when it was refused (the error is shown). */
  start(body: DesignReviewRequest): Promise<DesignReviewResponse | null>;
  /** The page goes to a review that was just started: its rows are here already, so it is not asked for again. */
  show(made: DesignReviewResponse): void;
  /** Delete the review shown. */
  remove(): Promise<boolean>;
  /** The review of the address was deleted here. */
  removed: boolean;
}

interface Held {
  /** The project and version it was asked in. */
  of: string;
  id: string;
  data: DesignReviewResponse;
}

const stampOf = (d: DesignReviewResponse): string =>
  reviewStamp(
    d.rows.flatMap((r) => [r.item, ...r.followUps]),
    d.review.id,
  );

/** `id`: the review of the address, or null. `onComment`: a comment was made of a row. */
export function useReview(state: AppState, checklist: ChecklistApi, id: string | null, onComment: () => void): ReviewApi {
  const of = `${state.root}|${state.model.ref}`;
  const now = useRef({ of, id, model: state.model.ref });
  now.current = { of, id, model: state.model.ref };
  const [held, setHeld] = useState<Held | null>(null);
  const [failed, setFailed] = useState<{ of: string; id: string; text: string; gone: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const [removed, setRemoved] = useState<string | null>(null);
  /** The answers chosen and not yet stored. */
  const [wanted, setWanted] = useState<ReadonlyMap<string, string | null>>(new Map());
  const wantedNow = useRef(wanted);
  const want = (next: ReadonlyMap<string, string | null>) => {
    wantedNow.current = next;
    setWanted(next);
  };
  /** Changes with each change of a row here: an answer that was asked for before it is older than what is shown. */
  const edits = useRef(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // One request at a time: asked for again meanwhile, it runs once more when this one is done.
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const reload = useCallback((): Promise<void> => {
    if (now.current.id === null) return Promise.resolve();
    if (running.current) {
      again.current = true;
      return running.current;
    }
    setLoading(true);
    const work = (async () => {
      do {
        again.current = false;
        const asked = now.current;
        if (asked.id === null) break;
        const before = edits.current;
        // While another version is being opened, requests go to that one already: its answer is not for what is still shown.
        const sent = requestedModel() === asked.model;
        const current = () => sent && now.current.of === asked.of && now.current.id === asked.id && before === edits.current;
        try {
          const data = await api.review(asked.id);
          if (current()) {
            setHeld({ of: asked.of, id: asked.id, data });
            setFailed(null);
          } else if (before !== edits.current) again.current = true;
        } catch (e) {
          if (current()) setFailed({ of: asked.of, id: asked.id, text: errorMessage(e), gone: e instanceof ApiError && e.status === 404 });
        }
      } while (again.current && live.current);
      running.current = null;
      setLoading(false);
    })();
    running.current = work;
    return work;
  }, []);

  /** The review the page is about to show (`show`). */
  const started = useRef<string | null>(null);
  const { version } = state;
  const rules = JSON.stringify(state.rulesSettings);
  useEffect(() => {
    const fresh = started.current !== null && started.current === id;
    started.current = null;
    if (id !== null && !fresh) void reload();
  }, [id, of, version, rules, reload]);

  const saving = useRef(0);
  // The rows changed somewhere else: on the checklist card, or by another person.
  const heldNow = useRef(held);
  heldNow.current = held;
  const list = checklist.data;
  useEffect(() => {
    const shown = heldNow.current;
    if (!list || !shown || shown.id !== now.current.id || saving.current > 0) return;
    if (reviewStamp(list.items, shown.id) !== stampOf(shown.data)) void reload();
  }, [list, reload]);

  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** One after another; a failure is shown, and gives undefined. `fn` sends to the version on screen now, whichever is there at its turn. */
  const save = <T>(fn: (at: MadeIn) => Promise<T>): Promise<T | undefined> => {
    saving.current++;
    const at = madeIn(now.current.model);
    const mine = queue.current.then(() => run(() => fn(at))).finally(() => saving.current--);
    queue.current = mine;
    return mine;
  };
  const change = (row: string, fn: (r: DesignReviewRow) => DesignReviewRow) => {
    edits.current++;
    setHeld((h) => {
      if (!h) return h;
      const rows = h.data.rows.map((r) => (r.item.id === row ? fn(r) : r));
      return { ...h, data: { review: { ...h.data.review, ...countRows(rows.map((r) => r.item)) }, rows } };
    });
  };
  /** The row as the server stored it; what the server only works out for the version shown stays. */
  const stored = (row: string, item: ChecklistItem) => change(row, (r) => ({ ...r, item: { ...item, ...(r.item.missing ? { missing: true } : {}) } }));
  /** After a change: the card and the lists of reviews. A refusal can mean that the row is gone, so the review is asked again. */
  const after = <T>(done: T | undefined): done is T => {
    if (done === undefined) void reload();
    void checklist.reload();
    return done !== undefined;
  };
  const patch = async (row: string, body: Parameters<typeof api.checklistPatch>[1]): Promise<boolean> => {
    const item = await save((at) => api.checklistPatch(row, body, at));
    if (item) stored(row, item);
    return after(item);
  };

  const data = held && held.id === id ? held.data : null;
  const failure = failed && failed.of === of && failed.id === id ? failed : null;
  return {
    data,
    stale: !!held && held.of !== of,
    error: failure && !failure.gone ? failure.text : null,
    gone: !!failure?.gone,
    loading,
    reload,
    verdictOf: (item) => (wanted.has(item.id) ? wanted.get(item.id)! : (item.verdict ?? null)),
    answer: async (row, verdict) => {
      want(new Map(wantedNow.current).set(row, verdict));
      const item = await save(async (at) => (wantedNow.current.get(row) === verdict ? api.checklistPatch(row, { verdict }, at) : null));
      // Another choice for the row followed: that one is sent, and says what became of it.
      if (item === null) return false;
      if (item) stored(row, item);
      const mine = wantedNow.current.get(row) === verdict;
      if (mine) {
        const next = new Map(wantedNow.current);
        next.delete(row);
        want(next);
      }
      return after(item) && mine;
    },
    skip: (row, on) => patch(row, { status: on ? "skipped" : "open" }),
    note: (row, text) => patch(row, { answer: text }),
    use: (row, verdict, note) => patch(row, { verdict, answer: note }),
    followUp: async (row, text) => {
      const task = await save((at) => api.reviewFollowUp(row, text, at));
      if (task) change(row, (r) => ({ ...r, followUps: [...r.followUps, task] }));
      return after(task);
    },
    comment: async (row, body) => {
      const made = await save((at) => api.reviewComment(row, body, at));
      if (made) {
        change(row, (r) => ({ ...r, item: { ...made.item, ...(r.item.missing ? { missing: true } : {}) }, thread: { id: made.thread.id, status: made.thread.status } }));
        onComment();
      }
      return after(made);
    },
    start: async (body) => {
      const at = madeIn(now.current.model);
      const made = await run(() => api.startReview(body, at));
      if (!made) return null;
      void checklist.reload();
      return made;
    },
    show: (made) => {
      edits.current++;
      setHeld({ of: now.current.of, id: made.review.id, data: made });
      started.current = made.review.id;
    },
    remove: async () => {
      if (id === null) return false;
      const done = await save((at) => api.deleteReview(id, at));
      if (done !== undefined) {
        setRemoved(id);
        // Its rows leave the checklist now: nothing is to be asked about them again. Another review may be on screen by now.
        setHeld((h) => (h?.id === id ? null : h));
      }
      await checklist.reload();
      return done !== undefined;
    },
    removed: id !== null && removed === id,
  };
}
