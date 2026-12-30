/** Confirm applying a draft, and the draft's coding plan. */
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, ApiError, isStale } from "../api";
import { useCodeOff } from "../common/codeOff";
import { permissionWords } from "../common/permissionText";
import { errorMessage } from "../common/notify";
import { applyCommitText, applyingText, applyPreviewCommit, commitSays } from "../common/commitText";
import { plural } from "../common/plural";
import { Modal } from "../panels/formParts";
import { BmoSheet } from "../common/BmoSheet";
import type { AppState, ApplyPreviewResponse, ApplyResponse, CodingPlan, Conflict, InterviewSection, ReviewState } from "../types";
import { interviewPath } from "../pages/importRoute";
import { goOnText, nextOpen, nextSection } from "../pages/interviewText";
import { ChangeList } from "./ChangeList";
import { ConsumersToTellList } from "./ConsumersToTell";
import { SummaryChips } from "./DraftList";
import { aboutCodeFile, updateHelps } from "./mergeEditorText";
import { undoBefore, undoModelOnly } from "./undoText";
import { followUpLines, followUpsToSend, type FollowUpChoice } from "../common/draftStatus";
import { GoingAway } from "./GoingAway";
import { EmptyNote } from "../common/Empty";

/** The part of the guided import (COD-17) a draft was made from, or null. Quiet: a dialog about a draft says nothing about it. */
const partOf = (draftId: string): Promise<string | null> =>
  api.interview().then(
    (r) => r.sections?.find((s) => s.draft?.draftId === draftId)?.id ?? null,
    () => null,
  );
/** What the guided import asks about next, now that the draft of `part` is in the main model. */
const partAfter = (part: string): Promise<InterviewSection | null> =>
  api.interview().then(
    (r) => nextSection(r.sections ?? [], part),
    () => null,
  );

/** The draft or main is another one than the dialog showed: what is said, and stays, while the person looks again. `pressed`: Apply was pressed by then. */
const CHANGED = {
  pressed: "The draft or the main model changed meanwhile: an agent or somebody else did that. Nothing was applied. What you see now is the new state. Look at it, then press Apply again.",
  open: "The draft or the main model changed while this was open: an agent or somebody else did that. What you see now is the new state. Look at it before you press Apply.",
} as const;

