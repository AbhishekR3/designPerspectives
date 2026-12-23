/**
 * The guided import (COD-17): dp shows what the scan found and asks about the rest, one question at a time, and an approved
 * answer becomes part of a draft. Every question is drawn from its data alone (`InterviewCard`), so this file knows no kind of
 * question. The questions, their order and every count are the server's: nothing moves before an answer is stored.
 *
 * Keys work while the focus is inside the page (`interviewKey`). Each move puts the focus on the new question, so a keyboard
 * alone is enough: read, Enter, read, Enter.
 */

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Icon } from "../common/icons";
import { plural } from "../common/plural";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import type { ChecklistApi } from "../hooks/useChecklist";
import { useInterview, type InterviewApi, type InterviewFailure } from "../hooks/useInterview";
import { dialogOpen } from "../panels/formParts";
import {
  DONT_KNOW,
  type AppState,
  type FieldError,
  type FilledCard,
  type FilledField,
  type InterviewBuildResult,
  type InterviewFileRef,
  type InterviewPage,
  type InterviewResponse,
  type InterviewSave,
  type InterviewSaveResult,
  type InterviewSection,
  type InterviewValue,
} from "../types";
import { ResultNotice } from "./ImportBringIn";
import { interviewPath, type ImportRoute } from "./importRoute";
import { FieldText, FieldView, FileRefs, PathLink, type OpenFile } from "./InterviewFields";
import {
  buildText,
  byWhom,
  canBuild,
  canGrow,
  cardNames,
  cardsOf,
  cardsText,
  choiceLabel,
  choiceOf,
  CONTEXT_MAX,
  DONT_KNOW_LABEL,
  doneOf,
  draftOf,
  emptyText,
  endText,
  enterDoes,
  fieldProblems,
  fieldsWith,
  fieldValue,
  goOnText,
  groupText,
  growText,
  hasFields,
  hasUnsaved,
  interviewKey,
  isLeft,
  keysText,
  missing,
  newOptions,
  nextOpen,
  nextSection,
  NOTE_MAX,
  ofCard,
  optionsText,
  ownAnswerText,
  pageBody,
  pageState,
  pageWords,
  placeIn,
  positionText,
  proposalText,
  rowsText,
  savedText,
  sectionWords,
  standingText,
  startOf,
  answerOf,
  wouldText,
  type CardDraft,
  type KeyAction,
  type KeyState,
  type KeyTarget,
} from "./interviewText";

export interface InterviewPageProps {
  state: AppState;
  route: Extract<ImportRoute, { view: "interview" }>;
  /** Show another address of the Import page. `app`: dp moves by itself, so it never asks about unsaved text. False: the move did not happen. */
  go(page: string, o?: { replace?: boolean; app?: boolean }): Promise<boolean>;
  refresh(): Promise<unknown>;
  onOpenDraft(draftId: string): void;
  checklist: ChecklistApi;
  onOpenChecklist(): void;
  onOpenFile: OpenFile;
}

/** What the view on screen does with a key. */
interface KeyMap {
  state: Omit<KeyState, "busy" | "dialog">;
  act(action: KeyAction): void;
}
const NO_KEYS: KeyMap["state"] = { view: "section", locked: true, choices: 0, enter: null };

/** What the views share. */
interface View {
  iv: InterviewApi;
  data: InterviewResponse;
  section: InterviewSection;
  /** Nothing can be answered here: the role, the server, or the part itself. */
  locked: boolean;
  busy: boolean;
  go: InterviewPageProps["go"];
  /** Save, and say what came of it. Null: refused (`iv.failed` says why). */
  save(body: InterviewSave, at: string, answers: number, said?: string): Promise<{ result: InterviewSaveResult; now: InterviewSection } | null>;
  /** What was said about the last save is over. */
  hush(): void;
  keys: RefObject<KeyMap | null>;
  onOpenFile: OpenFile;
  onOpenDraft(id: string): void;
}

const when = (iso: string): string => new Date(iso).toLocaleString();

/** What has the focus, as far as a key cares. Enter on a checkbox does nothing by itself, so a tick is part of the page. */
function targetOf(t: EventTarget | null): KeyTarget {
  if (!(t instanceof Element)) return "page";
  if (t.closest("textarea, [contenteditable], .cm-editor")) return "area";
  if (t.closest("select")) return "select";
  const input = t.closest("input");
  if (input) return input.type === "radio" ? "radio" : input.type === "checkbox" ? "page" : "input";
  return t.closest("button, a, summary, [role='button']") ? "button" : "page";
}

const FOCUSABLE = "input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)";
/** Put the focus on a field of `root`: its first control. False when it is not on screen. */
function focusField(root: Element | null, key: string): boolean {
  const el = [...(root?.querySelectorAll<HTMLElement>("[data-field]") ?? [])].find((x) => x.dataset.field === key)?.querySelector<HTMLElement>(FOCUSABLE);
  el?.focus();
  return !!el;
}

/**
 * A button that takes itself away ("Take it", "Remove"), or that has nothing to do after the press ("Add"), would leave the focus
 * nowhere: the keys stop and Tab starts at the top of the page. It goes to the nearest place that is still there.
 */
function keepFocus(root: HTMLElement, pressed: EventTarget) {
  const button = pressed instanceof Element ? pressed.closest("button") : null;
  const around: Element[] = [];
  for (let el = button?.parentElement ?? null; el && el !== root && root.contains(el); el = el.parentElement) around.push(el);
  if (!button || around.length === 0) return;
  // After the change is on screen. Whoever moved the focus already knows better.
  window.setTimeout(() => {
    const at = document.activeElement;
    if (at !== document.body && at !== button) return;
    if (button.isConnected && !button.disabled) return;
    around
      .find((el) => el.isConnected && el.querySelector(FOCUSABLE))
      ?.querySelector<HTMLElement>(FOCUSABLE)
      ?.focus();
  }, 0);
}

/** The focus goes to a view's heading when it opens: a screen reader reads the question, and Enter meets no old button. */
function useHeadFocus(): RefObject<HTMLHeadingElement | null> {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    head.current?.closest(".iv-main")?.scrollTo?.({ top: 0 });
    head.current?.focus();
  }, []);
  return head;
}

function useKeys(keys: RefObject<KeyMap | null>, map: KeyMap) {
  // Every render: the keys act on what is on screen now. Cleaned up in the layout phase too: a later clean-up would come after the
  // next question has put its own keys here, and leave it with none.
  useLayoutEffect(() => {
    keys.current = map;
    return () => {
      if (keys.current === map) keys.current = null;
    };
  });
}

// ---------------------------------------------------------------- the page

