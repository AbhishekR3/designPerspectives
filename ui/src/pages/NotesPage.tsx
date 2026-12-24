/**
 * Notes (Wave 2a): a page over the diagram listing every object note and every sticky note of the model version
 * shown, grouped by level, with a search. Showing a note goes to the object or the sticky on its diagram. It reads
 * only, so it works in a read-only server, in a draft and in a static export.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { Icon } from "../common/icons";
import { Markdown } from "../common/Markdown";
import { errorMessage } from "../common/notify";
import { dialogOpen } from "../panels/formParts";
import type { AppState, NoteObject, NoteObjectLevel, NoteSticky, NotesResponse } from "../types";

const GROUPS: { level: NoteObjectLevel; title: string }[] = [
  { level: "landscape", title: "Landscape and context" },
  { level: "container", title: "Containers" },
  { level: "component", title: "Components" },
  { level: "relationship", title: "Relationships" },
];

interface Props {
  state: AppState;
  onClose(): void;
  /** Show an element or relationship on its diagram (closes the page). */
  onReveal(id: string): void;
  /** Open the diagram that holds a sticky note and show the note. */
  onOpenSticky(diagram: string, id: string): void;
}

function Row({ id, title, sub, text, show }: { id: string; title: string; sub?: string; text: string; show(): void }) {
  return (
    <li className="notes-row" data-testid={`notes-row-${id}`}>
      <button className="ghost notes-show" onClick={show} title="Show on the diagram" aria-label={`Show ${title}${sub ? `, ${sub}` : ""}`}>
        <span className="notes-name">{title}</span>
        {sub && <span className="muted small">{sub}</span>}
      </button>
      <Markdown text={text} links className="notes-body" />
    </li>
  );
}

export function NotesPage({ state, onClose, onReveal, onOpenSticky }: Props) {
  const [notes, setNotes] = useState<NotesResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    api
      .notes()
      .then((n) => live && (setNotes(n), setLoadError(null)))
      .catch((e) => live && setLoadError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [state.version]);

  // Escape closes the page. Taken on the way down, as on the Findings page: the app's own Escape would mark the key as used.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || dialogOpen()) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t !== document.body && !root.current?.contains(t) && !t?.closest('[data-testid="notes-btn"]')) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const q = query.trim().toLowerCase();
  const objects = useMemo(() => (notes?.objects ?? []).filter((o: NoteObject) => !q || o.name.toLowerCase().includes(q) || o.text.toLowerCase().includes(q)), [notes, q]);
  const stickies = useMemo(
    () => (notes?.stickies ?? []).filter((s: NoteSticky) => !q || s.title.toLowerCase().includes(q) || (s.onName ?? "").toLowerCase().includes(q) || s.sticky.text.toLowerCase().includes(q)),
    [notes, q],
  );
  const total = (notes?.objects.length ?? 0) + (notes?.stickies.length ?? 0);
  const shown = objects.length + stickies.length;
  const byDiagram = useMemo(() => {
    const m = new Map<string, NoteSticky[]>();
    for (const s of stickies) m.set(s.diagram, [...(m.get(s.diagram) ?? []), s]);
    return [...m.entries()];
  }, [stickies]);

  return (
    <div ref={root} className="page" data-testid="notes-page">
      <header className="page-head">
        <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="notes-close">
          <Icon name="back" size={14} /> Diagram
        </button>
        <h1>
          Notes <span className="muted">{total}</span>
        </h1>
        <span className="muted small page-sub">{state.model.ref === "main" ? "Main model" : state.model.title}</span>
        <span className="grow" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search notes" aria-label="Search notes" data-testid="notes-search" />
        <span className="muted small" aria-live="polite" data-testid="notes-count">
          {q ? `${shown} of ${total}` : `${total} ${total === 1 ? "note" : "notes"}`}
        </span>
      </header>
      <div className="notes-body-wrap">
        {loadError && <p className="error">{loadError}</p>}
        {!notes && !loadError && <p className="muted">Loading notes…</p>}
        {notes && total === 0 && (
          <div className="empty-start" data-testid="notes-empty">
            <h2>No notes yet</h2>
            <p>Add a note in the panel of a box or line, or put a sticky note on a diagram. They are all listed here.</p>
          </div>
        )}
        {notes && total > 0 && shown === 0 && <p className="muted">No note matches “{query}”.</p>}
        {GROUPS.map((g) => {
          const list = objects.filter((o) => o.level === g.level);
          if (!list.length) return null;
          return (
            <section key={g.level} className="notes-group" aria-labelledby={`notes-h-${g.level}`} data-testid={`notes-group-${g.level}`}>
              <h2 id={`notes-h-${g.level}`}>
                {g.title} <span className="muted">{list.length}</span>
              </h2>
              <ul>
                {list.map((o) => (
                  <Row key={o.id} id={o.id} title={o.name} text={o.text} show={() => onReveal(o.id)} />
                ))}
              </ul>
            </section>
          );
        })}
        {byDiagram.length > 0 && (
          <section className="notes-group" aria-labelledby="notes-h-stickies" data-testid="notes-group-stickies">
            <h2 id="notes-h-stickies">
              Sticky notes on diagrams <span className="muted">{stickies.length}</span>
            </h2>
            {byDiagram.map(([diagram, list]) => (
              <div key={diagram} className="notes-diagram">
                <h3>{list[0]!.title}</h3>
                <ul>
                  {list.map((s) => (
                    <Row
                      key={s.sticky.id}
                      id={s.sticky.id}
                      title={`Sticky note on ${s.title}`}
                      sub={s.onName ? `stuck to ${s.onName}` : undefined}
                      text={s.sticky.text}
                      show={() => onOpenSticky(diagram, s.sticky.id)}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
