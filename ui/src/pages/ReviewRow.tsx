/**
 * One row of a design review (REC-05, Wave 31): what to look for, what dp says about it, and the person's answer and note. The two
 * stand side by side and neither changes the other. An answer is saved when it is chosen; a note, a comment and a follow-up when
 * their button is pressed. Where the review cannot be answered, everything is text.
 */

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { isRuleId } from "../../../src/shared/rules";
import { Composer, useAuthor, type CommentsApi } from "../common/comments";
import { timeAgo } from "../common/timeAgo";
import { confirmDialog } from "../common/dialogs";
import { FindingsList } from "../common/Findings";
import type { Listed } from "../common/findingsText";
import { Icon } from "../common/icons";
import { Markdown } from "../common/Markdown";
import { commentPlaces, commentStart, decisionWord, dpText, outsideText, FOLLOW_UP_MAX, followUpStart, rowState, ruleNote, sourceText } from "../common/reviewText";
import { ruleTitle } from "../common/rulesText";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import type { FindingTargets } from "../hooks/useFindingTargets";
import type { ReviewApi } from "../hooks/useReview";
import { partKey, type KeptAnswer } from "../common/bmoReviewText";
import { useBusy } from "../panels/formParts";
import { partName, RowAnswers, UseForm, type RowBmo } from "./ReviewBmo";
import { ANSWER_MAX, canActOn, isDesignReviewVerdict, REVIEW_VERDICTS, verdictLabel, type ChecklistItem, type CommentTarget, type DesignReviewRow, type Finding, type ObjectTarget } from "../types";

const SCOPE = "page:review" as const;
/** Findings shown at once; more are folded. */
const OPEN_FINDINGS = 3;

/** What every row needs of the page. */
export interface RowCtx {
  review: ReviewApi;
  /** What the review is about. */
  scope: ObjectTarget;
  /** That is not in the version shown. */
  scopeMissing: boolean;
  /** The rows can be answered here, by this person. */
  can: boolean;
  /** Somebody deleted the review; it is still here for what was typed in it. */
  gone: boolean;
  /** What dp says is about the version shown, and that is the one the review is about. */
  dpHere: boolean;
  /** BMO's answers about the rows. */
  bmo: RowBmo;
  onOpenDecision(id: string): void;
  comments: CommentsApi;
  /** This person may acknowledge findings here. */
  canAcknowledge: boolean;
  acknowledge(finding: string, reason: string): Promise<boolean>;
  clear(finding: string): Promise<boolean>;
  /** All findings of the version, for the number that is said after an acknowledgement. */
  all: Listed | undefined;
  /** This person may change the rules here. */
  canRules: boolean;
  targets: FindingTargets;
  /** The state of a row's comment, as it is now. */
  threadOf(row: DesignReviewRow): DesignReviewRow["thread"];
  /** Read out politely. */
  say(what: string): void;
  onOpenFile(path: string, lines?: { from: number; to: number }): void;
  onOpenRule(rule: string): void;
  onOpenNote(slug: string): void;
  onOpenThread(id: string): void;
  onOpenTask(id: string): void;
}

