import type { FlowStep } from "../../../src/shared/types.js";

/** Changes to the list of steps of a flow, where the step that is shown ends up, and the words for both. Pure. */

/** A step with a key of its own, which stays with it when the list changes: what is typed in its fields stays with it too. */
export interface StepRow {
  key: string;
  step: FlowStep;
}

/** The list with the entry at `from` at place `to` (0-based, the place it has afterwards). */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x!);
  return next;
}

export const inserted = <T>(list: T[], at: number, x: T): T[] => [...list.slice(0, at), x, ...list.slice(at)];

export const removed = <T>(list: T[], at: number): T[] => list.filter((_, i) => i !== at);

/** Gap `gap` is the space before entry `gap` (the length of the list: after the last). The place an entry from `from` has once it is dropped there. */
export const placeAfterDrop = (from: number, gap: number): number => (gap > from ? gap - 1 : gap);

/** The gap a pointer at height `y` points to, from the middles of the entries. */
export const gapAt = (middles: number[], y: number): number => middles.filter((m) => m < y).length;

// The shown step is an index, null for the introduction, or the length of the list for the conclusion: both ends stay what they are.

export function shownAfterMove(shown: number | null, from: number, to: number, total: number): number | null {
  if (shown === null || shown >= total) return shown;
  if (shown === from) return to;
  const without = shown > from ? shown - 1 : shown;
  return without >= to ? without + 1 : without;
}

export function shownAfterInsert(shown: number | null, at: number, total: number): number | null {
  if (shown === null) return null;
  return shown >= total || at <= shown ? shown + 1 : shown;
}

/** When the shown step is removed, the one that takes its place is shown; the one before it when it was the last. */
export function shownAfterRemove(shown: number | null, at: number, total: number): number | null {
  if (shown === null || total <= 1) return null;
  if (shown >= total) return total - 1;
  if (at < shown) return shown - 1;
  return Math.min(shown, total - 2);
}

export const movedWords = (to: number, total: number): string => `Step moved to place ${to + 1} of ${total}`;

/** `total`: with the new step. */
export const addedWords = (at: number, total: number): string => `Step added at place ${at + 1} of ${total}`;

/** Where a new step goes when nobody chose a place: after the step that is shown, else at the end. */
export const placeByShown = (shown: number | null, total: number): number => (shown !== null && shown < total ? shown + 1 : total);

/** The place `at` of a new step in a list of `total` steps, in words; `label` says what the step before it is. */
export function placeName(at: number, total: number, label: string): string {
  if (at === 0) return "Before step 1";
  return `${at >= total ? "At the end, after" : "After"} step ${at}: ${label}`;
}

const content = (s: FlowStep) => JSON.stringify([s.relationshipId, s.description, s.response, s.example ?? "", s.format ?? ""]);

/**
 * The rows for a list that came from the server, which has no keys: a step keeps the key of the step in `prev` with the same content,
 * else of one over the same relationship (it was changed), else it gets a new one.
 */
export function carryRows(prev: StepRow[], steps: FlowStep[], newKey: () => string): StepRow[] {
  const free = new Set(prev);
  const keys: (string | undefined)[] = steps.map(() => undefined);
  const take = (same: (row: StepRow, step: FlowStep, at: number) => boolean) => {
    steps.forEach((step, i) => {
      if (keys[i]) return;
      // The one at the same place first, so that two equal steps do not change places.
      const here = prev[i];
      const row = here && free.has(here) && same(here, step, i) ? here : [...free].find((r) => same(r, step, i));
      if (!row) return;
      free.delete(row);
      keys[i] = row.key;
    });
  };
  take((r, s) => content(r.step) === content(s));
  take((r, s) => r.step.relationshipId === s.relationshipId);
  return steps.map((step, i) => ({ key: keys[i] ?? newKey(), step }));
}
