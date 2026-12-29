/**
 * A page of the guided import (COD-17) with a row per question: lines, names, descriptions. What a person changes in the rows is
 * one save; "Approve all of these" takes the untouched ones dp can back. A row that was changed or refused says so itself, and the
 * focus goes to the row, because the button is far away from it.
 */

import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { plural } from "../common/plural";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import type { InterviewFailure } from "../hooks/useInterview";
import { DONT_KNOW, type FieldError, type FilledCard, type InterviewPage, type InterviewSection, type InterviewValue } from "../types";
import { interviewPath } from "./importRoute";
import { FILLED_TEXT, isBmoCard, isCheckCard, NO_HINTS, TAKES_DPS_ROWS, takeHint, takesDpsTexts, type CardHints, type PlacedSuggestion } from "./interviewBmoText";
import type { OpenFile } from "./InterviewFields";
import {
  Alarm,
  Aloud,
  AlsoFiles,
  BmoPill,
  CardFields,
  focusField,
  focusHint,
  Foot,
  goOn,
  Hints,
  ItsFiles,
  KeysLine,
  NO_DRAFTS,
  NoteAndFiles,
  pageAt,
  Position,
  Question,
  ReadAnswer,
  ReadHints,
  Refused,
  Saw,
  SawLine,
  showRefused,
  useHeadFocus,
  useHints,
  useKeys,
  useKeyTarget,
  useTold,
  when,
  type View,
} from "./InterviewParts";
import {
  byWhom,
  cardNames,
  cardsOf,
  changedBy,
  choiceOf,
  DONT_KNOW_LABEL,
  draftOf,
  fieldProblems,
  firstProblem,
  fromBmo,
  hasFields,
  isLeft,
  ofCard,
  ownAnswerText,
  pageBody,
  rowsKeysText,
  rowsText,
  withField,
  type CardDraft,
} from "./interviewText";

const NO_ERRORS: readonly FieldError[] = [];
const NO_WRONG: Readonly<Record<string, Record<string, string>>> = {};

