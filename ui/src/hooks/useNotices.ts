// The person's notices in this project (Wave 34, REC-01): what the server says is new, and what this browser has seen.
// The server stores nothing about who read what; the record lives in localStorage (`noticeSeenKey`). Every change reads the
// stored record, changes it and writes it back, so two tabs agree.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { isExport } from "../exportMode";
import { dialogOpen, typingNow } from "../panels/formParts";
import { AUTHOR_KEY, clearNotices, dismissNotice, isNoticeListed, isNoticeNew, loadNoticeSeen, markNoticesOpened, noticeSeenKey, saveNoticeSeen, storage, type NoticeSeen } from "../preferences";
import type { AppState, Notice, NoticeList } from "../types";

export interface NoticesApi {
  /** What the browser keeps a project's records under (`NoticeList.scope`); null until the first answer. */
  scope: string | null;
  /** The listed notices (not cleared, not dismissed), in the server's order. */
  items: Notice[];
  /** How many of them are new. */
  newCount: number;
  /** Whether a subject was new when the panel was opened (so rows can say so while it is open). */
  isNew(subject: string): boolean;
  panelOpened(): void;
  panelClosed(): void;
  dismiss(n: Notice): void;
  clear(): void;
}

export function useNotices(state: AppState | null): NoticesApi {
  const [list, setList] = useState<NoticeList | null>(null);
  const [rec, setRec] = useState<NoticeSeen | null>(null);
  const [baseline, setBaseline] = useState<NoticeSeen | null>(null);
  const seq = useRef(0);
  const scope = useRef<string | null>(null);
  const open = useRef(false);
  // Whether the record as it was at this opening is kept in `baseline` (not yet, when the panel opened before the first list came).
  const baselineTaken = useRef(false);
  const listRef = useRef<NoticeList | null>(null);
  const loaded = !!state;
  const version = state?.version;
  const user = state?.me?.name ?? null;
  const signedIn = !!state?.me;
  const keyOf = useCallback((sc: string) => noticeSeenKey(sc, user), [user]);

  /** Read the stored record, change it, write it back. */
  const update = useCallback(
    (sc: string, fn: (stored: NoticeSeen | null) => NoticeSeen): NoticeSeen => {
      const key = keyOf(sc);
      const next = fn(loadNoticeSeen(key));
      saveNoticeSeen(key, next);
      setRec(next);
      return next;
    },
    [keyOf],
  );

  const load = useCallback(async () => {
    if (isExport()) return;
    const my = ++seq.current;
    try {
      const since = scope.current ? (loadNoticeSeen(keyOf(scope.current))?.cleared ?? null) : null;
      const me = signedIn ? null : storage.get(AUTHOR_KEY)?.trim() || null;
      const r = await api.notices(since, me);
      if (my !== seq.current) return;
      scope.current = r.scope;
      listRef.current = r;
      setList(r);
      if (open.current) {
        if (!baselineTaken.current) {
          baselineTaken.current = true;
          setBaseline(loadNoticeSeen(keyOf(r.scope)));
        }
        update(r.scope, (s) => markNoticesOpened(s, r));
      } else setRec(loadNoticeSeen(keyOf(r.scope)));
    } catch {
      /* quiet: no notices section, the bell still works */
    }
  }, [keyOf, signedIn, update]);

  useEffect(() => {
    if (loaded) void load();
  }, [loaded, version, load]);
  useEffect(() => {
    if (isExport()) return;
    const onFocus = () => !typingNow() && !dialogOpen() && void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (scope.current && e.key === keyOf(scope.current)) setRec(loadNoticeSeen(e.key));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [keyOf]);

  const items = useMemo(() => (list ? list.notices.filter((n) => isNoticeListed(n, rec)) : []), [list, rec]);
  const newCount = items.filter((n) => isNoticeNew(n, rec)).length;
  return {
    scope: list?.scope ?? null,
    items,
    newCount,
    isNew: (subject) => {
      const n = items.find((x) => x.subject === subject);
      return !!n && isNoticeNew(n, baseline);
    },
    panelOpened: () => {
      open.current = true;
      const l = listRef.current;
      baselineTaken.current = !!l;
      if (!l) return;
      setBaseline(loadNoticeSeen(keyOf(l.scope)));
      update(l.scope, (s) => markNoticesOpened(s, l));
    },
    panelClosed: () => {
      open.current = false;
      baselineTaken.current = false;
    },
    dismiss: (n) => {
      if (scope.current) update(scope.current, (s) => dismissNotice(s, n));
    },
    clear: () => {
      const l = listRef.current;
      if (l) update(l.scope, (s) => clearNotices(s, l));
    },
  };
}
