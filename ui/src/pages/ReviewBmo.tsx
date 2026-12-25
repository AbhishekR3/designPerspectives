/**
 * BMO beside a started review (Wave 11, COD-18): the panel that asks it about the rows, part by part, and on each row what it said,
 * which a person can take over as their own answer, one row at a time. The answers are kept until the page is reloaded.
 */

import { useEffect, useId, useRef, useState } from "react";
import { asRowVerdict, entryKey } from "../../../src/shared/bmoReview";
import { BmoRowBody } from "../common/BmoReview";
import type { ChipHandlers } from "../common/BmoStatements";
import {
  askDecisionsLabel,
  askGroups,
  askProblemsLabel,
  fromOf,
  NOT_ASKED,
  noteFromBmo,
  partKey,
  reviewAsk,
  reviewAskText,
  type AskedPart,
  type AskKind,
  type KeptAnswer,
} from "../common/bmoReviewText";
import { confirmDialog } from "../common/dialogs";
import { plural } from "../common/plural";
import { rowState } from "../common/reviewText";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import type { BmoRequest } from "../hooks/useBmo";
import { useBusy } from "../panels/formParts";
import { ANSWER_MAX, REVIEW_VERDICTS, verdictLabel, type AppState, type ChecklistItem, type DesignReviewRow, type DesignReviewSummary, type DesignReviewVerdict } from "../types";

/** A part of the design in words: its name in the version shown. */
export const partName = (state: AppState, { type, id }: AskedPart): string =>
  (type === "diagram" ? state.diagrams.find((d) => d.key === id)?.title : state.elements.find((e) => e.id === id)?.name) ?? "a part that is not in this version";

