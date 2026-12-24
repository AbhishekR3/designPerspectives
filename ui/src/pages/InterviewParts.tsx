/**
 * What the views of the guided import (COD-17) share: what a view may ask of the page (`View`), the focus and the keys, and the
 * pieces of a question that look the same on a page with one question and on one with a row per question.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { InterviewApi, InterviewFailure } from "../hooks/useInterview";
import {
  DONT_KNOW,
  type AppState,
  type BmoStatus,
  type FilledCard,
  type FilledField,
  type HandoffOffer,
  type ImportCardsResult,
  type ImportDraftResult,
  type InterviewFileRef,
  type InterviewPage,
  type InterviewResponse,
  type InterviewSave,
  type InterviewSaveResult,
  type InterviewSection,
  type InterviewValue,
} from "../types";
import { dialogOpen } from "../panels/formParts";
import type { Problems } from "./ImportBringIn";
import type { InterviewPageProps } from "./ImportInterview";
import { interviewPath } from "./importRoute";
import {
  ALSO_HOW,
  askable,
  bmoPill,
  cardLabel,
  hasRoom,
  heldBy,
  hintButton,
  hintLine,
  hintName,
  hintPlaces,
  hintRead,
  isBmoCard,
  mayAskBmo,
  NO_HINTS,
  NOT_CHECKED,
  PATHS_SHOWN,
  placed,
  POINTS_TITLE,
  PROPOSED,
  proposedBy,
  type CardHints,
  type PlacedSuggestion,
} from "./interviewBmoText";
import { FieldText, FieldView, FileRefs, firstClick, PathLink, type OpenFile } from "./InterviewFields";
import {
  ABOUT_SECTION,
  BMO_SECTION,
  bmoWords,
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

/** The way through the person's own agent or chat app, as far as they went it: by what BMO is asked. */
export interface OwnAsk {
  /** Written in this visit, whether it is for a chat app, and what it asks about in words. */
  prompt: { offer: HandoffOffer; chat: boolean; about: string } | null;
  /** The prompt here made room for one about something else (its words): dp keeps one at a time. */
  gone: string | null;
  reply: string;
  busy: "write" | "cards" | "draft" | null;
  /** Why the last try did not work. */
  problems: Problems | null;
}
/** What came of BMO's last answer: on the page of its part until BMO is asked about that part again. */
export interface AskResult {
  /** What was asked, where the answer came through the person's own agent: the steps for it are over. */
  own: string | null;
  /** What was asked, as the result names it: the part, or the labels. */
  about: string;
  made: ImportCardsResult | null;
  draft: ImportDraftResult | null;
}
/** Both are the page's: a person goes on with the questions while BMO works, and nothing they brought or were told is lost. */
export interface Asks {
  own: ReadonlyMap<string, OwnAsk>;
  /** By part. */
  results: ReadonlyMap<string, AskResult>;
  /** Null: it is over. */
  change(key: string, now: Partial<OwnAsk> | null): void;
  end(section: string, result: AskResult | null): void;
  /** The questions are read again after an answer: the way to the first suggestion waits for them. */
  read: RefObject<Promise<void>>;
}

