import { useEffect } from "react";
import { asksForBmo } from "../common/settingsText";

/** A project was on screen and has just gone. */
let left = false;
/** A link of Settings that was followed: where it leads, and what has the focus until the page there takes it. */
let followed: { href: string; from: Element | null } | null = null;

/** For a link that goes with its dialog: the page it leads to is to take the focus. */
export function leadsTo(href: string): void {
  followed = { href, from: document.activeElement };
}

/** For the screen of a project: says when it goes. */
export function useTellsLeft(): void {
  useEffect(() => {
    left = false;
    return () => void (left = true);
  }, []);
}

/**
 * For the pages of the server: a link in a project or in Settings led here, and what had the focus went with the project or stayed behind on
 * the button. The heading of the page takes it, once it is there, unless the page or the person puts it somewhere first. A page that opens by
 * itself keeps the browser's own start. `hash`: the address on screen.
 */
export function useArrival(hash: string): void {
  useEffect(() => {
    let end = arrive(hash);
    // Settings led to the page that is on screen already: its address does not change, and the page may be scrolled far down.
    const again = () => {
      if (followed?.href !== hash) return;
      end?.();
      end = arrive(hash);
    };
    window.addEventListener("hashchange", again);
    return () => {
      window.removeEventListener("hashchange", again);
      end?.();
    };
  }, [hash]);
}

function arrive(hash: string): (() => void) | undefined {
  const link = followed?.href === hash ? followed : null;
  followed = null;
  if (!left && !link) return;
  left = false;
  // That part of the page takes the focus itself.
  if (asksForBmo(hash)) return;
  const stop = () => {
    watch.disconnect();
    document.removeEventListener("focusin", stop);
  };
  const take = () => {
    const at = document.activeElement;
    if (at && at !== document.body && at !== link?.from) return stop();
    const heading = document.querySelector<HTMLElement>(".hub-main h1");
    if (!heading) return;
    stop();
    heading.tabIndex = -1;
    heading.focus();
  };
  const watch = new MutationObserver(take);
  watch.observe(document.body, { childList: true, subtree: true });
  document.addEventListener("focusin", stop);
  take();
  return stop;
}
