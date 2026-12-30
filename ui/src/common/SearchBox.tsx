import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useModalBehavior } from "../panels/formParts";
import { useFind, useFindKind } from "../hooks/useFind";
import { isExport } from "../exportMode";
import type { AppState } from "../types";
import { encodePart } from "./encodePart";
import { Icon, iconFor } from "./icons";
import { EmptyNote } from "./Empty";
import { plural } from "./plural";
import { SaidLater } from "./SaidLater";
import {
  answersFor,
  askedFor,
  exactFirst,
  idleGroups,
  instantGroups,
  laterGroups,
  noneOf,
  noRows,
  oneKind,
  rowsIn,
  saidOfGroups,
  searchIndex,
  showAll,
  type SearchRow,
  type SearchTarget,
} from "./searchRows";
import { Technologies } from "./TechLogo";
import { VisibleOnly } from "./Visibility";

/** The longest text that the server searches for (`GET /api/find`). */
const TEXT_MAX = 500;
/** Rows drawn of one kind to begin with, and with each step down: a large model has thousands of lines. */
const DRAWN = 100;
/** The next ones are drawn when the end is this near: in pixels, and in rows below the one that the keyboard is on. */
const NEAR_PX = 800;
const NEAR_ROWS = 20;

const NO_PAGES: readonly string[] = [];

/**
 * Ctrl/Cmd+K: one search over everything in the version shown (CAN-14). A modal dialog: focus stays inside and returns on close
 * (useModalBehavior). The field keeps the focus and the list below it is a listbox: the arrow keys choose a row and Enter opens it.
 *
 * What the page knows shows at once; the server's answers add rows below it, and above it what is called exactly what was typed. The chosen
 * row is kept by its name, so an answer never puts another one in its place, and for a person who went to it, it stays where it is on screen.
 *
 * Beside the heading of a group that has more, a button shows everything of that kind alone, in the same box (`only`). A listbox holds
 * options and nothing else, so the buttons stand after it in the document, and the styles put each into the place of its heading.
 */
