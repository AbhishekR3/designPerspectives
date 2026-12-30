/**
 * Sticky notes on the canvas (REC-03, Wave 2a): the short Markdown cards stored on the diagram (`dp.stickies`), drawn
 * in a `ViewportPortal` so they pan and zoom with the diagram but take no part in layout, line routing, selection
 * boxes or the image export (like the comment notes, CanvasNotes.tsx).
 *
 * A card is pale yellow, so it is told apart from a comment note. Drag it to move it: the drop is saved once, and what
 * is under the pointer decides what it is stuck to (on a box or a line it sticks and follows it, on empty canvas it is
 * free). Double-click or Enter edits it in place; Delete asks first. Without the right to change the model the cards
 * are only drawn.
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ViewportPortal, useReactFlow, useStore, useStoreApi } from "@xyflow/react";
import { api } from "../api";
import { Composer } from "../common/comments";
import { Markdown } from "../common/Markdown";
import { dropTarget, pointOf, type AnchorSpace } from "./anchors";
import { useAnchorSpace, useStickyUi } from "./stickyState";
import type { Diagram, Pt, Sticky } from "../types";

/** Width of a card in canvas units; the height follows the text. */
export const STICKY_W = 200;
const DRAG_SLOP = 4;
/** A card is never drawn smaller than this fraction of its size on screen. */
const MIN_SCALE = 0.75;
const EDITOR_W = 300;
const EDITOR_H = 230;
const round = (n: number) => Math.round(n);

interface Place {
  x: number;
  y: number;
  on?: string;
}
interface Gesture {
  id: string;
  pointerId: number;
  start: Pt;
  offset: Pt;
  moved: boolean;
  pos: Pt;
  pointer: Pt;
}

/** What a sticky is stuck to, in words (for labels and the list). */
export function stuckTo(diagram: Diagram, on: string | undefined): string {
  if (!on) return "on the diagram";
  const n = diagram.nodes.find((x) => x.id === on);
  if (n) return `stuck to ${n.name}`;
  const e = diagram.edges.find((x) => x.id === on);
  if (e) return `stuck to the line ${e.description || "between two boxes"}`;
  return "on the diagram";
}

