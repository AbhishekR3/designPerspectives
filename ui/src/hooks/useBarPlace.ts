import { useSyncExternalStore } from "react";
import { readBarPlace, writeBarPlace, type BarPlace } from "../canvas/quickBarPlace";
import { QUICK_BAR_KEY, storage } from "../preferences";

let now = readBarPlace(storage.get(QUICK_BAR_KEY));
const watchers = new Set<() => void>();
const watch = (fn: () => void) => {
  watchers.add(fn);
  return () => void watchers.delete(fn);
};
const setPlace = (p: BarPlace | null) => {
  now = p;
  storage.set(QUICK_BAR_KEY, p ? writeBarPlace(p) : "");
  for (const fn of watchers) fn();
};

/** Where the person put the bar of quick edits (null: it stands beside the box), one place for the bars of all boxes. */
export const useBarPlace = (): [BarPlace | null, (p: BarPlace | null) => void] => [useSyncExternalStore(watch, () => now), setPlace];
