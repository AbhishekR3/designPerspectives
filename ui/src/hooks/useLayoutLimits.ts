import { useSyncExternalStore } from "react";
import { LAYOUT_LIMITS, layoutCssVars, type LayoutLimits } from "../layoutLimits";

/** Where the layout limits are read from (CAN-05). They are today's values until the development tuning panel changes them. */
let current: LayoutLimits = { ...LAYOUT_LIMITS };
const listeners = new Set<() => void>();

export const getLayoutLimits = (): LayoutLimits => current;

export function subscribeLayoutLimits(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Only the development tuner calls this. It also writes the CSS variables on the root element. */
export function setLayoutLimits(next: LayoutLimits): void {
  current = { ...next };
  for (const [name, value] of Object.entries(layoutCssVars(current))) document.documentElement.style.setProperty(name, value);
  listeners.forEach((l) => l());
}

export const useLayoutLimits = (): LayoutLimits => useSyncExternalStore(subscribeLayoutLimits, getLayoutLimits);
