import { api, madeIn } from "../api";
import type { RatingPatch } from "../types";

/** The saves so far: each rating save waits for the one before it, so that the last choice is the one that stays. */
let queue: Promise<unknown> = Promise.resolve();
/** Done when every rating save asked for so far has been answered: an undo waits for it, else it would undo the edit before. */
export const ratingsSent = (): Promise<unknown> => queue;

/**
 * Save a change of one rating row, only what changed: a whole list would undo what another person rated meanwhile. It goes to the
 * version it was made in (`shown`, the one on screen, also while another is being opened), also when it has to wait. False when the
 * server refused it.
 */
export function rateOne(mutate: (fn: () => Promise<unknown>) => Promise<boolean>, shown: string, id: string, patch: RatingPatch): Promise<boolean> {
  const at = madeIn(shown);
  return mutate(() => {
    const sent = queue.then(() => api.updateElement(id, { characteristic: patch }, at));
    queue = sent.catch(() => undefined);
    return sent;
  });
}
