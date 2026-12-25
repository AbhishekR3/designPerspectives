import { api, madeIn, requestedModel } from "../api";
import type { RatingPatch } from "../types";

/** The saves so far: each rating save waits for the one before it, so that the last choice is the one that stays. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Save a change of one rating row, only what changed: a whole list would undo what another person rated meanwhile. It goes to the
 * version it was made in, also when it has to wait. False when the server refused it.
 */
export function rateOne(mutate: (fn: () => Promise<unknown>) => Promise<boolean>, id: string, patch: RatingPatch): Promise<boolean> {
  const at = madeIn(requestedModel());
  return mutate(() => {
    const sent = queue.then(() => api.updateElement(id, { characteristic: patch }, at));
    queue = sent.catch(() => undefined);
    return sent;
  });
}
