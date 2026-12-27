/**
 * "Push…" on the History page (DRF-07): it asks the remote what a push would send, shows it, and has one button. The remote is asked only
 * because a person opened this dialog or pressed in it. Words and rules: `common/pushText.ts`.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api, ApiError, mayBeDone } from "../api";
import { errorMessage, notify } from "../common/notify";
import {
  ASKING,
  CHANGED,
  closeLabel,
  failedText,
  FIRST_PUSH,
  maybeText,
  isPlain,
  nameInLine,
  otherText,
  OUTSIDE_MARK,
  PUSH_PROGRAMS_INTRO,
  PUSH_PROGRAMS_SOMEONE_ELSE,
  PUSH_PROGRAMS_WAIT,
  pushButton,
  pushedText,
  PUSHING,
  summaryText,
} from "../common/pushText";
import { askRemote } from "../hooks/usePushStates";
import { Modal } from "../panels/formParts";
import type { PushAnswer, PushLook, PushState } from "../types";
import { Words } from "./PeopleTab";
import { ProgramsBlock } from "./ProgramsBlock";

/** Why there is nothing to press: the look or the push did not work. */
interface Failure {
  text: string;
  output?: string;
}

const PROGRAM_WORDS = { intro: PUSH_PROGRAMS_INTRO, someoneElse: PUSH_PROGRAMS_SOMEONE_ELSE };

