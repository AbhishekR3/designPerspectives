/**
 * What the views of the guided import (COD-17) share: what a view may ask of the page (`View`), the focus and the keys, and the
 * pieces of a question that look the same on a page with one question and on one with a row per question.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { InterviewApi, InterviewFailure } from "../hooks/useInterview";
import {
  DONT_KNOW,
  type FilledCard,
  type FilledField,
  type InterviewFileRef,
  type InterviewPage,
  type InterviewResponse,
  type InterviewSave,
  type InterviewSaveResult,
  type InterviewSection,
  type InterviewValue,
} from "../types";
import type { InterviewPageProps } from "./ImportInterview";
import { interviewPath } from "./importRoute";
import { FieldText, FieldView, FileRefs, PathLink, type OpenFile } from "./InterviewFields";
import {
  byWhom,
  choiceLabel,
  draftOf,
  fieldProblems,
  fieldsWith,
  fieldValue,
  newOptions,
  nextOpen,
  NOTE_MAX,
  positionText,
  problemsByCard,
  proposalText,
  type CardDraft,
  type KeyAction,
  type KeyState,
  type KeyTarget,
} from "./interviewText";

/** What the view on screen does with a key. */
export interface KeyMap {
  state: Omit<KeyState, "busy" | "dialog">;
  act(action: KeyAction): void;
}

/** One save: what is sent, and what the view that sends it does with the answer (`runSave`). */
export interface ViewSave {
  body: InterviewSave;
  /** The card, the page or the part the refusal stands at. */
  at: string;
  /** How many answers it holds, for "4 answers saved." */
  answers: number;
  /** What the page says instead. */
  said?: string;
  /** Part of the view that saves: nothing below is called once it is not on screen any more. */
  on: RefObject<Element | null>;
  /** The view takes in what is stored. False: it holds more that is not saved, so it stays where it is. */
  settle?(now: InterviewSection, result: InterviewSaveResult): boolean;
  /** What comes next, unless the person asked for another place meanwhile. */
  next?(now: InterviewSection): void;
  refused?(failed: InterviewFailure): void;
}

/** What the page gives its views. */
export interface View {
  iv: InterviewApi;
  data: InterviewResponse;
  section: InterviewSection;
  /** Nothing can be answered here: the role, the server, or the part itself. */
  locked: boolean;
  busy: boolean;
  go: InterviewPageProps["go"];
  /** While a save runs, `again` is called once it is stored, and this is true. Without one: false, and the caller does it now. */
  hold(again: () => void): boolean;
  save(s: ViewSave): void;
  /** What was said about the last save is over. */
  hush(): void;
  keys: RefObject<KeyMap | null>;
  onOpenFile: OpenFile;
  onOpenDraft(id: string): void;
}

export const when = (iso: string): string => new Date(iso).toLocaleString();
export const NO_DRAFTS: Readonly<Record<string, CardDraft>> = {};

/** Previous and Next. Before the first question and after the last one comes the part's own page. */
export const pageAt = (section: InterviewSection, at: number): string | null => section.pages[at]?.id ?? null;

/** After an answer: the next question with something open, else the part's own page. */
export const goOn = (v: View, now: InterviewSection, page: string) => void v.go(interviewPath(now.id, nextOpen(now, page)), { replace: true, app: true });

// ---------------------------------------------------------------- the focus and the keys

/** What has the focus, as far as a key cares. */
export function targetOf(t: EventTarget | null): KeyTarget {
  if (!(t instanceof Element)) return "page";
  if (t.closest("textarea, [contenteditable], .cm-editor")) return "area";
  if (t.closest("select")) return "select";
  const input = t.closest("input");
  if (input) return input.type === "radio" ? "radio" : input.type === "checkbox" ? "tick" : "input";
  if (t.closest(".iv-question")) return "question";
  if (t.closest(".iv-choice")) return "answer";
  return t.closest("button, a, summary, [role='button']") ? "button" : "page";
}

const FOCUSABLE = "input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)";
/** Put the focus on a field of `root`: the control that is wrong, else its first one. False when the field is not on screen. */
export function focusField(root: Element | null, key: string): boolean {
  const slot = [...(root?.querySelectorAll<HTMLElement>("[data-field]") ?? [])].find((x) => x.dataset.field === key);
  const el = slot?.querySelector<HTMLElement>(':is(input, select, textarea)[aria-invalid="true"]') ?? slot?.querySelector<HTMLElement>(FOCUSABLE);
  el?.focus();
  return !!el;
}

/**
 * A button that takes itself away ("Take it", "Remove"), or that has nothing to do after the press ("Add"), would leave the focus
 * nowhere: the keys stop and Tab starts at the top of the page. It goes to the nearest place that is still there. A press on an
 * empty part of the page gives it back to the question, where the keys work.
 */
