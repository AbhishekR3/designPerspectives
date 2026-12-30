/** BMO from the UI (COD-02): the status of BMO, one run (preview what would be sent, send it, show the result), and the chat with its stored conversations. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { onBmoStatusChanged } from "../common/bmoConnect";
import { errorMessage } from "../common/notify";
import type {
  BmoCallPart,
  BmoSendAsIs,
  BmoCitedAnswer,
  BmoCommandResult,
  BmoConversation,
  BmoConversationList,
  BmoConversationSummary,
  BmoPreview,
  BmoRunResult,
  BmoStatus,
  BmoTaskId,
  BmoTurn,
  FieldError,
} from "../types";

/** What a BMO task is asked to work on: only these selectors are sent; the server builds the prompt and picks the model. */
export interface BmoRequest {
  task: BmoTaskId;
  container?: string;
  diagram?: string;
  element?: string;
  relationship?: string;
  /** explain (Wave 29): an observed call of the run log ("Send this call to BMO"). */
  call?: string;
  /** With `call`: what of it goes, when not all. */
  callPart?: BmoCallPart;
  lens?: string;
  level?: "c1" | "c2" | "c3";
  text?: string;
  /** ask: the IDs of the objects the question refers to. A review or stars (Wave 11): the selected boxes and lines it is about. */
  refs?: string[];
  /** A review (Wave 11): it is about what the draft on screen changes. */
  changes?: true;
  /** antipattern-review: the problems to look for, `list:<key>` or `note:<slug>`. */
  entries?: string[];
  /** check-decisions: the decisions, by number; left out, the server picks those about the part. */
  decisions?: string[];
  /** ask: earlier turns of the chat, oldest first. */
  history?: BmoTurn[];
  /** explain, ask, challenge: comment threads the person picked in the preview (covered by the preview hash). */
  threads?: string[];
  /** explain, ask, challenge and a level of an import: one file on this computer the person picked for this run (covered by the preview hash). */
  localFile?: string;
  /** Wave 25a: "handoff" previews the prompt BMO writes for the person's own agent or chat app (nothing is sent by dp). */
  route?: "handoff";
  /** Wave 25a: values masked in the preview that the person chose to send as they are (the hash covers the choice). */
  sendAsIs?: BmoSendAsIs;
  /** ask (Wave 33): "new" or a stored conversation's ID; the server then fills the earlier turns. */
  conversation?: string;
  /** ask: a stored turn of that conversation; the question and what it is about are then the stored ones. */
  turn?: number;
  /** ask: an answered part once more. */
  again?: true;
  /** ask: left-out items that must be in the prompt (`BmoLeftOut.include`). */
  include?: string[];
  /** A level or the labels (Wave 15b): the answer goes beside the questions of the guided import, and no draft is made. Not a selector: the prompt is the same. */
  into?: "cards";
}

/** One line of the chat that is not (or not yet) a stored turn: a message, BMO's answer, or a note that is never sent back. */
export interface BmoChatMessage {
  id: number;
  role: "you" | "bmo" | "note";
  text: string;
  /** The highest turn of the conversation when this was added: it is shown after that turn. */
  after: number;
  /** BMO's answer after the citation check; older messages have only `text`. */
  answer?: BmoCitedAnswer;
  /** The model that wrote the answer, and where it ran. */
  model?: string | null;
  provider?: string | null;
  /** Your message: the objects it referred to. */
  refs?: { id: string; name: string }[];
  /** BMO's answer: the model and the tokens used. */
  meta?: string;
  /** "Part 2 of 3", for an answer of a turn that could not be stored. */
  title?: string;
  /** Why the server did not store this answer: it stays in this tab only. */
  notStored?: string;
  /** A stored turn this tab could not read back: left out once the loaded one has this hash, with an answer newer than `before`. */
  local?: { hash: string; before?: string };
  /** A fixed command's result (computed, no LLM); such messages never go back to BMO as history. */
  command?: BmoCommandResult;
  computed?: boolean;
}

/** What a run told this tab about a stored turn that the stored copy does not keep (its values unmasked, its tokens). */
export interface BmoTurnExtra {
  answer: BmoCitedAnswer;
  meta: string;
  /** The stored turn's `at`: another answer to the same prompt has another one. */
  at: string;
}

/**
 * The chat on screen: the conversation the server holds (when there is one) and what only this tab has. App owns it, so closing
 * and opening the chat keeps it; a reload or "New" forgets the tab's part. App is mounted anew for another project and after a
 * sign-in, so nothing of this shows in another project or to another person.
 */
