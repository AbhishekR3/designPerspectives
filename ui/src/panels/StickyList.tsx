/**
 * The sticky notes of the diagram shown, as a list in the details panel (REC-03). Without `about` it lists every
 * sticky note of the diagram (the diagram's own panel); with `about` (a box or line ID) only those stuck to that
 * object. A row shows the first line of the text and what the note is stuck to; activating it shows the note on the
 * canvas. With the right to change the model each row has Edit and Delete, and there is a button that adds a note.
 */

import { stuckTo } from "../canvas/CanvasStickies";
import { BOX_W, canHoldStickies, stickableLine } from "../canvas/anchors";
import { useStickyUi } from "../canvas/stickyState";
import type { Diagram } from "../types";

const firstLine = (text: string) => {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return line.length > 70 ? `${line.slice(0, 70)}…` : line;
};

export function StickyList({ diagram, about }: { diagram: Diagram; about?: string }) {
  const ui = useStickyUi();
  if (!canHoldStickies(diagram)) return null;
  const all = diagram.stickies ?? [];
  const list = about ? all.filter((s) => s.on === about) : all;
  const node = about ? diagram.nodes.find((n) => n.id === about) : undefined;
  const line = about ? diagram.edges.find((e) => e.id === about && stickableLine(e, diagram)) : undefined;
  const canAddHere = ui.can && (!about || !!node || !!line);
  if (list.length === 0 && !canAddHere) return null;
  const add = () => ui.startDraft(about ? { on: about, x: node ? (node.size?.w ?? BOX_W) + 8 : 8, y: node ? 0 : 8 } : { x: null, y: null });
  return (
    <div className="sticky-list" data-testid={about ? "sticky-list-object" : "sticky-list"}>
      <h3 className="panel-subtitle">Sticky notes{list.length ? ` (${list.length})` : ""}</h3>
      {list.length === 0 && <p className="muted small">None yet.</p>}
      {list.length > 0 && (
        <ul className="sticky-rows">
          {list.map((s) => (
            <li key={s.id} className="sticky-row" data-testid={`sticky-row-${s.id}`}>
              <button className="link sticky-row-main" onClick={() => ui.requestFocus(s.id)} title="Show this sticky note on the diagram">
                <span className="sticky-row-text">{firstLine(s.text) || "(empty)"}</span>
                <span className="muted small">{stuckTo(diagram, s.on)}</span>
              </button>
              {ui.can && (
                <span className="sticky-row-actions">
                  <button className="link small" onClick={() => ui.requestFocus(s.id, true)} aria-label={`Edit the sticky note: ${firstLine(s.text)}`} data-testid={`sticky-row-edit-${s.id}`}>
                    Edit
                  </button>
                  <button className="link small danger-link" onClick={() => void ui.remove(s.id)} aria-label={`Delete the sticky note: ${firstLine(s.text)}`} data-testid={`sticky-row-delete-${s.id}`}>
                    Delete
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {canAddHere && (
        <button className="small" onClick={add} data-testid={about ? "sticky-add-here" : "sticky-add"}>
          {about ? "Add sticky note to this" : "Add sticky note"}
        </button>
      )}
    </div>
  );
}