export function CanvasStickies({ diagram }: { diagram: Diagram }) {
  const ui = useStickyUi();
  const rf = useReactFlow();
  const storeApi = useStoreApi();
  const zoom = useStore((s) => s.transform[2]);
  const { space, spaceNow } = useAnchorSpace(diagram);
  const [drag, setDrag] = useState<{ id: string; pos: Pt } | null>(null);
  /** Places saved but not yet read back, so a card does not jump to its old place while the save is on its way. */
  const [pending, setPending] = useState<Record<string, Place>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const handled = useRef(0);
  const saves = useRef<Record<string, number>>({});
  const stickies = diagram.stickies ?? [];
  const canEdit = ui.can;
  const scale = Math.max(1, MIN_SCALE / zoom);

  const placeOf = (s: Sticky): Place => pending[s.id] ?? { x: s.x, y: s.y, on: s.on };
  const posOf = (s: Sticky): Pt => (drag?.id === s.id ? drag.pos : pointOf(space, placeOf(s).on, placeOf(s)));

  // A request from the list: pan to the card, focus it, and open it for editing when asked.
  useEffect(() => {
    const f = ui.focus;
    if (!f || f.seq === handled.current) return;
    const s = stickies.find((x) => x.id === f.id);
    if (!s) return;
    handled.current = f.seq;
    const p = pointOf(spaceNow(), s.on, s);
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    void rf.setCenter(p.x + STICKY_W / 2, p.y + 30, { zoom: rf.getZoom(), duration: still ? 0 : 200 });
    if (f.edit && canEdit) setEditing(s.id);
    else
      window.setTimeout(() => {
        const el = storeApi.getState().domNode?.querySelector<HTMLElement>(`[data-sticky-id="${CSS.escape(s.id)}"]`);
        el?.focus({ preventScroll: true });
      }, 250);
    // Runs at every render but acts once per request (`handled`), so a card that arrives after the request is still shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.focus, stickies]);

  // The place of a new card: the point it was asked for, or the centre of what is on screen.
  const draft = ui.draft && ui.draft.key === diagram.key ? ui.draft : null;
  const draftAt = useMemo<Pt | null>(() => {
    if (!draft) return null;
    if (draft.x === null || draft.y === null) {
      const r = storeApi.getState().domNode?.getBoundingClientRect();
      const p = r ? rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { x: 0, y: 0 };
      return { x: round(p.x - STICKY_W / 2), y: round(p.y - 30) };
    }
    return { x: draft.x, y: draft.y };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- worked out once per draft, not as the view moves
  }, [draft]);
  const draftPoint = draft && draftAt ? pointOf(space, draft.on, draftAt) : null;
  const editorShift = (p: Pt) => {
    const r = storeApi.getState().domNode?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    const s = rf.flowToScreenPosition(p);
    return { x: Math.min(0, r.right - 12 - (s.x + EDITOR_W)), y: Math.min(0, r.bottom - 12 - (s.y + EDITOR_H)) };
  };

  const save = async (s: Sticky, to: { on: string | null; x: number; y: number }) => {
    const n = (saves.current[s.id] = (saves.current[s.id] ?? 0) + 1);
    setPending((p) => ({ ...p, [s.id]: { x: to.x, y: to.y, ...(to.on ? { on: to.on } : {}) } }));
    await ui.mutate(() => api.updateSticky(diagram.key, s.id, { x: to.x, y: to.y, on: to.on }));
    if (saves.current[s.id] === n) {
      setPending((p) => {
        const rest = { ...p };
        delete rest[s.id];
        return rest;
      });
    }
  };

  const flowAt = (e: { clientX: number; clientY: number }) => rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
  const down = (e: PointerEvent<HTMLElement>, s: Sticky) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (!canEdit || (e.target as HTMLElement).closest("a, button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = posOf(s);
    const f = flowAt(e);
    gesture.current = { id: s.id, pointerId: e.pointerId, start: { x: e.clientX, y: e.clientY }, offset: { x: f.x - p.x, y: f.y - p.y }, moved: false, pos: p, pointer: f };
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (!g.moved && Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) < DRAG_SLOP) return;
    g.moved = true;
    const f = flowAt(e);
    g.pointer = f;
    g.pos = { x: round(f.x - g.offset.x), y: round(f.y - g.offset.y) };
    setDrag({ id: g.id, pos: g.pos });
  };
  const up = (e: PointerEvent<HTMLElement>, s: Sticky) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gesture.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (g.moved) {
      // The pointer decides what it sticks to: a box or line under it, else the canvas.
      void save(s, dropTarget(spaceNow() as AnchorSpace, g.pos, g.pointer));
      setDrag(null);
    }
  };
  const cancel = (e: PointerEvent<HTMLElement>) => {
    if (gesture.current?.pointerId === e.pointerId) {
      gesture.current = null;
      setDrag(null);
    }
  };
  const key = (e: KeyboardEvent<HTMLElement>, s: Sticky) => {
    if (!canEdit) return;
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      setEditing(s.id);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      void ui.remove(s.id);
    }
  };

  if (stickies.length === 0 && !draft) return null;
  const editorStyle = (p: Pt) => {
    const sh = editorShift(p);
    return { transform: `translate(${p.x}px, ${p.y}px) scale(${1 / zoom}) translate(${sh.x}px, ${sh.y}px)` };
  };
  return (
    <ViewportPortal>
      <div className="canvas-stickies" data-testid="canvas-stickies">
        {stickies.map((s) => {
          const p = posOf(s);
          if (editing === s.id) {
            return (
              <div
                key={s.id}
                className="canvas-sticky-editor nopan nodrag nowheel"
                style={editorStyle(p)}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.stopPropagation()}
                data-testid={`sticky-editor-${s.id}`}
              >
                <Composer
                  initial={s.text}
                  autoFocus
                  submitLabel="Save"
                  placeholder="Write the sticky note (Markdown)…"
                  testId={`sticky-edit-${s.id}`}
                  attach={ui.attach ? "insert" : false}
                  onSubmit={(text) => ui.mutate(() => api.updateSticky(diagram.key, s.id, { text }))}
                  onCancel={() => setEditing(null)}
                />
              </div>
            );
          }
          return (
            <div
              key={s.id}
              className={`canvas-sticky nopan nodrag${canEdit ? " movable" : ""}${drag?.id === s.id ? " dragging" : ""}`}
              data-sticky-id={s.id}
              data-on={placeOf(s).on ?? ""}
              data-testid={`sticky-${s.id}`}
              data-spot={`sticky:${s.id}`}
              role="group"
              tabIndex={0}
              aria-label={`Sticky note, ${stuckTo(diagram, placeOf(s).on)}: ${s.text.slice(0, 80)}.${canEdit ? " Enter edits it, Delete removes it." : ""}`}
              style={{ transform: `translate(${p.x}px, ${p.y}px) scale(${scale})`, width: STICKY_W }}
              onPointerDown={(e) => down(e, s)}
              onPointerMove={move}
              onPointerUp={(e) => up(e, s)}
              onPointerCancel={cancel}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (canEdit) setEditing(s.id);
              }}
              onKeyDown={(e) => key(e, s)}
            >
              <div className="canvas-sticky-head">
                <span className="canvas-sticky-tag">Sticky note</span>
                {canEdit && (
                  <span className="canvas-sticky-actions">
                    <button className="ghost small" onClick={() => setEditing(s.id)} aria-label="Edit this sticky note" data-testid={`sticky-edit-btn-${s.id}`}>
                      Edit
                    </button>
                    <button className="ghost small" onClick={() => void ui.remove(s.id)} aria-label="Delete this sticky note" data-testid={`sticky-delete-${s.id}`}>
                      Delete
                    </button>
                  </span>
                )}
              </div>
              <Markdown text={s.text} links className="canvas-sticky-text" />
            </div>
          );
        })}
        {draft && draftPoint && (
          <div
            className="canvas-sticky-editor nopan nodrag nowheel"
            style={editorStyle(draftPoint)}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
            data-testid="canvas-sticky-composer"
          >
            <Composer
              autoFocus
              submitLabel="Add sticky note"
              placeholder="Write the sticky note (Markdown)…"
              testId="new-sticky"
              attach={ui.attach ? "insert" : false}
              onSubmit={(text) => ui.mutate(() => api.addSticky(diagram.key, { text, x: draftAt!.x, y: draftAt!.y, ...(draft.on ? { on: draft.on } : {}) }))}
              onCancel={ui.endDraft}
            />
          </div>
        )}
      </div>
    </ViewportPortal>
  );
}
