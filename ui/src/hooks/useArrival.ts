import { useEffect } from "react";
import { asksForBmo } from "../common/settingsText";

/** A project was on screen and has just gone. */
let left = false;

/** For the screen of a project: says when it goes. */
export function useTellsLeft(): void {
  useEffect(() => {
    left = false;
    return () => void (left = true);
  }, []);
}

/**
 * For the pages of the server: a link in a project led here, and what had the focus went with the project. The heading of the page takes it,
 * once it is there, unless the page or the person puts it somewhere first. A page that opens by itself keeps the browser's own start.
 */
export function useArrival(): void {
  useEffect(() => {
    if (!left) return;
    left = false;
    // That part of the page takes the focus itself.
    if (asksForBmo(window.location.hash)) return;
    const stop = () => {
      watch.disconnect();
      document.removeEventListener("focusin", stop);
    };
    const take = () => {
      if (document.activeElement && document.activeElement !== document.body) return stop();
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
  }, []);
}
