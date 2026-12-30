/**
 * BMO through the person's own agent or chat app (Wave 25a): the steps after a handoff preview. "Write the files" writes the
 * previewed prompt (the hash must still match), the one line and the prompt can be copied, and "Read the answer" reads
 * result.json (or the pasted answer) and checks it as a direct answer is checked. dp calls no model and sends nothing.
 * The folder holds one prompt and its answer: before another prompt takes the place of an answer nobody has read, the person is asked.
 */

import { useEffect, useRef, useState, type RefObject } from "react";
import { api, ApiError } from "../api";
import type { BmoRequest } from "../hooks/useBmo";
import type { BmoPreview, BmoRunResult, BmoUnreadAnswer, FieldError, HandoffOffer } from "../types";
import { CALL_ANSWER_ELSEWHERE, CALL_ANSWER_WAITS, CALL_CHANGED_FILES } from "./bmoCallText";
import { CopyButton } from "./CopyButton";
import { confirmDialog } from "./dialogs";
import { errorMessage } from "./notify";
import { isTooLarge } from "./RequestSize";
import { PasteProblem, PromptBlock, useChatApp, type ChatApp } from "./PasteBox";

interface Failure {
  detail: string;
  errors: FieldError[];
  pasteBack: string | null;
  stale: boolean;
  /** The answer is for another prompt; the preview still stands. */
  otherPrompt: boolean;
  /** Set when a pasted reply had no usable JSON in it (cut-off, prose-wrapped, not-json ...). */
  problem: string | null;
}

const failureOf = (e: unknown): Failure => {
  const data = e instanceof ApiError ? e.data : null;
  return {
    detail: errorMessage(e),
    errors: Array.isArray(data?.errors) ? (data!.errors as FieldError[]) : [],
    pasteBack: typeof data?.pasteBack === "string" ? data.pasteBack : null,
    stale: e instanceof ApiError && e.status === 409 && data?.stale === true,
    otherPrompt: data?.otherPrompt === true,
    problem: typeof data?.problem === "string" ? data.problem : null,
  };
};

/** The refusal of a write that would delete an answer nobody has read: the server's sentence and whether it can be read right here, or null. */
const unreadOf = (e: unknown): Pick<BmoUnreadAnswer, "detail" | "same"> | null =>
  e instanceof ApiError && e.status === 409 && e.data?.unread === true ? { detail: e.message, ...(e.data.same === true ? { same: true } : {}) } : null;

/** The body of a handoff call: the selectors of the preview, without the preview's `route`. */
export const handoffBody = (request: BmoRequest): BmoRequest => {
  const { route: _route, ...rest } = request;
  return rest;
};

/**
 * The replies pasted at the steps, by the hash of the preview they are for: kept by the sheet or the chat while the person looks
 * at the other way to an LLM. Never the files written for a preview: the folder holds the last prompt written, which can be
 * another one by then, so they are written again.
 */
export type KeptReplies = Map<string, string>;

