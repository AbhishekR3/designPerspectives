import { getLayoutLimits, subscribeLayoutLimits } from "../hooks/useLayoutLimits";
import { windowRules } from "../layoutLimits";

/**
 * The window-size rules of the CSS (CAN-05, Wave 32a): data-compact, data-narrow, data-tiny and data-short on the root
 * element, set from the media queries in layoutLimits.ts and kept current as the window changes. Only attributes are
 * toggled: never a style attribute or a style element (the static export allows only style-src 'self').
 */
let installed = false;

export function installWindowClasses(): void {
  if (installed) return;
  installed = true;
  let stop: Array<() => void> = [];
  const build = () => {
    stop.forEach((s) => s());
    stop = windowRules(getLayoutLimits()).map(([attr, query]) => {
      const mql = window.matchMedia(query);
      const apply = () => document.documentElement.toggleAttribute(attr, mql.matches);
      apply();
      mql.addEventListener("change", apply);
      return () => mql.removeEventListener("change", apply);
    });
  };
  build();
  subscribeLayoutLimits(build);
}
