/** "Update from main…": a draft gets what main changed since it was started, and a person decides each conflict (DRF-01). */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, ApiError } from "../api";
import { errorMessage } from "../common/notify";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { Modal } from "../panels/formParts";
import type { ObjectChange, RebasePreview, RebaseResponse, RebaseRow, RebaseSide } from "../types";
import { ChangeList, FieldDiff } from "./ChangeList";
import { ConsumersToTellList } from "./ConsumersToTell";
import { SummaryChips } from "./DraftList";
import {
  behindWords,
  checkedSide,
  choiceWords,
  choicesKey,
  choose,
  chooseAllOpen,
  effectLines,
  headline,
  leftWords,
  openRows,
  renameWords,
  renumberWords,
  rowState,
  sentChoices,
  withoutUnused,
  type Choices,
} from "./mergeEditorText";

/** From this many open rows on, one button can choose for all of them. */
const CHOOSE_ALL_FROM = 3;
/** A longer list of what the draft changes starts folded. */
const UNFOLDED_MAX = 8;

export function MergeEditor({
  draftId,
  title,
  partial = false,
  onShowLine,
  onClose,
  beforeUpdate,
  onUpdated,
  onApply,
}: {
  draftId: string;
  title: string;
  /** The person's role leaves parts out. */
  partial?: boolean;
  /** A consumer was chosen: the dialog closes and its relationship is shown. */
  onShowLine(relationshipId: string): void;
  onClose(): void;
  /** Asked before the draft is updated (the draft is shown after it): false updates nothing. */
  beforeUpdate(): Promise<boolean>;
  /** The draft was updated. With `onApply` the dialog stays for its last step, else the app closes it. */
  onUpdated(r: RebaseResponse): void;
  /** Set when the person came from the Apply dialog: after the update they can go on with applying. */
  onApply?(): void;
}) {
  const [preview, setPreview] = useState<RebasePreview | null>(null);
  const [choices, setChoices] = useState<Choices>({});
  // The newest choices, also before the next render: two choices made quickly must both be sent.
  const chosen = useRef<Choices>({});
  const [asking, setAsking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<RebaseResponse | null>(null);
  // Which choices the preview on screen is the answer to.
  const [answered, setAnswered] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const name = useId();
  // Only the answer to the newest question is shown.
  const asked = useRef(0);

  const setAll = (next: Choices) => {
    chosen.current = next;
    setChoices(next);
  };
  const list = useRef<HTMLDivElement>(null);
  // The row the person decided last, and where it stood before the answer to that choice is shown.
  const decided = useRef<string | null>(null);
  const stood = useRef<number | null>(null);
  const rowTop = (key: string): number | null => [...(list.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [])].find((el) => el.dataset.key === key)?.getBoundingClientRect().top ?? null;
  const show = (p: RebasePreview) => {
    stood.current = decided.current === null ? null : rowTop(decided.current);
    setPreview(p);
    const kept = withoutUnused(chosen.current, p.unused);
    setAll(kept);
    setAnswered(choicesKey(kept));
  };
  // What appears above the row the person is at (new rows) must not move it: the dialog scrolls by the difference.
  useLayoutEffect(() => {
    // The control that had the focus can be gone with the new answer (its row, or its choices): the focus stays in the dialog.
    if (preview && document.activeElement === document.body) status.current?.focus();
    const [key, was] = [decided.current, stood.current];
    stood.current = null;
    if (key === null || was === null) return;
    const now = rowTop(key);
    const box = list.current?.closest<HTMLElement>(".modal");
    if (now !== null && box && now !== was) box.scrollTop += now - was;
  }, [preview]);

  const ask = useCallback(
    async (keepError = false) => {
      const n = ++asked.current;
      setAsking(true);
      if (!keepError) setError(null);
      try {
        let p: RebasePreview;
        try {
          p = await api.rebasePreview(draftId, sentChoices(chosen.current));
        } catch (e) {
          // A choice can be about something that neither side changes any more: ask without any, and keep those that still have a row.
          if (!(e instanceof ApiError && e.status === 422) || !Object.keys(chosen.current).length) throw e;
          const bare = await api.rebasePreview(draftId, []);
          if (n !== asked.current) return;
          const keys = new Set(bare.rows.map((r) => r.key));
          setAll(Object.fromEntries(Object.entries(chosen.current).filter(([k]) => keys.has(k))));
          p = await api.rebasePreview(draftId, sentChoices(chosen.current));
        }
        if (n === asked.current) show(p);
      } catch (e) {
        if (n === asked.current) setError(errorMessage(e));
      } finally {
        if (n === asked.current) setAsking(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setAll and show use refs and state setters only
    [draftId],
  );
  useEffect(() => {
    void ask();
    const count = asked;
    return () => void count.current++;
  }, [ask]);

  const change = (next: Choices, at: string | null) => {
    if (busy) return;
    decided.current = at;
    setAll(next);
    void ask();
  };

  const confirmLeave = useUnsavedGuard(Object.keys(choices).length > 0 && !busy && !done, {
    scope: "dialog",
    message: "The choices you made for this update are not kept.",
    fix: "Use the button Update the draft.",
    onDiscard: onClose,
  });

  const rows = preview?.rows ?? [];
  const left = leftWords(rows);
  // The choices on screen are not the ones the preview answered: asking for them failed, or is on its way.
  const stale = !!preview && answered !== choicesKey(choices);
  const cannot = !preview || !preview.mainChanged || preview.open > 0 || stale || asking || busy;

  const update = async () => {
    if (cannot) return;
    // Not unsaved from here on: the move that the update makes must not ask about this dialog.
    flushSync(() => setBusy(true));
    if (!(await beforeUpdate())) return setBusy(false);
    setError(null);
    try {
      const r = await api.rebaseDraft(draftId, sentChoices(chosen.current));
      if (onApply) setDone(r);
      onUpdated(r);
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.rebase) {
        asked.current++;
        setAsking(false);
        show(e.rebase);
        setError(e.message);
        status.current?.focus();
      } else {
        setError(errorMessage(e));
        void ask(true);
      }
    }
  };

  const heading = `Update "${title}" from main`;
  // A choice that is not used changes no count, so it is said on its own. After a refused update the error says it.
  const unused = error ? undefined : rows.find((r) => r.key === decided.current)?.problem;

  if (done)
    return (
      // A dialog of its own: the button that was pressed is gone, so the focus has to move in again.
      <Modal key="done" title={heading} onClose={onClose} testId="update-dialog" describedBy={`${name}-about`}>
        <p id={`${name}-about`} data-testid="update-done">
          The draft has main's changes now. Undo puts it back.
        </p>
        <Renames numbers={done.renumbered} ids={done.renamed} />
        <Also notes={done.notes} />
        <div className="modal-actions">
          <span className="spacer" />
          <button onClick={onClose} data-testid="update-close">
            Done
          </button>
          <button className="primary" data-autofocus onClick={onApply} data-testid="update-apply">
            Apply…
          </button>
        </div>
      </Modal>
    );

  const changes = preview?.changes;
  const count = changes ? changes.summary.added + changes.summary.changed + changes.summary.removed + changes.summary.code : 0;
  return (
    <Modal title={heading} onClose={onClose} guard={busy ? () => Promise.resolve(false) : confirmLeave} wide testId="update-dialog" describedBy={`${name}-about`}>
      <p id={`${name}-about`} className="merge-intro">
        This brings what changed in main into the draft. Main itself is not changed.
      </p>
      {preview && (
        <p className="merge-intro" data-testid="update-behind">
          {behindWords(preview)}
        </p>
      )}
      {/* Always there, so that a change of the count is announced. */}
      <p ref={status} className="merge-status" tabIndex={-1} data-autofocus aria-live="polite" aria-atomic="true" data-testid="update-status">
        {preview ? headline(rows) : error ? "" : "Checking…"}
      </p>
      <div className="visually-hidden" role="status" data-testid="update-unused">
        {unused ? `Your choice is not used. ${unused}` : ""}
      </div>
      {error && (
        <div className="dialog-error" role="alert" data-testid="update-error">
          {error}{" "}
          {(!preview || (stale && !asking)) && !busy && (
            <button
              type="button"
              className="small"
              onClick={() => {
                // The button goes while the question is on its way: the focus goes on to the count.
                flushSync(() => void ask());
                status.current?.focus();
              }}
              data-testid="update-retry"
            >
              Try again
            </button>
          )}
        </div>
      )}
      {openRows(rows).length >= CHOOSE_ALL_FROM && (
        <div className="merge-all">
          {(
            [
              ["main", "Take main's for all that are open"],
              ["draft", "Keep the draft's for all that are open"],
            ] as const
          ).map(([side, label]) => (
            <button
              key={side}
              type="button"
              className="small"
              disabled={busy}
              onClick={() => {
                // These buttons go once nothing is left for them: the focus stays in the dialog, on the count.
                status.current?.focus();
                change(chooseAllOpen(chosen.current, rows, side), null);
              }}
              data-testid={`update-all-${side}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div ref={list} className="merge-rows">
        {rows.map((row, i) => (
          <Row
            key={row.key || `rule-${i}`}
            row={row}
            name={`${name}-${row.key || i}`}
            checked={checkedSide(row, choices)}
            busy={busy}
            onChoose={(take) => change(choose(chosen.current, row, take), row.key)}
          />
        ))}
      </div>
      {preview && changes && (
        <div className="merge-result" data-testid="update-result">
          <Renames numbers={preview.renumbered} ids={preview.renamed} />
          <Also notes={preview.notes ?? []} />
          <ConsumersToTellList who={preview} partial={partial} onShowLine={(id) => void confirmLeave().then((yes) => yes && onShowLine(id))} />
          {count === 0 ? (
            <p>After the update the draft changes nothing compared with main.</p>
          ) : (
            <details key={count > UNFOLDED_MAX ? "folded" : "unfolded"} open={count <= UNFOLDED_MAX}>
              <summary>
                After the update the draft changes this compared with main: <SummaryChips s={changes.summary} />
              </summary>
              <ChangeList changes={changes} />
            </details>
          )}
        </div>
      )}
      <div className="modal-actions">
        {left && (
          <span className="muted small merge-left" id={`${name}-left`} data-testid="update-left">
            {left}
          </span>
        )}
        <span className="spacer" />
        <button type="button" disabled={busy} onClick={async () => (await confirmLeave()) && onClose()}>
          Cancel
        </button>
        {/* `aria-disabled`, not `disabled`: it keeps the focus while the answer to a choice is on its way. */}
        <button
          type="button"
          className="primary"
          onClick={() => void update()}
          aria-disabled={cannot || undefined}
          aria-busy={busy}
          aria-describedby={left ? `${name}-left` : undefined}
          data-testid="update-confirm"
        >
          Update the draft
        </button>
      </div>
    </Modal>
  );
}

/** The new numbers and IDs, in words. */
function Renames({ numbers, ids }: { numbers: RebaseResponse["renumbered"]; ids: RebaseResponse["renamed"] }) {
  if (!numbers.length && !ids.length) return null;
  return (
    <ul className="conflict-list" data-testid="update-renames">
      {numbers.map((n) => (
        <li key={`n-${n.from}`}>{renumberWords(n)}</li>
      ))}
      {ids.map((n) => (
        <li key={`i-${n.from}`}>{renameWords(n)}</li>
      ))}
    </ul>
  );
}

/** What nobody is asked about and no choice names. */
function Also({ notes }: { notes: readonly string[] }) {
  if (!notes.length) return null;
  return (
    <div data-testid="update-notes">
      <p>Also:</p>
      <ul className="conflict-list">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

/** One object that main and the draft disagree about. While the update runs (`busy`) no choice can be made. */
function Row({ row, name, checked, busy, onChoose }: { row: RebaseRow; name: string; checked: RebaseSide | null; busy: boolean; onChoose(take: RebaseSide): void }) {
  return (
    <fieldset disabled={busy} className={`merge-row${row.open ? " open" : ""}`} data-testid="update-row" data-key={row.key} aria-describedby={`${name}-why`}>
      <legend>{row.label}</legend>
      <div className="merge-state muted small" data-testid="update-row-state">
        {rowState(row)}
      </div>
      <div id={`${name}-why`}>
        <ul className="conflict-list">
          {row.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        {row.problem && (
          <p className="warn-note" data-testid="update-row-problem">
            Your choice is not used. {row.problem}
          </p>
        )}
        {row.advice && <p data-testid="update-row-advice">{row.advice}</p>}
      </div>
      {row.options.length > 0 && (
        <>
          <div className="merge-sides">
            <Side title="In main" change={row.main} testId="update-side-main" />
            <Side title="In this draft" change={row.draft} testId="update-side-draft" />
          </div>
          <div className="merge-choices">
            {row.options.map((o) => {
              const lines = effectLines(row.key, o);
              const id = `${name}-${o.take}`;
              return (
                <div key={o.take} className="merge-choice">
                  <label className="check">
                    <input type="radio" name={name} checked={checked === o.take} onChange={() => onChoose(o.take)} aria-describedby={lines.length ? id : undefined} data-testid={`choose-${o.take}`} />
                    {choiceWords(row, o.take)}
                  </label>
                  {lines.length > 0 && (
                    <div id={id} className="merge-effects muted small">
                      {lines.map((l) => (
                        <div key={l}>{l}</div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </fieldset>
  );
}

const DID: Record<ObjectChange["change"], string> = { added: "Added", changed: "Changed", removed: "Removed" };

/** What one side did to the object since the draft started. */
function Side({ title, change, testId }: { title: string; change: ObjectChange | null; testId: string }) {
  return (
    <div className="merge-side" data-testid={testId}>
      <h4>{title}</h4>
      {!change ? (
        <div>Not changed</div>
      ) : (
        <>
          <div>
            {DID[change.change]}
            {change.change === "added" && `: ${change.name}`}
          </div>
          {change.fields.map((f) => (
            <FieldDiff key={f.field} f={f} added={change.change === "added"} />
          ))}
        </>
      )}
    </div>
  );
}
