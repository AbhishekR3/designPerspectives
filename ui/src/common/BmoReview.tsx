/**
 * BMO's rows (Wave 11, COD-18): the answer of a review or of proposed stars, in the BMO sheet and beside the rows of a started review.
 * BMO's verdict stands next to dp's own check and neither changes the other. Nothing is written until a person presses an action, and
 * every text of BMO's is plain text or inline Markdown with links off.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { reviewRowTitle } from "../../../src/shared/bmoReview";
import { api } from "../api";
import type { ChecklistApi } from "../hooks/useChecklist";
import { useFindingTargets } from "../hooks/useFindingTargets";
import type { AppState, BmoCitedAnswer, BmoRatingRow, BmoRatings, BmoReview, BmoReviewRow, BmoReviewScope, BmoRunResult } from "../types";
import { BmoAnswer } from "./BmoAnswer";
import { onlyRead } from "./permissionText";
import { useBmoStatements, type ChipHandlers } from "./BmoStatements";
import { canKeep, commentTargetOf, commentText, countsText, dpOwn, problemWords, ratingPatch, reasonsOf, remedyOf, starsLine, starsOf, suggestionText, taskText, verdictWords } from "./bmoReviewText";
import { rateOne } from "./rateOne";
import { Composer, useAuthor, type CommentsApi } from "./comments";
import { Icon } from "./icons";
import { run } from "./notify";
import { FOLLOW_UP_MAX, reviewLock } from "./reviewText";
import { useUnsavedGuard } from "./useUnsavedGuard";

/** What the rows of the sheet can be kept with. */
export interface ReviewTools {
  state: AppState;
  checklist: ChecklistApi;
  comments: CommentsApi;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  /** The answer stays beside the rows of a started review, so nothing is added from here. */
  kept: boolean;
}

/** The model as it was when the request was made: answers are kept for that version, and accepted stars go to it. */
export interface AskedAt {
  ref: string;
  /** The model's own mark of a change (`state.version`). */
  version: string;
  /** The version in words, for the line that says what the answer is about. */
  model: string;
  /** This person could change ratings there. */
  canRate: boolean;
  elements: AppState["elements"];
}

export const askedAt = (state: AppState): AskedAt => ({
  ref: state.model.ref,
  version: state.version,
  model: state.model.ref === "main" ? "main model" : state.model.title,
  canRate: !state.readOnly,
  elements: state.elements,
});

/** Reasons shown before the rest are folded. */
const REASONS_OPEN = 2;

interface BodyProps {
  row: BmoReviewRow;
  answer: BmoCitedAnswer;
  handlers: ChipHandlers;
  /** Who says it: "BMO says", or "BMO, about Order service". */
  who: string;
  /** dp's word is shown with the row; a started review shows it above already. */
  dp?: boolean;
  /** Under the verdict: what a person can do with it. */
  children?: ReactNode;
}

