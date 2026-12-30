import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useModalBehavior } from "../panels/formParts";
import { useFind } from "../hooks/useFind";
import { isExport } from "../exportMode";
import type { AppState } from "../types";
import { encodePart } from "./encodePart";
import { Icon, iconFor } from "./icons";
import { EmptyNote } from "./Empty";
import { plural } from "./plural";
import { SaidLater } from "./SaidLater";
import { exactFirst, idleGroups, instantGroups, laterGroups, noRows, searchIndex, type SearchRow, type SearchTarget } from "./searchRows";
import { Technologies } from "./TechLogo";
import { VisibleOnly } from "./Visibility";

/** The longest text that the server searches for (`GET /api/find`). */
const TEXT_MAX = 500;

/**
 * Ctrl/Cmd+K: one search over everything in the version shown (CAN-14). A modal dialog: focus stays inside and returns on close
 * (useModalBehavior). The field keeps the focus and the list below it is a listbox: the arrow keys choose a row and Enter opens it.
 *
 * What the page knows shows at once; the server's answers add rows below it, and above it what is called exactly what was typed. The chosen
 * row is kept by its name, so an answer never puts another one in its place, and for a person who went to it, it stays where it is on screen.
 */
export function SearchBox({
  state,
  recent,
  here,
  roles,
  hidePages = [],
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
  const box = useModalBehavior(onClose);
  const list = useRef<HTMLDivElement>(null);
  const uid = useId();
  const [typed, setTyped] = useState("");
  /** A character is still being composed with an input method: nothing is asked, and its Enter is not ours. */
  const [composing, setComposing] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const text = typed.trim();
  const { answer, searching, error } = useFind(text, composing || isExport());

  const index = useMemo(() => searchIndex(state, iconFor), [state]);
  const instant = useMemo(() => (text ? instantGroups(index, text, hidePages) : null), [index, text, hidePages]);
  const groups = instant
    ? exactFirst([...instant.groups, ...laterGroups(index, text, answer, instant.found, { roles, reference: !hidePages.includes("reference") })], text)
    : idleGroups(index, recent, here);
  const rows = groups.flatMap((g) => g.rows);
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
  useLayoutEffect(() => {
    const row = current && document.getElementById(optionId(current));
    const now = row ? { id: current.id, top: row.offsetTop } : null;
    // Rows came in above it: the list scrolls by as much, so that what the person looks at does not move.
    if (went.current && now && stood.current?.id === now.id && list.current) list.current.scrollTop += now.top - stood.current.top;
    stood.current = now;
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
  const pointAt = (e: React.MouseEvent, row: SearchRow) => {
    const was = pointer.current;
    pointer.current = { x: e.clientX, y: e.clientY };
    if (!was || (was.x === e.clientX && was.y === e.clientY)) return;
    went.current = true;
    setChosen(row.id);
  };

  const said = searching ? "Still searching…" : error ? `Not everything could be searched. ${error}` : null;
  /** The server sends its best matches, and when there are more dp does not know how many. */
  const more = !answer.all && rows.length > 0 ? "There are more matches than are listed here. Another word narrows them down." : "";
  const count = text && rows.length ? [plural(rows.length, "result"), more].filter(Boolean).join(". ") : "";
  const nothing = rows.length === 0 && !searching && !composing && !error ? noRows(typed, !!state.partial, isExport()) : null;
  return (
    <div className="modal-backdrop top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search-box" role="dialog" aria-modal="true" aria-label="Search" tabIndex={-1} ref={box}>
        <div className="search-input">
          <Icon name="search" />
          <input
            autoFocus
            value={typed}
            maxLength={TEXT_MAX}
            placeholder={isExport() ? "Find an element, line, diagram, flow or page…" : "Find anything in this project…"}
            aria-label="Search"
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
          <button type="button" className="icon ghost" onClick={onClose} aria-label="Close the search" title="Close the search (Esc)" data-testid="search-close">
            <Icon name="close" size={14} />
          </button>
        </div>
        {rows.length > 0 && (
          <div className="search-results" role="listbox" id={`${uid}list`} aria-label="Results" ref={list} data-testid="search-results">
            {groups.map((g) => (
              <div role="group" aria-labelledby={`${uid}${g.id}`} key={g.id} data-testid={`search-group-${g.id}`}>
                <div className="search-group-head" id={`${uid}${g.id}`} role="presentation">
                  <span>{g.title}</span>
                  {g.more > 0 && <span className="search-more">{g.more} more match</span>}
                </div>
                {g.rows.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    role="option"
                    id={optionId(r)}
                    tabIndex={-1}
                    aria-selected={r === current}
                    className={r === current ? "on" : ""}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseMove={(e) => pointAt(e, r)}
                    onClick={() => onGo(r.target)}
                    title={`${r.label}: ${r.where}`}
                    data-testid={r.testId}
                  >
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
                    <span className="muted small truncate search-where">{r.where}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
        {nothing && (
          <EmptyNote pad testId="search-empty">
            {nothing}
          </EmptyNote>
        )}
        {more && (
          <p className="search-foot muted small" data-testid="search-more-than-listed">
            {more}
          </p>
        )}
        {answer.note && <p className="search-foot muted small">{answer.note}</p>}
        {/* It changes with every pause between two letters, so it is not read out by itself: the line after it says what the search came to. */}
        <p role="status" aria-live="off" className={said ? `search-foot small ${error ? "error-text" : "muted"}` : "visually-hidden"} data-testid="search-status">
          {said ?? count}
        </p>
        <SaidLater of={text} text={said ?? nothing ?? count} testId="search-said" />
        {state.partial && (
          <p className="search-foot">
            <VisibleOnly on testId="search-visible-only" />
          </p>
        )}
      </div>
    </div>
  );
}