/** Confirm applying a draft: what main will get, and conflicts that stop it. */
export function ApplyDialog({
  draftId,
  title,
  branch,
  guided = false,
  note = null,
  permissions,
  partial = false,
  onShowLine,
  onClose,
  onApplied,
  beforeApply,
  onUpdate,
  settled,
  onStale,
}: {
  draftId: string;
  title: string;
  branch?: string;
  /** The person may answer in the guided import: after a draft of it, the dialog offers its next part. */
  guided?: boolean;
  /** Which of two compared drafts is applied (`applyNote`). */
  note?: string | null;
  /** What the person may do in this project, for BMO's summary. */
  permissions: AppState["permissions"];
  /** The person's role leaves parts out. */
  partial?: boolean;
  /** A consumer was chosen: the dialog closes and its relationship is shown. */
  onShowLine(relationshipId: string): void;
  onClose(): void;
  /** Asked before the draft is applied (the main model opens after it): false applies nothing. */
  beforeApply?(): Promise<boolean>;
  /** Set for a person who may edit the draft: update it from main, to decide the conflicts there. */
  onUpdate?(): void;
  /** No edit of this page is on its way (`useModel`): what a person typed before they opened the dialog belongs to what it shows. */
  settled: boolean;
  /** The draft or main is another one than the page shows. */
  onStale(): void;
  /** `next`: the address in the guided import the person goes on at. The dialog has said already that the draft is applied. */
  onApplied(r: ApplyResponse, acceptedItems: number | null, next?: string): void;
}) {
  const [preview, setPreview] = useState<ApplyPreviewResponse | null>(null);
  const [deleteThreads, setDeleteThreads] = useState(true);
  // Held by element, so that a choice survives a preview that is asked for anew.
  const [retire, setRetire] = useState<ReadonlyMap<string, FollowUpChoice>>(new Map());
  // The answer of an apply that has something to say (threads, new numbers, what Undo will not bring back, a note), or after which the guided import goes on: shown until the person closes it (then the app is told).
  const [result, setResult] = useState<{ r: ApplyResponse; accepted: number | null; names: Map<string, string>; next: InterviewSection | null } | null>(null);
  const part = useRef<Promise<string | null> | null>(null);
  const aboutId = useId();
  const commitAheadId = useId();
  // Asked while the draft is there: once it is applied, nothing says which part it was made from.
  useEffect(() => {
    part.current = guided ? partOf(draftId) : null;
  }, [guided, draftId]);
  // An import draft with items that are not accepted: how many are accepted (read from its review).
  const [review, setReview] = useState<ReviewState | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  // Held here: what it stands in goes while the draft is looked at again.
  const [undoOpen, setUndoOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [busy, setBusy] = useState(false);
  // A draft with a branch has its code written there, so the planned edits are not written to the working copy unless asked for.
  const [wanted, setWithCode] = useState(!branch);
  // With no code folder the planned edits cannot be written: only the model can be applied.
  const codeOff = useCodeOff();
  const codeOffId = useId();
  const showsId = useId();
  const withCode = wanted && codeOff === null;
  const [changed, setChanged] = useState<keyof typeof CHANGED | null>(null);
  const changedLine = useRef<HTMLParagraphElement>(null);
  const conflictsHead = useRef<HTMLHeadingElement>(null);
  /** What the person looks at. */
  const shown = useRef<ApplyPreviewResponse | null>(null);
  const show = (p: ApplyPreviewResponse | null) => {
    shown.current = p;
    setPreview(p);
    setConflicts(p?.conflicts ?? []);
    setError(null);
  };
  /** Say that what is shown is not what was. The focus goes there, so that a press meant for the old state does nothing. */
  const sayChanged = (why: keyof typeof CHANGED) => {
    flushSync(() => setChanged(why));
    const line = changedLine.current;
    const at = document.activeElement;
    if (at === document.body || line?.closest('[role="dialog"]')?.contains(at)) line?.focus();
  };
  /** The newest question for a preview: the answer to an older one is dropped. */
  const asked = useRef(0);
  /** The newest question is answered, and no edit of this page is on its way. */
  const calm = useRef(false);
  const waiting = useRef<(() => void)[]>([]);
  const ask = async () => {
    const my = ++asked.current;
    calm.current = false;
    let p: ApplyPreviewResponse | null = null;
    try {
      p = await api.applyPreview(draftId, withCode);
    } catch (e) {
      if (my !== asked.current) return;
      show(null);
      setError(errorMessage(e));
    }
    if (my !== asked.current) return;
    const was = shown.current;
    if (p) show(p);
    calm.current = true;
    const go = waiting.current;
    waiting.current = [];
    for (const f of go) f();
    if (p && was && was.of !== p.of) sayChanged("open");
  };
  const choice = useRef<string | null>(null);
  useEffect(() => {
    // The answers of an earlier choice (conflicts, an error) do not belong to this one. What the page only stored meanwhile (where it placed the boxes) leaves them.
    if (choice.current !== `${withCode} ${draftId}`) show(null);
    choice.current = `${withCode} ${draftId}`;
    calm.current = false;
    const count = asked;
    if (settled) void ask();
    return () => void count.current++;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ask` and `show` go by these
  }, [draftId, withCode, settled]);
  const held = preview?.held;
  useEffect(() => {
    if (!held) return setReview(null);
    let current = true;
    api
      .importReview()
      .then((r) => current && setReview(r.review))
      .catch(() => current && setReview(null));
    return () => {
      current = false;
    };
  }, [held, draftId]);
  const accepted = review ? Object.values(review.items).filter((i) => i.decision === "accepted").length : null;
  // The server says when no item is accepted: then nothing is applied, whatever else the draft changed (positions, styles, tag groups).
  const nothing = !!held && held.nothingAccepted;
  const apply = async () => {
    if (busy || !preview) return;
    if (beforeApply && !(await beforeApply())) return;
    setBusy(true);
    setError(null);
    try {
      // The page is storing something, or asks anew after that: what the person agreed to has to be the same afterwards.
      if (!calm.current) await new Promise<void>((done) => waiting.current.push(done));
      if (shown.current?.of !== preview.of) return void (shown.current && sayChanged("pressed"));
      const mine = preview.threads.filter((t) => t.mayDelete);
      const r = await api.applyDraft(draftId, withCode, deleteThreads && conflicts.length === 0 ? mine.map((t) => t.id) : [], preview.of, followUps);
      const from = r.kept ? null : ((await part.current) ?? null);
      const next = from ? await partAfter(from) : null;
      if (next || r.followUps?.length || (r.commit && commitSays(r.commit)) || r.threadsDeleted.length || r.threadsKept.length || r.renumbered?.length || r.undo === "model" || r.notes?.length) {
        setResult({ r, accepted, names: new Map((preview?.threads ?? []).map((t) => [t.id, t.targetName])), next });
        return;
      }
      onApplied(r, accepted);
    } catch (e) {
      if (isStale(e)) {
        onStale();
        await ask();
        sayChanged("pressed");
      } else if (e instanceof ApiError && e.conflicts.length) {
        const { conflicts: found } = e;
        // Apply is off with them: the focus goes from it to what it was refused for.
        flushSync(() => setConflicts(found));
        conflictsHead.current?.focus();
      } else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const cs = preview?.changes;
  const empty = cs && cs.summary.added + cs.summary.changed + cs.summary.removed + cs.summary.layout + cs.summary.code === 0;
  const writesCode = withCode && !!preview && preview.code.length > 0;
  const followUps = conflicts.length === 0 ? followUpsToSend(preview?.deprecated, preview?.mayFollowUp, retire) : [];
  const before = undoBefore(
    !!held,
    writesCode,
    followUps.some((f) => f.as === "checklist"),
  );
  const threads = preview?.threads ?? [];
  const others = threads.filter((t) => !t.mayDelete).length;
  // The update is offered for what it can help with; a changed code file is left to the person either way.
  const update = !!onUpdate && updateHelps(conflicts);
  if (result)
    return (
      // A dialog of its own: the button that was pressed is gone, so the focus has to move in again.
      <Modal key="result" title={`Applied "${title}"`} onClose={() => onApplied(result.r, result.accepted)} describedBy={aboutId}>
        {/* Read out with the title: the focus starts on the button under it. */}
        <div id={aboutId} data-testid="apply-threads-result">
          {result.r.renumbered?.length > 0 && (
            <ul data-testid="apply-renumbered-result">
              {result.r.renumbered.map((n) => (
                <li key={n.from}>
                  {n.from} became {n.to}: {n.title}
                </li>
              ))}
            </ul>
          )}
          {result.r.threadsDeleted.length > 0 && (
            <>
              <p>Deleted {result.r.threadsDeleted.length === 1 ? "1 comment thread" : `${result.r.threadsDeleted.length} comment threads`}:</p>
              <ul>
                {result.r.threadsDeleted.map((id) => (
                  <li key={id}>{result.names.get(id) ?? id}</li>
                ))}
              </ul>
            </>
          )}
          {result.r.threadsKept.length > 0 && (
            <>
              <p>Kept:</p>
              <ul>
                {result.r.threadsKept.map((k) => (
                  <li key={k.id}>
                    {result.names.get(k.id) ?? k.id}: {k.reason}
                  </li>
                ))}
              </ul>
            </>
          )}
          {result.r.commit && (
            <div data-testid="apply-commit-result">
              {applyCommitText(result.r.commit)
                .split("\n")
                .map((line) => (
                  <p key={line}>{codeSpans(line)}</p>
                ))}
            </div>
          )}
          {result.r.followUps && (
            <div data-testid="apply-follow-ups">
              {followUpLines(result.r.followUps).map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          )}
          {result.r.undo === "model" && <p data-testid="apply-undo-model">{undoModelOnly(result.r.undoReason, result.r.kept)}</p>}
          {result.r.notes?.length > 0 && (
            <ul data-testid="apply-notes">
              {result.r.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>
        {/* Outside the description above: what a hook printed is read when the focus is moved to it, not with the title. */}
        {result.r.commit?.output && (
          <pre className="commit-output" role="group" tabIndex={0} aria-label="What git or the hook printed" data-testid="apply-commit-output">
            {result.r.commit.output}
          </pre>
        )}
        {result.next && <p>The draft is in the main model. The guided import can go on from here.</p>}
        <div className="modal-actions">
          <span className="spacer" />
          <button className={result.next ? undefined : "primary"} data-autofocus={result.next ? undefined : true} onClick={() => onApplied(result.r, result.accepted)} data-testid="apply-result-done">
            Done
          </button>
          {result.next && (
            <button className="primary" data-autofocus onClick={() => onApplied(result.r, result.accepted, interviewPath(result.next!.id, nextOpen(result.next!, null)))} data-testid="apply-go-on">
              {goOnText(result.next)}
            </button>
          )}
        </div>
      </Modal>
    );
  return (
    <>
      {/* Not closed while it applies: the answer, a refused commit included, is shown here and nowhere else. */}
      <Modal title={`Apply "${title}" to the main model`} onClose={() => !busy && onClose()} wide>
        {note && <p data-testid="apply-which">{note}</p>}
        {changed && (
          <p className="warn-note" ref={changedLine} tabIndex={-1} data-testid="apply-stale">
            {CHANGED[changed]}
          </p>
        )}
        {preview?.shows && (
          <p className="warn-note" id={showsId} data-testid="apply-shows">
            {preview.shows}
          </p>
        )}
        {!preview && !error && <p className="muted">Checking…</p>}
        {preview && preview.code.length > 0 && (
          <label className="check" title="Without this, only the model changes are applied; write the code yourself (see the coding plan)">
            <input
              type="checkbox"
              checked={withCode}
              disabled={busy}
              aria-disabled={codeOff ? true : undefined}
              aria-describedby={codeOff ? codeOffId : undefined}
              onChange={(e) => !codeOff && setWithCode(e.target.checked)}
              data-testid="apply-with-code"
            />
            Also write the {preview.code.length} planned code edit{preview.code.length === 1 ? "" : "s"} to the code folder
          </label>
        )}
        {codeOff && preview && preview.code.length > 0 && (
          <p className="small" id={codeOffId} data-testid="apply-code-off">
            {codeOff}
          </p>
        )}
        {!withCode && preview && preview.code.length > 0 && (
          <p className="muted small" data-testid="apply-code-dropped">
            The {plural(preview.code.length, "planned code edit")} will not be written. {preview.code.length === 1 ? "It" : "They"}{" "}
            {held ? (preview.code.length === 1 ? "stays in the draft." : "stay in the draft.") : `${preview.code.length === 1 ? "is" : "are"} removed with the draft when it is applied.`}
          </p>
        )}
        {branch && preview && preview.code.length > 0 && (
          <p className="muted small" data-testid="apply-branch-hint">
            This draft has a branch ({branch}), so the code is expected to come from there.
          </p>
        )}
        {error && (
          <p className="danger-text" role="alert">
            {error}
          </p>
        )}
        {(preview?.renumbered ?? []).length > 0 && (
          <ul className="muted small" data-testid="apply-renumbered">
            {(preview?.renumbered ?? []).map((n) => (
              <li key={n.from}>
                Decision {n.from} "{n.title}" will become {n.to} (main took {n.from} meanwhile)
              </li>
            ))}
          </ul>
        )}
        {conflicts.length > 0 && (
          <div data-testid="apply-conflicts">
            <h4 className="danger-text" ref={conflictsHead} tabIndex={-1}>
              Conflicts: the draft cannot be applied
            </h4>
            <p className="muted small">
              These objects or files were changed both on the main side (since the draft was made) and in the draft.
              {!update && ` Change one side so they agree, then apply again${preview?.code.length ? ", or apply the model only" : ""}.`}
              {update && conflicts.some(aboutCodeFile) && " For a code file, change one side so they agree, or apply the model only."}
            </p>
            <ul className="conflict-list">
              {conflicts.map((c, i) => (
                <li key={i}>
                  <strong>{c.label}</strong>: {c.reason}
                </li>
              ))}
            </ul>
            {update && (
              <p className="apply-update">
                <span>Update this draft from main first: there you decide each conflict. Then apply.</span>
                <button type="button" onClick={onUpdate} data-testid="apply-update-first">
                  Update this draft first
                </button>
              </p>
            )}
          </div>
        )}
        {threads.length > 0 && conflicts.length === 0 && (
          <div data-testid="apply-threads">
            <p>
              <strong>{threads.length === 1 ? "1 comment thread is" : `${threads.length} comment threads are`} about objects this draft removes</strong>
            </p>
            {threads.length > others && (
              <label className="check">
                <input type="checkbox" checked={deleteThreads} onChange={(e) => setDeleteThreads(e.target.checked)} data-testid="apply-delete-threads" />
                Delete them
              </label>
            )}
            {others > 0 && (
              <p className="muted small">
                {others} {others === 1 ? "was" : "were"} written by others and {others === 1 ? "stays" : "stay"} under Not in this version. Deleting {others === 1 ? "it" : "them"} needs the permission{" "}
                {permissionWords("comment.moderate")}.
              </p>
            )}
            <details data-testid="apply-threads-list">
              <summary>Show the threads</summary>
              <ul>
                {threads.map((t) => (
                  <li key={t.id}>
                    <strong>{t.targetName}</strong>, {t.author}: {t.text}
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}
        {cs && conflicts.length === 0 && held && (
          <div className="apply-held" data-testid="apply-held">
            <p data-testid="apply-held-summary">
              <strong>
                {nothing
                  ? `${held.items} item${held.items === 1 ? "" : "s"} stay${held.items === 1 ? "s" : ""} in the draft.`
                  : `${accepted === null ? "The accepted items" : `${accepted} accepted item${accepted === 1 ? "" : "s"}`} will be applied. ${held.items} stay${held.items === 1 ? "s" : ""} in the draft.`}
              </strong>{" "}
              The draft stays open so you can decide on the rest.
            </p>
            {nothing && (
              <p className="warn-note" data-testid="apply-nothing-accepted">
                Nothing is accepted yet, so there is nothing to apply. Accept at least one item in Review import.
              </p>
            )}
            {held.dependent.length > 0 && (
              <div data-testid="apply-held-dependent">
                <p className="muted small">These accepted changes stay in the draft too, because they depend on an item that is not accepted:</p>
                <ul className="conflict-list">
                  {held.dependent.map((c, i) => (
                    <li key={i}>
                      <strong>{c.label}</strong>: {c.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        {cs && conflicts.length === 0 && (
          <>
            <div className="apply-before">
              <p>The main model will get these changes; changes made to it since the draft was made are kept. {before.draft}</p>
              <details open={undoOpen} onToggle={(e) => setUndoOpen(e.currentTarget.open)} data-testid="apply-undo">
                <summary>What Undo brings back</summary>
                <p>{before.back}</p>
              </details>
            </div>
            <SummaryChips s={cs.summary} />
            {preview.deprecated && <GoingAway marked={preview.deprecated} may={preview.mayFollowUp} chosen={retire} onChoose={setRetire} partial={partial} disabled={busy} />}
            <ConsumersToTellList who={preview} partial={partial} onShowLine={onShowLine} />
            {empty ? <p className="muted">The draft changes nothing.</p> : <ChangeList changes={cs} />}
          </>
        )}
        {preview?.commit && conflicts.length === 0 && !nothing && (
          <p id={commitAheadId} data-testid="apply-commit">
            {codeSpans(applyPreviewCommit(preview.commit))}
          </p>
        )}
        <div className="modal-actions">
          <button onClick={() => setSummaryOpen(true)} disabled={!preview} title="BMO writes a short summary of this draft for a pull request" data-testid="apply-summary">
            Summary for a pull request
          </button>
          {/* Always there, so that a screen reader hears it when the text comes. */}
          <span className="spacer muted small" role="status" data-testid="apply-busy">
            {busy && applyingText(!!preview?.commit)}
          </span>
          {/* Not `disabled` while it applies: the focus stays on the button that was pressed, in the dialog. */}
          <button onClick={() => !busy && onClose()} aria-disabled={busy}>
            Cancel
          </button>
          <button
            className="primary"
            onClick={apply}
            disabled={!preview || conflicts.length > 0 || nothing}
            aria-disabled={busy}
            title={nothing ? "Nothing is accepted yet" : undefined}
            aria-describedby={[preview?.shows && showsId, preview?.commit && conflicts.length === 0 && !nothing && commitAheadId].filter(Boolean).join(" ") || undefined}
            aria-busy={busy}
            data-testid="apply-confirm"
          >
            Apply
          </button>
        </div>
      </Modal>
      {summaryOpen && <BmoSheet title="Summary for a pull request" request={{ task: "draft-summary" }} permissions={permissions} onClose={() => setSummaryOpen(false)} />}
    </>
  );
}

const STATUS: Record<string, { icon: string; label: string; cls: string }> = {
  done: { icon: "✓", label: "Done", cls: "done" },
  open: { icon: "○", label: "Open", cls: "open" },
  manual: { icon: "?", label: "Check by hand", cls: "manual" },
  unchecked: { icon: "·", label: "Not checked yet", cls: "unchecked" },
};

/** A line of the coding plan, which is Markdown too, or a sentence that names a command: what stands between backticks is code. A backtick without its pair stays as it is. */
function codeSpans(line: string) {
  const parts = line.split("`");
  return parts.length % 2 ? parts.map((t, n) => (n % 2 ? <code key={n}>{t}</code> : t)) : line;
}

/** The draft's coding plan: what to build, and how much of it the code already does. */
export function PlanDialog({ state, draftId, onClose, onSaved }: { state: AppState; draftId: string; onClose(): void; onSaved(): void }) {
  const draft = state.drafts.find((d) => d.id === draftId);
  const [branch, setBranch] = useState(draft?.branch ?? "");
  const [chosen, setAgainst] = useState<string>(draft?.branch && state.git ? `ref:${draft.branch}` : "disk");
  // With no code folder there is nothing to check against.
  const against = state.codeOff ? "none" : chosen;
  const [plan, setPlan] = useState<CodingPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);
  // The branch last saved (or being saved), so Enter followed by the blur it causes saves once.
  const savedBranch = useRef(draft?.branch ?? "");
  useEffect(() => {
    let current = true;
    setError(null);
    setPlan(null);
    api
      .plan(draftId, against === "none" ? null : against)
      .then((p) => current && setPlan(p))
      .catch((e) => {
        if (!current) return;
        setError(`The check failed: ${errorMessage(e)}`);
        // Still show the steps, unchecked, under the error.
        if (against !== "none")
          api
            .plan(draftId, null)
            .then((p) => current && setPlan(p))
            .catch(() => undefined);
      });
    return () => {
      current = false;
    };
  }, [draftId, against]);
  const saveBranch = async () => {
    const v = branch.trim();
    if (v === savedBranch.current) return;
    const before = savedBranch.current;
    savedBranch.current = v;
    try {
      await api.updateDraft(draftId, { branch: v });
      onSaved();
      if (v && state.git) setAgainst(`ref:${v}`);
      // No branch any more: the check against it goes too (its choice is gone from the list).
      else setAgainst((a) => (a.startsWith("ref:") ? "none" : a));
    } catch (e) {
      savedBranch.current = before;
      setError(errorMessage(e));
    }
  };
  const copy = async () => {
    if (!plan) return;
    try {
      await navigator.clipboard.writeText(plan.markdown);
      setCopied(true);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Copying is not allowed here; select the text in the Markdown view instead.");
    }
  };
  const work = plan?.items.filter((i) => i.status !== "info") ?? [];
  const docs = plan?.items.filter((i) => i.status === "info") ?? [];
  const sections = [...new Set(work.map((i) => i.section))];
  const [showMd, setShowMd] = useState(false);
  return (
    <Modal title={`Coding plan: ${draft?.title ?? draftId}`} onClose={onClose} wide>
      <p className="muted small">
        What the code has to do for this draft. Steps with a code path or an import between mapped objects are checked against the code; the rest are checked by hand. Write the code on a branch, check
        progress here
        {/* The ID of a draft that this person sees a part of is a stand-in, which the command does not know. */}
        {!draft?.partial && (
          <>
            {" "}
            or with <code>dp plan {draftId} --against &lt;branch&gt;</code>
          </>
        )}
        , then apply the draft.
      </p>
      <div className="row plan-controls">
        <label className="field inline">
          <span>Branch</span>
          <input
            value={branch}
            placeholder="e.g. feature/audit-log"
            onChange={(e) => setBranch(e.target.value)}
            onBlur={() => void saveBranch()}
            onKeyDown={(e) => e.key === "Enter" && void saveBranch()}
            disabled={!(draft?.canEdit ?? state.can.createDraft)}
            data-testid="plan-branch"
          />
        </label>
        <label className="field inline">
          <span>Check against</span>
          <select value={against} onChange={(e) => setAgainst(e.target.value)} aria-describedby={state.codeOff ? "plan-code-off" : undefined} data-testid="plan-against">
            <option value="none">Not checked</option>
            <option value="disk" disabled={!!state.codeOff}>
              The code folder (working copy)
            </option>
            {state.git && draft?.branch && (
              <option value={`ref:${draft.branch}`} disabled={!!state.codeOff}>
                Branch {draft.branch}
              </option>
            )}
          </select>
        </label>
      </div>
      {state.codeOff && (
        <p className="small" id="plan-code-off" data-testid="plan-code-off">
          {state.codeOff}
        </p>
      )}
      {!plan && !error && (
        <p className="muted" data-testid="plan-loading">
          Checking…
        </p>
      )}
      {error && (
        <p className="danger-text" data-testid="plan-error">
          {error}
        </p>
      )}
      {plan?.checkedAgainst && (
        <p data-testid="plan-summary">
          Checked against {plan.checkedAgainst}: <strong>{plan.summary.done} done</strong> · {plan.summary.open} open · {plan.summary.manual} to check by hand
        </p>
      )}
      {plan && !work.length && <EmptyNote>No code work: the draft changes only the model's documentation.</EmptyNote>}
      {plan && !showMd && (
        <div className="plan-list" data-testid="plan-list">
          {sections.map((s) => (
            <div key={s}>
              <h4>{s}</h4>
              <ul>
                {work
                  .filter((i) => i.section === s)
                  .map((i) => (
                    <li key={i.id} className={`plan-item ${STATUS[i.status].cls}`} data-testid={`plan-${i.id}`} data-status={i.status}>
                      <span className="plan-status" title={STATUS[i.status].label}>
                        {STATUS[i.status].icon}
                      </span>
                      <div>
                        <div className="plan-title">{i.title}</div>
                        {i.details.map((d, k) => (
                          <div key={k} className="muted small">
                            {codeSpans(d)}
                          </div>
                        ))}
                        {i.evidence && <div className="small plan-evidence">{i.evidence}</div>}
                      </div>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
          {docs.length > 0 && (
            <div>
              <h4>Model-only changes (no code work)</h4>
              <ul>
                {docs.map((i) => (
                  <li key={i.id} className="muted small">
                    {i.title}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {plan && showMd && <textarea className="code-editor" readOnly value={plan.markdown} data-testid="plan-markdown" />}
      <div className="modal-actions">
        <button className="ghost" onClick={() => setShowMd(!showMd)}>
          {showMd ? "Show list" : "Show Markdown"}
        </button>
        <span className="spacer" />
        <button onClick={() => void copy()} disabled={!plan} data-testid="plan-copy" aria-live="polite">
          {copied ? "Copied" : "Copy Markdown"}
        </button>
        <button className="primary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
