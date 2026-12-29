/**
 * What the sticky notes (REC-03) share between the canvas (CanvasStickies, inside React Flow) and the panels (outside
 * it): whether the person may change them here, a note being written, a request to show one, and the actions. `App`
 * provides it; the default is "nothing can be done".
 */

import { createContext, useContext, useMemo } from "react";
import { useStore, useStoreApi } from "@xyflow/react";
import { BOX_H, BOX_W, lineAnchorEdges, type AnchorBox, type AnchorSpace } from "./anchors";
import type { Diagram, ShownThread } from "../types";

/** A new sticky note being written. `x`, `y` are canvas units, an offset from `on` when it is set; null: the centre of the view. */
export interface StickyDraft {
  key: string;
  on?: string;
  x: number | null;
  y: number | null;
}

/** A request to show a sticky note on the canvas (and open it for editing). `seq` makes a repeated request new. */
export interface StickyFocus {
  id: string;
  seq: number;
  edit: boolean;
}

export interface StickyUi {
  /** The person may change sticky notes on the diagram shown (not read-only, a diagram that can hold them). */
  can: boolean;
  /** Files may be attached to a sticky note (`attach` as well). */
  attach: boolean;
  draft: StickyDraft | null;
  startDraft(d: { on?: string; x: number | null; y: number | null }): void;
  endDraft(): void;
  focus: StickyFocus | null;
  requestFocus(id: string, edit?: boolean): void;
  /** Run an edit and reload the model. */
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  /** Ask, then delete one. */
  remove(id: string): Promise<void>;
  /** Make a sticky note from a placed comment of this diagram; the comment stays. */
  fromComment(t: ShownThread): Promise<boolean>;
}

const NONE: StickyUi = {
  can: false,
  attach: false,
  draft: null,
  startDraft: () => undefined,
  endDraft: () => undefined,
  focus: null,
  requestFocus: () => undefined,
  mutate: async () => false,
  remove: async () => undefined,
  fromComment: async () => false,
};

export const StickyContext = createContext<StickyUi>(NONE);
export const useStickyUi = (): StickyUi => useContext(StickyContext);

/**
 * The boxes and lines of the diagram as React Flow holds them now, so an anchored note follows a box while it is
 * dragged. `space` re-renders with every move; `spaceNow()` reads the store at the moment of a pointer event.
 */
export function useAnchorSpace(diagram: Diagram): { space: AnchorSpace; spaceNow(): AnchorSpace } {
  const storeApi = useStoreApi();
  const lines = useMemo(() => lineAnchorEdges(diagram), [diagram]);
  // A note is never stuck to a boundary (the server refuses it) or to a ghost of the compared version (not in this one).
  const skip = useMemo(() => new Set(diagram.nodes.filter((n) => n.ghost).map((n) => n.id)), [diagram]);
  const build = (): AnchorSpace => {
    const boxes = new Map<string, AnchorBox>();
    for (const [id, n] of storeApi.getState().nodeLookup) {
      if (id.startsWith("boundary:") || skip.has(id)) continue;
      const p = n.internals.positionAbsolute;
      boxes.set(id, { id, x: p.x, y: p.y, w: n.measured?.width ?? n.width ?? 225, h: n.measured?.height ?? n.height ?? 120 });
    }
    return { boxes, lines: new Map(lines.map((l) => [l.id, l])) };
  };
  // Only the positions and sizes are watched, as one string, so this re-renders when a box moves and not on every pan.
  const sig = useStore((s) => {
    let out = "";
    for (const [id, n] of s.nodeLookup) out += `${id}|${n.internals.positionAbsolute.x}|${n.internals.positionAbsolute.y}|${n.measured?.width ?? ""}|${n.measured?.height ?? ""};`;
    return out;
  });
  const space = useMemo(() => {
    const drawn = build();
    // A box that a filter hides is not drawn: a note on it, or on a line at it, stays where it was. Nothing can be dropped on it, so `spaceNow` has it not.
    for (const n of diagram.nodes) {
      if (!n.position || skip.has(n.id) || drawn.boxes.has(n.id)) continue;
      drawn.boxes.set(n.id, { id: n.id, x: n.position.x, y: n.position.y, w: n.size?.w ?? BOX_W, h: n.size?.h ?? BOX_H });
    }
    return drawn;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `sig` stands for the node positions that `build` reads
  }, [sig, lines, skip, diagram]);
  return { space, spaceNow: build };
}