/** What the page gives its views. */
export interface View {
  iv: InterviewApi;
  state: AppState;
  /** Null until read, and when it cannot be read: then the page does not offer to ask BMO. */
  bmo: BmoStatus | null;
  /** What BMO suggests, by card. */
  hints: ReadonlyMap<string, CardHints>;
  /** The person asked for BMO on a question's page: the button on the part's own page takes the focus. */
  toAsk: RefObject<boolean>;
  asks: Asks;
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

/**
 * What a person waited for is there, and may take the focus: it is on nothing they work with (the page, a heading), or still on
 * `pressed`, the button that asked for it. A person who went on typing, or to another button, stays there.
 */
export function focusFree(pressed: Element | null = null): boolean {
  const at = document.activeElement as HTMLElement | null;
  return !dialogOpen() && (!at || at === pressed || at.tabIndex < 0);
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

/** What the focus is on inside a view, for its line of keys, and the handlers for the view's outer element. */
export function useKeyTarget() {
  const [at, setAt] = useState<KeyTarget>("page");
  return { at, onFocus: (e: { target: EventTarget }) => setAt(targetOf(e.target)), onBlur: () => setAt("page") };
}

/** The line of keys. It keeps the size it has on the question (`full`): "Next" must not move from under the pointer that moves the focus. */
export function KeysLine({ text, full }: { text: string; full: string }) {
  return (
    <span className="muted small iv-keys">
      <span data-testid="iv-keys">{text}</span>
      {text !== full && <span aria-hidden="true">{full}</span>}
    </span>
  );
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
/** Something that is not wrong, said aloud when it is on screen already. Always there: a region that appears with its text may not be read. */
export const Aloud = ({ told }: { told: Told | null }) => (
  <div role="status" className="sr-only" data-testid="iv-aloud">
    {told && <span key={told.times}>{told.text}</span>}
  </div>
);
export const Alarm = ({ told }: { told: Told | null }) =>
  told && (
    <div role="alert" className="sr-only" key={told.times} data-testid="iv-told">
      {told.text}
    </div>
  );

// ---------------------------------------------------------------- the parts of a question

/** Where the question stands and, where BMO was not asked about this part yet, the quiet way to its button. */
export function Position({ id, v, page, at }: { id: string; v: View; page: InterviewPage; at: number }) {
  const { section, toAsk } = v;
  const group = section.groups.find((g) => g.id === page.group)?.title;
  const ask = mayAskBmo(v.bmo, v.state) && askable(section) && !v.data.bmo?.runs[section.id];
  const go = () => {
    toAsk.current = true;
    // The move can be stopped, by text that is not saved: the next look at the part's page is then a plain one.
    void v.go(interviewPath(section.id), { replace: true }).then((went) => !went && (toAsk.current = false));
  };
  return (
    <div className="row wrap iv-where">
      <p className="muted small" id={id} data-testid="iv-position">
        {/* BMO's questions are several on the one page there is: "Question 1 of 3" would be wrong. */}
        {[...(section.id === BMO_SECTION ? [] : [positionText(at, section.counts.total)]), ...(group ? [group] : [])].join(" · ")}
      </p>
      {ask && (
        <button type="button" className="link small" onClick={go} data-testid="iv-ask-link">
          Ask BMO about this level
        </button>
      )}
      <AskLater v={v} />
    </div>
  );
}

/** The first part has no button: who looks for BMO there is told where it comes. */
export const AskLater = ({ v }: { v: View }) =>
  v.section.id === ABOUT_SECTION &&
  mayAskBmo(v.bmo, v.state) && (
    <p className="muted small" data-testid="iv-ask-later">
      You can ask BMO from the next part on. It reads these answers.
    </p>
  );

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
  const byBmo = isBmoCard(card);
  return (
    <details className="import-details iv-saw" open={card.saw.length <= 3} data-testid="iv-saw">
      <summary>{byBmo ? POINTS_TITLE : "What dp saw"}</summary>
      {byBmo && <p className="muted small">{NOT_CHECKED}</p>}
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

// ---------------------------------------------------------------- what BMO says

/** The pill on a card that is BMO's own. */
export function BmoPill({ card, id }: { card: FilledCard; id?: string }) {
  const text = bmoPill(card);
  return (
    text && (
      <span className="pill-badge iv-pill" id={id}>
        {text}
      </span>
    )
  );
}

/** Paths as text: one can be a folder, which nothing here opens. All of them where they are few, else the first ones and the others folded. */
function Paths({ title, paths, testId }: { title: string; paths: readonly string[]; testId: string }) {
  const list = (some: readonly string[]) => (
    <ul className="iv-lines">
      {some.map((p) => (
        <li key={p} className="iv-text">
          {p}
        </li>
      ))}
    </ul>
  );
  const more = paths.slice(PATHS_SHOWN);
  return (
    <div className="small" data-testid={testId}>
      <span>
        {title}
        {more.length > 0 && ` (${paths.length})`}:
      </span>
      {list(paths.slice(0, PATHS_SHOWN))}
      {more.length > 0 && (
        <details className="import-details">
          <summary>{more.length} more</summary>
          {list(more)}
        </details>
      )}
    </div>
  );
}

/** Every file a "yes" on such a card links: an answer takes nothing that is not on the screen. */
export const ItsFiles = ({ card }: { card: FilledCard }) => !!card.codePaths?.length && <Paths title="Its files" paths={card.codePaths} testId="iv-its-files" />;

/** Files BMO counts to the card beyond dp's own: no answer writes them. */
export const AlsoFiles = ({ hints }: { hints: CardHints }) =>
  hints.also.length > 0 && (
    <div className="stack">
      <Paths title="BMO also counts these files to it" paths={hints.also} testId="iv-also" />
      <p className="muted small">{ALSO_HOW}</p>
    </div>
  );

/** What stands beside a suggestion: that BMO is not sure, and the lines it points to. */
function HintBasis({ p, onOpenFile }: { p: PlacedSuggestion; onOpenFile: OpenFile }) {
  const { unsure, cites } = p.s;
  if (!unsure && cites.length === 0) return null;
  return (
    <span className="muted small">
      {unsure && "BMO is not sure about this. "}
      {cites.length > 0 && (
        <>
          {POINTS_TITLE}:{" "}
          {cites.map((c, i) => (
            <span key={i}>
              {i > 0 && ", "}
              <PathLink path={c.path} line={c.line} onOpenFile={onOpenFile} />
            </span>
          ))}
          . {NOT_CHECKED}
        </>
      )}
    </span>
  );
}

/**
 * What BMO suggests at one place of a card, each with the button that fills it in. The line goes while the answer says it already.
 * `under`: what stands above them, their field, the one answer they belong to, or all the answers.
 */
export function Hints({
  list,
  draft,
  of,
  under,
  onTake,
  onOpenFile,
}: {
  list: readonly PlacedSuggestion[];
  draft: CardDraft;
  of: string;
  under: "field" | "answer" | "answers";
  onTake(p: PlacedSuggestion): void;
  onOpenFile: OpenFile;
}) {
  const id = useId();
  return list.map(
    (p, i) =>
      !heldBy(draft, p) && (
        <div key={i} className="iv-offer iv-hint-line small" data-testid={`iv-hint-${p.s.field ?? p.s.choice}`}>
          <span id={`${id}-${i}`}>
            {under === "field" ? hintLine(p) : hintRead(p, under === "answer")} <HintBasis p={p} onOpenFile={onOpenFile} />
            {!hasRoom(draft, p) && <span className="muted"> The list is full.</span>}
          </span>
          {hasRoom(draft, p) && (
            <button type="button" className="tiny" onClick={firstClick(() => onTake(p))} aria-label={hintName(p, of)} aria-describedby={`${id}-${i}`}>
              {hintButton(p)}
            </button>
          )}
        </div>
      ),
  );
}

/** The same where nothing can be changed. */
export function ReadHints({ card, hints, onOpenFile }: { card: FilledCard; hints: CardHints; onOpenFile: OpenFile }) {
  const list = placed(card, hints);
  if (list.length === 0) return null;
  return (
    <ul className="iv-lines small iv-hints-read" aria-label="What BMO suggests" data-testid="iv-hints-read">
      {list.map((p, i) => (
        <li key={i}>
          {hintRead(p)} <HintBasis p={p} onOpenFile={onOpenFile} />
        </li>
      ))}
    </ul>
  );
}

/** The suggestions of a card by where they stand now. */
export function useHints(card: FilledCard, hints: CardHints = NO_HINTS, choice: string | null) {
  const all = useMemo(() => placed(card, hints), [card, hints]);
  return useMemo(() => hintPlaces(all, choice), [all, choice]);
}

/** The focus goes to what a suggestion filled in: the box it ticked, the field, or false where it is an answer. */
export function focusHint(root: Element | null, p: PlacedSuggestion): boolean {
  if (!p.field) return false;
  if (p.option && p.field.kind === "ticks") {
    const box = [...(root?.querySelectorAll<HTMLElement>("[data-option]") ?? [])].find((x) => x.dataset.option === p.option!.id);
    // The options of a group can be folded.
    for (let el = box?.closest("details"); el; el = el.parentElement?.closest("details")) el.open = true;
    box?.focus();
    if (box) return true;
  }
  return focusField(root, p.field.key);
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
  // What only BMO found has its fields on the first answer: a reader sees what it would write, as the others do.
  const values = a ? (a.choice === DONT_KNOW ? [] : fieldsWith(card, a.choice)) : isBmoCard(card) ? fieldsWith(card, card.choices[0]?.key ?? null) : card.fields;
  const label = a ? choiceLabel(card, a.choice) : null;
  const { read } = PROPOSED[proposedBy(card)];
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
          {values.some((f) => proposalText({ fields: [f] })) && ` ${read}`}
        </p>
      )}
      {values.map((f) => (
        <FieldText key={f.key} field={f} value={fieldValue(f, d.values)} byBmo={a?.taken?.[f.key] === "bmo"} />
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
  hints,
  marks = false,
  onTake,
  onField,
  onOpenFile,
}: {
  card: FilledCard;
  fields: readonly FilledField[];
  draft: CardDraft;
  problems: Readonly<Record<string, string>>;
  of?: string;
  /** What BMO suggests for a field. */
  hints(key: string): readonly PlacedSuggestion[];
  /** A field that BMO filled and nobody saved says so here. On a page of rows the row says it. */
  marks?: boolean;
  onTake(p: PlacedSuggestion): void;
  onField(key: string, value: InterviewValue | undefined, pending?: string): void;
  onOpenFile: OpenFile;
}) {
  const stored = card.answer?.values;
  const mark = (f: FilledField): string | null => {
    const words = bmoWords(card, f, draft);
    return words === "filled" ? (marks ? "from BMO, not saved" : null) : words && "from BMO";
  };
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
        fresh={f.kind === "ticks" ? newOptions(f, stored?.[f.key]) : undefined}
        from={proposedBy(card)}
        onOpenFile={onOpenFile}
      />
      {mark(f) && (
        <span className="pill-badge iv-pill" data-testid={`iv-from-bmo-${f.key}`}>
          {mark(f)}
        </span>
      )}
      <Hints list={hints(f.key)} draft={draft} of={of ?? cardLabel(card)} under="field" onTake={onTake} onOpenFile={onOpenFile} />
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
