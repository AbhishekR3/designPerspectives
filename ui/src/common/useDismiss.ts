import { useEffect, useRef, type RefObject } from "react";

/**
 * The help card and the Key of a diagram stay open while a person does other things. Is something open now whose Escape comes before theirs: a menu, a
 * dialog, a page? (Between the two of them the help card goes first.) `abovePages`: where a page is what the card lies on, not what covers it.
 */
export const othersOpen = (abovePages = false): boolean =>
  document.querySelector(`[role="menu"], [role="dialog"]:not(.diagram-key-card)${abovePages ? "" : ", .page, .overlay-page, .bmo-conv-panel"}`) !== null;

/**
 * A small menu under a button: Escape and a press outside close it. Returns the ref for the element that holds the
 * button and the menu. Escape stops here, so it closes the menu and does nothing else (it would clear the selection, or close a second thing that is open:
 * each of them listens on the window, so the first one marks the key as used and the others leave it).
 * A press on what `keep` selects is not outside: it stays open beside the menu (a message that moves when the menu closes).
 * `close` is told which it was: after Escape a menu may give focus back to its button (the focused item goes with it).
 * What stays open beside other things asks at each Escape whether the key is for one of them (`yields`): then it stays open, and the key goes on.
 */
export function useDismiss<T extends HTMLElement>(open: boolean, close: (why: "escape" | "outside") => void, keep?: string, yields?: () => boolean): RefObject<T | null> {
  const ref = useRef<T>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  const yieldsRef = useRef(yields);
  yieldsRef.current = yields;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || yieldsRef.current?.()) return;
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