export function RowsPage({ v, page, at, cards, row }: { v: View; page: InterviewPage; at: number; cards: readonly FilledCard[]; row: string | null }) {
  const { iv, section, busy, locked } = v;
  const id = useId();
  const head = useHeadFocus();
  const box = useRef<HTMLElement>(null);
  const saver = useRef<HTMLButtonElement>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, CardDraft>>>(NO_DRAFTS);
  const latest = useRef(drafts);
  latest.current = drafts;
  const [wrong, setWrong] = useState(NO_WRONG);
  const [told, tell] = useTold();
  /** What a button of BMO's did. */
  const [said, say] = useTold();
  /** What was sent last: "Try again" sends the same again. */
  const [tried, setTried] = useState<"mine" | "all">("mine");
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(row ? [row] : []));

  const ids = useMemo(() => cards.map((c) => c.id), [cards]);
  const names = useMemo(() => cardNames(cards), [cards]);
  const mine = useMemo(() => pageBody(cards, drafts, false), [cards, drafts]);
  const all = useMemo(() => pageBody(cards, drafts, true), [cards, drafts]);
  const dirty = !locked && (mine.count > 0 || mine.wrong.length > 0);
  const { clearFailed } = iv;
  useUnsavedGuard(dirty, {
    scope: "page:import",
    message: "These answers are not saved.",
    onDiscard: () => {
      setDrafts(NO_DRAFTS);
      setWrong(NO_WRONG);
      tell(null);
      say(null);
      clearFailed();
    },
  });
  const failed = iv.failed?.at === page.id ? iv.failed : null;

  const rowOf = (card: string) => [...(box.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].find((x) => x.dataset.card === card) ?? null;
  const focusName = (card: string) => {
    const el = rowOf(card);
    el?.scrollIntoView({ block: "center" });
    el?.querySelector<HTMLElement>("[data-row-name]")?.focus();
  };
  /** To what is wrong in a row: the field, else the answer, which says what is wrong with the row as a whole. */
  const focusWrong = (card: string, field: string | null) => {
    const el = rowOf(card);
    el?.scrollIntoView({ block: "center" });
    if (!field || !focusField(el, field)) el?.querySelector<HTMLElement>("[data-row-answer]")?.focus();
  };
  // A card's own address opens the page at its row.
  useEffect(() => {
    if (row) focusName(row);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per address: `focusName` reads the page as it stands
  }, [row]);

  const setDraft = useCallback(
    (card: string, d: CardDraft) => {
      setDrafts((x) => ({ ...x, [card]: d }));
      tell(null);
      say(null);
      setWrong((x) => {
        if (!x[card]) return x;
        const { [card]: _, ...rest } = x;
        return rest;
      });
      // What the server said of this row is over; what it said of the others stands.
      clearFailed(card);
    },
    [clearFailed, tell, say],
  );
  const filledIn = useCallback(() => say(FILLED_TEXT), [say]);
  const toggle = useCallback((card: string) => {
    setOpen((x) => {
      const next = new Set(x);
      if (!next.delete(card)) next.add(card);
      return next;
    });
  }, []);

  const refused = (f: InterviewFailure) => {
    const first = firstProblem(f.errors, ids);
    if (!first) return showRefused(box.current);
    // A note or a file that was refused is under "Details".
    if (!first.field) flushSync(() => setOpen((x) => new Set([...x, first.card])));
    focusWrong(first.card, first.field);
  };
  const send = (which: "mine" | "all") => {
    if (busy || locked) return;
    const b = which === "all" ? all : mine;
    const bad = b.wrong[0];
    if (bad) {
      flushSync(() => {
        v.hush();
        setWrong(Object.fromEntries(b.wrong.map((w) => [w.card, { [w.field ?? ""]: w.message }])));
        tell(`${names.get(bad.card)}: ${bad.message}`);
      });
      return focusWrong(bad.card, bad.field);
    }
    if (b.count === 0) return;
    setTried(which);
    tell(null);
    say(null);
    const sent = drafts;
    v.save({
      body: b.body,
      at: page.id,
      answers: b.count,
      on: box,
      settle: () => {
        // Typed after the press: it stays, and is not saved.
        const later = Object.fromEntries(Object.entries(latest.current).filter(([card, d]) => d !== sent[card]));
        flushSync(() => setDrafts(later));
        return Object.keys(later).length === 0;
      },
      next: (now: InterviewSection) => {
        const p = now.pages.find((x) => x.id === page.id);
        const waits = p && cardsOf(now, p).find(isLeft);
        // What still waits can be far down the page, and the button that was pressed can be gone: the focus goes to the first open row.
        if (waits) focusName(waits.id);
        else goOn(v, now, page.id);
      },
      refused,
    });
  };
  /** Rows nobody touched and that wait for an answer. */
  const rest = cards.filter((c) => isLeft(c) && !(drafts[c.id] && changedBy(c, drafts[c.id]!)));
  const dontKnowTheRest = () => {
    if (busy) return;
    flushSync(() => setDrafts((x) => ({ ...x, ...Object.fromEntries(rest.map((c) => [c.id, { ...draftOf(c), choice: DONT_KNOW }])) })));
    saver.current?.focus();
  };
  const step = (d: -1 | 1) => void v.go(interviewPath(section.id, pageAt(section, at + d)), { replace: true });
  useKeys(v.keys, {
    state: { view: "rows", locked, choices: 0, enter: null },
    act: (a) => (a.do === "save" ? send("mine") : a.do === "previous" || a.do === "next" ? step(a.do === "next" ? 1 : -1) : undefined),
  });
  const focus = useKeyTarget();
  const own = ownAnswerText(all.own);
  const dps = takesDpsTexts(all.body.approve, v.hints);
  const suggested = cards.find((c) => (v.hints.get(c.id)?.list.length ?? 0) > 0);
  /** Once every row is in the model there is nothing to save here. */
  const canAnswer = !locked && cards.some((c) => c.state !== "inModel");
  // Which ones "Approve all of these" takes, where it leaves some out.
  const taken = !locked && own !== null ? (all.body.approve ?? null) : null;

  return (
    <article className="iv-card iv-wide" ref={box} onFocus={focus.onFocus} onBlur={focus.onBlur} data-testid="iv-rows" data-page={page.id}>
      <Position id={`${id}-p`} v={v} page={page} at={at} />
      <h2 className="iv-question" tabIndex={-1} ref={head} aria-describedby={`${id}-p`} data-testid="iv-question">
        {page.title}
      </h2>
      <div className="row wrap">
        <span className="muted small" data-testid="iv-rows-count">
          {rowsText(cards)}
        </span>
        {!locked && all.count > mine.count && (
          <button type="button" onClick={() => send("all")} aria-disabled={busy || undefined} aria-describedby={dps ? `${id}-d` : undefined} data-testid="iv-approve-all">
            Approve all of these ({all.count})
          </button>
        )}
        {!locked && rest.length > 0 && (
          <button type="button" onClick={dontKnowTheRest} aria-disabled={busy || undefined} data-testid="iv-dont-know-rest">
            Set the rest to “{DONT_KNOW_LABEL}” ({rest.length})
          </button>
        )}
        {!locked && rest.length > 0 && cards[0] !== rest[0] && !drafts[cards[0]!.id] && (
          <button type="button" className="link" onClick={() => focusName(rest[0]!.id)} data-testid="iv-first-row">
            Go to the first open one
          </button>
        )}
        {suggested && cards[0] !== suggested && (
          <button type="button" className="link" onClick={() => focusName(suggested.id)} data-testid="iv-first-hint">
            Go to BMO's first suggestion
          </button>
        )}
      </div>
      {!locked && all.count > mine.count && own && <p className="muted small">{own}</p>}
      {!locked && all.count > mine.count && dps && (
        <p className="muted small" id={`${id}-d`} data-testid="iv-takes-dps">
          {TAKES_DPS_ROWS}
        </p>
      )}
      <ul className="iv-table" aria-label={page.title}>
        {cards.map((c) => (
          <Row
            key={c.id}
            card={c}
            name={names.get(c.id)!}
            draft={drafts[c.id] ?? null}
            locked={locked}
            hints={v.hints.get(c.id) ?? NO_HINTS}
            errors={failed?.errors ?? NO_ERRORS}
            wrong={wrong[c.id] ?? null}
            taken={taken !== null && Object.hasOwn(taken, c.id)}
            open={open.has(c.id)}
            onToggle={toggle}
            onDraft={setDraft}
            onFilled={filledIn}
            onOpenFile={v.onOpenFile}
          />
        ))}
      </ul>
      <Aloud told={said} />
      <Alarm told={told} />
      {failed && (
        <Refused
          failed={failed}
          cards={ids}
          rows
          link={(card) => (
            <button type="button" className="link" onClick={() => focusWrong(card, firstProblem(failed.errors, [card])?.field ?? null)}>
              {names.get(card)}
            </button>
          )}
          onRetry={() => send(tried)}
        />
      )}
      <Foot onStep={step}>
        {canAnswer && (
          <button type="button" ref={saver} className="primary" onClick={() => send("mine")} aria-disabled={busy || !dirty || undefined} aria-busy={iv.busy === "save"} data-testid="iv-save">
            {mine.count > 0 ? `Save ${plural(mine.count, "answer")}` : "Save"}
          </button>
        )}
        <KeysLine text={rowsKeysText(canAnswer, focus.at)} full={rowsKeysText(canAnswer)} />
      </Foot>
    </article>
  );
}

