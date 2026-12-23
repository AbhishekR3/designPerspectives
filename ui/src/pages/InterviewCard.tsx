/** One question of the guided import (COD-17) on a page of its own: the proposal, the answers with their keys, a note and files. */

import { useId, useMemo, useRef, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { Icon } from "../common/icons";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import type { InterviewFailure } from "../hooks/useInterview";
import { DONT_KNOW, type FilledCard, type FilledField, type InterviewPage, type InterviewSection, type InterviewValue } from "../types";
import { interviewPath } from "./importRoute";
import { ChoicePicture } from "./InterviewPicture";
import { GroupPanel } from "./InterviewGroup";
import { asksForLines, bmoLines, bmoLinesText, cardLabel, FILLED_TEXT, isBmoCard, NO_HINTS, takeHint, type PlacedSuggestion } from "./interviewBmoText";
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
  NO_DRAFTS,
  NoteAndFiles,
  pageAt,
  Position,
  Question,
  ReadAnswer,
  ReadHints,
  Refused,
  Saw,
  showRefused,
  targetOf,
  useHeadFocus,
  useHints,
  useKeys,
  useTold,
  when,
  type View,
} from "./InterviewParts";
import {
  answerOf,
  byWhom,
  cardIn,
  choiceLabel,
  choiceOf,
  DONT_KNOW_LABEL,
  draftOf,
  dpWould,
  emptyText,
  enterDoes,
  enterKept,
  fieldProblems,
  fieldsWith,
  firstProblem,
  fromBmo,
  groupDraft,
  hasFields,
  hasUnsaved,
  isLeft,
  keysText,
  missing,
  optionsText,
  withField,
  withoutAnswer,
  type CardDraft,
} from "./interviewText";

const NO_PROBLEMS: Readonly<Record<string, string>> = {};
/** The second click of a double click does nothing: the first one can have moved this button under the pointer. */
const firstClick = (run: () => void) => (e: MouseEvent) => {
  if (e.detail < 2) run();
};