export function keepFocus(root: HTMLElement, pressed: EventTarget) {
  const button = pressed instanceof Element ? pressed.closest("button") : null;
  const around: Element[] = [];
  for (let el = button?.parentElement ?? null; el && el !== root && root.contains(el); el = el.parentElement) around.push(el);
  // After the change is on screen. Whoever moved the focus already knows better.
  window.setTimeout(() => {
    const at = document.activeElement;
    if (at === root) {
      // Text that was just marked stays marked.
      if (window.getSelection()?.isCollapsed !== false) root.querySelector<HTMLElement>(".iv-question")?.focus({ preventScroll: true });
      return;
    }
    if (!button || around.length === 0 || (at !== document.body && at !== button)) return;
    if (button.isConnected && !button.disabled) return;
    around
      .find((el) => el.isConnected && el.querySelector(FOCUSABLE))
      ?.querySelector<HTMLElement>(FOCUSABLE)
      ?.focus();
  }, 0);
}

/** The focus goes to a view's heading when it opens: a screen reader reads the question, and Enter meets no old button. */
export function useHeadFocus(): RefObject<HTMLHeadingElement | null> {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    head.current?.closest(".iv-main")?.scrollTo?.({ top: 0 });
    head.current?.focus();
  }, []);
  return head;
}

export function useKeys(keys: RefObject<KeyMap | null>, map: KeyMap) {
  // Every render: the keys act on what is on screen now. Cleaned up in the layout phase too: a later clean-up would come after the
  // next question has put its own keys here, and leave it with none.
  useLayoutEffect(() => {
    keys.current = map;
    return () => {
      if (keys.current === map) keys.current = null;
    };
  });
}

/** The page's own check, said aloud: the sentence stands at the field already, and the focus may be there too. */
export interface Told {
  text: string;
  /** Counts the presses: the same sentence is said again. */
  times: number;
}
/** Null: nothing is wrong any more. */
export function useTold(): [Told | null, (text: string | null) => void] {
  const [told, setTold] = useState<Told | null>(null);
  // Not counted from the last one: a press clears it and says it again in one go.
  const times = useRef(0);
  const tell = useCallback((text: string | null) => setTold(text === null ? null : { text, times: ++times.current }), []);
  return [told, tell];
}
export const Alarm = ({ told }: { told: Told | null }) =>
  told && (
    <div role="alert" className="sr-only" key={told.times} data-testid="iv-told">
      {told.text}
    </div>
  );

// ---------------------------------------------------------------- the parts of a question

export function Position({ id, section, page, at }: { id: string; section: InterviewSection; page: InterviewPage; at: number }) {
  const group = section.groups.find((g) => g.id === page.group)?.title;
  return (
    <p className="muted small" id={id} data-testid="iv-position">
      {positionText(at, section.counts.total)}
      {group && ` · ${group}`}
    </p>
  );
}

/** The question with the name it is about in bold. Plain text: a name in a repository is never read as markup. */
export function Question({ card }: { card: Pick<FilledCard, "question" | "name"> }) {
  const i = card.name ? card.question.indexOf(card.name) : -1;
  if (i < 0) return card.question;
  return (
    <>
      {card.question.slice(0, i)}
      <strong>{card.name}</strong>
      {card.question.slice(i + card.name!.length)}
    </>
  );
}

/** One line of what dp saw. A line that ends with its own path names a folder, and only a file can be opened. */
export function SawLine({ saw, onOpenFile }: { saw: FilledCard["saw"][number]; onOpenFile: OpenFile }) {
  if (!saw.path || (saw.line === undefined && saw.text.endsWith(saw.path))) return saw.text;
  return (
    <>
      {saw.text} <PathLink path={saw.path} line={saw.line} onOpenFile={onOpenFile} />
    </>
  );
}

export function Saw({ card, onOpenFile }: { card: FilledCard; onOpenFile: OpenFile }) {
  if (card.saw.length === 0) return null;
  return (
    <details className="import-details iv-saw" open={card.saw.length <= 3} data-testid="iv-saw">
      <summary>What dp saw</summary>
      <ul>
        {card.saw.map((s, i) => (
          <li key={i}>
            <SawLine saw={s} onOpenFile={onOpenFile} />
          </li>
        ))}
      </ul>
    </details>
  );
}

/** How many problems a refusal lists: the others are at their rows. */
const REFUSED_MAX = 5;