export function SearchBox({
  state,
  recent,
  here,
  roles,
  hidePages = NO_PAGES,
  onClose,
  onGo,
}: {
  state: AppState;
  /** The keys of the diagrams that were opened last, newest first. */
  recent: readonly string[];
  /** The diagram on screen. */
  here: string | null;
  /** The page with the roles is for this person. */
  roles: boolean;
  /** Pages not offered here (e.g. the reference notes in a static export that has none). */
  hidePages?: readonly string[];
  onClose(): void;
  /** Open what a row stands for. */
  onGo(target: SearchTarget): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const uid = useId();
  const [typed, setTyped] = useState("");
  /** A character is still being composed with an input method: nothing is asked, and its Enter is not ours. */
  const [composing, setComposing] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  /** The one kind that is shown, and the text for which it was opened. */
  const [only, setOnly] = useState<{ id: string; at: string } | null>(null);
  const [drawn, setDrawn] = useState(DRAWN);
  /** All kinds came back by the button or Escape, and nothing was typed since. */
  const [cameBack, setCameBack] = useState(false);
  const text = typed.trim();
  const off = composing || isExport();

  // While one kind is shown the search over all of them stays at the text it was left with, so that the way back is there at once.
  const whole = useFind(only ? only.at : text, off);
  const asks = only ? askedFor(only.id) : null;
  /** The page has all of that kind itself, or the search over all kinds brought it. */
  const known = !!only && (!asks || (only.at === text && (asks === "files" ? whole.answer.filesDone : whole.answer.hitsDone) && answersFor(only.id, whole.answer)));
  const alone = useFindKind(text, asks && only ? only.id : null, only?.at, off || known);
  const searching = only ? !known && alone.searching : whole.searching;
  const error = only ? (known ? null : alone.answer.error) : whole.answer.error;

  const index = useMemo(() => searchIndex(state, iconFor), [state]);
  const instant = useMemo(() => (text && !only ? instantGroups(index, text, hidePages) : null), [index, text, only, hidePages]);
  const shows = useMemo(() => ({ roles, reference: !hidePages.includes("reference") }), [roles, hidePages]);
  const groups = useMemo(() => {
    if (only) return [];
    return instant ? exactFirst([...instant.groups, ...laterGroups(index, text, whole.answer, instant.found, shows)], text) : idleGroups(index, recent, here);
  }, [only, instant, index, text, whole.answer, shows, recent, here]);
  const kind = useMemo(() => {
    if (!only) return null;
    const came = alone.answer.done && !alone.answer.error;
    // Until the answer comes, and when none does, there is what the search over all kinds found for this text.
    return oneKind(index, text, only.id, known || (!came && only.at === text) ? whole.answer : alone.answer, known || came, shows, hidePages);
  }, [only, known, alone.answer, whole.answer, index, text, shows, hidePages]);
  const rows = useMemo(() => kind?.rows ?? groups.flatMap((g) => g.rows), [kind, groups]);
  const at = Math.max(
    0,
    rows.findIndex((r) => r.id === chosen),
  );
  const current = rows[at];
  // The first row is chosen by its name too, so that it stays the one that Enter opens.
  useEffect(() => {
    if (current && current.id !== chosen) setChosen(current.id);
  }, [current, chosen]);

  const optionId = (r: SearchRow) => `${uid}${encodePart(r.id)}`;
  /** The person went to a row since the text changed, by key or by pointer. */
  const went = useRef(false);
  /** The chosen row as it stood in the list after the last render. */
  const stood = useRef<{ id: string; top: number } | null>(null);
  /** Where the list goes with the next render, when it shows something else. */
  const goTo = useRef<number | null>(null);
  /** How tall the list was when it last had rows: a list that waits for the next ones keeps its place. */
  const tall = useRef(0);
  useLayoutEffect(() => {
    const box = list.current;
    const row = current && document.getElementById(optionId(current));
    const now = row ? { id: current.id, top: row.offsetTop } : null;
    if (box && goTo.current !== null) box.scrollTop = goTo.current;
    // Rows came in above it: the list scrolls by as much, so that what the person looks at does not move.
    else if (went.current && now && stood.current?.id === now.id && box) box.scrollTop += now.top - stood.current.top;
    goTo.current = null;
    stood.current = now;
    if (box && now) tall.current = box.offsetHeight;
    // A button that had the focus is gone.
    if (document.activeElement === document.body) field.current?.focus();
  });
  const choose = (i: number) => {
    const row = rows[Math.min(rows.length - 1, Math.max(0, i))];
    if (!row) return;
    went.current = true;
    setChosen(row.id);
    // The heading above the first row comes into sight with it.
    if (row === rows[0]) list.current?.scrollTo(0, 0);
    else document.getElementById(optionId(row))?.scrollIntoView({ block: "nearest" });
  };
  /** Where the pointer was seen last. Rows that move under a pointer that stands still choose nothing. */
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const pointAt = useCallback((e: React.MouseEvent, row: SearchRow) => {
    const was = pointer.current;
    pointer.current = { x: e.clientX, y: e.clientY };
    if (!was || (was.x === e.clientX && was.y === e.clientY)) return;
    went.current = true;
    setChosen(row.id);
  }, []);

  /** What the list of all kinds looked like when it was left. */
  const left = useRef({ chosen, went: false, top: 0 });
  const show = (id: string | null, from: { chosen: string | null; went: boolean; top: number }) => {
    setOnly(id === null ? null : { id, at: text });
    setChosen(from.chosen);
    setDrawn(DRAWN);
    went.current = from.went;
    goTo.current = from.top;
    field.current?.focus();
  };
  const open = (id: string) => {
    left.current = { chosen, went: went.current, top: list.current?.scrollTop ?? 0 };
    setCameBack(false);
    show(id, { chosen: null, went: false, top: 0 });
  };
  const back = () => {
    setCameBack(true);
    show(null, only?.at === text ? left.current : { chosen: null, went: false, top: 0 });
  };
  const box = useModalBehavior(only ? back : onClose);

  // The rows that are drawn: the one that the keyboard is on is always among them.
  const near = kind ? rows.slice(0, Math.max(drawn, at + NEAR_ROWS)) : rows;
  const said = searching ? "Still searching…" : error ? `Not everything could be searched. ${error}` : null;
  const count = !text || !rows.length ? "" : kind ? kind.heading : plural(rowsIn(groups), "result");
  const told = kind ? `${kind.heading}. Only these are listed` : `${cameBack ? "All kinds are listed again. " : ""}${saidOfGroups(groups)}`;
  const nothing = rows.length > 0 || groups.length > 0 || searching || composing || error ? null : kind ? noneOf(kind, typed, !!state.partial) : noRows(typed, !!state.partial, isExport());
  const waits = !!kind && !rows.length && searching;
  const { note } = known ? whole.answer : only ? alone.answer : whole.answer;
  const keep = (e: React.MouseEvent) => e.preventDefault();
  const option = (r: SearchRow, i: number) => (
    <Option key={r.id} row={r} id={optionId(r)} on={r === current} place={kind ? i + 1 : undefined} of={kind ? rows.length : undefined} onPoint={pointAt} onGo={onGo} />
  );
  return (
    <div className="modal-backdrop top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search-box" role="dialog" aria-modal="true" aria-label="Search" tabIndex={-1} ref={box}>
        <div className="search-input">
          <Icon name="search" />
          <input
            autoFocus
            ref={field}
            value={typed}
            maxLength={TEXT_MAX}
            placeholder={isExport() ? "Find an element, line, diagram, flow or page…" : "Find anything in this project…"}
            aria-label="Search"
            aria-describedby={kind ? `${uid}only` : undefined}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={rows.length > 0}
            aria-controls={rows.length ? `${uid}list` : undefined}
            aria-activedescendant={current ? optionId(current) : undefined}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setTyped(e.target.value);
              setChosen(null);
              setDrawn(DRAWN);
              setCameBack(false);
              if (!e.target.value.trim()) setOnly(null);
              went.current = false;
              list.current?.scrollTo(0, 0);
            }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onKeyDown={(e) => {
              // 229: in Safari the Enter that ends a composition comes after its end.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "ArrowDown") choose(at + 1);
              else if (e.key === "ArrowUp") choose(at - 1);
              else if (e.key !== "Enter") return;
              // A key held down does not open what came into the list meanwhile.
              else if (current && !e.repeat) onGo(current.target);
              e.preventDefault();
            }}
            data-testid="search-input"
          />
          <button type="button" className="icon ghost" onClick={onClose} aria-label="Close the search" title={only ? "Close the search" : "Close the search (Esc)"} data-testid="search-close">
            <Icon name="close" size={14} />
          </button>
        </div>
        {kind && (
          <div className="search-only">
            <span id={`${uid}only`} data-testid="search-only">
              {kind.heading}
            </span>
            <button type="button" className="link" onMouseDown={keep} onClick={back} title="Back to all kinds (Esc)" data-testid="search-back">
              <Icon name="back" size={13} />
              Back to all kinds
            </button>
          </div>
        )}
        {(rows.length > 0 || groups.length > 0) && (
          <div
            className="search-results"
            ref={list}
            tabIndex={-1}
            onScroll={(e) => {
              const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
              if (near.length < rows.length && scrollHeight - scrollTop - clientHeight < NEAR_PX) setDrawn(near.length + DRAWN);
            }}
            data-testid="search-results"
          >
            <div
              className={kind ? undefined : "search-groups"}
              role={rows.length ? "listbox" : undefined}
              id={`${uid}list`}
              aria-label={kind || !rows.length ? undefined : "Results"}
              aria-labelledby={kind ? `${uid}only` : undefined}
              style={{ gridRow: `1 / span ${Math.max(1, groups.length)}` }}
            >
              {kind
                ? near.map(option)
                : groups.map((g) => (
                    <div role={g.rows.length ? "group" : "presentation"} aria-labelledby={g.rows.length ? `${uid}${g.id}` : undefined} key={g.id} data-testid={`search-group-${g.id}`}>
                      <div className="search-group-head" id={`${uid}${g.id}`} role="presentation">
                        {g.title}
                      </div>
                      {g.rows.map(option)}
                    </div>
                  ))}
            </div>
            {text &&
              groups.map((g, i) => {
                const all = showAll(g);
                return (
                  all && (
                    <div className="search-all" style={{ gridRow: i + 1 }} key={g.id}>
                      <button type="button" className="link" onMouseDown={keep} onClick={() => open(g.id)} aria-label={`${all}: ${g.title}`} data-testid={`search-all-${g.id}`}>
                        {all}
                      </button>
                    </div>
                  )
                );
              })}
          </div>
        )}
        {waits && <div className="search-results" style={{ height: tall.current }} data-testid="search-waits" />}
        {nothing && (
          <EmptyNote pad testId="search-empty">
            {nothing}
          </EmptyNote>
        )}
        {note && (!only || asks === "files") && <p className="search-foot muted small">{note}</p>}
        {/* It changes with every pause between two letters, so it is not read out by itself: the line after it says what the search came to. */}
        <p role="status" aria-live="off" className={said ? `search-foot small ${error ? "error-text" : "muted"}` : "visually-hidden"} data-testid="search-status">
          {said ?? count}
        </p>
        <SaidLater of={`${only?.id ?? ""} ${text}`} text={said ?? nothing ?? (count && told)} testId="search-said" />
        {state.partial && (
          <p className="search-foot">
            <VisibleOnly on testId="search-visible-only" />
          </p>
        )}
      </div>
    </div>
  );
}

