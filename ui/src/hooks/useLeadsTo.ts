// What a box leads to (common/leadsTo.ts), as the menu of its badge and of its quick bar button, and as rows of the right-click menu.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tidy, type MenuItem } from "../canvas/ContextMenu";
import { leadsElsewhere, leadsToIndex, type LeadKind, type LeadsTo } from "../common/leadsTo";
import type { AppState, Diagram, DiagramNode, Lens } from "../types";
import { VISIBLE_ONLY } from "../../../src/shared/hidingWords";
import { inLens } from "./useLens";

const ICON: Record<LeadKind, string> = { inside: "search", flows: "flows", connectors: "pipeline", code: "code", decisions: "decision" };

/** Space between the button and its menu. */
const GAP = 4;

interface At {
  id: string;
  x: number;
  y: number;
  above: number;
  back: HTMLElement | undefined;
  seq: number;
}

export function useLeadsTo(p: {
  state: AppState | null;
  lens: Lens | null;
  diagram: Diagram | null;
  /** No menu on the boxes (System Testing, as for the right-click menu). */
  off: boolean;
  /** The page over the diagram: the menu closes when it, the diagram or the version changes. */
  page: string | null;
  open(key: string): void;
  openDecision(id: string): void;
}) {
  const { state, lens, diagram, off, page } = p;
  const index: LeadsTo | null = useMemo(() => (state && lens && !off ? leadsToIndex(state, (level) => inLens(lens, level)) : null), [state, lens, off]);
  const partial = !!state?.partial;
  const newest = useRef(p);
  newest.current = p;

  // The menu and what opened it go away with the diagram, and the new one has a canvas of its own: the keyboard goes on there.
  const toCanvas = useRef<string | null>(null);
  useEffect(() => {
    if (!diagram || toCanvas.current !== diagram.key) return;
    toCanvas.current = null;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>(".canvas")?.focus({ preventScroll: true });
  }, [diagram]);

  const itemsOf = useCallback(
    (node: DiagramNode): MenuItem[] =>
      tidy([
        ...(index?.(node) ?? []).map((e): MenuItem => {
          const go = (id: string) => {
            if (e.kind === "decisions") return newest.current.openDecision(id); // the page takes the keyboard by itself
            toCanvas.current = id;
            newest.current.open(id);
          };
          const row = { label: e.label, icon: ICON[e.kind], testId: `leads-${e.kind}`, ...(e.count === null ? {} : { count: e.count }) };
          return e.to.length === 1 ? { ...row, onSelect: () => go(e.to[0]!.id) } : { ...row, submenu: e.to.map((t) => ({ label: t.name, onSelect: () => go(t.id) })) };
        }),
        partial && { sep: true, note: VISIBLE_ONLY },
      ]),
    [index, partial],
  );
  /** For the right-click menu, where "Open" is already a row: nothing when the diagram inside is all there is. */
  const submenuOf = useCallback((node: DiagramNode): MenuItem[] => (index && leadsElsewhere(index(node)) ? itemsOf(node) : []), [index, itemsOf]);

  const [at, setAt] = useState<At | null>(null);
  const seq = useRef(0);
  useEffect(() => setAt(null), [diagram?.key, state?.model.ref, page, off]);
  const close = useCallback(() => setAt(null), []);
  /** Under the button that was pressed. */
  const openAt = useCallback((id: string, button: HTMLElement) => {
    const r = button.getBoundingClientRect();
    // The quick bar's button gets the focus back; a badge is no stop of the keyboard, so what had the focus does, else its box.
    const had = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : undefined;
    const back = button.tabIndex >= 0 ? button : (had ?? button.closest<HTMLElement>(".react-flow__node") ?? undefined);
    setAt({ id, x: r.left, y: r.bottom + GAP, above: r.top - GAP, back, seq: ++seq.current });
  }, []);

  const node = at && diagram?.nodes.find((n) => n.id === at.id);
  const items = node ? itemsOf(node) : [];
  const menu = at && node && items.length > 0 ? { ...at, items, label: `What ${node.name} leads to` } : null;
  return { index, submenuOf, openAt, close, menu };
}