export function ReviewAskPanel({
  state,
  review,
  rows,
  answers,
  onAsk,
  onClose,
}: {
  state: AppState;
  review: DesignReviewSummary;
  rows: DesignReviewRow[];
  answers: KeptAnswer[];
  onAsk(title: string, request: BmoRequest): void;
  onClose(): void;
}) {
  const uid = useId();
  const whole = review.scope.type === "project";
  const groups = whole ? askGroups(state.elements, state.diagrams) : [];
  const parts = groups.flatMap((g) => g.options);
  const asked = new Map(answers.map((a) => [partKey(a.part), a.part]));
  const isAsked = (p: AskedPart) => asked.has(partKey(p));
  const [chosen, setChosen] = useState(() => {
    const next = parts.find((p) => !isAsked(p)) ?? parts[0];
    return next && partKey(next);
  });
  const part: AskedPart | undefined = whole ? (parts.find((p) => partKey(p) === chosen) ?? parts[0]) : review.scope.type === "element" ? { type: "element", id: review.scope.id } : undefined;

  const statusOf = (id: string) => state.decisions.find((d) => d.id === id)?.status;
  const answered = new Set(answers.filter((a) => part && partKey(a.part) === partKey(part) && a.row.verdict !== null).map((a) => entryKey(a.row.from)));
  const asks = { problems: reviewAsk(rows, "problems", answered, statusOf), decisions: reviewAsk(rows, "decisions", answered, statusOf) };
  const kinds = (["problems", "decisions"] as const).filter((k) => asks[k].total + asks[k].skipped > 0);
  const [wanted, setWanted] = useState<AskKind>("problems");
  const kind = kinds.includes(wanted) ? wanted : (kinds[0] ?? "problems");
  const ask = asks[kind];
  const ready = !!part && ask.ids.length > 0;
  const ownChecks = rows.some((r) => r.item.review?.from.type === "finding" || r.item.review?.from.type === "rule");
  // The systems and containers are the whole model; a diagram shows some of them again.
  const notAsked = parts.filter((p) => p.type === "element" && !isAsked(p));

  // Why "Look at the request" waits: the line that says it.
  const whyId = !part ? `${uid}-no-part` : kinds.length === 0 ? `${uid}-none` : `${uid}-count`;

  const first = useRef<HTMLDivElement>(null);
  useEffect(() => first.current?.focus(), []);

  const send = () => {
    if (!ready || !part) return;
    const title = `${kind === "problems" ? askProblemsLabel(ask.ids.length) : askDecisionsLabel(ask.ids.length)}: ${partName(state, part)}`;
    onAsk(title, {
      ...(part.type === "diagram" ? { diagram: part.id } : { element: part.id }),
      ...(kind === "problems" ? { task: "antipattern-review", entries: ask.ids } : { task: "check-decisions", decisions: ask.ids }),
    });
  };

  return (
    <div
      ref={first}
      tabIndex={-1}
      className="dreview-form dreview-ask"
      role="group"
      aria-label="Ask BMO about these rows"
      data-testid="review-bmo-panel"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      {whole &&
        (parts.length ? (
          <label className="field">
            <span>Which part BMO looks at</span>
            <select value={part ? partKey(part) : ""} onChange={(e) => setChosen(e.target.value)} data-testid="review-bmo-part">
              {groups.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.options.map((o) => (
                    <option key={o.id} value={partKey(o)}>
                      {o.name}
                      {isAsked(o) ? " (asked)" : ""}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        ) : (
          <p id={`${uid}-no-part`}>The model has no software system for BMO to look at.</p>
        ))}
      {kinds.length === 0 ? (
        <p id={`${uid}-none`} data-testid="review-bmo-none">
          No row here is one BMO can be asked about.
        </p>
      ) : (
        <>
          {kinds.length > 1 && (
            <fieldset>
              <legend>What BMO is asked</legend>
              <div className="dreview-verdicts">
                {kinds.map((k) => (
                  <label key={k}>
                    <input type="radio" name={`${uid}-kind`} checked={kind === k} onChange={() => setWanted(k)} data-testid={`review-bmo-kind-${k}`} />
                    {k === "problems" ? "Problems" : "Decisions"} ({asks[k].total})
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <p id={`${uid}-count`} role="status" data-testid="review-bmo-count">
            {reviewAskText(ask)}
          </p>
          {ask.skipped > 0 && <p className="muted small">{plural(ask.skipped, "row")} marked “Does not apply” left out.</p>}
        </>
      )}
      <p className="muted small">
        Your answers and notes are not sent.
        {ownChecks && ` ${NOT_ASKED.replace("Findings and rules are", "Rows made from findings and rules are")}`}
      </p>
      {whole && answers.length > 0 && (
        <details data-testid="review-bmo-asked">
          <summary>
            Asked: {plural(asked.size, "part")}. Not asked: {plural(notAsked.length, "system or container", "systems and containers")}.
          </summary>
          <p className="small">Asked: {[...asked.values()].map((p) => partName(state, p)).join(", ")}</p>
          {notAsked.length > 0 && <p className="small">Not asked: {notAsked.map((p) => p.name).join(", ")}</p>}
        </details>
      )}
      <div className="dreview-actions">
        <button type="button" className="small primary" aria-disabled={!ready || undefined} aria-describedby={ready ? undefined : whyId} onClick={send} data-testid="review-bmo-send">
          Look at the request
        </button>
        <button type="button" className="small" onClick={onClose} data-testid="review-bmo-cancel">
          Cancel
        </button>
      </div>
    </div>
  );
}

/** What a row needs to show BMO's answers. */
export interface RowBmo {
  state: AppState;
  /** The answers of the review shown, in this version. */
  answers: KeptAnswer[];
  /** The review is of the whole model, so each answer says its part. */
  whole: boolean;
  handlers: ChipHandlers;
}

/** BMO's answers about one row, under dp's word; one for each part it was asked about. */
export function RowAnswers({ row, bmo, usable, onUse }: { row: DesignReviewRow; bmo: RowBmo; usable: boolean; onUse(a: KeptAnswer): void }) {
  const key = entryKey(fromOf(row));
  const mine = bmo.answers.filter((a) => entryKey(a.row.from) === key);
  if (!mine.length) return null;
  return (
    <>
      {mine.map((a) => {
        const name = partName(bmo.state, a.part);
        return (
          <div key={partKey(a.part)} className="dreview-bmo" role="group" aria-label={`BMO about ${name}: ${row.item.text}`} data-testid="bmo-review-row">
            {a.version !== bmo.state.version && (
              <p className="muted small" data-testid="bmo-review-stale">
                The model has changed since this answer.
              </p>
            )}
            <BmoRowBody row={a.row} answer={a.answer} handlers={bmo.handlers} who={bmo.whole ? `BMO, about ${name}` : "BMO says"}>
              {usable && a.row.ok && a.row.verdict !== null && (
                <div>
                  <button
                    type="button"
                    className="small"
                    onClick={() => onUse(a)}
                    aria-label={`Use this answer${bmo.whole ? ` about ${name}` : ""}: ${row.item.text}`}
                    data-part={partKey(a.part)}
                    data-testid="bmo-review-use"
                  >
                    Use this answer
                  </button>
                </div>
              )}
            </BmoRowBody>
          </div>
        );
      })}
    </>
  );
}

/** BMO's answer as a person's own: the verdict and a note, changed as they like, saved in one request. */
export function UseForm({
  item,
  answer,
  part,
  gone,
  typed,
  scope,
  onSave,
  onDone,
}: {
  item: ChecklistItem;
  answer: KeptAnswer;
  /** Named first in the note when the review is of the whole model. */
  part: string | null;
  gone: boolean;
  /** Typed in the row's own note and not saved; it stays in that field. */
  typed: string | null;
  scope: "page:review";
  onSave(verdict: DesignReviewVerdict, note: string): Promise<boolean>;
  onDone(saved: boolean): void;
}) {
  const [start] = useState(() => ({ verdict: asRowVerdict(answer.row.verdict!), note: noteFromBmo(answer.row, answer.answer, part), was: item.verdict, noted: item.answer ?? "" }));
  const [verdict, setVerdict] = useState(start.verdict);
  const [note, setNote] = useState(start.note);
  const [busy, guard] = useBusy();
  const confirmLeave = useUnsavedGuard(verdict !== start.verdict || note !== start.note, { scope, message: "The answer is not saved.", onDiscard: () => onDone(false) });
  const cancel = async () => {
    if (await confirmLeave()) onDone(false);
  };
  const changed = item.verdict !== start.was || (item.answer ?? "") !== start.noted;
  const save = () =>
    guard(async () => {
      if (changed) {
        const yes = await confirmDialog({
          title: "Replace the other answer?",
          message: `${item.verdictBy ?? item.answeredBy ?? "Somebody"} changed this row while this form was open. Saving replaces it.`,
          confirmLabel: "Replace it",
          danger: true,
          startOnCancel: true,
        });
        if (!yes) return;
      }
      if (await onSave(verdict, note.trim())) onDone(true);
    });
  return (
    <div
      className="dreview-form"
      role="group"
      aria-label={`Use BMO's answer: ${item.text}`}
      data-testid={`review-use-form-${item.id}`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          void cancel();
        } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void save();
        }
      }}
    >
      <p className="strong">Use this answer</p>
      {(item.verdict !== undefined || item.answer) && rowState(item) !== "open" && (
        <p data-testid={`review-use-replaces-${item.id}`}>
          {item.verdict !== undefined ? `This row is answered: ${verdictLabel(item.verdict)}${item.verdictBy ? ` by ${item.verdictBy}` : ""}.` : ""} Saving replaces the answer and the note.
        </p>
      )}
      {item.answer && (
        <div className="dreview-note">
          <span className="muted small">The note now{item.answeredBy ? `, by ${item.answeredBy}` : ""}</span>
          <p>{item.answer}</p>
          {rowState(item) === "open" && <span className="muted small">Saving replaces it.</span>}
        </div>
      )}
      {typed !== null && (
        <div className="dreview-note" data-testid={`review-use-typed-${item.id}`}>
          <span className="muted small">You typed this in the row and did not save it. It stays in the row's note field.</span>
          <p>{typed || "(empty)"}</p>
        </div>
      )}
      <fieldset>
        <legend>Your answer</legend>
        <div className="dreview-verdicts">
          {REVIEW_VERDICTS.map((v) => (
            <label key={v}>
              <input type="radio" name={`use-${item.id}`} autoFocus={v === start.verdict} checked={verdict === v} onChange={() => setVerdict(v)} data-testid={`review-use-verdict-${item.id}-${v}`} />
              {verdictLabel(v)}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="field">
        <span>Your note</span>
        <textarea rows={4} maxLength={ANSWER_MAX} value={note} onChange={(e) => setNote(e.target.value)} data-testid={`review-use-note-${item.id}`} />
      </label>
      <p className="muted small">Once saved, this is your answer. dp does not store that BMO proposed it.</p>
      {gone && (
        <p className="warning" data-testid={`review-gone-${item.id}`}>
          This review was deleted, so the answer cannot be saved. Copy your text to keep it.
        </p>
      )}
      <div className="dreview-actions">
        <button type="button" className="small primary" aria-busy={busy} onClick={() => void save()} title="Ctrl/Cmd+Enter" data-testid={`review-use-save-${item.id}`}>
          Save as my answer
        </button>
        <button type="button" className="small" onClick={() => void cancel()} data-testid={`review-use-cancel-${item.id}`}>
          Cancel
        </button>
      </div>
    </div>
  );
}