export function PushPanel({
  project,
  name,
  line,
  onChanged,
  onClose,
}: {
  project: string | null;
  name: string | null;
  /** What the line on the page says now. */
  line: PushState | undefined;
  onChanged(): void;
  onClose(): void;
}) {
  const [state, setState] = useState<PushState | null>(null);
  const [look, setLook] = useState<PushLook | null>(null);
  // Not true at first: the status region has to be there, empty, before "Asking" comes into it.
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [done, setDone] = useState<Extract<PushAnswer, { ok: true }> | null>(null);
  const [accepted, setAccepted] = useState(false);
  const running = useRef(false); // a second press while one runs does nothing
  const open = useRef(true);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const goRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  const plainRef = useRef<HTMLParagraphElement>(null);
  const ids = { other: useId(), first: useId() };

  // The latest request wins.
  const asked = useRef(0);
  const shown = useRef(line);
  useEffect(() => {
    shown.current = line;
  }, [line]);
  const run = useCallback(async () => {
    const n = ++asked.current;
    const current = () => open.current && n === asked.current;
    setAsking(true);
    setLook(null);
    try {
      const s = await api.pushState(project);
      if (!current()) return;
      setState(s);
      // Programs nobody accepted: looking would start them too.
      if (s.programs && !s.programs.accepted) return;
      const l = await askRemote(project, shown.current ?? s, onChanged);
      if (!current()) return;
      setLook(l);
      if (!l.ok && l.code === "programs") {
        const again = await api.pushState(project);
        if (current()) setState(again);
      }
    } catch (e) {
      if (current()) setFailure({ text: errorMessage(e) });
    } finally {
      if (current()) setAsking(false);
    }
  }, [project, onChanged]);
  useEffect(() => {
    open.current = true;
    void run();
    return () => void (open.current = false);
  }, [run]);

  const again = () => {
    setFailure(null);
    void run();
  };

  // Not while it looks again after something changed: nothing is being pushed then.
  const pushing = busy && !asking;
  const programs = state?.programs && !state.programs.accepted ? state.programs : null;
  const ready = look?.ok && !programs ? look : null;
  const plain = look && !look.ok && isPlain(look.code) ? look : null;
  const lookFailed = look && !look.ok && !isPlain(look.code) && !(programs && look.code === "programs") ? look : null;
  const reason: Failure | null = failure ?? (lookFailed ? { text: lookFailed.reason, output: lookFailed.output } : null);
  const output = reason?.output ?? done?.output;
  const other = ready ? otherText(ready.commits, ready.other) : null;

  // What arrives takes the focus, unless the person has moved to something else in the dialog meanwhile.
  const waiting = () => {
    const at = document.activeElement;
    return !at || at === document.body || at === cancelRef.current || !!at.closest(".modal-head") || at.getAttribute("role") === "dialog";
  };
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);
  useEffect(() => {
    if (reason?.text) failureRef.current?.focus();
  }, [reason?.text]);
  useEffect(() => {
    if (ready && waiting()) goRef.current?.focus();
    if (plain && waiting()) plainRef.current?.focus();
  }, [ready, plain]);
  // Looking again takes away what had the focus: it stays in the dialog.
  useEffect(() => {
    if (!done && document.activeElement === document.body) cancelRef.current?.focus();
  });

  const push = async () => {
    if (running.current || !ready) return;
    running.current = true;
    setBusy(true);
    setFailure(null);
    setAccepted(false);
    try {
      const r = await api.push(project, ready.of);
      // Closed meanwhile: how it ended is still said.
      if (!open.current) notify.report(r.ok ? pushedText(r.push) : failedText(r.code, r.reason));
      onChanged(); // also after a no: the line may have been asked for while git ran, and then it says that
      if (!open.current) return;
      if (r.ok) setDone(r);
      else if (isPlain(r.code)) setLook(r);
      else if (r.code === "changed") {
        setFailure({ text: CHANGED });
        await run();
      } else {
        setLook(null);
        setFailure({ text: r.reason, output: r.output });
      }
    } catch (e) {
      const changed = e instanceof ApiError && e.code === "changed";
      const maybe = mayBeDone(e);
      const said = changed ? CHANGED : maybe ? maybeText(errorMessage(e)) : errorMessage(e);
      if (maybe) onChanged();
      if (!open.current) return notify.report(maybe ? said : `dp did not push. ${said}`);
      setFailure({ text: said });
      if (changed) await run();
      else setLook(null);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal title={name ? `Push the commits of ${name}` : "Push commits"} onClose={onClose} wide testId="push-dialog">
      {/* Always there, so that a screen reader says what comes into it. */}
      <div role="status" aria-atomic="false" className="push-said" data-testid="push-status">
        {asking && !programs && <p className="muted">{ASKING}</p>}
        {!asking && programs && !done && <p className="sr-only">{PUSH_PROGRAMS_WAIT}</p>}
        {pushing && <p className="muted">{PUSHING}</p>}
        {accepted && !done && <p data-testid="push-accepted">The programs are accepted.</p>}
        {plain && !done && (
          <p ref={plainRef} tabIndex={-1} data-testid="push-plain">
            <Words text={plain.reason} />
          </p>
        )}
        {ready && !done && (
          <>
            <p data-testid="push-where">
              To <code>{ready.address}</code>, branch {nameInLine(ready.branch)}.
            </p>
            <p data-testid="push-summary">{summaryText(ready.commits)}</p>
          </>
        )}
        {done && <p data-testid="push-done">{pushedText(done.push)}</p>}
      </div>
      <div role="alert" tabIndex={-1} ref={failureRef}>
        {reason && !done && (
          <p className="error-text push-said" data-testid="push-failure">
            <Words text={reason.text} />
          </p>
        )}
      </div>
      {output && (
        <pre className="commit-output" role="group" tabIndex={0} aria-label="What git or the hook printed" data-testid="push-output">
          {output}
        </pre>
      )}
      {programs && !done && (
        <ProgramsBlock
          project={project}
          programs={programs}
          words={PROGRAM_WORDS}
          testId="push"
          reload={run}
          onAccepted={() => {
            setAccepted(true);
            setFailure(null);
            cancelRef.current?.focus();
          }}
        />
      )}
      {ready && !done && (
        <>
          {other && (
            <p className="warn-note" id={ids.other} data-testid="push-other">
              {other}
            </p>
          )}
          {ready.first && (
            <p id={ids.first} data-testid="push-first">
              {FIRST_PUSH}
            </p>
          )}
          {ready.list.length > 0 && (
            <ul className="push-commits" role="list" aria-label="Commits to push" data-testid="push-commits">
              {ready.list.map((c) => (
                <li key={c.sha}>
                  <code>{c.sha.slice(0, 7)}</code> {nameInLine(c.subject)}
                  {c.other && (
                    <>
                      {" "}
                      <span className="push-outside">{OUTSIDE_MARK}</span>
                    </>
                  )}
                </li>
              ))}
              {ready.commits > ready.list.length && <li className="muted">and {ready.commits - ready.list.length} more</li>}
            </ul>
          )}
        </>
      )}
      <div className="modal-actions">
        <span className="spacer" />
        {done ? (
          <button ref={doneRef} type="button" className="primary" onClick={onClose} data-testid="push-close">
            Done
          </button>
        ) : (
          <>
            <button ref={cancelRef} type="button" onClick={onClose} data-testid="push-cancel">
              {closeLabel({ pushing, plain: !!plain })}
            </button>
            {reason && !ready && !asking && !busy && (
              <button type="button" onClick={again} data-testid="push-again">
                Look again
              </button>
            )}
            {ready && (
              // Not `disabled`: the focus stays on the button while git runs.
              <button
                ref={goRef}
                type="button"
                className="primary"
                onClick={() => void push()}
                // It takes the focus by itself: a key still held from before must not press it.
                onKeyDown={(e) => e.repeat && e.preventDefault()}
                aria-disabled={busy}
                aria-busy={busy}
                aria-describedby={[other && ids.other, ready.first && ids.first].filter(Boolean).join(" ") || undefined}
                data-testid="push-go"
              >
                {pushButton(ready.commits)}
              </button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
