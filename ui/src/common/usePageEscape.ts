import { useEffect, useRef, type RefObject } from "react";
import { dialogOpen, isTyping, plainInput } from "../panels/formParts";

interface PageEscapeOptions {
  /** The button that opens the page: it has the focus right after a click, and the key is for the page then too. */
  button?: string;
  /** What takes the key itself: a form with typed text, a field with its own Escape. */
  not?: string;
  /** Not from a field either, where Escape is a person's way out of the field (a page with many fields and no Save button of its own). */
  notFromFields?: boolean;
}

/**
 * Escape closes a page over the diagram, or goes one step back in it: the one reading of the key for these pages. It is taken on the way
 * down, because the app's own Escape (it clears the selection) marks the key as used, and which of the two would hear it first changes with
 * each redraw. Only for the page's own focus, so that what lies over the page (a dialog, a menu, the chat, the help card) keeps its key; and never
 * while a character is being composed, where Escape belongs to the input method.
 */
export function usePageEscape(root: RefObject<HTMLElement | null>, close: (e: KeyboardEvent) => void, options: PageEscapeOptions = {}): void {
  const now = useRef({ close, options });
  now.current = { close, options };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || dialogOpen() || document.querySelector(".help-card")) return;
      const { button, not, notFromFields } = now.current.options;
      const t = e.target instanceof Element ? e.target : null;
      if (t !== document.body && !root.current?.contains(t) && !(button && t?.closest(button))) return;
      if (not && t?.closest(not)) return;
      if (notFromFields && isTyping(t) && !plainInput(t)) return;
      // A menu that is open on the page was opened after it.
      if (root.current?.querySelector('[role="menu"], [data-menu]')) return;
      e.preventDefault();
      now.current.close(e);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [root]);
}