/** One card as a row: its name, what dp would write, and the answer. "Details" opens the rest of the card in place. */
const Row = memo(function Row({
  card,
  name,
  draft,
  locked,
  hints,
  errors,
  wrong,
  taken,
  open,
  onToggle,
  onDraft,
  onFilled,
  onOpenFile,
}: {
  card: FilledCard;
  name: string;
  /** What the person changed in this row; null: nothing. */
  draft: CardDraft | null;
  locked: boolean;
  hints: CardHints;
  errors: readonly FieldError[];
  wrong: Record<string, string> | null;
  /** One of those "Approve all of these" takes. */
  taken: boolean;
  open: boolean;
  onToggle(card: string): void;
  onDraft(card: string, d: CardDraft): void;
  /** A button of BMO's filled something in. */
  onFilled(): void;
  onOpenFile: OpenFile;
}) {
  const id = useId();
  const row = useRef<HTMLLIElement>(null);
  const base = useMemo(() => draftOf(card), [card]);
  const problems = useMemo(() => ({ ...fieldProblems(errors, card.id), ...wrong }), [errors, card.id, wrong]);
  const d = draft ?? base;
  const readOnly = locked || card.state === "inModel";
  const changed = !readOnly && draft !== null && changedBy(card, draft);
  const choice = choiceOf(card, d.choice);
  const set = (next: CardDraft) => onDraft(card.id, next);
  // What is typed, ticked or picked is an answer: the first one, until the person picks another.
  const setField = (key: string, x: InterviewValue | undefined, pending?: string) =>
    set({ ...withField(d, key, x, pending), choice: d.choice === null || d.choice === DONT_KNOW ? (card.choices[0]?.key ?? null) : d.choice });
  const place = useHints(card, hints, d.choice);
  /** As what is typed: the row holds an answer now, and the person saves it. */
  const take = (p: PlacedSuggestion) => {
    flushSync(() => {
      set(takeHint(card, d, p, true));
      onFilled();
    });
    if (!focusHint(row.current, p)) row.current?.querySelector<HTMLElement>("[data-row-answer]")?.focus();
  };
  const byBmo = isBmoCard(card);
  // A question of BMO's holds only its answer: no lines, no files, no note.
  const check = isCheckCard(card.id);
  // On BMO's own cards the fields of the first answer are open from the start: what a "yes" would write is in view before it is given.
  const first = byBmo && (d.choice === null || d.choice === card.choices[0]?.key) ? (card.choices[0] ?? null) : null;
  const fields = (of: typeof choice) => (
    <CardFields
      card={card}
      fields={of ? (of.fields ?? []) : card.fields}
      draft={d}
      problems={problems}
      of={name}
      hints={(key) => place.field(key, of?.key ?? null)}
      onTake={take}
      onField={setField}
      onOpenFile={onOpenFile}
    />
  );
  const saw = card.saw[0];
  /** What only BMO found is asked before the fields, with what BMO says of it itself. */
  const asks = byBmo && !check && (
    <div className="iv-td-asks" id={`${id}-q`}>
      {name !== card.question && (
        <p>
          <Question card={card} />
        </p>
      )}
      {card.why && <p className="muted small">{card.why}</p>}
    </div>
  );
  const whole = problems[""] ?? ofCard(errors, card.id).find((e) => !e.pointer.includes("/values/"))?.message;
  return (
    <li ref={row} className={`iv-tr${readOnly ? " read" : changed ? " changed" : ""}`} data-card={card.id} data-state={card.state} data-testid={`iv-tr-${card.id}`}>
      <div className="iv-td-name">
        <strong tabIndex={-1} data-row-name id={`${id}-n`}>
          {name}
        </strong>
        {changed && (
          <span className="pill-badge warn iv-pill" data-testid={`iv-unsaved-${card.id}`}>
            {fromBmo(card, d) ? "from BMO, not saved" : "not saved"}
          </span>
        )}
        <BmoPill card={card} id={`${id}-b`} />
        {taken && <span className="pill-badge iv-pill">backed by the code</span>}
        {saw && !open && !byBmo && (
          <span className="muted small">
            <SawLine saw={saw} onOpenFile={onOpenFile} />
          </span>
        )}
        {card.note && <span className={card.state === "changed" ? "small iv-again" : "muted small"}>{card.note}</span>}
      </div>
      {readOnly ? (
        <div className="iv-td-fields">
          {asks}
          <ReadAnswer card={card} onOpenFile={onOpenFile} />
          <ReadHints card={card} hints={hints} onOpenFile={onOpenFile} />
        </div>
      ) : (
        <>
          <div className="iv-td-fields">
            {asks}
            {fields(first)}
            <Hints list={place.answers} draft={d} of={name} under="answers" onTake={take} onOpenFile={onOpenFile} />
          </div>
          <label className="field iv-td-answer">
            <span>Answer</span>
            <select
              value={d.choice ?? ""}
              onChange={(e) => set({ ...d, choice: e.target.value || null })}
              aria-label={`Answer, ${name}`}
              aria-invalid={whole ? true : undefined}
              aria-describedby={[byBmo && `${id}-b`, asks && `${id}-q`, whole && `${id}-w`].filter(Boolean).join(" ") || undefined}
              data-row-answer
              data-testid={`iv-answer-${card.id}`}
            >
              <option value="">Not answered</option>
              {/* The same "…" as on a question's own page: this answer asks for more. The label of the only answer there is ("Save") is a button's, but a "No" to what BMO found stays a "No". */}
              {card.choices.map((c) => (
                <option key={c.key} value={c.key}>
                  {card.choices.length === 1 && c.key !== "no" ? "As written here" : hasFields(c) && d.choice !== c.key ? `${c.label}…` : c.label}
                </option>
              ))}
              <option value={DONT_KNOW}>{DONT_KNOW_LABEL}</option>
            </select>
            {whole && (
              <span className="field-error small" id={`${id}-w`}>
                {whole}
              </span>
            )}
          </label>
        </>
      )}
      {!check && (
        <button type="button" className="tiny iv-td-more" aria-expanded={open} aria-label={`Details, ${name}`} onClick={() => onToggle(card.id)} data-testid={`iv-details-${card.id}`}>
          Details
        </button>
      )}
      {!readOnly && !first && hasFields(choice) && <div className="iv-fields iv-td-wide">{fields(choice)}</div>}
      {byBmo && !check && (!!card.codePaths?.length || card.saw.length > 0) && (
        <div className="iv-td-wide iv-its" data-testid={`iv-its-${card.id}`}>
          <ItsFiles card={card} />
          <Saw card={card} onOpenFile={onOpenFile} />
        </div>
      )}
      {open && !check && (
        <div className="iv-td-wide iv-more" data-testid={`iv-more-${card.id}`}>
          {!byBmo && name !== card.question && (
            <p>
              <Question card={card} />
            </p>
          )}
          {!byBmo && card.why && <p className="muted small">{card.why}</p>}
          {!byBmo && <Saw card={card} onOpenFile={onOpenFile} />}
          <AlsoFiles hints={hints} />
          {!readOnly && <NoteAndFiles draft={d} onChange={set} onOpenFile={onOpenFile} of={name} />}
          {!readOnly && card.answer && card.state !== "changed" && <p className="muted small">{byWhom("Answered", card.answer.by, when(card.answer.at))}</p>}
        </div>
      )}
    </li>
  );
});