/** One row. It draws itself anew only when something of it changed: of one kind there can be thousands, and each arrow key changes two. */
const Option = memo(function Option({
  row: r,
  id,
  on,
  place,
  of,
  onPoint,
  onGo,
}: {
  row: SearchRow;
  id: string;
  on: boolean;
  /** Which of how many it is, said where not every row is drawn. */
  place: number | undefined;
  of: number | undefined;
  onPoint(e: React.MouseEvent, row: SearchRow): void;
  onGo(target: SearchTarget): void;
}) {
  return (
    <button
      type="button"
      role="option"
      id={id}
      tabIndex={-1}
      aria-selected={on}
      aria-posinset={place}
      aria-setsize={of}
      className={[on ? "on" : "", r.under ? "under" : ""].filter(Boolean).join(" ")}
      onMouseDown={(e) => e.preventDefault()}
      onMouseMove={(e) => onPoint(e, r)}
      onClick={() => onGo(r.target)}
      title={`${r.label}: ${r.where}`}
      data-testid={r.testId}
    >
      {r.under ? (
        <span className="visually-hidden">{r.label}</span>
      ) : (
        <>
          <Icon name={r.icon} size={15} />
          <span className="truncate">{r.label}</span>
          <span className="muted small truncate search-kind">
            {r.kind}
            {!!r.technologies?.length && (
              <>
                {" · "}
                <Technologies names={r.technologies} />
              </>
            )}
          </span>
        </>
      )}
      <span className="muted small truncate search-where">{r.where}</span>
    </button>
  );
});
