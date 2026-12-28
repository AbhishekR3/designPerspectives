/**
 * One question BMO asked in a round of "Talk it through" (Wave 20): the question, why BMO asks with its cites, and the person's
 * answer. An answered question is folded to one line with Change. What is typed is kept whole until it is saved (the unsaved guard;
 * a text that is too long is not cut), and Ctrl/Cmd+S in the card saves it.
 */

import { useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { TALK_NO_EVIDENCE, TALK_OWN_ANSWER } from "../../../src/shared/talkWords";
import { confirmDialog } from "../common/dialogs";
import { notify } from "../common/notify";
import { saveShortcutAction } from "../common/saveShortcut";
import { unsavedFix, unsavedMessages } from "../common/unsavedRegistry";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { formOf, questionHead, replyLine, replyOf, sameForm, tooLongText, type TalkForm } from "../common/talkText";
import type { BmoTalkQuestion, BmoTalkReply } from "../types";

interface Props {
  q: BmoTalkQuestion;
  /** Its turn and number: Back returns to it from a chip. */
  at: string;
  of: number;
  reply: BmoTalkReply | undefined;
  /** The person's role may not answer here: the question and what was answered are only shown. */
  readOnly: boolean;
  /** The cites behind "Why BMO asks", as chips. */
  why: ReactNode;
  /** Stores the reply (null: takes it back). Resolves with why it was refused, or null. */
  save(reply: BmoTalkReply | null): Promise<string | null>;
  /** What can be done with the question and its answer. */
  use: ReactNode;
  /** The ID of the question's text, so a button elsewhere in the card can be described by it. */
  qid: string;
  /** After the first answer to a question: the focus goes on to what is next. */
  saved(card: HTMLElement, moveFocus: boolean): void;
  /** Say it in the live region. */
  say(text: string): void;
  /** What is typed in the box and not saved (null: nothing), for the page, which keeps it when the question goes from the talk. */
  typing(text: string | null): void;
}

export function TalkQuestion({ q, at, of, reply, readOnly, why, use, qid, save, saved, say, typing }: Props) {
  const [changing, setChanging] = useState(false);
  const stored = formOf(q, reply);
  const [typed, setTypedState] = useState<TalkForm | null>(null);
  /** As `typed`, read after a save that took a while: more may have been typed meanwhile. */
  const latest = useRef<TalkForm | null>(null);
  const setTyped = (next: TalkForm | null) => {
    latest.current = next;
    setTypedState(next);
    typing(next && next.text.trim() && !sameForm(next, stored) ? next.text : null);
  };
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const card = useRef<HTMLLIElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const form = typed ?? stored;
  const unsaved = typed !== null && !sameForm(typed, stored);
  // With a text that is not saved the card stays open, also when an answer came from another window meanwhile.
  const open = !readOnly && (!reply || changing || unsaved);
  const dirty = open && unsaved;
  const tooLong = open ? tooLongText(form.text) : null;
  const reset = () => {
    setTyped(null);
    setError(null);
    setChanging(false);
  };
  useUnsavedGuard(dirty, { scope: "page:import", message: "Your answer to a question is not saved.", onDiscard: reset });

  const send = async (next: BmoTalkReply | null) => {
    if (busy.current) return;
    busy.current = true;
    const sent = latest.current;
    const refused = await save(next);
    busy.current = false;
    if (refused) return setError(refused);
    const since = latest.current;
    if (since && since !== sent && !sameForm(since, formOf(q, next ?? undefined))) {
      // Typed while the save was on its way: it stays in the box, and the person where they are.
      setChanging(true);
      setError(null);
      return say("Saved. What you typed since is not saved yet.");
    }
    flushSync(reset);
    // The focus moves only when the person is still here: not when they are typing somewhere else by now.
    const here = document.activeElement === document.body || !!card.current?.contains(document.activeElement);
    // The answer taken back: the question is open again, and the person stands at it.
    if (next === null) {
      say("The answer is taken back.");
      if (here) heading.current?.focus();
    } else if (reply) {
      // A changed answer: the person was looking at this question, and stays there.
      say("Saved.");
      if (here) change.current?.focus();
    } else if (card.current) saved(card.current, here);
  };
  /** An answer without what is typed in the box: asked first, because the text is nowhere else. */
  const sendWithout = async (next: BmoTalkReply | null) => {
    if (
      dirty &&
      form.text.trim() &&
      !(await confirmDialog({ title: "Leave out what you typed?", message: "The text in the box is not saved, and this deletes it.", confirmLabel: "Leave it out", danger: true }))
    )
      return;
    await send(next);
  };
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const r = replyOf(q, form);
    if ("missing" in r) return setError(r.missing);
    void send(r.reply);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (dirty) return submit();
      const said = saveShortcutAction({ fieldUnsaved: false, dirtyMessages: unsavedMessages(), fix: unsavedFix(), isExport: false });
      if (said.kind !== "save-field") notify[said.kind](said.message);
    }
  };
  const edit = (next: Partial<TalkForm>) => {
    setError(null);
    const now = { ...form, ...next };
    const over = tooLongText(now.text);
    // Said once, when it gets too long: the text under the box changes with each character.
    if (over && !tooLong) say(over);
    setTyped(now);
  };

  const reason = (
    <>
      {q.why ? q.why.text : "no reason was given."} {q.evidence === "cited" ? why : <span className="muted">({TALK_NO_EVIDENCE})</span>}
    </>
  );

  return (
    <li ref={card} className={`talk-question${open ? " open" : ""}`} data-return={`question-${at}`} data-testid="talk-question" data-open={open && !reply ? "true" : undefined}>
      <p className="muted small">{questionHead(q.n, of)}</p>
      <h4 ref={heading} tabIndex={-1} id={qid} data-testid="talk-question-text">
        {q.text}
      </h4>
      {q.about && <p className="muted small">About {q.about.name}</p>}
      {open ? (
        <div className="small talk-why" data-testid="talk-why">
          <strong>Why BMO asks: </strong>
          {reason}
        </div>
      ) : (
        <details className="small talk-why" data-testid="talk-why-folded">
          <summary>Why BMO asked</summary>
          {reason}
        </details>
      )}
      {!open && reply && (
        <div className="row wrap talk-answered">
          <p className="small" data-testid="talk-reply">
            {replyLine(reply)}
          </p>
          {!readOnly && (
            <button
              ref={change}
              type="button"
              className="tiny"
              aria-describedby={qid}
              onClick={() => {
                flushSync(() => setChanging(true));
                heading.current?.focus();
              }}
              data-testid="talk-change"
            >
              Change
            </button>
          )}
        </div>
      )}
      {open && reply && !changing && (
        <p className="small" data-testid="talk-saved-meanwhile">
          Saved meanwhile: {replyLine(reply)}
        </p>
      )}
      {open && (
        // Ctrl/Cmd+S saves this answer, so the page's own "nothing to save" leaves the key to the card.
        <form onSubmit={submit} onKeyDown={onKeyDown} data-own-save aria-labelledby={qid}>
          {q.kind === "choice" && (
            <fieldset className="talk-options" aria-labelledby={`${qid} ${id}-l`}>
              <legend className="muted small" id={`${id}-l`}>
                {TALK_OWN_ANSWER}
              </legend>
              {(q.options ?? []).map((o, i) => (
                <label key={o} className="check">
                  <input type="radio" name={id} checked={form.pick === i} onChange={() => edit({ pick: i })} data-testid="talk-option" />
                  <span>{o}</span>
                </label>
              ))}
              <label className="check">
                <input type="radio" name={id} checked={form.pick === "else"} onChange={() => edit({ pick: "else" })} data-testid="talk-option-else" />
                <span>Something else</span>
              </label>
            </fieldset>
          )}
          <label className="field">
            <span>{q.kind === "choice" ? "In your own words (needed for “Something else”)" : "Your answer"}</span>
            <textarea
              rows={q.kind === "choice" ? 2 : 3}
              value={form.text}
              onChange={(e) => edit({ text: e.target.value })}
              aria-invalid={error || tooLong ? true : undefined}
              aria-describedby={error || tooLong ? `${qid} ${id}-e` : qid}
              data-testid="talk-text"
            />
          </label>
          {!error && tooLong && (
            <p className="error-text small" id={`${id}-e`} data-testid="talk-too-long">
              {tooLong}
            </p>
          )}
          {error && (
            <p className="error-text small" role="alert" id={`${id}-e`} data-testid="talk-error">
              {error}
            </p>
          )}
          <div className="row wrap">
            <button aria-describedby={qid} type="submit" className="primary" data-testid="talk-save">
              Save answer
            </button>
            <button aria-describedby={qid} type="button" onClick={() => void sendWithout({ skip: true })} data-testid="talk-skip">
              Skip
            </button>
            <button aria-describedby={qid} type="button" onClick={() => void sendWithout({ unknown: true })} data-testid="talk-unknown">
              I don't know
            </button>
            {reply && (
              <>
                <button type="button" className="ghost" onClick={() => void sendWithout(null)} data-testid="talk-take-back">
                  Take the answer back
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    flushSync(reset);
                    change.current?.focus();
                  }}
                  data-testid="talk-cancel"
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        </form>
      )}
      {use}
    </li>
  );
}
