import { useEffect, useRef, type RefObject } from "react";

/**
 * A small menu under a button: Escape and a press outside close it. Returns the ref for the element that holds the
 * button and the menu. Escape stops here, so it closes the menu and does nothing else (it would clear the selection).
 * A press on what `keep` selects is not outside: it stays open beside the menu (a message that moves when the menu closes).
 * `close` is told which it was: after Escape a menu may give focus back to its button (the focused item goes with it).
 */
export function useDismiss<T extends HTMLElement>(open: boolean, close: (why: "escape" | "outside") => void, keep?: string): RefObject<T | null> {
  const ref = useRef<T>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      closeRef.current("escape");
    };
    const onDown = (e: MouseEvent) => {
      if (keep && e.target instanceof Element && e.target.closest(keep)) return;
      if (!ref.current?.contains(e.target as Node)) closeRef.current("outside");
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onDown, true);
    };
  }, [open, keep]);
  return ref;
}