/** BMO's verdict on one thing, with its reasons, what it would do, dp's own word and where the two do not agree. */
export function BmoRowBody({ row, answer, handlers, who, dp, children }: BodyProps) {
  const { statement, dialog } = useBmoStatements(answer, handlers);
  const reasons = reasonsOf(row, answer);
  const remedy = remedyOf(row, answer);
  const problem = problemWords(row);
  const own = dpOwn(row.dp);
  const more = reasons.slice(REASONS_OPEN);
  return (
    <div className="bmo-row-body">
      {dialog}
      <p data-testid="bmo-review-verdict">
        {who}: <strong>{verdictWords(row)}</strong>
      </p>
      {problem && (
        <p className="bmo-review-problem" data-testid="bmo-review-problem">
          {problem}
        </p>
      )}
      {reasons.length > 0 && <ul className="bmo-statements">{reasons.slice(0, REASONS_OPEN).map(statement)}</ul>}
      {more.length > 0 && (
        <details>
          <summary>
            {more.length} more {more.length === 1 ? "reason" : "reasons"}
            <span className="visually-hidden">: {row.text}</span>
          </summary>
          <ul className="bmo-statements">{more.map(statement)}</ul>
        </details>
      )}
      {row.status && (
        <p data-testid="bmo-review-suggests">
          <strong>{suggestionText(row.status)}</strong>
        </p>
      )}
      {remedy && (
        <div data-testid="bmo-review-remedy">
          <span className="muted small">{row.status ? "Why:" : "What BMO would do:"}</span>
          <ul className="bmo-statements">{statement(remedy)}</ul>
        </div>
      )}
      {dp && (
        <div className="bmo-review-dp" data-testid="bmo-review-dp">
          <p>{own.text}</p>
          {own.titles.length > 0 && (
            <ul>
              {own.titles.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          )}
          {own.reasons.length > 0 && (
            <ul className="small muted" data-testid="bmo-review-dp-reasons">
              {own.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {row.disagreement && (
        <p className="bmo-review-apart" data-testid="bmo-review-apart">
          <Icon name="warning" size={13} /> <span>{row.disagreement}</span>
        </p>
      )}
      {children}
    </div>
  );
}

/** "Add to the checklist" and "Add as a comment", each done once and said in place. */
function RowActions({ row, answer, scope, tools }: { row: BmoReviewRow; answer: BmoCitedAnswer; scope: BmoReviewScope; tools: ReviewTools }) {
  const { state, checklist, comments } = tools;
  const elements = new Set(state.elements.map((e) => e.id));
  const lines = new Set(state.relationships.map((r) => r.id));
  const target = commentTargetOf(
    scope,
    row,
    answer,
    (id) => elements.has(id),
    (id) => lines.has(id),
  );
  const names = useFindingTargets(
    state,
    () => undefined,
    () => undefined,
  );
  const place = `${target.type === "diagram" ? "the diagram " : ""}“${names.targetName(target)}”`;
  const mayTask = !reviewLock({ ref: state.model.ref, readOnlyServer: state.readOnlyServer, can: checklist.can, me: state.me });
  const mayComment = comments.can;

  const [form, setForm] = useState<"task" | "comment" | null>(null);
  /** The text of the open form is no longer what it started with. */
  const [changed, setChanged] = useState(false);
  const [made, setMade] = useState<{ task?: true; comment?: true }>({});
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useAuthor(comments.me);
  const sent = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const next = useRef<string | null>(null);
  useEffect(() => {
    if (!next.current) return;
    root.current?.querySelector<HTMLElement>(`[data-next="${next.current}"]`)?.focus();
    next.current = null;
  });
  const emptyId = useId();
  const open = (what: "task" | "comment") => {
    if (what === "task") setText(taskText(row, answer));
    sent.current = false;
    setForm(what);
  };
  const close = (to: string) => {
    next.current = to;
    setForm(null);
    setChanged(false);
  };
  const confirmLeave = useUnsavedGuard(changed, {
    scope: "dialog",
    message: "What you typed here is not added yet.",
    fix: form === "task" ? "Press “Add the task”." : "Press “Add the comment”.",
    onDiscard: () => form && close(form),
  });
  const cancel = async (to: "task" | "comment") => {
    if (await confirmLeave()) close(to);
  };
  const escape = (to: "task" | "comment") => (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    void cancel(to);
  };
  const addTask = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const item = await run(() =>
      api.checklistAdd({
        text: text.trim(),
        kind: "task",
        source: "bmo",
        ...(scope.type === "element" && scope.id && elements.has(scope.id) ? { target: { type: "element" as const, id: scope.id } } : {}),
      }),
    );
    setBusy(false);
    if (!item) return;
    void checklist.reload();
    setMade((m) => ({ ...m, task: true }));
    close("task-made");
  };

  if (!mayTask && !mayComment) return null;
  return (
    <div ref={root} className="bmo-row-actions">
      {form === "task" ? (
        <div className="bmo-row-form" role="group" aria-label={`Add to the checklist: ${row.text}`} data-own-escape onKeyDown={escape("task")}>
          <label className="field">
            <span>The task</span>
            <textarea
              rows={3}
              autoFocus
              maxLength={FOLLOW_UP_MAX}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setChanged(e.target.value !== taskText(row, answer));
              }}
              data-testid="bmo-review-add-text"
            />
          </label>
          <div className="row wrap">
            <button
              type="button"
              className="small primary"
              aria-disabled={!text.trim() || undefined}
              aria-describedby={text.trim() ? undefined : emptyId}
              aria-busy={busy}
              onClick={() => void addTask()}
              data-testid="bmo-review-add-save"
            >
              Add the task
            </button>
            <button type="button" className="small" onClick={() => void cancel("task")}>
              Cancel
            </button>
            {!text.trim() && (
              <span id={emptyId} className="muted small">
                Write the task first.
              </span>
            )}
          </div>
        </div>
      ) : form === "comment" ? (
        <div
          className="bmo-row-form"
          role="group"
          aria-label={`Add as a comment: ${row.text}`}
          data-own-escape
          onKeyDown={escape("comment")}
          onChange={(e) => e.target instanceof HTMLTextAreaElement && setChanged(e.target.value !== commentText(row, answer))}
        >
          <p className="small">The comment goes on {place}.</p>
          <Composer
            kinds="comment"
            initial={commentText(row, answer)}
            placeholder="The comment"
            submitLabel="Add the comment"
            autoFocus
            askName={comments.me ? undefined : { value: name, onChange: setName }}
            testId="bmo-review-comment-new"
            onSubmit={async (body, kind) => {
              sent.current = await comments.add(kind, target, target.type === "diagram" ? target.id : null, body, comments.me ? "" : name);
              if (sent.current) setMade((m) => ({ ...m, comment: true }));
              return sent.current;
            }}
            onCancel={() => (sent.current ? close("comment-made") : void cancel("comment"))}
          />
        </div>
      ) : null}
      <div className="row wrap">
        {mayTask &&
          (made.task ? (
            <span tabIndex={-1} data-next="task-made" data-testid="bmo-review-added">
              <Icon name="check" size={12} /> Added to the checklist
            </span>
          ) : (
            form === null && (
              <button type="button" className="small" data-next="task" aria-label={`Add to the checklist: ${row.text}`} onClick={() => open("task")} data-testid="bmo-review-add">
                Add to the checklist
              </button>
            )
          ))}
        {mayComment &&
          (made.comment ? (
            <span tabIndex={-1} data-next="comment-made" data-testid="bmo-review-commented">
              <Icon name="check" size={12} /> The comment is on {place}
            </span>
          ) : (
            form === null && (
              <button type="button" className="small" data-next="comment" aria-label={`Add as a comment: ${row.text}`} onClick={() => open("comment")} data-testid="bmo-review-comment">
                Add as a comment
              </button>
            )
          ))}
      </div>
    </div>
  );
}

function ReviewRows({ review, answer, handlers, tools }: { review: BmoReview; answer: BmoCitedAnswer; handlers: ChipHandlers; tools: ReviewTools }) {
  return (
    <>
      <p className="strong" data-testid="bmo-review-counts">
        {countsText(review.rows)}
      </p>
      <ul className="bmo-review-rows" role="list">
        {review.rows.map((row) => (
          <li key={`${row.from.type}:${row.from.id}`} data-testid="bmo-review-row" data-from={`${row.from.type}:${row.from.id}`}>
            <h3>{reviewRowTitle(row)}</h3>
            <BmoRowBody row={row} answer={answer} handlers={handlers} who="BMO says" dp>
              {!tools.kept && canKeep(row) && <RowActions row={row} answer={answer} scope={review.scope} tools={tools} />}
            </BmoRowBody>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The stars of a part and of the system it is in, among the elements of one version. */
function partOf(elements: AppState["elements"], id: string) {
  const element = elements.find((e) => e.id === id);
  return element && { element, system: elements.find((e) => e.id === element.parentId) };
}

/** One characteristic: the stars now, what BMO proposes, its reasons, and "Accept" for what is ticked. */
function RatingRow({
  row,
  ratings,
  answer,
  handlers,
  tools,
  at,
  onAccepted,
}: {
  row: BmoRatingRow;
  ratings: BmoRatings;
  answer: BmoCitedAnswer;
  handlers: ChipHandlers;
  tools: ReviewTools;
  at: AskedAt;
  onAccepted(): void;
}) {
  const { statement, dialog } = useBmoStatements(answer, handlers);
  const { name } = row;
  // While another version is shown, its stars say nothing about the one that was asked about.
  const shown = tools.state.model.ref === at.ref;
  const before = partOf(at.elements, ratings.element);
  const live = shown ? partOf(tools.state.elements, ratings.element) : before;
  const was = before ? starsOf(before.element, before.system, name) : { inherited: false };
  /** What was accepted here, for the stars of a version that is not on screen. */
  const [taken, setTaken] = useState<{ rating?: number; target?: number }>({});
  const now = shown && live ? starsOf(live.element, live.system, name) : { ...was, ...taken, inherited: was.inherited && taken.target === undefined };
  const may = at.canRate && (!shown || !tools.state.readOnly);
  const [take, setTake] = useState({ current: row.current !== null, needed: row.needed !== null });
  const [state, setState] = useState<"open" | "busy" | "saved" | "refused">("open");
  const sending = useRef(false);
  const done = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state === "saved") done.current?.focus();
  }, [state]);
  const patch = ratingPatch(row, take, now);
  const offered = row.ok && may && !!live && state !== "saved";
  const why = !take.current && !take.needed ? "Tick what to accept." : !Object.keys(patch).length ? "The stars are already these." : null;
  const whyId = useId();
  const accept = async () => {
    if (why || !live || sending.current) return;
    sending.current = true;
    setState("busy");
    const ok = await rateOne(tools.mutate, at.ref, live.element.id, { name, ...patch });
    sending.current = false;
    setState(ok ? "saved" : "refused");
    if (!ok) return;
    setTaken(patch);
    onAccepted();
  };
  const star = (which: "current" | "needed", label: "Current" | "Needed") => {
    const key = which === "current" ? "rating" : "target";
    const line = starsLine(label, was[key], now[key], row[which], which === "needed" && now.inherited);
    if (!offered || row[which] === null)
      return <p data-testid={`bmo-rating-${which}`}>{state === "saved" ? `${label}: ${now[key] ?? "not set"}${which === "needed" && now.inherited ? " (from the system)" : ""}` : line}</p>;
    return (
      <p>
        <label className="bmo-rating-tick">
          <input type="checkbox" checked={take[which]} onChange={(e) => setTake((t) => ({ ...t, [which]: e.target.checked }))} data-testid={`bmo-rating-take-${which}`} />
          <span data-testid={`bmo-rating-${which}`}>{line}</span>
          <span className="visually-hidden">, {name}</span>
        </label>
      </p>
    );
  };
  return (
    <li data-testid="bmo-rating-row" data-name={name}>
      {dialog}
      <h3>{name}</h3>
      <div className="bmo-row-body">
        {star("current", "Current")}
        {star("needed", "Needed")}
        {row.problem && (
          <p className="bmo-review-problem" data-testid="bmo-review-problem">
            {row.problem}
          </p>
        )}
        <ul className="bmo-statements">{reasonsOf(row, answer).map(statement)}</ul>
        {offered && (
          <div className="row wrap">
            <button
              type="button"
              className="small"
              aria-disabled={!!why || undefined}
              aria-busy={state === "busy"}
              aria-describedby={why ? whyId : undefined}
              aria-label={`Accept: ${name}`}
              onClick={() => void accept()}
              data-testid="bmo-rating-accept"
            >
              Accept
            </button>
            {why && (
              <span id={whyId} className="muted small">
                {why}
              </span>
            )}
          </div>
        )}
        {state === "refused" && (
          <p className="error-text" role="alert">
            Not saved. The message at the top of the page says why.
          </p>
        )}
        {state === "saved" && (
          <p ref={done} tabIndex={-1} data-testid="bmo-rating-accepted">
            <Icon name="check" size={12} /> Accepted: saved as your rating.
          </p>
        )}
      </div>
    </li>
  );
}

/** The stars BMO proposes for one part, one characteristic at a time: there is no "accept all" and no total. */
function BmoRatingRows({
  ratings,
  answer,
  handlers,
  tools,
  at,
  onAccepted,
}: {
  ratings: BmoRatings;
  answer: BmoCitedAnswer;
  handlers: ChipHandlers;
  tools: ReviewTools;
  at: AskedAt;
  onAccepted(): void;
}) {
  const here = tools.state.model.ref === at.ref;
  return (
    <>
      {!at.canRate && (
        <p className="muted" data-testid="bmo-rating-locked">
          {onlyRead(tools.state, "ratings")}
        </p>
      )}
      <div role="status">
        {!here && (
          <p className="warn-note" data-testid="bmo-rating-elsewhere">
            Another version is on screen. The stars below are those of the {at.model} when you asked, and Accept saves there.
          </p>
        )}
      </div>
      {ratings.rows.length === 0 && <p data-testid="bmo-rating-none">BMO proposes no stars.</p>}
      <ul className="bmo-review-rows" role="list">
        {ratings.rows.map((row) => (
          <RatingRow key={row.name} row={row} ratings={ratings} answer={answer} handlers={handlers} tools={tools} at={at} onAccepted={onAccepted} />
        ))}
      </ul>
    </>
  );
}

/** A text result that is rows: what it is about, the rows, and the parts of the answer that are not a row. */
export function BmoReviewResult({
  result,
  provider,
  handlers,
  tools,
  at,
}: {
  at: AskedAt;
  result: Extract<BmoRunResult, { output: "text" }>;
  provider: string | null;
  handlers: ChipHandlers;
  tools: ReviewTools;
}) {
  const { state } = tools;
  const { review, ratings, answer } = result;
  const here = state.model.ref === at.ref;
  /** A star was accepted here, so this answer is one of the things that changed the model. */
  const [accepted, setAccepted] = useState(false);
  const about = review?.scope.name ?? state.elements.find((e) => e.id === ratings?.element)?.name ?? ratings?.element;
  const ignored = review?.ignored ?? ratings?.ignored ?? [];
  return (
    <div className="bmo-review" data-testid="bmo-review">
      <p data-testid="bmo-review-about">
        About <strong>{about}</strong>, {at.model}
      </p>
      <div role="status">
        {here && at.version !== state.version && (
          <p className="warn-note" data-testid="bmo-review-stale">
            {accepted ? "The model has changed since this answer. The stars you accepted are part of that." : "The model has changed since this answer."}
          </p>
        )}
        {!here && review && (
          <p className="warn-note" data-testid="bmo-review-elsewhere">
            Another version is on screen. This answer is about the {at.model}.
          </p>
        )}
      </div>
      <p className="muted small" data-testid="bmo-review-saved">
        {tools.kept
          ? "Each row of the review shows what BMO says, until you reload the page."
          : review
            ? "Not saved anywhere: copy it or add single rows."
            : "Not saved anywhere: copy it to keep it. Stars change only where you press Accept."}
      </p>
      <BmoAnswer
        answer={answer}
        model={result.model}
        provider={provider}
        {...handlers}
        body={
          review ? (
            <ReviewRows review={review} answer={answer} handlers={handlers} tools={tools} />
          ) : ratings ? (
            <BmoRatingRows ratings={ratings} answer={answer} handlers={handlers} tools={tools} at={at} onAccepted={() => setAccepted(true)} />
          ) : undefined
        }
      />
      {ignored.length > 0 && (
        <div data-testid="bmo-review-ignored">
          <p className="small muted">Left out of the answer:</p>
          <ul className="small muted">
            {ignored.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
