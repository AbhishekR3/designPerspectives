/**
 * Tabs in a panel: one tab stop, the arrow keys, Home and End. Every tab panel stays mounted and those not shown are `hidden`, so what is
 * typed and not saved stays, and a form with unsaved changes keeps its guard (CAN-11). The guard can bring a form's tab forward.
 */

import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { RevealContext } from "./useUnsavedGuard";

export interface Tab<T extends string> {
  id: T;
  label: string;
  /** Shown beside the label. */
  count?: number;
  /** The count in words, for a screen reader, which would else hear a bare number. */
  said?: string;
  panel: ReactNode;
}

export function Tabs<T extends string>({ label, tabs, current, onPick }: { label: string; tabs: readonly Tab<T>[]; current: T; onPick(id: T): void }) {
  const base = useId();
  const root = useRef<HTMLDivElement>(null);

  // A field whose tab goes away with the focus in it is left first, so that it saves as it does when Tab leaves it.
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (at instanceof HTMLElement && root.current?.contains(at) && at.closest('[role="tabpanel"][hidden]')) at.blur();
  }, [current]);

  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
    // The arrows stay here: they would move the selected box of the diagram.
    e.stopPropagation();
    const at = tabs.findIndex((t) => t.id === current);
    const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length]!;
    onPick(next.id);
    root.current?.querySelector<HTMLElement>(`[data-testid="tab-${next.id}"]`)?.focus();
  };

  return (
    <div className="tab-group" ref={root}>
      <div className="tabbar" role="tablist" aria-label={label} onKeyDown={onKey}>
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`${base}-tab-${t.id}`}
            role="tab"
            aria-selected={t.id === current}
            aria-controls={`${base}-panel-${t.id}`}
            tabIndex={t.id === current ? 0 : -1}
            // In one string, so that no space is read before the comma.
            aria-label={t.said ? `${t.label}, ${t.said}` : undefined}
            // What had the keyboard in the panel can go away with it (another element, a deleted line): it goes on here.
            data-focus-home={t.id === current || undefined}
            className={`ghost tab${t.id === current ? " on" : ""}`}
            onClick={(e) => {
              // Not every browser moves the focus to a pressed button: without it a field would not save.
              e.currentTarget.focus();
              onPick(t.id);
            }}
            data-testid={`tab-${t.id}`}
          >
            {t.label}
            {t.count !== undefined && (
              <span className="count" aria-hidden="true">
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} id={`${base}-panel-${t.id}`} className="tab-panel" role="tabpanel" aria-labelledby={`${base}-tab-${t.id}`} hidden={t.id !== current}>
          <RevealContext.Provider value={() => onPick(t.id)}>{t.panel}</RevealContext.Provider>
        </div>
      ))}
    </div>
  );
}