export function BmoHandoffSteps({
  request,
  preview,
  onResult,
  onPreviewAgain,
  idPrefix = "bmo",
  overId,
  warnId,
  kept,
  main = true,
}: {
  request: BmoRequest;
  preview: BmoPreview;
  /** `asked`: the selectors the answer was read for, which can be others than those on screen by now. */
  onResult(r: BmoRunResult, asked: BmoRequest): void;
  onPreviewAgain(): void;
  idPrefix?: string;
  /** The id of the "too large" message, which says why nothing is written. */
  overId?: string;
  /** The id of what a person should know before the files are written. */
  warnId?: string;
  kept?: RefObject<KeptReplies>;
  /** No: something else is the step to take here, such as a split of what is too large. */
  main?: boolean;
}) {
  const earlier = kept?.current.get(preview.hash) ?? "";
  const [offer, setOffer] = useState<HandoffOffer | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  /** Nothing was written, so that the answer in the folder can be read first; "other": about a call, reading it showed that it answers something else. */
  const [keptAnswer, setKeptAnswer] = useState<"here" | "elsewhere" | "other" | null>(null);
  const [pasted, setPasted] = useState(earlier);
  const [busy, setBusy] = useState<"write" | "read" | null>(null);
  const [app, setApp] = useChatApp();
  // A person whose role leaves something out pastes the answer: the server reads none from the project's folder for them.
  const pasteOnly = !!preview.builtFor;
  const pasteFirst = app === "chat" || pasteOnly;
  // A ref, not state: two pastes in one tick must not both start a read.
  const reading = useRef(false);
  const t = (s: string) => (idPrefix === "bmo" ? `bmo-${s}` : `${idPrefix}-${s}`);
  // A new preview (another choice, another question): the files written before were for the old one. A reply pasted for it earlier comes back.
  const [of, setOf] = useState(preview.hash);
  if (of !== preview.hash) {
    setOf(preview.hash);
    setOffer(null);
    setFailure(null);
    setKeptAnswer(null);
    setPasted(earlier);
  }
  useEffect(() => {
    if (pasted.trim()) kept?.current.set(of, pasted);
    else kept?.current.delete(of);
  }, [kept, of, pasted]);

  // Why an answer could not be read stands under the steps, which a small window has out of sight.
  const problems = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (failure) problems.current?.scrollIntoView({ block: "nearest" });
  }, [failure]);

  const tooLarge = isTooLarge(preview);
  const readsCall = request.call !== undefined && !pasteOnly;
  /** `keep`: with an answer to this same prompt that dp cannot tell to be the agent's own. Whether the files are there now. */
  const write = async (keep = false): Promise<boolean> => {
    if (busy !== null || tooLarge) return false;
    setBusy("write");
    setFailure(null);
    setKeptAnswer(null);
    const body = { ...handoffBody(request), hash: preview.hash, ...(keep ? { keep: true as const } : {}) };
    try {
      let made: HandoffOffer;
      try {
        made = await api.bmoHandoff(body);
      } catch (e) {
        const unread = unreadOf(e);
        if (unread === null) throw e;
        const anyway = await confirmDialog({
          title: "Write over an answer nobody has read?",
          message: unread.detail,
          confirmLabel: "Write anyway",
          cancelLabel: "Keep the answer",
          danger: true,
          startOnCancel: true,
        });
        if (!anyway) {
          setKeptAnswer(unread.same ? "here" : "elsewhere");
          return false;
        }
        made = await api.bmoHandoff({ ...body, replace: true });
      }
      setOffer(made);
      return true;
    } catch (e) {
      setOffer(null);
      setFailure(failureOf(e));
      return false;
    } finally {
      setBusy(null);
    }
  };
  /** Read the answer: the pasted reply when there is one (always in a chat app, so an empty box is named), else result.json. */
  const read = async (text: string = pasted, fromFolder = false, waiting = false) => {
    if (reading.current) return;
    reading.current = true;
    setBusy("read");
    setFailure(null);
    try {
      const result = await api.bmoHandoffResult({
        ...handoffBody(request),
        ...(!fromFolder && (text.trim() || pasteFirst) ? { reply: text } : {}),
      });
      kept?.current.delete(of); // answered: the same prompt asked again starts with an empty box
      onResult(result, request);
    } catch (e) {
      const failed = failureOf(e);
      if (waiting && failed.stale) setKeptAnswer("other");
      else setFailure(failed);
    } finally {
      reading.current = false;
      setBusy(null);
    }
  };
  const steps = useRef<HTMLDivElement>(null);
  /** The button of a kept answer goes when the files are written, so the keyboard goes on to the one of the steps (or to the paste box). */
  const goOn = useRef(false);
  useEffect(() => {
    if (!offer || !goOn.current) return;
    goOn.current = false;
    steps.current?.querySelector<HTMLElement>('.handoff-offer [data-step="read"], .handoff-offer textarea')?.focus();
  }, [offer]);
  const readKept = async () => {
    goOn.current = true;
    if (await write(true)) return read("", true);
    goOn.current = false;
    steps.current?.querySelector("button")?.focus();
  };
  return (
    <div className="bmo-handoff" ref={steps} data-testid={t("handoff")}>
      {request.turn !== undefined && preview.turn?.part && preview.turn.part.of > 1 && (
        <p className="muted small" data-testid="bmo-turns-one-at-a-time">
          Several {request.task === "ask" ? "turns" : "parts"}: write, answer and read one at a time.
        </p>
      )}
      <div className="row wrap">
        <button
          className={offer || !main ? undefined : "primary"}
          onClick={() => void write()}
          // Not `disabled`: the button keeps the keyboard while it writes, and can be reached to hear why it does nothing.
          aria-disabled={busy !== null || tooLarge || undefined}
          aria-describedby={tooLarge ? overId : warnId}
          aria-busy={busy === "write"}
          data-testid={t("handoff-write")}
        >
          {offer || failure?.stale ? "Write the files again" : "Write the files"}
        </button>
      </div>
      {!offer && app === "agent" && !pasteOnly && (
        <p className="muted small" data-testid={t("handoff-keeps")}>
          Did you write the files for this prompt before? An answer that is there already is kept: write them again, then press Read the answer.
        </p>
      )}
      {keptAnswer && (
        <p className="small" role="status" data-testid={t("handoff-kept")}>
          {keptAnswer === "other" ? (
            CALL_ANSWER_ELSEWHERE
          ) : keptAnswer === "elsewhere" && readsCall ? (
            CALL_ANSWER_WAITS
          ) : (
            <>
              Nothing was written, and the answer is still there.{" "}
              {keptAnswer === "elsewhere"
                ? "To read it, open what you asked for then, press “Write the files” there, which keeps the answer, and then “Read the answer”."
                : "Read it only if you trust where it came from."}
            </>
          )}
        </p>
      )}
      {keptAnswer === "elsewhere" && readsCall && (
        <div className="row wrap">
          {/* Nothing is written first: the server reads the answer against the call as the files have it. */}
          <button onClick={() => busy === null && void read("", true, true)} aria-disabled={busy !== null || undefined} aria-busy={busy === "read"} data-testid={t("handoff-read-kept")}>
            Read the answer
          </button>
        </div>
      )}
      {keptAnswer === "here" && (
        <div className="row wrap">
          <button onClick={() => busy === null && void readKept()} aria-disabled={busy !== null || undefined} aria-busy={busy === "read"} data-testid={t("handoff-read-kept")}>
            Read the answer
          </button>
        </div>
      )}
      <label className="field small">
        <span className="muted">Where will the prompt go?</span>
        <select value={app} onChange={(e) => setApp(e.target.value as ChatApp)} data-testid={t("chat-app")}>
          <option value="agent">A coding agent that can read files</option>
          <option value="chat">A chat app in a browser or desktop</option>
        </select>
      </label>
      {offer && (
        <div className="handoff-offer" data-testid={t("handoff-offer")}>
          <p className="small">
            The files are in <code data-testid={t("handoff-folder")}>{offer.folder}</code>. About {offer.estTokens.toLocaleString()} tokens.
            {app === "agent" && " Give your agent this one line:"}
          </p>
          {app === "agent" ? (
            <>
              <div className="row wrap">
                <code className="handoff-line" data-testid={t("handoff-line")}>
                  {offer.instruction}
                </code>
                <CopyButton text={offer.instruction} label="Copy the line" testId={t("copy-line")} />
                <CopyButton text={offer.prompt} label="Copy the prompt" testId={t("copy-prompt")} />
              </div>
              {pasteOnly ? (
                <p className="small">When your agent is done, paste its answer here. dp checks it at once.</p>
              ) : (
                <div className="row wrap">
                  {/* Not `disabled`, as above: after an answer that does not pass, the keyboard is still here. */}
                  <button
                    className={main ? "primary" : undefined}
                    data-step="read"
                    onClick={() => busy === null && void read()}
                    aria-disabled={busy !== null || undefined}
                    aria-busy={busy === "read"}
                    data-testid={t("handoff-read")}
                  >
                    Read the answer
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="small">1. Copy the prompt and paste it into your chat app.</p>
              <PromptBlock prompt={offer.prompt} estTokens={offer.estTokens} modelLimit={preview.limits ? preview.maxInputTokens : null} t={t} />
              <p className="small">2. Paste the reply here. dp checks it at once.</p>
            </>
          )}
          <details open={pasteFirst || undefined}>
            <summary>{pasteFirst ? "Paste the reply" : "or paste the answer here"}</summary>
            <label className="field">
              <span className="muted small">
                Paste what your agent or chat app wrote
                {pasteFirst ? "" : ", then press Read the answer"}.
              </span>
              <textarea
                rows={4}
                value={pasted}
                data-typed={pasted.trim() ? "true" : undefined}
                onChange={(e) => setPasted(e.target.value)}
                onPaste={(e) => {
                  // What is pasted is checked at once (after the box holds it); with an agent, Read the answer is pressed.
                  if (!pasteFirst) return;
                  const el = e.currentTarget;
                  window.setTimeout(() => void read(el.value), 0);
                }}
                data-testid={t("paste")}
              />
            </label>
            <button onClick={() => busy === null && void read()} disabled={!pasteFirst && !pasted.trim()} aria-disabled={busy !== null || undefined} data-testid={t("paste-check")}>
              Check
            </button>
          </details>
        </div>
      )}
      {failure && (
        <div ref={problems} className="handoff-problems" data-testid={t("handoff-problems")}>
          {failure.problem ? (
            <PasteProblem problem={failure.problem} message={failure.detail} pasteBack={failure.pasteBack} t={t} />
          ) : (
            <p
              className="error-text"
              role="alert"
              data-testid={failure.stale && pasted.trim() ? t("paste-problem") : t("handoff-problem-detail")}
              data-problem={failure.stale && pasted.trim() ? "wrong-hash" : undefined}
            >
              {failure.detail}
            </p>
          )}
          {!failure.problem && failure.errors.length > 0 && (
            <ul className="bmo-errors">
              {failure.errors.map((e, i) => (
                <li key={i}>
                  {e.pointer && <code>{e.pointer}</code>} {e.message}
                </li>
              ))}
            </ul>
          )}
          {failure.stale && !failure.otherPrompt && (
            <p className="muted small">
              {request.call !== undefined ? CALL_CHANGED_FILES : "The model or the code changed since the preview, or the files of another prompt were written meanwhile."}{" "}
              <button className="ghost small" onClick={onPreviewAgain} data-testid={t("handoff-preview-again")}>
                Show the preview again
              </button>
            </p>
          )}
          {!failure.problem && failure.pasteBack && <CopyButton text={failure.pasteBack} label="Copy these errors back to your agent" testId={t("copy-errors")} />}
        </div>
      )}
    </div>
  );
}