export function useBmoChatLog() {
  const [messages, setMessages] = useState<BmoChatMessage[]>([]);
  // The ID is kept apart: a run can be stored while reading the conversation back fails.
  const [id, setId] = useState<string | null>(null);
  const [conversation, setConversationState] = useState<BmoConversation | null>(null);
  /** By the hash of the prompt the turn was answered from: turn numbers change when the rest is planned again. */
  const [extras, setExtras] = useState<ReadonlyMap<string, BmoTurnExtra>>(new Map());
  /** "New" was pressed: the offer to open the last conversation is not repeated. */
  const [fresh, setFresh] = useState(false);
  const seq = useRef(0);
  const last = useRef(0);
  // Read by late results: which conversation is shown now, and how often it was left for another one.
  const shown = useRef<string | null>(null);
  const left = useRef(0);
  const isShown = useCallback((v: string) => shown.current === v, []);
  const era = useCallback(() => left.current, []);
  const tag = useCallback((n: number, local: BmoChatMessage["local"]) => setMessages((ms) => ms.map((m) => (m.id === n ? { ...m, local } : m))), []);
  const add = useCallback((m: Omit<BmoChatMessage, "id" | "after">): number => {
    const n = ++seq.current;
    setMessages((ms) => [...ms, { ...m, id: n, after: last.current }]);
    return n;
  }, []);
  const remove = useCallback((n: number) => setMessages((ms) => ms.filter((m) => m.id !== n)), []);
  const setConversation = useCallback((c: BmoConversation) => {
    last.current = c.turns.at(-1)?.n ?? 0;
    shown.current = c.id;
    setId(c.id);
    setConversationState(c);
  }, []);
  const keepId = useCallback((v: string) => {
    shown.current = v;
    setId(v);
  }, []);
  const setExtra = useCallback((hash: string, e: BmoTurnExtra) => setExtras((m) => new Map(m).set(hash, e)), []);
  /** Drop the stored conversation (deleted or gone), keeping what only this tab has. */
  const forget = useCallback(() => {
    last.current = 0;
    shown.current = null;
    setId(null);
    setConversationState(null);
    setMessages((ms) => ms.map((m) => ({ ...m, after: 0 })));
  }, []);
  /** Start empty: another conversation is about to be opened, or a new one. */
  const clear = useCallback(() => {
    last.current = 0;
    shown.current = null;
    left.current++;
    setId(null);
    setConversationState(null);
    setMessages([]);
    setExtras(new Map());
    setFresh(true);
  }, []);
  return { messages, add, remove, tag, id, keepId, conversation, setConversation, forget, clear, isShown, era, extras, setExtra, fresh };
}
export type BmoChatLog = ReturnType<typeof useBmoChatLog>;

/** The person's own stored conversations of this project that `keep` takes; null until read (or when they cannot be read). */
export function useBmoConversations(keep: (c: BmoConversationSummary) => boolean) {
  const [all, setList] = useState<BmoConversationList | null>(null);
  const list = useMemo(() => all && { ...all, conversations: all.conversations.filter(keep) }, [all, keep]);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setList(await api.bmoConversations());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { list, error, reload };
}

export function useBmoStatus(): { status: BmoStatus | null; error: string | null; reload(): void } {
  const [status, setStatus] = useState<BmoStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    api.bmo().then(
      (s) => live && (setStatus(s), setError(null)),
      (e) => live && setError(errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  useEffect(() => onBmoStatusChanged(reload), [reload]);
  return { status, error, reload };
}

export type BmoPhase =
  | { name: "loading" }
  /** The server will not do this for this person here (LLM use off, role, a task that makes a draft): the reason. */
  | { name: "refused"; detail: string }
  | { name: "preview"; preview: BmoPreview; cancelled: boolean }
  | { name: "running"; preview: BmoPreview }
  | { name: "done"; result: BmoRunResult }
  /** `problem`: the whole reply cannot be read, in one plain sentence. */
  /** `atPreview`: no preview was made (a call that is now cut into another number of pieces). */
  | { name: "failed"; detail: string; problem: string | null; errors: FieldError[]; pasteBack: string | null; stale: boolean; atPreview?: boolean };

const AbortLike = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/** Preview a task when `active`, then send it once the person confirms. Closing (unmounting) aborts a run in flight. */
export function useBmoRun(request: BmoRequest, active: boolean) {
  const [phase, setPhase] = useState<BmoPhase>({ name: "loading" });
  const abort = useRef<AbortController | null>(null);
  const [again, setAgain] = useState(0);
  const key = useMemo(() => JSON.stringify(request), [request]);

  useEffect(() => {
    if (!active) return;
    const ctl = new AbortController();
    setPhase({ name: "loading" });
    api.bmoPreview({ ...(JSON.parse(key) as BmoRequest) }, ctl.signal).then(
      (preview) => setPhase({ name: "preview", preview, cancelled: false }),
      (e) => {
        if (AbortLike(e)) return;
        if (e instanceof ApiError && e.status === 409 && e.data?.stale === true && (JSON.parse(key) as BmoRequest).call) {
          setPhase({ name: "failed", detail: e.message, problem: null, errors: [], pasteBack: null, stale: true, atPreview: true });
        } else if (e instanceof ApiError && (e.status === 403 || e.status === 409 || e.status === 422)) setPhase({ name: "refused", detail: e.message });
        else setPhase({ name: "failed", detail: errorMessage(e), problem: null, errors: [], pasteBack: null, stale: false });
      },
    );
    return () => ctl.abort();
  }, [key, active, again]);

  useEffect(() => () => abort.current?.abort(), []);

  const send = useCallback(
    async (preview: BmoPreview) => {
      const ctl = new AbortController();
      abort.current = ctl;
      setPhase({ name: "running", preview });
      try {
        const result = await api.bmoRun({ ...(JSON.parse(key) as BmoRequest), hash: preview.hash }, ctl.signal);
        setPhase({ name: "done", result });
        return result;
      } catch (e) {
        if (AbortLike(e)) setPhase({ name: "preview", preview, cancelled: true });
        else {
          const data = e instanceof ApiError ? e.data : null;
          setPhase({
            name: "failed",
            detail: errorMessage(e),
            problem: typeof data?.problemText === "string" ? data.problemText : null,
            errors: Array.isArray(data?.errors) ? (data!.errors as FieldError[]) : [],
            pasteBack: typeof data?.pasteBack === "string" ? data.pasteBack : null,
            // Only an out-of-date preview: LLM use off or a settings problem is a 409 too, and says its own reason.
            stale: e instanceof ApiError && e.status === 409 && data?.stale === true,
          });
        }
        return null;
      } finally {
        abort.current = null;
      }
    },
    [key],
  );
  const cancel = useCallback(() => abort.current?.abort(), []);
  const previewAgain = useCallback(() => setAgain((n) => n + 1), []);
  return { phase, send, cancel, previewAgain };
}