export function ReviewRow({ row, level, ctx }: { row: DesignReviewRow; level: 3 | 4; ctx: RowCtx }) {
  const { item } = row;
  const { id } = item;
  const { review, can } = ctx;
  const root = useRef<HTMLLIElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [form, setForm] = useState<"comment" | "follow-up" | null>(null);
  /** The answer of BMO being taken over. */
  const [using, setUsing] = useState<KeptAnswer | null>(null);
  /** What is typed in the row's own note and not saved, and the note saved with BMO's answer meanwhile. */
  const typedNote = useRef<string | null>(null);
  const usedNote = useRef<string | null>(null);
  // A button can go with what it did ("Take the answer back"): the focus goes to what comes next, else it stays with the row. The list
  // of findings sees to its own.
  const next = useRef<string | null>(null);
  const inRow = useRef(false);
  /** The part whose "Use this answer" opened the form that was cancelled: the button is back once the form is gone. */
  const backTo = useRef<string | null>(null);
  useEffect(() => {
    if (!backTo.current) return;
    const button = root.current?.querySelector<HTMLElement>(`[data-part="${CSS.escape(backTo.current)}"]`);
    backTo.current = null;
    (button ?? heading.current)?.focus();
  }, [using]);
  useEffect(() => {
    if (!inRow.current || document.activeElement !== document.body) return;
    const to = next.current ? root.current?.querySelector<HTMLElement>(`[data-testid="${CSS.escape(next.current)}"]`) : null;
    next.current = null;
    (to ?? heading.current)?.focus();
  });
  const first = `review-verdict-${id}-${REVIEW_VERDICTS[0]}`;

  const chosen = review.verdictOf(item);
  const state = rowState({ status: item.status, verdict: chosen ?? undefined });
  const answer = async (verdict: string | null) => {
    ctx.say("");
    if (verdict === null) next.current = first;
    if (await review.answer(id, verdict)) ctx.say(verdict === null ? "The answer is taken back." : `Saved: ${verdictLabel(verdict)}.`);
  };
  const skip = async (on: boolean) => {
    ctx.say("");
    next.current = on ? `review-ask-${id}` : first;
    if (await review.skip(id, on)) ctx.say(on ? "Saved: does not apply." : "The row is open again.");
  };

  const Title = `h${level}` as "h3" | "h4";
  const go = item.target && !item.missing ? ctx.targets.reveal(item.target) : null;
  const thread = ctx.threadOf(row);
  const commented = !!thread && thread.status !== "deleted";
  const canComment = ctx.comments.can && !commented;
  /** One task at a time: the next can be made once the last is done or skipped. */
  const waiting = row.followUps.some((t) => t.status === "open");
  /** The actions stay while one of them is being written, also when the answer changes meanwhile or another person does the same: a typed text goes only when its writer sent it or let it go. */
  const act = can && (form !== null || (canActOn(item.verdict) && (canComment || !waiting)));
  const closeForm = (to: string) => {
    next.current = to;
    setForm(null);
  };
  return (
    <li
      ref={root}
      className="dreview-row"
      data-testid={`review-row-${id}`}
      data-spot={`task:${id}`}
      data-review-row={id}
      data-return={id}
      data-state={state}
      onFocus={(e) => (inRow.current = !e.target.closest(".findings"))}
      // A button that is disabled while it sends loses the focus, and nobody left the row.
      onBlur={(e) => (inRow.current = e.target.matches(":disabled") && !e.target.closest(".findings"))}
    >
      <Title ref={heading} tabIndex={-1} className="dreview-text">
        {item.text}
      </Title>
      <div className="dreview-meta">
        <span className="muted small" data-testid={`review-source-${id}`}>
          {row.decision ? (
            <>
              {decisionWord(row)} “
              <button className="link" onClick={() => ctx.onOpenDecision(row.decision!.id)} data-testid={`review-decision-${id}`}>
                {row.decision.title}
              </button>
              ”
            </>
          ) : (
            sourceText(row, ctx.dpHere)
          )}
        </span>
        {item.target &&
          (item.missing ? (
            <span className="muted small" data-testid={`review-target-${id}`}>
              It is about something that is not in this version.
            </span>
          ) : go ? (
            <button className="chip link-chip" onClick={go} title={item.target.type === "diagram" ? "Open the diagram" : "Show on the diagram"} data-testid={`review-target-${id}`}>
              {ctx.targets.targetName(item.target)}
            </button>
          ) : (
            <span className="muted small" data-testid={`review-target-${id}`}>
              {ctx.targets.targetName(item.target)}
            </span>
          ))}
      </div>
      {(row.look || row.note) && <Look row={row} ctx={ctx} />}
      {ctx.dpHere && <Dp row={row} level={level} ctx={ctx} heading={heading} />}
      {ctx.dpHere && <RowAnswers row={row} bmo={ctx.bmo} usable={can && state !== "skipped" && !using} onUse={setUsing} />}
      {using && (
        <UseForm
          item={item}
          answer={using}
          part={ctx.bmo.whole ? partName(ctx.bmo.state, using.part) : null}
          gone={ctx.gone}
          typed={typedNote.current}
          scope={SCOPE}
          onSave={async (verdict, note) => {
            ctx.say("");
            usedNote.current = note;
            const saved = await review.use(id, verdict, note);
            if (saved) ctx.say(`Saved as your answer: ${verdictLabel(verdict)}.`);
            return saved;
          }}
          onDone={(saved) => {
            if (saved) heading.current?.focus();
            else backTo.current = partKey(using.part);
            setUsing(null);
          }}
        />
      )}

      {/* Hidden, not taken away, while BMO's answer is taken over: two answers would stand under each other, and typed text stays. */}
      <div hidden={!!using}>
        {can ? (
          <div className="dreview-own">
            {state !== "skipped" && (
              <fieldset className="dreview-answer" data-testid={`review-answer-${id}`}>
                <legend>
                  Your answer<span className="visually-hidden">: {item.text}</span>
                </legend>
                <div className="dreview-verdicts">
                  {REVIEW_VERDICTS.map((v) => (
                    <label key={v}>
                      <input type="radio" name={`review-${id}`} checked={chosen === v} onChange={() => void answer(v)} data-testid={`review-verdict-${id}-${v}`} />
                      {verdictLabel(v)}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="dreview-actions">
              <Answered item={item} />
              {chosen !== null && (
                <button className="small" onClick={() => void answer(null)} aria-label={`Take the answer back: ${item.text}`} data-testid={`review-undo-${id}`}>
                  Take the answer back
                </button>
              )}
              {state === "open" && (
                <button className="small" onClick={() => void skip(true)} aria-label={`Does not apply: ${item.text}`} data-testid={`review-skip-${id}`}>
                  Does not apply
                </button>
              )}
              {state === "skipped" && (
                <button className="small" onClick={() => void skip(false)} aria-label={`Ask again: ${item.text}`} data-testid={`review-ask-${id}`}>
                  Ask again
                </button>
              )}
            </div>
            <Note item={item} ctx={ctx} onTyped={(t) => (typedNote.current = t)} usedNote={usedNote} />
          </div>
        ) : (
          <div className="dreview-own">
            <Answered item={item} />
            {state === "open" && (
              <p className="muted" data-testid={`review-unanswered-${id}`}>
                Not answered.
              </p>
            )}
            {item.answer && (
              <div className="dreview-note" data-testid={`review-note-text-${id}`}>
                <span className="muted small">Note{item.answeredBy ? ` by ${item.answeredBy}` : ""}</span>
                <p>{item.answer}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {(thread || row.followUps.length > 0) && (
        <ul className="dreview-made" role="list" aria-label="Made from this row">
          {thread && (
            <li>
              {commented ? (
                <>
                  <button className="link" onClick={() => ctx.onOpenThread(thread.id)} aria-label={`Show the comment made from: ${item.text}`} data-testid={`review-thread-${id}`}>
                    Show the comment
                  </button>{" "}
                  <span className="muted small">{thread.status === "resolved" ? "resolved" : "open"}</span>
                </>
              ) : (
                <span className="muted small" data-testid={`review-thread-${id}`}>
                  The comment made from this row was deleted.
                </span>
              )}
            </li>
          )}
          {row.followUps.map((t) => (
            <li key={t.id} data-testid={`review-follow-up-of-${id}-${t.id}`}>
              <button className="link" onClick={() => ctx.onOpenTask(t.id)} title="Show it on the checklist" data-testid={t.status === "open" ? `review-task-${id}` : undefined}>
                Follow-up: {t.text}
              </button>{" "}
              <span className="muted small">{t.status === "done" ? "done" : t.status === "skipped" ? "skipped" : "open"}</span>
            </li>
          ))}
        </ul>
      )}

      {act && (
        <div className="dreview-act">
          {form === "comment" ? (
            <CommentForm
              row={row}
              taken={commented}
              ctx={ctx}
              onSend={() => (next.current = `review-thread-${id}`)}
              onDone={(made) => closeForm(made ? `review-thread-${id}` : `review-comment-${id}`)}
            />
          ) : form === "follow-up" ? (
            <FollowUpForm
              item={item}
              taken={waiting}
              ctx={ctx}
              onSend={() => (next.current = `review-task-${id}`)}
              onDone={(made) => closeForm(made ? `review-task-${id}` : `review-follow-up-${id}`)}
            />
          ) : (
            <div className="dreview-actions">
              {canComment && (
                <button className="small" onClick={() => setForm("comment")} aria-label={`Turn into a comment: ${item.text}`} data-testid={`review-comment-${id}`}>
                  Turn into a comment
                </button>
              )}
              {!waiting && (
                <button className="small" onClick={() => setForm("follow-up")} aria-label={`Follow up: ${item.text}`} data-testid={`review-follow-up-${id}`}>
                  Follow up
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** What stands on the row now, in words: the answer, who gave it and when. */
function Answered({ item }: { item: ChecklistItem }) {
  if (item.verdict === undefined)
    return item.status === "skipped" ? (
      <span data-testid={`review-answered-${item.id}`}>
        <strong>Does not apply</strong>
      </span>
    ) : null;
  return (
    <span data-testid={`review-answered-${item.id}`}>
      <strong>{verdictLabel(item.verdict)}</strong>
      <span className="muted small">
        {item.verdictBy ? ` by ${item.verdictBy}` : ""}
        {item.verdictAt ? `, ${timeAgo(item.verdictAt)}` : ""}
        {isDesignReviewVerdict(item.verdict) ? "" : " (an answer of a newer version of dp)"}
      </span>
    </span>
  );
}

function Look({ row, ctx }: { row: DesignReviewRow; ctx: RowCtx }) {
  const { note } = row;
  const { id, text } = row.item;
  const open = note && (
    <button className="link small" onClick={() => ctx.onOpenNote(note.slug)} aria-label={`Open the note about: ${text}`} data-testid={`review-open-note-${id}`}>
      Open the note
    </button>
  );
  if (!row.look) return <div>{open}</div>;
  return (
    <details className="dreview-look" data-testid={`review-look-${id}`}>
      <summary>
        What to look for<span className="visually-hidden">: {text}</span>
      </summary>
      <Markdown text={row.look} links />
      {open}
    </details>
  );
}

/** What dp says, with what it rests on. Nothing of it depends on the person's answer. */
function Dp({ row, level, ctx, heading }: { row: DesignReviewRow; level: 3 | 4; ctx: RowCtx; heading: React.RefObject<HTMLHeadingElement | null> }) {
  const { dp } = row;
  const { id, text } = row.item;
  const [open, setOpen] = useState(dp.findings.length <= OPEN_FINDINGS);
  const on = new Set(dp.rules.filter((r) => r.state === "on").map((r) => r.id));
  // Only what a rule of the project found can be acknowledged; the rest ran for this review.
  const lists: { key: string; can: boolean; findings: Finding[] }[] = [
    { key: "on", can: ctx.canAcknowledge, findings: dp.findings.filter((f) => on.has(f.rule)) },
    { key: "review-only", can: false, findings: dp.findings.filter((f) => !on.has(f.rule)) },
  ].filter((l) => l.findings.length);
  const said = dpText(dp);
  const elsewhere = outsideText(dp);
  return (
    <div className="dreview-dp" role="group" aria-label={`What dp found: ${text}`} data-testid={`review-dp-${id}`} data-state={dp.state}>
      <p className="dreview-dp-head">What dp found</p>
      {!lists.length ? (
        <p data-testid={`review-dp-said-${id}`}>{said}</p>
      ) : (
        <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary data-testid={`review-dp-said-${id}`}>{said}</summary>
          {lists.map((l) => (
            <FindingsList
              key={l.key}
              findings={l.findings}
              stale={[]}
              notChecked={[]}
              can={l.can}
              {...ctx.targets}
              onOpenFile={ctx.onOpenFile}
              onAcknowledge={ctx.acknowledge}
              onClear={ctx.clear}
              guardScope={SCOPE}
              fallbackFocus={heading}
              level={level === 3 ? 4 : 5}
              oneRule
              all={ctx.all}
            />
          ))}
          {elsewhere && (
            <p className="muted small" data-testid={`review-dp-outside-${id}`}>
              {elsewhere}
            </p>
          )}
          {dp.more > 0 && (
            <p className="muted small" data-testid={`review-dp-more-${id}`}>
              and {dp.more} more, not listed here.
            </p>
          )}
        </details>
      )}
      {dp.reasons.length > 0 && (
        <div data-testid={`review-dp-reasons-${id}`}>
          <span className="muted small">What dp could not check</span>
          <ul>
            {dp.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>
      )}
      {dp.rules.map((r) => {
        const title = ruleTitle(r.id);
        const found = dp.findings.some((f) => f.rule === r.id);
        const note = ruleNote(title, r.state, found);
        const open = isRuleId(r.id) ? () => ctx.onOpenRule(r.id) : null;
        return (
          <p key={r.id} className="small" data-testid={`review-rule-${id}-${r.id}`}>
            {note ? (
              <>
                {note}{" "}
                {open && (
                  <button className="link small" onClick={open} aria-label={`${ctx.canRules ? "Switch the rule on" : "Show the rule"}: ${title}`} title="Open the Rules page at this rule">
                    {ctx.canRules ? "Switch the rule on" : "Show the rule"}
                  </button>
                )}
              </>
            ) : (
              <>
                <span className="muted">Checked with the rule</span>{" "}
                {open ? (
                  <button className="link small" onClick={open} title={`${r.id}: show it on the Rules page`} aria-label={`${title}, the rule for: ${text}`}>
                    {title}
                  </button>
                ) : (
                  title
                )}
              </>
            )}
          </p>
        );
      })}
    </div>
  );
}

/** The note of a row: a small form, so that a half-typed text is asked about before the page goes on without it. */
function Note({ item, ctx, onTyped, usedNote }: { item: ChecklistItem; ctx: RowCtx; onTyped(text: string | null): void; usedNote: React.RefObject<string | null> }) {
  const { id } = item;
  const stored = item.answer ?? "";
  /** What is being typed, and the note it was started from; null while the field shows the stored note. */
  const [typed, setTyped] = useState<{ text: string; from: string } | null>(null);
  const [busy, guard] = useBusy();
  const field = useRef<HTMLTextAreaElement>(null);
  const dirty = typed !== null && typed.text !== stored;
  /** Another person saved a note since this one was started. */
  const changed = dirty && typed.from !== stored;
  /** The other note is the one saved here with BMO's answer: nobody else wrote it. */
  const own = changed && stored === usedNote.current;
  useEffect(() => {
    onTyped(dirty ? typed.text : null);
  });
  const reset = () => setTyped(null);
  const confirmLeave = useUnsavedGuard(dirty, { scope: SCOPE, message: "The note of a row is not saved.", onDiscard: reset });
  const save = () =>
    guard(async () => {
      if (!dirty) return;
      const sent = typed.text;
      if (changed) {
        const yes = await confirmDialog({
          title: "Replace the other note?",
          message: own
            ? "You saved a note with BMO's answer while this one was not saved. Saving replaces it with this one."
            : `${item.answeredBy ?? "Somebody"} changed this note while you were typing. Saving replaces it with yours.`,
          lists: [{ title: "The other note", items: [stored || "(empty: the note was taken away)"] }],
          confirmLabel: "Replace it",
          danger: true,
          startOnCancel: true,
        });
        if (!yes) return;
      }
      ctx.say("");
      if (!(await ctx.review.note(id, sent.trim()))) return;
      // What was typed on meanwhile stays.
      setTyped((t) => (!t || t.text === sent ? null : { text: t.text, from: sent.trim() }));
      ctx.say(sent.trim() ? "Note saved." : "The note is removed.");
      // The buttons go with what they did.
      if (!document.activeElement?.closest("[data-own-save]")) field.current?.focus();
    });
  const cancel = async () => {
    if (!(await confirmLeave())) return;
    reset();
    field.current?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === "Enter" || e.key.toLowerCase() === "s")) {
      e.preventDefault();
      void save();
    } else if (e.key === "Escape" && dirty) {
      // The field's own: the page stays.
      e.preventDefault();
      e.stopPropagation();
      void cancel();
    }
  };
  return (
    <div className="dreview-note" data-typing={dirty || undefined}>
      <label className="field">
        <span>
          Note<span className="visually-hidden">: {item.text}</span>
        </span>
        {/* It takes Ctrl/Cmd+S itself (common/saveShortcut.ts leaves such a field alone). */}
        <textarea
          ref={field}
          rows={2}
          maxLength={ANSWER_MAX}
          value={typed?.text ?? stored}
          onChange={(e) => setTyped({ text: e.target.value, from: dirty ? typed.from : stored })}
          onKeyDown={onKey}
          data-own-save
          data-testid={`review-note-${id}`}
        />
      </label>
      {changed && (
        <div role="status" data-testid={`review-note-other-${id}`}>
          <span className="muted small">
            {own ? "You saved a note with BMO's answer while this one was not saved. It says now:" : `${item.answeredBy ?? "Somebody"} changed this note while you were typing. It says now:`}
          </span>
          <p>{stored || "(empty)"}</p>
        </div>
      )}
      {dirty && ctx.gone && <Gone id={id} what="note" />}
      {dirty && (
        <div className="dreview-actions">
          <button className="small primary" aria-busy={busy} onClick={() => void save()} title="Ctrl/Cmd+S" aria-label={`Save the note: ${item.text}`} data-testid={`review-note-save-${id}`}>
            Save the note
          </button>
          <button className="small" onClick={() => void cancel()} aria-label={`Cancel the note: ${item.text}`} data-testid={`review-note-cancel-${id}`}>
            Cancel
          </button>
        </div>
      )}
      {!dirty && item.answer && item.answeredBy && (
        <span className="muted small">
          Note by {item.answeredBy}
          {item.answeredAt ? `, ${timeAgo(item.answeredAt)}` : ""}
        </span>
      )}
    </div>
  );
}

/** A small form of a row, that says where its text goes. */
function ActForm({ label, about, testId, children }: { label: string; about: string; testId: string; children: ReactNode }) {
  return (
    <div className="dreview-form" role="group" aria-label={`${label}: ${about}`} data-testid={testId}>
      <p className="strong">{label}</p>
      {children}
    </div>
  );
}

/** What another person did to the row while a form was open: the server takes no second one, and the typed text stays to be copied. */
const Taken = ({ children, testId }: { children: ReactNode; testId: string }) => (
  <p role="status" data-testid={testId}>
    {children}
  </p>
);

/** The same when the whole review was deleted: the page says it too (that is read out), but the text can be far down. */
const Gone = ({ id, what }: { id: string; what: string }) => (
  <p className="warning" data-testid={`review-gone-${id}`}>
    This review was deleted, so the {what} cannot be saved. Copy your text to keep it.
  </p>
);

const sameTarget = (a: CommentTarget, b: CommentTarget): boolean => a.type === b.type && a.id === b.id;

/** `taken`: the row has a comment. `onSend`: before it is sent, for where the focus goes. `onDone`: the form is to close. */
function CommentForm({ row, taken, ctx, onSend, onDone }: { row: DesignReviewRow; taken: boolean; ctx: RowCtx; onSend(): void; onDone(made: boolean): void }) {
  const { id } = row.item;
  const now = commentPlaces(row, ctx.scopeMissing ? null : ctx.scope);
  // The place is kept as it was chosen: the list follows dp's findings, which can change while the comment is written.
  const [place, setPlace] = useState<CommentTarget>(now[0]!);
  const places = now.some((p) => sameTarget(p, place)) ? now : [place, ...now];
  const [name, setName] = useAuthor(ctx.comments.me);
  const made = useRef(false);
  return (
    <ActForm label="Turn into a comment" about={row.item.text} testId={`review-comment-form-${id}`}>
      {ctx.gone && <Gone id={id} what="comment" />}
      {taken && !made.current && <Taken testId={`review-comment-taken-${id}`}>This row was turned into a comment meanwhile, so this one cannot be added. Copy your text to add it there.</Taken>}
      {places.length > 1 ? (
        <label className="field">
          <span>Put the comment on</span>
          <select value={places.findIndex((p) => sameTarget(p, place))} onChange={(e) => setPlace(places[Number(e.target.value)]!)} data-testid={`review-comment-on-${id}`}>
            {places.map((p, i) => (
              <option key={`${p.type}:${p.id}`} value={i}>
                {ctx.targets.targetName(p)}
                {p.type === "diagram" ? " (diagram)" : ""}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p data-testid={`review-comment-on-${id}`}>
          The comment goes on {place.type === "diagram" ? "the diagram " : ""}“{ctx.targets.targetName(place)}”.
        </p>
      )}
      <Composer
        kinds="comment"
        initial={commentStart(row.item)}
        placeholder="The comment"
        submitLabel="Add the comment"
        autoFocus
        guard
        guardScope={SCOPE}
        askName={ctx.comments.me ? undefined : { value: name, onChange: setName }}
        testId={`review-comment-new-${id}`}
        onSubmit={async (text, kind) => {
          ctx.say("");
          onSend();
          made.current = await ctx.review.comment(id, { text, kind, target: place, ...(ctx.comments.me || !name ? {} : { author: name }) });
          if (made.current) ctx.say(`The comment is on “${ctx.targets.targetName(place)}”.`);
          return made.current;
        }}
        onCancel={() => onDone(made.current)}
      />
    </ActForm>
  );
}

/** `taken`: the row has an open follow-up. `onSend` and `onDone` as those of `CommentForm`. */
function FollowUpForm({ item, taken, ctx, onSend, onDone }: { item: ChecklistItem; taken: boolean; ctx: RowCtx; onSend(): void; onDone(made: boolean): void }) {
  const [start] = useState(() => followUpStart(item));
  const [text, setText] = useState(start);
  const [busy, guard] = useBusy();
  const confirmLeave = useUnsavedGuard(text !== start, { scope: SCOPE, message: "The follow-up is not added yet.", onDiscard: () => onDone(false) });
  const cancel = async () => {
    if (await confirmLeave()) onDone(false);
  };
  const add = () =>
    guard(async () => {
      if (!text.trim()) return;
      ctx.say("");
      onSend();
      if (!(await ctx.review.followUp(item.id, text.trim()))) return;
      ctx.say("The follow-up is on the checklist.");
      onDone(true);
    });
  return (
    <ActForm label="Follow up" about={item.text} testId={`review-follow-up-form-${item.id}`}>
      <p>It goes on the checklist as an open task, in the section “Follow-ups from design reviews”.</p>
      {ctx.gone && <Gone id={item.id} what="follow-up" />}
      {taken && !busy && <Taken testId={`review-follow-up-taken-${item.id}`}>This row was followed up meanwhile. Another task can be added when that one is done or skipped.</Taken>}
      <label className="field">
        <span>What is to be done</span>
        <textarea
          rows={2}
          autoFocus
          maxLength={FOLLOW_UP_MAX}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              // An item of the checklist is one line.
              e.preventDefault();
              if (e.metaKey || e.ctrlKey) void add();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              void cancel();
            }
          }}
          data-testid={`review-follow-up-text-${item.id}`}
        />
      </label>
      <div className="dreview-actions">
        <button className="small primary" aria-busy={busy} disabled={!text.trim()} onClick={() => void add()} title="Ctrl/Cmd+Enter" data-testid={`review-follow-up-add-${item.id}`}>
          <Icon name="checklist" size={12} /> Add to the checklist
        </button>
        <button className="small" onClick={() => void cancel()} data-testid={`review-follow-up-cancel-${item.id}`}>
          Cancel
        </button>
      </div>
    </ActForm>
  );
}