/** The server's refusal, beside what was refused. A problem with a field stands at the field, so it is not said twice. */
export function Refused({
  failed,
  cards = [],
  rows = false,
  what = "Not saved",
  onRetry,
  link,
}: {
  failed: InterviewFailure;
  /** The cards whose fields are on screen. */
  cards?: readonly string[];
  /** They are rows of one page: each sentence comes with its row (`link`), since the row can be far away. */
  rows?: boolean;
  what?: string;
  onRetry?(): void;
  link?(card: string): ReactNode;
}) {
  const by = rows ? problemsByCard(failed.errors, cards) : null;
  const atFields = new Set(cards.flatMap((c) => Object.values(fieldProblems(failed.errors, c))));
  const rest = failed.errors.filter((e) => !atFields.has(e.message) && e.message !== failed.message);
  return (
    <div className="warn-note stack" role="alert" data-refused data-testid="iv-refused">
      <span>{by && by.cards.length > 0 ? `${what}.` : `${what}: ${failed.message}`}</span>
      {by && by.cards.length > 0 && (
        <ul>
          {by.cards.slice(0, REFUSED_MAX).map((e, i) => (
            <li key={i}>
              {link?.(e.card)}: {e.message}
            </li>
          ))}
          {by.cards.length > REFUSED_MAX && <li>And {by.cards.length - REFUSED_MAX} more, each at its row.</li>}
          {by.rest.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      {!by && rest.length > 0 && (
        <ul>
          {rest.map((e, i) => (
            <li key={i}>
              {e.message} {e.card && link?.(e.card)}
            </li>
          ))}
        </ul>
      )}
      {onRetry && (
        <button type="button" className="tiny" onClick={onRetry} data-testid="iv-retry">
          Try again
        </button>
      )}
    </div>
  );
}
/** A refusal that names no field stands at the end of the page, which can be far below the button: into view with it. */
export const showRefused = (root: Element | null) => root?.querySelector("[data-refused]")?.scrollIntoView({ block: "nearest" });

/** An answer as text: where nothing can be changed. */
export function ReadAnswer({ card, onOpenFile }: { card: FilledCard; onOpenFile: OpenFile }) {
  const a = card.answer;
  const d = draftOf({ answer: a, state: "answered" });
  const values = a ? (a.choice === DONT_KNOW ? [] : fieldsWith(card, a.choice)) : card.fields;
  const label = a ? choiceLabel(card, a.choice) : null;
  return (
    <div className="iv-read" data-testid="iv-read">
      {label && (
        <p>
          <span className="muted small">Answer: </span>
          {label}
        </p>
      )}
      {!a && card.state !== "inModel" && (
        <p className="muted">
          Not answered yet.
          {values.some((f) => proposalText({ fields: [f] })) && " dp would write this:"}
        </p>
      )}
      {values.map((f) => (
        <FieldText key={f.key} field={f} value={fieldValue(f, d.values)} />
      ))}
      {a?.note && (
        <p className="iv-text">
          <span className="muted small">Note: </span>
          {a.note}
        </p>
      )}
      {!!a?.files?.length && <FileRefs files={a.files} onChange={null} onOpenFile={onOpenFile} />}
      {a && <p className="muted small">{byWhom("Answered", a.by, when(a.at))}</p>}
    </div>
  );
}

export function CardFields({
  card,
  fields,
  draft,
  problems,
  of,
  onField,
  onOpenFile,
}: {
  card: FilledCard;
  fields: readonly FilledField[];
  draft: CardDraft;
  problems: Readonly<Record<string, string>>;
  of?: string;
  onField(key: string, value: InterviewValue | undefined, pending?: string): void;
  onOpenFile: OpenFile;
}) {
  return fields.map((f) => (
    <div key={f.key} data-field={f.key} data-kind={f.kind} className="iv-field-slot">
      <FieldView
        field={f}
        value={fieldValue(f, draft.values)}
        onChange={(x, pending) => onField(f.key, x, pending)}
        pending={draft.pending?.[f.key] ?? ""}
        card={card.id}
        of={of}
        problems={problems}
        fresh={f.kind === "ticks" ? newOptions(f, card.answer?.values?.[f.key]) : undefined}
        onOpenFile={onOpenFile}
      />
    </div>
  ));
}

export function NoteAndFiles({ draft, onChange, onOpenFile, of }: { draft: CardDraft; onChange(d: CardDraft): void; onOpenFile: OpenFile; of?: string }) {
  const id = useId();
  const empty = !draft.note.trim() && draft.files.length === 0;
  return (
    <div className="iv-field">
      <label className="field" htmlFor={id}>
        <span>
          Note <span className="muted small">(optional)</span>
        </span>
        <textarea
          id={id}
          rows={3}
          value={draft.note}
          maxLength={NOTE_MAX}
          onChange={(e) => onChange({ ...draft, note: e.target.value })}
          aria-label={of ? `Note, ${of}` : undefined}
          aria-describedby={`${id}-h`}
          data-testid="iv-note"
        />
      </label>
      <span className="muted small" id={`${id}-h`}>
        Stays with this item and counts as something you said.{!empty && draft.choice === null && " Pick an answer to save this note."}
      </span>
      <FileRefs files={draft.files} onChange={(files: InterviewFileRef[]) => onChange({ ...draft, files })} onOpenFile={onOpenFile} />
    </div>
  );
}

export function Foot({ onStep, children }: { onStep(d: -1 | 1): void; children?: ReactNode }) {
  return (
    <div className="iv-foot">
      <button type="button" onClick={() => onStep(-1)} data-testid="iv-previous">
        Previous
      </button>
      <button type="button" onClick={() => onStep(1)} data-testid="iv-next">
        Next
      </button>
      {children}
    </div>
  );
}
