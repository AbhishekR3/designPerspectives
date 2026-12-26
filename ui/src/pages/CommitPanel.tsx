/**
 * "Commit…" on the History page (DRF-07): what a commit of a project's `architecture/` would hold, the two fields a person writes,
 * the one OK for programs the repository names, and the switch for committing when a draft is applied. The state is asked for only
 * while the panel is open. Its words are in `common/commitText.ts`.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api, ApiError } from "../api";
import {
  alsoSaid,
  authorText,
  committedText,
  committerText,
  doneText,
  fileChange,
  isTyped,
  ON_APPLY_IGNORED,
  programText,
  PROGRAMS_ELSEWHERE_RISK,
  PROGRAMS_INTRO,
  PROGRAMS_OTHERS,
  PROGRAMS_SCRIPTS,
  PROGRAMS_SOMEONE_ELSE,
  repositoryText,
  shownText,
  titleHint,
  unsureText,
} from "../common/commitText";
import { errorMessage, notify } from "../common/notify";
import { plural } from "../common/plural";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { Modal } from "../panels/formParts";
import { Words } from "./PeopleTab";
import type { CommitAnswer, CommitState, CommitText, GitPrograms } from "../types";

/** Why the last press of Commit made none. */
interface Failure {
  text: string;
  output?: string;
}