export function CardView({ v, page, at, card }: { v: View; page: InterviewPage; at: number; card: FilledCard }) {
  const { iv, section, busy, locked } = v;
  const id = useId();
  const head = useHeadFocus();
  const box = useRef<HTMLElement>(null);
  const base = useMemo(() => draftOf(card), [card]);
  const [draft, setDraft] = useState(base);
  const latest = useRef(draft);
  latest.current = draft;
  /** An empty field the page found itself, and the sentence for it. */
  const [wrong, setWrong] = useState(NO_PROBLEMS);
  const [told, tell] = useTold();
  /** What a button of BMO's did. */
  const [said, say] = useTold();
  /** The focus is in a text of several lines: other keys work there. */
  const [area, setArea] = useState(false);
  /** What was asked of the server last: "Try again" asks the same again. */
  const [tried, setTried] = useState<"answer" | "remove">("answer");
  // The card was read again (after a save, or because someone else answered it): what is typed here and not saved stays.
  const [seen, setSeen] = useState(card);
  if (seen !== card) {
    const before = draftOf(seen);
    setSeen(card);
    if (!hasUnsaved(seen, draft, before)) setDraft({ ...base, choice: draft.choice === before.choice ? base.choice : draft.choice });
  }

  const readOnly = locked || card.state === "inModel";
  const unsaved = !readOnly && hasUnsaved(card, draft, base);
  const settled = !isLeft(card);
  const enter = enterDoes(card, draft, unsaved, locked);
  const choice = choiceOf(card, draft.choice);
  const failed = iv.failed?.at === card.id ? iv.failed : null;
  const problems = useMemo(() => ({ ...(failed ? fieldProblems(failed.errors, card.id) : {}), ...wrong }), [failed, card.id, wrong]);
  const clear = () => {
    if (failed) iv.clearFailed();
    setWrong(NO_PROBLEMS);
    tell(null);
    say(null);
  };
  useUnsavedGuard(unsaved, {
    scope: "page:import",
    message: "This question has text that is not saved.",
    onDiscard: () => {
      setDraft(base);
      clear();
    },
  });

  // Also while a save runs: what is typed then is kept, and is not saved yet (`settle`).
  const change = (d: CardDraft) => {
    clear();
    setDraft(d);
  };
  // "I don't know" writes nothing, so a value typed after it asks for another answer.
  const setField = (key: string, x: InterviewValue | undefined, pending?: string) => change({ ...withField(draft, key, x, pending), choice: draft.choice === DONT_KNOW ? null : draft.choice });

  const hints = v.hints.get(card.id) ?? NO_HINTS;
  const place = useHints(card, hints, draft.choice);
  /** BMO's value goes into its field and nothing else happens: the person saves it, or does not. */
  const take = (p: PlacedSuggestion) => {
    flushSync(() => {
      change(takeHint(card, draft, p));
      say(FILLED_TEXT);
    });
    if (focusHint(p.choice && !p.own ? (box.current?.querySelector(".iv-choice-fields") ?? null) : box.current, p)) return;
    [...(box.current?.querySelectorAll<HTMLElement>("[data-choice]") ?? [])].find((x) => x.dataset.choice === p.choice?.key)?.focus();
  };

  /** Stored: the page and the guard know it before anything moves. False: more was typed after the press. */
  const settle = (now: InterviewSection, sent: CardDraft): boolean => {
    const c = now.cards.find((x) => x.id === card.id);
    if (!c) return true;
    const stored = draftOf(c);
    if (latest.current !== sent && hasUnsaved(cardIn(now, c), latest.current, stored)) return false;
    flushSync(() => setDraft(stored));
    return true;
  };
  const refused = (f: InterviewFailure) => {
    const field = firstProblem(f.errors, [card.id])?.field;
    if (!field || !focusField(box.current, field)) showRefused(box.current);
  };
  const store = (d: CardDraft, next: (now: InterviewSection) => void) => {
    if (d.choice === null || busy || readOnly) return;
    const empty = missing(card, d);
    if (empty) {
      const text = emptyText(empty.label);
      flushSync(() => {
        v.hush();
        setWrong({ [empty.key]: text });
        tell(text);
      });
      focusField(box.current, empty.key);
      return;
    }
    setWrong(NO_PROBLEMS);
    tell(null);
    say(null);
    setTried("answer");
    v.save({
      body: { answers: { [card.id]: answerOf(card, { ...d, choice: d.choice }) } },
      at: card.id,
      answers: 1,
      on: box,
      settle: (now) => settle(now, d),
      next,
      refused,
    });
  };
  const submit = (d: CardDraft) => store(d, (now) => goOn(v, now, page.id));
  const remove = () => {
    if (busy) return;
    setTried("remove");
    v.save({
      body: { answers: { [card.id]: null } },
      at: card.id,
      answers: 1,
      said: "Your answer is taken away.",
      on: box,
      // What was not saved is no part of the answer, so it stays here, in a question that is open now.
      settle: (now) => {
        const c = now.cards.find((x) => x.id === card.id);
        if (!c) return true;
        const [typing, left, stored] = [latest.current !== draft, withoutAnswer(card, latest.current, base), draftOf(c)];
        const keeps = hasUnsaved(cardIn(now, c), left, stored);
        flushSync(() => setDraft(keeps ? left : stored));
        // Who typed after the press stays in that field.
        return !(keeps && typing);
      },
      next: () => head.current?.focus(),
      refused,
    });
  };
  const choose = (key: string) => {
    if (busy || readOnly) return;
    if (settled && key === card.answer?.choice && !unsaved && !hasFields(choiceOf(card, key))) return step(1);
    const next = { ...draft, choice: key };
    if (hasFields(choiceOf(card, key))) {
      flushSync(() => change(next));
      // Looked for among the answer's own fields: the card may have one with the same key.
      focusField(box.current?.querySelector(".iv-choice-fields") ?? null, choiceOf(card, key)!.fields![0]!.key);
      return;
    }
    change(next);
    submit(next);
  };
  const step = (d: -1 | 1) => {
    // From where the questions stand then: an answer can add one between.
    if (v.hold(() => v.keys.current?.act({ do: d === 1 ? "next" : "previous" }))) return;
    const to = (now: InterviewSection) => {
      const i = now.pages.findIndex((p) => p.id === page.id);
      void v.go(interviewPath(now.id, pageAt(now, (i < 0 ? at : i) + d)), { replace: true });
    };
    // Changed text on an answered question is saved on the way. An open one asks, because it has no answer to save it with, and so
    // does what a button of BMO's filled in: only a save the person asks for puts that in the place of their answer.
    if (unsaved && settled && draft.choice !== null && !busy && !fromBmo(card, draft)) store(draft, to);
    else to(section);
  };
  useKeys(v.keys, {
    state: { view: "card", locked: readOnly, choices: card.choices.length, enter },
    act: (a) => {
      if (a.do === "choose") choose(card.choices[a.index]!.key);
      else if (a.do === "dont-know") choose(DONT_KNOW);
      else if (a.do === "save") submit(draft);
      else step(a.do === "next" ? 1 : -1);
    },
  });

  /** The answer that has to be given again, where the question still offers it. */
  const was = card.state === "changed" && card.answer ? choiceLabel(card, card.answer.choice) : null;
  const canSave = draft.choice !== null && (hasFields(choice) || draft.picked === draft.choice || (settled && (unsaved || draft.choice !== base.choice)));
  const noFields = card.fields.length === 0 && card.choices.every((c) => !hasFields(c));
  const [noteOpen] = useState(noFields || !!base.note || base.files.length > 0);
  const typed = unsaved && draft.choice === null && (Object.keys(draft.values).length > 0 || !!draft.pending);
  const mine = readOnly ? null : groupDraft(card, draft);
  /** Text here that "Approve all of these" does not take: it stays, and so does the person. */
  const kept = unsaved && !mine;
  const fields = (list: readonly FilledField[], of: string | null) => (
    <CardFields card={card} fields={list} draft={draft} problems={problems} hints={(key) => place.field(key, of)} marks onTake={take} onField={setField} onOpenFile={v.onOpenFile} />
  );
  const keys = (inArea: boolean) => keysText(enter, readOnly ? 0 : card.choices.length, !readOnly && fieldsWith(card, draft.choice).some(enterKept), inArea);
  const saveButton = canSave && (
    <button type="button" className="primary" onClick={firstClick(() => submit(draft))} aria-disabled={busy || undefined} aria-busy={iv.busy === "save"} data-testid="iv-save">
      Save and go on
    </button>
  );

  return (
    <article className="iv-card" ref={box} onFocus={(e) => setArea(targetOf(e.target) === "area")} onBlur={() => setArea(false)} data-testid="iv-card" data-card={card.id} data-state={card.state}>
      <Position id={`${id}-p`} v={v} page={page} at={at} />
      <h2 className="iv-question" tabIndex={-1} ref={head} aria-describedby={`${id}-p`} data-testid="iv-question">
        <Question card={card} />
      </h2>
      <BmoPill card={card} />
      {card.why && <p className="muted">{card.why}</p>}
      {card.note && (
        <p className={card.state === "changed" ? "warn-note" : "small"} data-testid="iv-card-note">
          {card.note}
          {was && ` Your answer was “${was}”.`}
        </p>
      )}
      {asksForLines(card.id) && <BmoLines v={v} />}
      <Saw card={card} onOpenFile={v.onOpenFile} />
      <ItsFiles card={card} />
      <AlsoFiles hints={hints} />
      <Aloud told={said} />
      {readOnly ? (
        <>
          <ReadAnswer card={card} onOpenFile={v.onOpenFile} />
          <ReadHints card={card} hints={hints} onOpenFile={v.onOpenFile} />
        </>
      ) : (
        <>
          {card.fields.length > 0 && (
            <div className="iv-fields">
              {dpWould(card, draft) && <p className="muted small">{isBmoCard(card) ? "BMO" : "dp"} would write this. Change what is wrong.</p>}
              {fields(card.fields, null)}
            </div>
          )}
          <div className="iv-choices" role="group" aria-label="Answers">
            {card.choices.map((c, i) => (
              <div key={c.key} className="iv-choice-slot">
                <button
                  type="button"
                  className={`iv-choice${draft.choice === c.key ? " on" : ""}`}
                  aria-pressed={draft.choice === c.key}
                  aria-disabled={busy || undefined}
                  onClick={firstClick(() => choose(c.key))}
                  data-choice={c.key}
                  data-testid={`iv-choice-${c.key}`}
                >
                  <kbd aria-hidden="true">{i + 1}</kbd>
                  <ChoicePicture card={card.id} choice={c.key} />
                  <ChoiceText choice={c} open={draft.choice === c.key} />
                  {draft.choice === c.key && <Icon name="check" size={14} />}
                </button>
                <Hints list={place.answer(c.key)} draft={draft} of={cardLabel(card)} under="answer" onTake={take} onOpenFile={v.onOpenFile} />
                {draft.choice === c.key && hasFields(c) && (
                  <div className="iv-fields iv-choice-fields" data-testid="iv-choice-fields">
                    {fields(c.fields!, c.key)}
                    <div className="row">{saveButton}</div>
                  </div>
                )}
              </div>
            ))}
            <div className="iv-choice-slot">
              <button
                type="button"
                className={`iv-choice iv-unknown${draft.choice === DONT_KNOW ? " on" : ""}`}
                aria-pressed={draft.choice === DONT_KNOW}
                aria-disabled={busy || undefined}
                onClick={firstClick(() => choose(DONT_KNOW))}
                data-testid="iv-choice-dont-know"
              >
                <kbd aria-hidden="true">0</kbd>
                <span>{DONT_KNOW_LABEL}</span>
                {draft.choice === DONT_KNOW && <Icon name="check" size={14} />}
              </button>
            </div>
          </div>
          <div role="status" className="iv-typed">
            {typed && <p className="small">Pick an answer to save what {fromBmo(card, draft) ? "is filled in here" : "you typed"}.</p>}
          </div>
          <Alarm told={told} />
          <details className="import-details" open={noteOpen} data-testid="iv-note-fold">
            <summary>{base.note || base.files.length > 0 ? "Your note and files" : "Add a note or a file"}</summary>
            <NoteAndFiles draft={draft} onChange={change} onOpenFile={v.onOpenFile} />
          </details>
          {failed && <Refused failed={failed} cards={[card.id]} onRetry={tried === "remove" ? remove : draft.choice === null ? undefined : () => submit(draft)} />}
          {!hasFields(choice) && saveButton && <div className="row">{saveButton}</div>}
          {card.answer && card.state !== "changed" && (
            <p className="muted small row wrap" data-testid="iv-answered">
              <span>{byWhom("Answered", card.answer.by, when(card.answer.at))}</span>
              <button type="button" className="tiny" onClick={remove} aria-disabled={busy || undefined} data-testid="iv-remove">
                Take my answer away
              </button>
            </p>
          )}
        </>
      )}
      <Foot onStep={step}>
        {/* The line keeps its size while the focus is in a text: "Next" must not move from under the pointer that takes the focus out of it. */}
        <span className="muted small iv-keys">
          <span data-testid="iv-keys">{keys(area)}</span>
          {area && <span aria-hidden="true">{keys(false)}</span>}
        </span>
      </Foot>
      <GroupPanel
        v={v}
        group={page.group}
        page={page.id}
        drafts={mine ? { [card.id]: mine } : NO_DRAFTS}
        settle={(now) => kept || settle(now, draft)}
        next={(now) => (kept ? head.current?.focus() : goOn(v, now, page.id))}
      />
    </article>
  );
}

/** Under dp's question about lines it did not see: BMO may have found some, on a page of their own. dp's question stays as it is. */
function BmoLines({ v }: { v: View }) {
  const { section } = v;
  const found = bmoLines(section);
  return (
    found && (
      <p className="muted small" data-testid="iv-bmo-lines">
        {bmoLinesText(found.count)}{" "}
        <button type="button" className="link" onClick={() => void v.go(interviewPath(section.id, found.page.id), { replace: true })}>
          “{found.page.title}”
        </button>
        .
      </p>
    )
  );
}

/** An answer in words. One that asks for more says so ("…") until it is picked, and names what there is to tick. */
function ChoiceText({ choice, open }: { choice: FilledCard["choices"][number]; open: boolean }) {
  const hint = choice.hint ?? (open ? null : optionsText(choice));
  return (
    <span>
      {choice.label}
      {!open && hasFields(choice) && "…"}
      {hint && <span className="muted small iv-hint">{hint}</span>}
    </span>
  );
}