export function ImportInterview({ state, route, go, refresh, onOpenDraft, checklist, onOpenChecklist, onOpenFile }: InterviewPageProps) {
  const iv = useInterview(state.version);
  const { data } = iv;
  const [said, setSaid] = useState<{ text: string; lines: string[] }>({ text: "", lines: [] });
  const keys = useRef<KeyMap | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current?.focus({ preventScroll: true }), []);

  const mayAnswer = state.can.import;
  const busy = iv.busy !== null;
  const place = data?.sections && route.section !== null ? placeIn(data.sections, route.section, route.page) : null;
  const section = place?.section ?? null;

  // The bare address opens where the person left off.
  useEffect(() => {
    if (route.section !== null || !data?.sections) return;
    const to = startOf(data);
    if (to) void go(interviewPath(to.section, to.page), { replace: true, app: true });
  }, [route.section, data, go]);

  const hush = useCallback(() => setSaid({ text: "", lines: [] }), []);
  /** A move the person makes: what was said about the last save is over. */
  const walk = useCallback<InterviewPageProps["go"]>(
    async (page, o) => {
      const went = await go(page, o);
      if (went && !o?.app) hush();
      return went;
    },
    [go, hush],
  );

  const save: View["save"] = async (body, at, answers, text) => {
    hush();
    const result = await iv.save(body, at);
    if (!result || !section) return null;
    const now = result.sections?.find((s) => s.id === section.id) ?? section;
    const names = cardNames(now.cards);
    setSaid({
      text: text ?? savedText(answers - result.skipped.length, section.counts.total, now.counts.total),
      lines: [...result.notes, ...result.skipped.map((x) => `${names.get(x.id) ?? x.id}: ${x.why}`)],
    });
    return { result, now };
  };

  const scan = async () => {
    hush();
    if (!(await iv.scan("scan"))) return;
    flushSync(() => setSaid({ text: "The scan is done.", lines: [] }));
    // The line with the button is gone after a scan.
    if (document.activeElement === document.body) root.current?.querySelector<HTMLElement>(".iv-question")?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const r = interviewKey(
      { key: e.key, mod: e.ctrlKey || e.metaKey, alt: e.altKey, shift: e.shiftKey, repeat: e.repeat, skip: e.defaultPrevented || e.nativeEvent.isComposing, target: targetOf(e.target) },
      { ...(keys.current?.state ?? NO_KEYS), busy, dialog: dialogOpen() },
    );
    if (r.prevent) e.preventDefault();
    if (r.keep) e.stopPropagation();
    if (r.action) keys.current?.act(r.action);
  };

  const scanFailed = iv.failed?.at === "scan" ? iv.failed : null;
  const scanButton = (label: string, primary: boolean) => (
    <button className={primary ? "primary" : undefined} onClick={() => !busy && void scan()} aria-disabled={busy || undefined} aria-busy={iv.busy === "scan"} data-testid="iv-scan">
      {iv.busy === "scan" ? "Scanning…" : label}
    </button>
  );

  const view: View | null = data &&
    section && {
      iv,
      data,
      section,
      locked: !mayAnswer || data.problem !== null || section.state !== "open",
      busy,
      go: walk,
      save,
      hush,
      keys,
      onOpenFile,
      onOpenDraft,
    };

  return (
    <div className="page iv-page" data-testid="interview-page" ref={root} tabIndex={-1} onKeyDown={onKeyDown} onClick={(e) => keepFocus(e.currentTarget, e.target)}>
      <header className="page-head">
        <button className="ghost" onClick={() => void walk("import")} title="Back to the Import page" data-testid="iv-close">
          <Icon name="back" size={14} /> Import page
        </button>
        <h1>Guided import</h1>
        <span className="muted small page-sub">Your answers become a draft that you review</span>
      </header>
      {iv.loadError && (
        <p className="error-text iv-note" role="alert" data-testid="iv-load-error">
          Could not load: {iv.loadError}{" "}
          <button className="tiny" onClick={() => void iv.load()}>
            Try again
          </button>
        </p>
      )}
      {!mayAnswer && data && (
        <p className="muted small iv-note" data-testid="iv-readonly">
          {state.readOnlyServer
            ? "This server is read-only: answers and drafts are refused."
            : `Your role cannot answer here. You can read the answers so far.${data.sections === null ? " Someone with the import permission can scan and answer." : ""}`}
        </p>
      )}
      {data?.problem && (
        <p className="warn-note iv-note" data-testid="iv-problem">
          {data.problem}
        </p>
      )}
      {data?.rescan && data.sections && (
        <div className="warn-note iv-note" data-testid="iv-rescan">
          <span>{data.rescan}</span>
          {mayAnswer && scanButton("Scan again", false)}
        </div>
      )}
      {scanFailed && (
        <p className="error-text iv-note" role="alert" data-testid="iv-scan-failed">
          The scan did not work: {scanFailed.message}
        </p>
      )}
      {!data && !iv.loadError && <p className="muted iv-note">Loading…</p>}
      {data && data.sections === null && (
        <div className="iv-main">
          <ScanFirst button={mayAnswer ? scanButton("Scan the code", true) : null} />
        </div>
      )}
      {data?.sections && (
        <div className="iv-body">
          <SectionNav sections={data.sections} now={section} go={walk} />
          <div className="iv-main">
            <div role="status" className="iv-said" data-testid="iv-said">
              {said.text && <p className="small">{said.text}</p>}
              {said.lines.length > 0 && (
                <ul className="warn-note stack small" data-testid="iv-said-lines">
                  {said.lines.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              )}
            </div>
            {!place && route.section !== null && <p data-testid="iv-no-part">This part is not in the list any more. Pick another one.</p>}
            {view && place && (
              <PlaceView
                v={view}
                at={place.at}
                row={place.row}
                gone={place.gone}
                build={{
                  onOpenChecklist,
                  onBuilt: () => {
                    void checklist.reload();
                    void refresh().catch(() => undefined);
                  },
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ScanFirst({ button }: { button: ReactNode }) {
  const head = useHeadFocus();
  return (
    <section className="iv-card" data-testid="iv-scan-first">
      <h2 className="iv-question" tabIndex={-1} ref={head}>
        First dp reads the code.
      </h2>
      <p>It reads files only, with no LLM and no network.</p>
      {button && <div className="row">{button}</div>}
    </section>
  );
}

/** The parts, with how far each is. The numbers under the list are the open part's. */
function SectionNav({ sections, now, go }: { sections: readonly InterviewSection[]; now: InterviewSection | null; go: InterviewPageProps["go"] }) {
  const grows = !!now && canGrow(now);
  const lines = now && now.counts.total > 0 ? [grows && growText(now.counts.total), cardsText(now.counts, !grows), standingText(now.counts.standing)].filter(Boolean) : [];
  return (
    <nav className="iv-nav" aria-label="Parts of the import">
      <ul>
        {sections.map((s) => {
          const words = sectionWords(s);
          const share = s.counts.total > 0 ? Math.round((doneOf(s.counts) / s.counts.total) * 100) : 0;
          return (
            <li key={s.id}>
              <button
                className={`iv-part${s.id === now?.id ? " active" : ""}`}
                aria-current={s.id === now?.id ? "true" : undefined}
                aria-label={`${s.title}: ${s.state === "open" ? `${words} answered` : words}`}
                onClick={() => void go(interviewPath(s.id), s.id === now?.id ? { replace: true } : undefined)}
                data-testid={`iv-part-${s.id}`}
              >
                <span className="iv-part-name">{s.title}</span>
                <span className="muted small">{words}</span>
                {s.counts.total > 0 && (
                  <span className="cl-bar" aria-hidden="true">
                    <span style={{ width: `${share}%` }} />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {lines.length > 0 && (
        <div className="iv-nav-note muted small" data-testid="iv-counts">
          {lines.map((l, i) => (
            <p key={i}>{l}</p>
          ))}
        </div>
      )}
    </nav>
  );
}

interface BuildHooks {
  onBuilt(): void;
  onOpenChecklist(): void;
}

/** One view per address: another question starts afresh. */
function PlaceView({ v, at, row, gone, build }: { v: View; at: number | null; row: string | null; gone: boolean; build: BuildHooks }) {
  const page = at === null ? null : (v.section.pages[at] ?? null);
  const cards = page ? cardsOf(v.section, page) : [];
  if (!page || at === null || cards.length === 0) return <SectionPage key={v.section.id} v={v} gone={gone} build={build} />;
  return page.rows || cards.length > 1 ? (
    <RowsPage key={`${v.section.id} ${page.id}`} v={v} page={page} at={at} cards={cards} row={row} />
  ) : (
    <CardView key={`${v.section.id} ${page.id}`} v={v} page={page} at={at} card={cards[0]!} />
  );
}

/** Previous and Next. Before the first question and after the last one comes the part's own page. */
const pageAt = (section: InterviewSection, at: number): string | null => section.pages[at]?.id ?? null;

/** After an answer: the next question with something open, else the part's own page. */
const goOn = (v: View, now: InterviewSection, page: string) => void v.go(interviewPath(now.id, nextOpen(now, page)), { replace: true, app: true });

function Position({ id, section, page, at }: { id: string; section: InterviewSection; page: InterviewPage; at: number }) {
  const group = section.groups.find((g) => g.id === page.group)?.title;
  return (
    <p className="muted small" id={id} data-testid="iv-position">
      {positionText(at, section.counts.total)}
      {group && ` · ${group}`}
    </p>
  );
}

/** The question with the name it is about in bold. Plain text: a name in a repository is never read as markup. */
function Question({ card }: { card: Pick<FilledCard, "question" | "name"> }) {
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
function SawLine({ saw, onOpenFile }: { saw: FilledCard["saw"][number]; onOpenFile: OpenFile }) {
  if (!saw.path || (saw.line === undefined && saw.text.endsWith(saw.path))) return saw.text;
  return (
    <>
      {saw.text} <PathLink path={saw.path} line={saw.line} onOpenFile={onOpenFile} />
    </>
  );
}

function Saw({ card, onOpenFile }: { card: FilledCard; onOpenFile: OpenFile }) {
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

/** The server's refusal, beside what was refused. A problem with a field stands at the field, so it is not said twice. */
function Refused({
  failed,
  cards = [],
  what = "Not saved",
  onRetry,
  link,
}: {
  failed: InterviewFailure;
  /** The cards whose fields are on screen. */
  cards?: readonly string[];
  what?: string;
  onRetry?(): void;
  link?(card: string): ReactNode;
}) {
  const atFields = new Set(cards.flatMap((c) => Object.values(fieldProblems(failed.errors, c))));
  const rest = failed.errors.filter((e) => !atFields.has(e.message) && e.message !== failed.message);
  return (
    <div className="warn-note stack" role="alert" data-testid="iv-refused">
      <span>
        {what}: {failed.message}
      </span>
      {rest.length > 0 && (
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

// ---------------------------------------------------------------- an answer that is only read

/** An answer as text: where nothing can be changed. */
function ReadAnswer({ card, onOpenFile }: { card: FilledCard; onOpenFile: OpenFile }) {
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

// ---------------------------------------------------------------- the fields and the note of a card

function CardFields({
  card,
  fields,
  draft,
  problems,
  of,
  onValue,
  onOpenFile,
}: {
  card: FilledCard;
  fields: readonly FilledField[];
  draft: CardDraft;
  problems: Readonly<Record<string, string>>;
  of?: string;
  onValue(key: string, v: InterviewValue): void;
  onOpenFile: OpenFile;
}) {
  return fields.map((f) => (
    <div key={f.key} data-field={f.key} className="iv-field-slot">
      <FieldView
        field={f}
        value={fieldValue(f, draft.values)}
        onChange={(x) => onValue(f.key, x)}
        card={card.id}
        of={of}
        problems={problems}
        fresh={f.kind === "ticks" ? newOptions(f, card.answer?.values?.[f.key]) : undefined}
        onOpenFile={onOpenFile}
      />
    </div>
  ));
}

function NoteAndFiles({ draft, onChange, onOpenFile, of }: { draft: CardDraft; onChange(d: CardDraft): void; onOpenFile: OpenFile; of?: string }) {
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

// ---------------------------------------------------------------- one question

function CardView({ v, page, at, card }: { v: View; page: InterviewPage; at: number; card: FilledCard }) {
  const { iv, section, busy, locked } = v;
  const id = useId();
  const head = useHeadFocus();
  const box = useRef<HTMLElement>(null);
  const base = useMemo(() => draftOf(card), [card]);
  const [draft, setDraft] = useState(base);
  const [wrong, setWrong] = useState<Record<string, string>>({});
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
  useUnsavedGuard(unsaved, { scope: "page:import", message: "This question has text that is not saved.", onDiscard: () => setDraft(base) });

  const change = (d: CardDraft) => {
    // One save at a time: what is on its way is what is on screen.
    if (busy) return;
    if (failed) iv.clearFailed();
    setWrong({});
    setDraft(d);
  };
  // "I don't know" writes nothing, so a value typed after it asks for another answer.
  const setValue = (key: string, x: InterviewValue) => change({ ...draft, choice: draft.choice === DONT_KNOW ? null : draft.choice, values: { ...draft.values, [key]: x } });

  /** Stored: the page and the guard know it before anything moves. */
  const settle = (now: InterviewSection) => {
    const c = now.cards.find((x) => x.id === card.id);
    if (c) flushSync(() => setDraft(draftOf(c)));
  };
  const store = async (d: CardDraft): Promise<InterviewSection | null> => {
    if (d.choice === null || busy) return null;
    const empty = missing(card, d);
    if (empty) {
      flushSync(() => setWrong({ [empty.key]: emptyText(empty.label) }));
      focusField(box.current, empty.key);
      return null;
    }
    setWrong({});
    const done = await v.save({ answers: { [card.id]: answerOf(card, { ...d, choice: d.choice }) } }, card.id, 1);
    if (!done) return null;
    settle(done.now);
    return done.now;
  };
  const submit = async (d: CardDraft) => {
    const now = await store(d);
    if (now) goOn(v, now, page.id);
  };
  const choose = (key: string) => {
    if (busy || readOnly) return;
    if (settled && key === card.answer?.choice && !unsaved && !hasFields(choiceOf(card, key))) return void step(1);
    const next = { ...draft, choice: key };
    if (hasFields(choiceOf(card, key))) {
      flushSync(() => change(next));
      // Looked for among the answer's own fields: the card may have one with the same key.
      focusField(box.current?.querySelector(".iv-choice-fields") ?? null, choiceOf(card, key)!.fields![0]!.key);
      return;
    }
    change(next);
    void submit(next);
  };
  const step = async (d: -1 | 1) => {
    let now: InterviewSection = section;
    // Changed text on an answered question is saved on the way; an open one asks, because it has no answer to save it with.
    if (unsaved && settled && draft.choice !== null) {
      const saved = await store(draft);
      if (!saved) return;
      now = saved;
    }
    const i = now.pages.findIndex((p) => p.id === page.id);
    await v.go(interviewPath(now.id, pageAt(now, (i < 0 ? at : i) + d)), { replace: true });
  };
  const remove = async () => {
    if (busy) return;
    const done = await v.save({ answers: { [card.id]: null } }, card.id, 1, "Your answer is taken away.");
    if (!done) return;
    settle(done.now);
    head.current?.focus();
  };
  useKeys(v.keys, {
    state: { view: "card", locked: readOnly, choices: card.choices.length, enter },
    act: (a) => {
      if (a.do === "choose") choose(card.choices[a.index]!.key);
      else if (a.do === "dont-know") choose(DONT_KNOW);
      else if (a.do === "save") void submit(draft);
      else void step(a.do === "next" ? 1 : -1);
    },
  });

  /** The answer that has to be given again, where the question still offers it. */
  const was = card.state === "changed" && card.answer ? choiceLabel(card, card.answer.choice) : null;
  const canSave = draft.choice !== null && (hasFields(choice) || (settled && (unsaved || draft.choice !== base.choice)));
  const noFields = card.fields.length === 0 && card.choices.every((c) => !hasFields(c));
  const [noteOpen] = useState(noFields || !!base.note || base.files.length > 0);
  const typed = unsaved && draft.choice === null && Object.keys(draft.values).length > 0;
  const proposes = card.fields.some((f) => proposalText({ fields: [f] }) !== "");
  const saveButton = canSave && (
    <button type="button" className="primary" onClick={() => void submit(draft)} aria-disabled={busy || undefined} aria-busy={iv.busy === "save"} data-testid="iv-save">
      Save and go on
    </button>
  );

  return (
    <article className="iv-card" ref={box} data-testid="iv-card" data-card={card.id} data-state={card.state}>
      <Position id={`${id}-p`} section={section} page={page} at={at} />
      <h2 className="iv-question" tabIndex={-1} ref={head} aria-describedby={`${id}-p`} data-testid="iv-question">
        <Question card={card} />
      </h2>
      {card.basis === "bmo" && <span className="pill-badge iv-pill">BMO suggests</span>}
      {card.why && <p className="muted">{card.why}</p>}
      {card.note && (
        <p className={card.state === "changed" ? "warn-note" : "small"} data-testid="iv-card-note">
          {card.note}
          {was && ` Your answer was “${was}”.`}
        </p>
      )}
      <Saw card={card} onOpenFile={v.onOpenFile} />
      {readOnly ? (
        <ReadAnswer card={card} onOpenFile={v.onOpenFile} />
      ) : (
        <>
          {card.fields.length > 0 && (
            <div className="iv-fields">
              {proposes && <p className="muted small">dp would write this. Change what is wrong.</p>}
              <CardFields card={card} fields={card.fields} draft={draft} problems={problems} onValue={setValue} onOpenFile={v.onOpenFile} />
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
                  onClick={() => choose(c.key)}
                  data-testid={`iv-choice-${c.key}`}
                >
                  <kbd aria-hidden="true">{i + 1}</kbd>
                  <ChoiceText choice={c} open={draft.choice === c.key} />
                  {draft.choice === c.key && <Icon name="check" size={14} />}
                </button>
                {draft.choice === c.key && hasFields(c) && (
                  <div className="iv-fields iv-choice-fields" data-testid="iv-choice-fields">
                    <CardFields card={card} fields={c.fields!} draft={draft} problems={problems} onValue={setValue} onOpenFile={v.onOpenFile} />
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
                onClick={() => choose(DONT_KNOW)}
                data-testid="iv-choice-dont-know"
              >
                <kbd aria-hidden="true">0</kbd>
                <span>{DONT_KNOW_LABEL}</span>
                {draft.choice === DONT_KNOW && <Icon name="check" size={14} />}
              </button>
            </div>
          </div>
          <div role="status" className="iv-typed">
            {typed && <p className="small">Pick an answer to save what you typed.</p>}
          </div>
          <details className="import-details" open={noteOpen} data-testid="iv-note-fold">
            <summary>{base.note || base.files.length > 0 ? "Your note and files" : "Add a note or a file"}</summary>
            <NoteAndFiles draft={draft} onChange={change} onOpenFile={v.onOpenFile} />
          </details>
          {failed && <Refused failed={failed} cards={[card.id]} onRetry={draft.choice === null ? undefined : () => void submit(draft)} />}
          {!hasFields(choice) && saveButton && <div className="row">{saveButton}</div>}
          {card.answer && card.state !== "changed" && (
            <p className="muted small row wrap" data-testid="iv-answered">
              <span>{byWhom("Answered", card.answer.by, when(card.answer.at))}</span>
              <button type="button" className="tiny" onClick={() => void remove()} aria-disabled={busy || undefined} data-testid="iv-remove">
                Take my answer away
              </button>
            </p>
          )}
        </>
      )}
      <Foot onStep={(d) => void step(d)}>
        <span className="muted small" data-testid="iv-keys">
          {keysText(enter, readOnly ? 0 : card.choices.length, !readOnly && fieldsWith(card, draft.choice).some((f) => f.kind === "text" && (f.lines ?? 1) > 1))}
        </span>
      </Foot>
      <GroupPanel
        v={v}
        group={page.group}
        page={page.id}
        drafts={unsaved ? { [card.id]: { ...draft, choice: draft.choice ?? card.choices[0]?.key ?? null } } : NO_DRAFTS}
        onDone={(now) => {
          settle(now);
          goOn(v, now, page.id);
        }}
      />
    </article>
  );
}

const NO_DRAFTS: Readonly<Record<string, CardDraft>> = {};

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

function Foot({ onStep, children }: { onStep(d: -1 | 1): void; children?: ReactNode }) {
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

// ---------------------------------------------------------------- a group of questions

/** From this many on, the list of a group starts folded. */
const GROUP_OPEN = 12;

/** "6 found, 4 not answered", what dp would write for each, and one press for all of them. Only where a group is several questions. */
function GroupPanel({
  v,
  group,
  page,
  drafts,
  onDone,
}: {
  v: View;
  group: string;
  /** The question on screen, if one is. */
  page: string | null;
  drafts: Readonly<Record<string, CardDraft>>;
  onDone(now: InterviewSection): void;
}) {
  const { section, locked, busy, iv } = v;
  const pages = section.pages.filter((p) => p.group === group);
  if (pages.length < 2 || pages.some((p) => p.rows)) return null;
  const title = section.groups.find((g) => g.id === group)?.title ?? "";
  const cards = pages.flatMap((p) => cardsOf(section, p));
  const all = pageBody(cards, drafts, true);
  const at = `group:${group}`;
  const failed = iv.failed?.at === at ? iv.failed : null;
  const approve = async () => {
    if (busy || all.count === 0) return;
    const done = await v.save(all.body, at, all.count);
    if (done) onDone(done.now);
  };
  return (
    <section className="iv-group" aria-label={title} data-testid={`iv-group-${group}`}>
      <div className="row wrap">
        <h3>{title}</h3>
        <span className="muted small">{groupText(cards)}</span>
        {!locked && all.count > 0 && all.wrong.length === 0 && (
          <button type="button" onClick={() => void approve()} aria-disabled={busy || undefined} data-testid="iv-approve-all">
            Approve all of these ({all.count})
          </button>
        )}
      </div>
      {!locked && all.count > 0 && ownAnswerText(all.own) && <p className="muted small">{ownAnswerText(all.own)}</p>}
      {failed && <Refused failed={failed} onRetry={() => void approve()} />}
      <details className="import-details" open={pages.length <= GROUP_OPEN}>
        <summary>All of them</summary>
        <PageList v={v} pages={pages} page={page} />
      </details>
    </section>
  );
}

function PageList({ v, pages, page = null }: { v: View; pages: readonly InterviewPage[]; page?: string | null }) {
  const { section } = v;
  const names = cardNames(pages.flatMap((p) => (p.rows ? [] : cardsOf(section, p))));
  return (
    <ul className="import-list iv-list">
      {pages.map((p) => {
        const cards = cardsOf(section, p);
        const one = !p.rows && cards.length === 1 ? cards[0]! : null;
        const proposal = one && isLeft(one) ? wouldText(one) : "";
        return (
          <li key={p.id} data-state={pageState(cards)}>
            <span>
              <button
                type="button"
                className={`link${p.id === page ? " active" : ""}`}
                aria-current={p.id === page ? "true" : undefined}
                onClick={() => void v.go(interviewPath(section.id, p.id), { replace: true })}
                data-testid={`iv-open-${p.id}`}
              >
                {(one && names.get(one.id)) ?? p.title}
              </button>
              {proposal && <span className="muted small"> · {proposal}</span>}
            </span>
            <span className="muted small">{pageWords(cards, p.rows)}</span>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- a page with a row per card

function RowsPage({ v, page, at, cards, row }: { v: View; page: InterviewPage; at: number; cards: readonly FilledCard[]; row: string | null }) {
  const { iv, section, busy, locked } = v;
  const id = useId();
  const head = useHeadFocus();
  const list = useRef<HTMLUListElement>(null);
  const saver = useRef<HTMLButtonElement>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, CardDraft>>>(NO_DRAFTS);
  const [wrong, setWrong] = useState<Readonly<Record<string, Record<string, string>>>>({});
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(row ? [row] : []));

  const mine = useMemo(() => pageBody(cards, drafts, false), [cards, drafts]);
  const all = useMemo(() => pageBody(cards, drafts, true), [cards, drafts]);
  const dirty = !locked && (mine.count > 0 || mine.wrong.length > 0);
  useUnsavedGuard(dirty, { scope: "page:import", message: "These answers are not saved.", onDiscard: () => setDrafts(NO_DRAFTS) });
  const failed = iv.failed?.at === page.id ? iv.failed : null;

  const focusRow = (card: string, field: string | null) => {
    const el = [...(list.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].find((x) => x.dataset.card === card) ?? null;
    el?.scrollIntoView({ block: "center" });
    if (!field || !focusField(el, field)) el?.querySelector<HTMLElement>("[data-row-name]")?.focus();
  };
  // A card's own address opens the page at its row.
  useEffect(() => {
    if (row) focusRow(row, null);
  }, [row]);

  const setDraft = useCallback((card: string, d: CardDraft) => {
    setDrafts((x) => ({ ...x, [card]: d }));
    setWrong((x) => {
      if (!x[card]) return x;
      const { [card]: _, ...rest } = x;
      return rest;
    });
  }, []);
  const toggle = useCallback((card: string) => {
    setOpen((x) => {
      const next = new Set(x);
      if (!next.delete(card)) next.add(card);
      return next;
    });
  }, []);

  const send = async (b: ReturnType<typeof pageBody>) => {
    if (busy || locked) return;
    if (b.wrong.length > 0) {
      flushSync(() => setWrong(Object.fromEntries(b.wrong.map((w) => [w.card, { [w.field ?? ""]: w.message }]))));
      return focusRow(b.wrong[0]!.card, b.wrong[0]!.field);
    }
    if (b.count === 0) return;
    const done = await v.save(b.body, page.id, b.count);
    if (!done) return;
    flushSync(() => setDrafts(NO_DRAFTS));
    const p = done.now.pages.find((x) => x.id === page.id);
    const open = p && cardsOf(done.now, p).find(isLeft);
    if (!open) return goOn(v, done.now, page.id);
    // What still waits can be far down the page, and the button that was pressed can be gone: the focus goes to the first open row.
    focusRow(open.id, null);
  };
  /** Rows nobody touched and that wait for an answer. */
  const rest = cards.filter((c) => isLeft(c) && !drafts[c.id]);
  const dontKnowTheRest = () => {
    if (busy) return;
    flushSync(() => setDrafts((x) => ({ ...x, ...Object.fromEntries(rest.map((c) => [c.id, { ...draftOf(c), choice: DONT_KNOW }])) })));
    saver.current?.focus();
  };
  const step = (d: -1 | 1) => void v.go(interviewPath(section.id, pageAt(section, at + d)), { replace: true });
  useKeys(v.keys, {
    state: { view: "rows", locked, choices: 0, enter: null },
    act: (a) => (a.do === "save" ? void send(mine) : a.do === "previous" || a.do === "next" ? step(a.do === "next" ? 1 : -1) : undefined),
  });
  const own = ownAnswerText(all.own);
  /** Once every row is in the model there is nothing to save here. */
  const canAnswer = !locked && cards.some((c) => c.state !== "inModel");
  const names = useMemo(() => cardNames(cards), [cards]);
  // Which ones "Approve all of these" takes, where it leaves some out.
  const taken = !locked && own !== null ? (all.body.approve ?? null) : null;

  return (
    <article className="iv-card iv-wide" data-testid="iv-rows" data-page={page.id}>
      <Position id={`${id}-p`} section={section} page={page} at={at} />
      <h2 className="iv-question" tabIndex={-1} ref={head} aria-describedby={`${id}-p`} data-testid="iv-question">
        {page.title}
      </h2>
      <div className="row wrap">
        <span className="muted small" data-testid="iv-rows-count">
          {rowsText(cards)}
        </span>
        {!locked && all.count > mine.count && (
          <button type="button" onClick={() => void send(all)} aria-disabled={busy || undefined} data-testid="iv-approve-all">
            Approve all of these ({all.count})
          </button>
        )}
        {!locked && rest.length > 0 && (
          <button type="button" onClick={dontKnowTheRest} aria-disabled={busy || undefined} data-testid="iv-dont-know-rest">
            {DONT_KNOW_LABEL} the rest ({rest.length})
          </button>
        )}
        {!locked && rest.length > 0 && cards[0] !== rest[0] && !drafts[cards[0]!.id] && (
          <button type="button" className="link" onClick={() => focusRow(rest[0]!.id, null)} data-testid="iv-first-row">
            Go to the first open one
          </button>
        )}
      </div>
      {!locked && all.count > mine.count && own && <p className="muted small">{own}</p>}
      <ul className="iv-table" aria-label={page.title} ref={list}>
        {cards.map((c) => (
          <Row
            key={c.id}
            card={c}
            name={names.get(c.id)!}
            draft={drafts[c.id] ?? null}
            locked={locked}
            busy={busy}
            errors={failed?.errors ?? NO_ERRORS}
            wrong={wrong[c.id] ?? null}
            taken={taken !== null && Object.hasOwn(taken, c.id)}
            open={open.has(c.id)}
            onToggle={toggle}
            onDraft={setDraft}
            onOpenFile={v.onOpenFile}
          />
        ))}
      </ul>
      {failed && <Refused failed={failed} cards={cards.map((c) => c.id)} onRetry={() => void send(mine)} />}
      <Foot onStep={step}>
        {canAnswer && (
          <button type="button" ref={saver} className="primary" onClick={() => void send(mine)} aria-disabled={busy || !dirty || undefined} aria-busy={iv.busy === "save"} data-testid="iv-save">
            {mine.count > 0 ? `Save ${plural(mine.count, "answer")}` : "Save"}
          </button>
        )}
        <span className="muted small" data-testid="iv-keys">
          {canAnswer ? "Ctrl/Cmd+Enter: save · " : ""}← →: other questions
        </span>
      </Foot>
    </article>
  );
}
const NO_ERRORS: readonly FieldError[] = [];

/** One card as a row: its name, what dp would write, and the answer. "Details" opens the rest of the card in place. */
const Row = memo(function Row({
  card,
  name,
  draft,
  locked,
  busy,
  errors,
  wrong,
  taken,
  open,
  onToggle,
  onDraft,
  onOpenFile,
}: {
  card: FilledCard;
  name: string;
  /** What the person changed in this row; null: nothing. */
  draft: CardDraft | null;
  locked: boolean;
  busy: boolean;
  errors: readonly FieldError[];
  wrong: Record<string, string> | null;
  /** One of those "Approve all of these" takes. */
  taken: boolean;
  open: boolean;
  onToggle(card: string): void;
  onDraft(card: string, d: CardDraft): void;
  onOpenFile: OpenFile;
}) {
  const id = useId();
  const base = useMemo(() => draftOf(card), [card]);
  const problems = useMemo(() => ({ ...fieldProblems(errors, card.id), ...wrong }), [errors, card.id, wrong]);
  const d = draft ?? base;
  const readOnly = locked || card.state === "inModel";
  const choice = choiceOf(card, d.choice);
  const set = (next: CardDraft) => !busy && onDraft(card.id, next);
  // What is typed is an answer: the first one, until the person picks another.
  const setValue = (key: string, x: InterviewValue) =>
    set({ ...d, choice: d.choice === null || d.choice === DONT_KNOW ? (card.choices[0]?.key ?? null) : d.choice, values: { ...d.values, [key]: x } });
  const saw = card.saw[0];
  const whole = problems[""] ?? ofCard(errors, card.id).find((e) => !e.pointer.includes("/values/"))?.message;
  return (
    <li className={`iv-tr${readOnly ? " read" : draft ? " changed" : ""}`} data-card={card.id} data-state={card.state} data-testid={`iv-tr-${card.id}`}>
      <div className="iv-td-name">
        <strong tabIndex={-1} data-row-name id={`${id}-n`}>
          {name}
        </strong>
        {taken && <span className="pill-badge iv-pill">backed by the code</span>}
        {saw && !open && (
          <span className="muted small">
            <SawLine saw={saw} onOpenFile={onOpenFile} />
          </span>
        )}
        {card.note && <span className={card.state === "changed" ? "small iv-again" : "muted small"}>{card.note}</span>}
      </div>
      {readOnly ? (
        <div className="iv-td-fields">
          <ReadAnswer card={card} onOpenFile={onOpenFile} />
        </div>
      ) : (
        <>
          <div className="iv-td-fields">
            <CardFields card={card} fields={card.fields} draft={d} problems={problems} of={name} onValue={setValue} onOpenFile={onOpenFile} />
          </div>
          <label className="field iv-td-answer">
            <span>Answer</span>
            <select
              value={d.choice ?? ""}
              onChange={(e) => set({ ...d, choice: e.target.value || null })}
              aria-label={`Answer, ${name}`}
              aria-invalid={whole ? true : undefined}
              aria-describedby={whole ? `${id}-w` : undefined}
              data-testid={`iv-answer-${card.id}`}
            >
              <option value="">Not answered</option>
              {card.choices.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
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
      <button type="button" className="tiny iv-td-more" aria-expanded={open} aria-label={`Details, ${name}`} onClick={() => onToggle(card.id)} data-testid={`iv-details-${card.id}`}>
        Details
      </button>
      {!readOnly && hasFields(choice) && (
        <div className="iv-fields iv-td-wide">
          <CardFields card={card} fields={choice!.fields!} draft={d} problems={problems} of={name} onValue={setValue} onOpenFile={onOpenFile} />
        </div>
      )}
      {open && (
        <div className="iv-td-wide iv-more" data-testid={`iv-more-${card.id}`}>
          {name !== card.question && (
            <p>
              <Question card={card} />
            </p>
          )}
          {card.basis === "bmo" && <span className="pill-badge iv-pill">BMO suggests</span>}
          {card.why && <p className="muted small">{card.why}</p>}
          <Saw card={card} onOpenFile={onOpenFile} />
          {!readOnly && <NoteAndFiles draft={d} onChange={set} onOpenFile={onOpenFile} of={name} />}
          {!readOnly && card.answer && card.state !== "changed" && <p className="muted small">{byWhom("Answered", card.answer.by, when(card.answer.at))}</p>}
        </div>
      )}
    </li>
  );
});

// ---------------------------------------------------------------- a part of the interview

function SectionPage({ v, gone, build }: { v: View; gone: boolean; build: BuildHooks }) {
  const { data, section, go } = v;
  const head = useHeadFocus();
  useKeys(v.keys, { state: { view: "section", locked: v.locked, choices: 0, enter: null }, act: () => undefined });
  const open = nextOpen(section, null);
  const asked = section.state === "open" || section.state === "final";
  // The drafts a waiting part waits for were made from the parts before it.
  const earlier = asked ? [] : data.sections!.slice(0, data.sections!.indexOf(section)).filter((s) => s.draft);
  const prefix = section.id.split(":")[0]!;
  const dropped = data.dropped.filter((d) => d.id.split(":")[0] === prefix);
  return (
    <section className="iv-card" data-testid="iv-section" data-section={section.id}>
      <h2 className="iv-question" tabIndex={-1} ref={head} data-testid="iv-question">
        {section.title}
      </h2>
      {gone && (
        <p className="warn-note" role="alert" data-testid="iv-gone">
          That question is not in the list any more.
        </p>
      )}
      {section.state !== "open" && (
        <p data-testid="iv-why-not">
          {section.waiting ?? section.blocked ?? (section.state === "off" ? "This part is deeper than the levels you chose at the start." : "Nothing can be answered here now.")}
        </p>
      )}
      {earlier.length > 0 && (
        <div className="row wrap">
          {earlier.map((s) => (
            <button key={s.id} type="button" onClick={() => v.onOpenDraft(s.draft!.draftId)}>
              Open the draft “{s.draft!.title}”
            </button>
          ))}
        </div>
      )}
      {asked && (
        <>
          <p data-testid="iv-end">{endText(section.counts, !v.locked && canBuild(section))}</p>
          {open !== null && !v.locked && (
            <div className="row">
              <button type="button" className={section.counts.left > 0 ? "primary" : undefined} onClick={() => void go(interviewPath(section.id, open), { replace: true })} data-testid="iv-first-open">
                Go to the first open question
              </button>
            </div>
          )}
          <BuildPanel v={v} {...build} />
          <ContextBox v={v} />
          {section.groups.map((g) => {
            const pages = section.pages.filter((p) => p.group === g.id);
            if (pages.length === 0) return null;
            return pages.length > 1 && !pages.some((p) => p.rows) ? (
              <GroupPanel key={g.id} v={v} group={g.id} page={null} drafts={NO_DRAFTS} onDone={() => head.current?.focus()} />
            ) : (
              <div key={g.id} className="iv-group">
                <h3>{g.title}</h3>
                <PageList v={v} pages={pages} />
              </div>
            );
          })}
        </>
      )}
      {!!section.unplaced?.length && (
        <details className="import-details" data-testid="iv-unplaced">
          <summary>Folders below no container ({section.unplaced.length})</summary>
          <p className="muted small">dp found parts in these folders, but no container of the model has them in its code paths.</p>
          <ul>
            {section.unplaced.map((p) => (
              <li key={p}>
                <code>{p}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
      {dropped.length > 0 && (
        <details className="import-details" data-testid="iv-dropped">
          <summary>Answers without a question ({dropped.length})</summary>
          <p className="muted small">The scan does not find what these were about any more. They are kept, and no draft uses them.</p>
          <ul className="import-list">
            {dropped.map((d) => (
              <li key={d.id}>
                <span>
                  <code>{d.id}</code> <span className="muted small">{byWhom("answered", d.by, when(d.at))}</span>
                </span>
                {!v.locked && (
                  <button
                    type="button"
                    className="tiny"
                    onClick={() => !v.busy && void v.save({ answers: { [d.id]: null } }, "dropped", 1, "The answer is taken away.").then((done) => done && head.current?.focus())}
                    aria-disabled={v.busy || undefined}
                    aria-label={`Remove the answer ${d.id}`}
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
          {v.iv.failed?.at === "dropped" && <Refused failed={v.iv.failed} />}
        </details>
      )}
    </section>
  );
}

/** Text and files about the whole part: for the reader and for BMO, never evidence of an item. */
function ContextBox({ v }: { v: View }) {
  const { iv, section, busy, locked } = v;
  const id = useId();
  const stored = v.data.context[section.id];
  const base = useMemo(() => ({ text: stored?.text ?? "", files: stored?.files ?? [] }), [stored]);
  const [draft, setDraft] = useState<{ text: string; files: InterviewFileRef[] }>(base);
  const differs = (a: typeof base, b: typeof base) => a.text.trim() !== b.text.trim() || JSON.stringify(a.files) !== JSON.stringify(b.files);
  const [seen, setSeen] = useState(base);
  if (seen !== base) {
    setSeen(base);
    if (!differs(draft, seen)) setDraft(base);
  }
  const dirty = !locked && differs(draft, base);
  useUnsavedGuard(dirty, { scope: "page:import", message: "The context is not saved.", onDiscard: () => setDraft(base) });
  const at = `context:${section.id}`;
  const failed = iv.failed?.at === at ? iv.failed : null;
  if (locked && !stored) return null;
  if (locked)
    return (
      <div className="iv-group" data-testid="iv-context">
        <h3>What dp should know besides</h3>
        <p className="iv-text">{stored!.text}</p>
        <FileRefs files={stored!.files ?? []} onChange={null} onOpenFile={v.onOpenFile} />
        <p className="muted small">{byWhom("Written", stored!.by, when(stored!.at))}</p>
      </div>
    );
  const change = (d: typeof draft) => {
    if (busy) return;
    if (failed) iv.clearFailed();
    setDraft(d);
  };
  const store = async () => {
    if (busy || !dirty) return;
    const text = draft.text.trim();
    const body = !text && draft.files.length === 0 ? null : { text, ...(draft.files.length ? { files: draft.files } : {}) };
    const done = await v.save({ context: { [section.id]: body } }, at, 1, "The context is saved.");
    const now = done?.result.context[section.id];
    if (done) setDraft({ text: now?.text ?? "", files: now?.files ?? [] });
  };
  return (
    <div className="iv-group" data-testid="iv-context">
      <label className="field" htmlFor={id}>
        <span>Anything else dp should know?</span>
        <textarea
          id={id}
          rows={4}
          value={draft.text}
          maxLength={CONTEXT_MAX}
          onChange={(e) => change({ ...draft, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault();
            void store();
          }}
          aria-describedby={`${id}-h`}
          data-testid="iv-context-text"
        />
      </label>
      <p className="muted small" id={`${id}-h`}>
        {draft.text.length.toLocaleString("en-US")} of {CONTEXT_MAX.toLocaleString("en-US")} characters. Saved in the project and committed with it. It does not count as evidence for any item.
      </p>
      <FileRefs files={draft.files} onChange={(files) => change({ ...draft, files })} onOpenFile={v.onOpenFile} />
      {failed && <Refused failed={failed} />}
      <div className="row">
        <button type="button" onClick={() => void store()} aria-disabled={busy || !dirty || undefined} data-testid="iv-context-save">
          Save
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the draft of a part

function BuildPanel({ v, onBuilt, onOpenChecklist }: { v: View } & BuildHooks) {
  const { iv, data, section, busy, go } = v;
  const [built, setBuilt] = useState<InterviewBuildResult | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const failed = iv.failed?.at === section.id ? iv.failed : null;
  const c1 = data.sections!.find((s) => s.id === "c1");
  const names = useMemo(() => cardNames(section.cards), [section.cards]);
  const cardLink = (card: string) =>
    names.has(card) ? (
      <button type="button" className="link" onClick={() => void go(interviewPath(section.id, card), { replace: true })}>
        {names.get(card)}
      </button>
    ) : (
      card
    );
  if (section.level === null)
    return (
      <div className="iv-group" data-testid="iv-build">
        <p className="muted small">These answers go into the draft of {c1 ? c1.title : "the first level"} (C1).</p>
        {c1 && (
          <div className="row">
            <button
              type="button"
              className={section.counts.left === 0 ? "primary" : undefined}
              onClick={() => void go(interviewPath(c1.id, c1.state === "open" ? nextOpen(c1, null) : null))}
              data-testid="iv-go-c1"
            >
              Go on with {c1.title}
            </button>
          </div>
        )}
      </div>
    );
  // "Which containers to look inside" writes no draft: each container has its own part.
  if (section.level === "c3" && !section.container) {
    const next = nextSection(data.sections!, section.id);
    return (
      <div className="iv-group" data-testid="iv-build">
        <p className="muted small">Each container you look inside has a part of its own in the list, and a draft of its own.</p>
        {next && (
          <div className="row">
            <button type="button" className={section.counts.left === 0 ? "primary" : undefined} onClick={() => void go(interviewPath(next.id, nextOpen(next, null)))} data-testid="iv-go-next">
              {goOnText(next)}
            </button>
          </div>
        )}
      </div>
    );
  }
  if (v.locked && !section.draft && !built) return null;
  const why = section.blocked ?? (section.ready === 0 ? (section.idle ?? "There is no answer to make a draft of yet.") : null);
  const run = async () => {
    if (busy || why) return;
    v.hush();
    setBuilt(null);
    const r = await iv.build(section.id);
    if (!r) return;
    // The button is gone now: the focus goes to what came of it.
    flushSync(() => setBuilt(r));
    box.current?.focus();
    onBuilt();
  };
  return (
    <div className="iv-group" data-testid="iv-build">
      {section.draft && !built ? (
        <>
          <p>The draft “{section.draft.title}” made from these answers is open. Review it, then apply it or discard it.</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => v.onOpenDraft(section.draft!.draftId)} data-testid="iv-open-draft">
              Open the draft
            </button>
          </div>
        </>
      ) : (
        !built &&
        !v.locked && (
          <>
            <div className="row wrap">
              <button
                type="button"
                className={section.counts.left === 0 ? "primary" : undefined}
                onClick={() => void run()}
                aria-disabled={busy || why !== null || undefined}
                aria-busy={iv.busy === "build"}
                aria-describedby="iv-build-why"
                data-testid="iv-build-run"
              >
                {iv.busy === "build" ? "Building…" : "Build the draft"}
              </button>
              {!why && <span className="muted small">{plural(section.ready, "answer")} ready</span>}
            </div>
            <p className="muted small" id="iv-build-why">
              {why ?? buildText(section, data.sections!)}
            </p>
          </>
        )
      )}
      {failed && (
        <>
          <Refused failed={failed} what="No draft was made" link={cardLink} onRetry={() => void run()} />
          {failed.draftId && (
            <button type="button" onClick={() => v.onOpenDraft(failed.draftId!)}>
              Open that draft
            </button>
          )}
        </>
      )}
      {built && (
        <div ref={box} tabIndex={-1} className="iv-built">
          <ResultNotice result={built} onOpenDraft={v.onOpenDraft} onOpenChecklist={onOpenChecklist} />
          <Built built={built} cardLink={cardLink} />
        </div>
      )}
    </div>
  );
}

/** What a build did with the answers, beside what the draft holds. */
function Built({ built, cardLink }: { built: InterviewBuildResult; cardLink(card: string): ReactNode }) {
  const fold = (id: string, title: string, items: ReactNode[], open = false) =>
    items.length > 0 && (
      <details className="import-details" open={open} data-testid={`iv-built-${id}`}>
        <summary>
          {title} ({items.length})
        </summary>
        <ul>
          {items.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      </details>
    );
  return (
    <div data-testid="iv-built">
      <p className="small">
        {plural(built.accepted, "item is", "items are")} accepted, because a person approved {built.accepted === 1 ? "it" : "them"} here.
        {built.pending > 0 &&
          ` ${plural(built.pending, "item waits", "items wait")} for your look in the draft: approved with “Approve all of these”, but dp could not check ${built.pending === 1 ? "it" : "them"}.`}
      </p>
      {fold(
        "held",
        "Answers that are not in the draft",
        built.held.map((h) => (
          <>
            {cardLink(h.card)}: {h.why}
          </>
        )),
        true,
      )}
      {fold("unchecked", "Accepted, but dp could not check", built.unchecked)}
      {fold(
        "unchanged",
        "In the model already",
        built.unchanged.map((c) => cardLink(c)),
      )}
    </div>
  );
}