export function CommitPanel({ project, name, onCommitted, onClose }: { project: string | null; name: string | null; onCommitted(): void; onClose(): void }) {
  const [state, setState] = useState<CommitState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typed, setTyped] = useState<Partial<CommitText>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [done, setDone] = useState<Extract<CommitAnswer, { ok: true }> | null>(null);
  const ids = { prefix: useId(), hint: useId(), title: useId(), why: useId(), programs: useId(), waits: useId() };
  const [accepted, setAccepted] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);

  const asked = useRef(0);
  const load = useCallback(() => {
    const n = ++asked.current;
    return api.commitState(project).then(
      (s) => {
        if (n === asked.current) {
          setState(s);
          setLoadError(null);
        }
      },
      (e) => {
        if (n === asked.current) setLoadError(errorMessage(e));
      },
    );
  }, [project]);
  useEffect(() => void load(), [load]);

  const suggested = state?.suggested;
  const text = shownText(typed, suggested);
  const dirty = !done && isTyped(typed, suggested);
  const confirmLeave = useUnsavedGuard(dirty, { scope: "dialog", message: "The commit message you typed is not committed.", fix: "Use the Commit button.", onDiscard: onClose });

  // The fields arrive after the dialog does: the title takes the focus then, unless the person has moved on already.
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current || !suggested) return;
    focused.current = true;
    const at = document.activeElement;
    // Cancel is where the dialog puts the focus while it has no field yet.
    if (!at || at === document.body || at === cancelRef.current || at.closest(".modal-head") || at.getAttribute("role") === "dialog") titleRef.current?.focus();
  }, [suggested]);
  // Reading git again can take away what had the focus (the Commit button, a switch): it stays in the dialog.
  useEffect(() => {
    if (state && !done && document.activeElement === document.body) (titleRef.current ?? cancelRef.current)?.focus();
  }, [state, done]);
  // At a small window or a high zoom the reason stands above what is in view.
  useEffect(() => {
    if (failure) failureRef.current?.scrollIntoView({ block: "nearest" });
  }, [failure]);
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  // A hook can also fail after the commit was made.
  const output = failure?.output ?? done?.output;
  const programs = state?.programs ?? null;
  const waitsForPrograms = !!programs && !programs.accepted;
  const why = !state?.of
    ? null
    : waitsForPrograms
      ? programs.canAccept
        ? "Accept the programs above first."
        : "The programs above have to be accepted first."
      : !text.title.trim()
        ? "Write a title first."
        : null;

  // The block with the button goes away with the OK: the focus moves on to the title.
  const acceptedNow = () => {
    setAccepted(true);
    (titleRef.current ?? cancelRef.current)?.focus();
  };

  const commit = async () => {
    if (busy || why || !state?.of) return;
    setBusy(true);
    setFailure(null);
    // A status region is read as a whole: what was said once is not left in it.
    setAccepted(false);
    try {
      const r = await api.commit(project, { title: text.title, why: text.why, of: state.of });
      // Closed meanwhile: what happened is still said.
      if (!open.current) notify.report(r.ok ? doneText(r.commit) : r.code === "unclear" ? r.reason : `dp did not commit. ${r.reason}`);
      if (r.ok) {
        setDone(r);
        onCommitted();
      } else {
        setFailure({ text: r.reason, output: r.output });
        // There is a new commit, whoever made it: the list behind the dialog has to show it.
        if (r.code === "unclear") onCommitted();
        await load();
      }
    } catch (e) {
      const changed = e instanceof ApiError && e.code === "changed";
      const said = changed ? "Something changed since this was shown. Look at it again, then press Commit. What you typed is kept." : errorMessage(e);
      if (!open.current) notify.report(`dp did not commit. ${said}`);
      setFailure({ text: said });
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={name ? `Commit the model of ${name}` : "Commit the model"} onClose={onClose} guard={confirmLeave} wide testId="gitcommit-panel">
      {/* Always there, so that a screen reader says what comes into it. */}
      <div role="status" data-testid="gitcommit-status">
        {!state && !loadError && <p className="muted">Reading git…</p>}
        {busy && <p className="muted">Committing… This can take a while when the repository has hooks.</p>}
        {accepted && !done && <p data-testid="gitcommit-accepted">The programs are accepted.</p>}
        {state && !done && !state.can && (
          <p className="warn-note" data-testid="gitcommit-cannot">
            You cannot commit here. That needs the commit permission in this project, on a server that is not read-only.
          </p>
        )}
        {state?.refused && !done && (
          <p className="warn-note" data-testid="gitcommit-refused">
            <Words text={state.refused.reason} />
          </p>
        )}
        {done && (
          <>
            <p data-testid="gitcommit-done">{committedText(done.commit)}</p>
            {alsoSaid(done.commit).map((s) => (
              <p key={s.about} className="warn-note" data-testid={`gitcommit-${s.about}`}>
                {s.text}
              </p>
            ))}
          </>
        )}
      </div>
      <div role="alert" ref={failureRef}>
        {loadError && <p className="error-text">Could not read git: {loadError}</p>}
        {failure && (
          <p className="error-text" data-testid="gitcommit-failure">
            <Words text={failure.text} />
          </p>
        )}
      </div>
      {output && (
        <pre className="commit-output" role="group" tabIndex={0} aria-label="What git or the hook printed" data-testid="gitcommit-output">
          {output}
        </pre>
      )}
      {state && !done && (
        <>
          {(state.repository || state.branch) && (
            <p className="commit-where" data-testid="gitcommit-where">
              {state.repository && `${repositoryText(state.repository)}. `}
              {state.branch && `Branch ${state.branch}.`}
            </p>
          )}
          {state.author && (
            <p className="muted small" data-testid="gitcommit-author">
              {authorText(state.author)}
            </p>
          )}
          {state.committer && (
            <p className="warn-note" data-testid="gitcommit-committer">
              {committerText(state.committer)}
            </p>
          )}
          {state.files && state.files.total > 0 && (
            <details className="commit-files" data-testid="gitcommit-files">
              <summary>
                {plural(state.files.total, "file")} in <code>architecture/</code> to commit
              </summary>
              <ul>
                {state.files.list.map((f) => (
                  <li key={f.path}>
                    <span className="muted">{fileChange(f)}</span> <code>{f.path}</code>
                  </li>
                ))}
                {state.files.total > state.files.list.length && <li className="muted">and {state.files.total - state.files.list.length} more</li>}
              </ul>
            </details>
          )}
          {!!state.unsure && (
            <p className="muted small" data-testid="gitcommit-unsure">
              {unsureText(state.unsure, state.unsureFiles)}
            </p>
          )}
          {state.of && (
            <>
              <div className="field commit-title-field">
                <label htmlFor={ids.title}>Title</label>
                <div className="commit-title">
                  <code id={ids.prefix}>{state.prefix}</code>
                  <input
                    ref={titleRef}
                    id={ids.title}
                    type="text"
                    value={text.title}
                    onChange={(e) => setTyped((t) => ({ ...t, title: e.target.value }))}
                    aria-describedby={`${ids.prefix} ${ids.hint}`}
                    data-testid="gitcommit-title"
                  />
                </div>
                <span id={ids.hint} className={titleHint(state.prefix ?? "", text.title).over ? "commit-over" : "muted"} data-testid="gitcommit-title-hint">
                  {titleHint(state.prefix ?? "", text.title).text}
                </span>
                {/* The count is not read at each key; going over the limit is said once. */}
                <span className="sr-only" role="status">
                  {titleHint(state.prefix ?? "", text.title).over ? "The first line is too long. The rest of it is cut off." : ""}
                </span>
              </div>
              <label className="field" htmlFor={ids.why}>
                <span>Why (you can leave this empty)</span>
                <textarea id={ids.why} rows={3} value={text.why} onChange={(e) => setTyped((t) => ({ ...t, why: e.target.value }))} data-testid="gitcommit-why" />
              </label>
              {state.rest && (
                <div className="field">
                  <span aria-hidden="true">dp adds this to the message</span>
                  <pre className="commit-output" role="group" tabIndex={0} aria-label="What dp adds to the message" data-testid="gitcommit-rest">
                    {state.rest}
                  </pre>
                </div>
              )}
            </>
          )}
          {programs && !programs.accepted && <Programs project={project} programs={programs} id={ids.programs} reload={load} onAccepted={acceptedNow} />}
          {programs?.accepted && programs.canAccept && (
            <SavedSwitch
              label={`Start this repository's programs also for commits ${PROGRAMS_OTHERS}`}
              hint={PROGRAMS_ELSEWHERE_RISK}
              on={programs.elsewhere}
              save={(elsewhere) => api.acceptPrograms(project, { hash: programs.hash, elsewhere })}
              reload={load}
              testId="gitcommit-accepted-elsewhere"
            />
          )}
          {state.can && state.onApply !== undefined && (
            <SavedSwitch
              label="Commit each time a draft is applied"
              hint={state.onApplyIgnored && ON_APPLY_IGNORED}
              on={state.onApply}
              save={(on) => api.commitOnApply(project, on)}
              reload={load}
              testId="gitcommit-onapply"
            />
          )}
        </>
      )}
      <div className="modal-actions">
        {!done && why && (
          <span className="muted small" id={ids.waits}>
            {why}
          </span>
        )}
        <span className="spacer" />
        {done ? (
          <button ref={doneRef} type="button" className="primary" onClick={onClose} data-testid="gitcommit-close">
            Done
          </button>
        ) : (
          <>
            <button ref={cancelRef} type="button" onClick={() => void confirmLeave().then((ok) => ok && onClose())} data-testid="gitcommit-cancel">
              Cancel
            </button>
            {state?.can && !state.refused && state.of && (
              // Not `disabled`: the focus stays on the button while git runs, and the reason it waits can be read from it.
              <button
                type="button"
                className="primary"
                onClick={() => void commit()}
                aria-disabled={busy || !!why}
                aria-busy={busy}
                aria-describedby={why ? ids.waits : undefined}
                data-testid="gitcommit-confirm"
              >
                Commit
              </button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** What git would start in this repository, and the one OK for it. */
function Programs({ project, programs, id, reload, onAccepted }: { project: string | null; programs: GitPrograms; id: string; reload(): Promise<void>; onAccepted(): void }) {
  const [elsewhere, setElsewhere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const riskId = useId();
  const accept = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.acceptPrograms(project, { hash: programs.hash, elsewhere });
      onAccepted();
      await reload();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? "The programs changed since they were shown. Look at the list again." : errorMessage(e));
      await reload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="commit-programs" aria-labelledby={id} data-testid="gitcommit-programs">
      <h4 id={id}>Programs of this repository</h4>
      <p>{PROGRAMS_INTRO}</p>
      <ul>
        {programs.list.map((p) => (
          <li key={`${p.kind} ${p.name} ${p.from} ${p.value ?? ""}`}>
            <code>{programText(p)}</code>
          </li>
        ))}
      </ul>
      <p className="muted small">{PROGRAMS_SCRIPTS}</p>
      <div role="alert">{error && <p className="error-text">{error}</p>}</div>
      {programs.canAccept ? (
        <>
          <label className="check">
            <input type="checkbox" checked={elsewhere} onChange={(e) => setElsewhere(e.target.checked)} aria-describedby={riskId} data-testid="gitcommit-elsewhere" />
            Also for commits {PROGRAMS_OTHERS}
          </label>
          <p className="muted small" id={riskId}>
            {PROGRAMS_ELSEWHERE_RISK}
          </p>
          <button type="button" className="commit-accept" onClick={() => void accept()} aria-disabled={busy} data-testid="gitcommit-accept">
            Accept these programs
          </button>
        </>
      ) : (
        <p className="warn-note" data-testid="gitcommit-accept-elsewhere">
          <Words text={PROGRAMS_SOMEONE_ELSE} />
        </p>
      )}
    </section>
  );
}

/** A switch of the panel, saved as soon as it is pressed; `hint` says what it means where the label is not enough. */
function SavedSwitch({ label, hint, on, save, reload, testId }: { label: string; hint?: string; on: boolean; save(next: boolean): Promise<unknown>; reload(): Promise<void>; testId: string }) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hintId = useId();
  const press = async (next: boolean) => {
    if (chosen !== null) return;
    setChosen(next);
    setError(null);
    try {
      await save(next);
    } catch (e) {
      setError(errorMessage(e));
    }
    await reload();
    setChosen(null);
  };
  return (
    <div className="commit-onapply">
      <label className="check">
        <input type="checkbox" checked={chosen ?? on} onChange={(e) => void press(e.target.checked)} aria-describedby={hint ? hintId : undefined} data-testid={testId} />
        {label}
      </label>
      {hint && (
        <p className="muted small" id={hintId}>
          {hint}
        </p>
      )}
      <div role="alert">{error && <p className="error-text">{error}</p>}</div>
    </div>
  );
}
