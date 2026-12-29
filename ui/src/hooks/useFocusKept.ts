import { useEffect, type RefObject } from "react";

/**
 * While `on`: the keyboard never falls to the page when what had it in `box` goes away by itself (a call that gets paused takes the place
 * of the run log, a released call loses its buttons). It goes on at the nearest `[data-focus-home]`: one in the closest part around it
 * that is still there. What moves the focus on purpose comes first, because this looks only when nothing has it.
 */
export function useFocusKept(box: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const root = box.current;
    if (!on || !root) return;
    /** What has the keyboard in the box and the parts around it, from the inside out; empty when it is elsewhere. */
    let around: Element[] = [];
    const note = ({ target }: FocusEvent) => {
      around = [];
      if (target instanceof Element && root.contains(target)) for (let el: Element | null = target; el && root.contains(el); el = el.parentElement) around.push(el);
    };
    const keep = () => {
      if (around.length === 0 || around[0]!.isConnected || document.activeElement !== document.body) return;
      for (const el of around) {
        const home = el.isConnected ? el.querySelector<HTMLElement>("[data-focus-home]") : null;
        if (home) return home.focus();
      }
    };
    const watch = new MutationObserver(keep);
    watch.observe(root, { childList: true, subtree: true });
    document.addEventListener("focusin", note);
    return () => {
      watch.disconnect();
      document.removeEventListener("focusin", note);
    };
  }, [box, on]);
}
