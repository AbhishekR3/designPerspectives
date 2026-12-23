/**
 * The guided import's server state (COD-17): the parts, the questions and the answers, one save, one scan and one build at a time.
 * Nothing is shown before the server has it: which questions follow, the counts and the order are the server's to say.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, ApiError } from "../api";
import { errorMessage } from "../common/notify";
import { unsavedMessages } from "../common/unsavedRegistry";
import type { FieldError, InterviewBuildResult, InterviewResponse, InterviewSave, InterviewSaveResult } from "../types";

/** A refused save, scan or build: the server's sentence, and the problems by field. */
export interface InterviewFailure {
  /** What was being saved (a card or a part), so the sentence stands beside it. */
  at: string;
  message: string;
  /** A build names the card of a problem too. */
  errors: (FieldError & { card?: string })[];
  /** The open draft a build stopped at. */
  draftId?: string;
}

export interface InterviewApi {
  data: InterviewResponse | null;
  loadError: string | null;
  busy: "scan" | "save" | "build" | null;
  failed: InterviewFailure | null;
  clearFailed(): void;
  load(): Promise<void>;
  /** The answer, or null when it was refused (then `failed` says why). `at`: the card or the part, for `failed`. */
  save(body: InterviewSave, at: string): Promise<InterviewSaveResult | null>;
  scan(at: string): Promise<boolean>;
  build(section: string): Promise<InterviewBuildResult | null>;
}

function failureOf(e: unknown, at: string): InterviewFailure {
  const data = e instanceof ApiError ? e.data : null;
  return {
    at,
    message: errorMessage(e),
    errors: Array.isArray(data?.errors) ? (data!.errors as InterviewFailure["errors"]) : [],
    ...(typeof data?.draftId === "string" ? { draftId: data.draftId } : {}),
  };
}

/** `version`: the model's; the plan follows the main model, so it is read again when that changes. */
export function useInterview(version: string): InterviewApi {
  const [data, setData] = useState<InterviewResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<InterviewApi["busy"]>(null);
  const [failed, setFailed] = useState<InterviewFailure | null>(null);
  /** Counts what may set `data`: an answer that is not the newest is dropped, so a slow read never undoes a save. */
  const ticket = useRef(0);
  /** The request that changes something, if one runs: the next one waits for it. */
  const running = useRef<Promise<unknown> | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const load = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const r = await api.interview();
      if (mine !== ticket.current || !alive.current) return;
      setData(r);
      setLoadError(null);
    } catch (e) {
      if (mine === ticket.current && alive.current) setLoadError(errorMessage(e));
    }
  }, []);
  useEffect(() => void load(), [load, version]);

  // Someone else may have answered: `version` does not change with interview.json. Not while a text here is not saved.
  useEffect(() => {
    const onFocus = () => {
      if (unsavedMessages().length === 0 && running.current === null) void load();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  const change = useCallback(
    async <T>(kind: NonNullable<InterviewApi["busy"]>, at: string, work: () => Promise<T>, done: (r: T) => InterviewResponse | null): Promise<T | null> => {
      while (running.current) await running.current.catch(() => undefined);
      const request = work();
      running.current = request;
      setBusy(kind);
      setFailed(null);
      try {
        const r = await request;
        ticket.current++;
        if (!alive.current) return null;
        const next = done(r);
        // On screen before the caller goes on: what it does next (a move, the focus) needs the new questions there.
        if (next) flushSync(() => setData(next));
        return r;
      } catch (e) {
        if (!alive.current) return null;
        setFailed(failureOf(e, at));
        // The server refused it: show what is there now (a question that changed since the page read it). What was typed stays.
        if (e instanceof ApiError) void load();
        return null;
      } finally {
        running.current = null;
        if (alive.current) setBusy(null);
      }
    },
    [load],
  );

  const save = useCallback(
    (body: InterviewSave, at: string) =>
      change(
        "save",
        at,
        () => api.interviewSave(body),
        (r) => r,
      ),
    [change],
  );
  const scan = useCallback(
    async (at: string) => {
      const r = await change(
        "scan",
        at,
        async () => {
          await api.importScan();
          return api.interview();
        },
        (x) => x,
      );
      return r !== null;
    },
    [change],
  );
  const build = useCallback(
    async (section: string) => {
      const r = await change(
        "build",
        section,
        () => api.interviewBuild(section),
        () => null,
      );
      if (r) await load();
      return r;
    },
    [change, load],
  );
  const clearFailed = useCallback(() => setFailed(null), []);
  return { data, loadError, busy, failed, clearFailed, load, save, scan, build };
}
