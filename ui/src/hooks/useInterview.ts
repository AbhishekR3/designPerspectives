/**
 * The guided import's server state (COD-17): the parts, the questions and the answers, one save, one scan and one build at a time.
 * Nothing is shown before the server has it: which questions follow, the counts and the order are the server's to say.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, ApiError } from "../api";
import { errorMessage } from "../common/notify";
import { unsavedMessages } from "../common/unsavedRegistry";
import type { Done } from "../pages/interviewSave";
import { checklistChange } from "../pages/interviewBmoText";
import { withoutCard } from "../pages/interviewText";
import { readBmoId } from "../../../src/shared/interviewIds";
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
  /** The refusal is over. `card`: for this card, which a person changed; what it says of others stays. */
  clearFailed(card?: string): void;
  load(): Promise<void>;
  /** `at`: the card, the page or the part, for `failed`. The answer comes also when the page is gone meanwhile. */
  save(body: InterviewSave, at: string): Promise<Done<InterviewSaveResult, InterviewFailure>>;
  scan(at: string): Promise<boolean>;
  /** What was made, or null when it was refused. The part already says that its draft is there when this answers. */
  build(section: string): Promise<InterviewBuildResult | null>;
}

function failureOf(e: unknown, at: string): InterviewFailure {
  const data = e instanceof ApiError ? e.data : null;
  // A build with no problem of its own can still say which answers wait, and for what: that is why there is no draft.
  const held = Array.isArray(data?.held) ? (data!.held as InterviewBuildResult["held"]).map((h) => ({ pointer: "", message: h.why, card: h.card })) : [];
  return {
    at,
    message: errorMessage(e),
    errors: Array.isArray(data?.errors) ? (data!.errors as InterviewFailure["errors"]) : held,
    ...(typeof data?.draftId === "string" ? { draftId: data.draftId } : {}),
  };
}

/**
 * Answers to BMO's questions are changes of the checklist: one request for each. The first one that is refused says which card it
 * was; the ones before it are stored, and the page reads what is there now.
 */
async function saveChecks(answers: NonNullable<InterviewSave["answers"]>): Promise<InterviewSaveResult> {
  for (const [card, a] of Object.entries(answers)) {
    const id = readBmoId(card);
    if (id?.kind !== "check") continue;
    try {
      await api.checklistPatch(id.item, checklistChange(a));
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      throw new ApiError(e.message, e.status, e.conflicts, { ...e.data, errors: [{ pointer: `/answers/${card}`, message: e.message }] });
    }
  }
  return { ...(await api.interview()), skipped: [], notes: [] };
}
/** All of them stand on one page, which holds no other kind. */
const onlyChecks = (body: InterviewSave): boolean => {
  const ids = Object.keys(body.answers ?? {});
  return ids.length > 0 && ids.every((id) => readBmoId(id)?.kind === "check");
};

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
    async <T>(kind: NonNullable<InterviewApi["busy"]>, at: string, work: () => Promise<T>, plan: (r: T) => InterviewResponse | null): Promise<Done<T, InterviewFailure>> => {
      while (running.current) await running.current.catch(() => undefined);
      const request = work();
      running.current = request;
      setBusy(kind);
      setFailed(null);
      try {
        const value = await request;
        ticket.current++;
        const next = plan(value);
        // On screen before the caller goes on: what it does next (a move, the focus) needs the new questions there.
        if (next && alive.current)
          flushSync(() => {
            setData(next);
            setLoadError(null);
          });
        return { ok: true, value };
      } catch (e) {
        const refused = failureOf(e, at);
        if (alive.current) {
          flushSync(() => setFailed(refused));
          // The server refused it: show what is there now (a question that changed since the page read it). What was typed stays.
          if (e instanceof ApiError) void load();
        }
        return { ok: false, failed: refused };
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
        () => (onlyChecks(body) ? saveChecks(body.answers!) : api.interviewSave(body)),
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
      return r.ok;
    },
    [change],
  );
  const build = useCallback(
    async (section: string) => {
      // The questions are read again before the button works again: a second press would find the draft of the first.
      const r = await change(
        "build",
        section,
        async () => {
          const built = await api.interviewBuild(section);
          return { built, plan: await api.interview().catch(() => null) };
        },
        (x) => x.plan,
      );
      if (!r.ok) return null;
      if (!r.value.plan && alive.current) await load();
      return r.value.built;
    },
    [change, load],
  );
  const clearFailed = useCallback((card?: string) => setFailed((f) => (f && card !== undefined ? withoutCard(f, card) : null)), []);
  return { data, loadError, busy, failed, clearFailed, load, save, scan, build };
}
