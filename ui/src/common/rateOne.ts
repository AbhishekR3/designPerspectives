import { api, madeIn } from "../api";
import type { RatingPatch } from "../types";

/** The saves so far: each rating save waits for the one before it, so that the last choice is the one that stays. False when the last was refused. */
let queue: Promise<boolean> = Promise.resolve(true);
let waiting = 0;
/**
 * Done when every rating save asked for so far has been answered: an undo waits for it, else it would undo the edit before. False
 * when the last one that was still on its way is refused: then there is nothing to undo of what the person saw.
 */
export const ratingsSent = (): Promise<boolean> => (waiting ? queue : Promise.resolve(true));

/**
 * Save a change of one rating row, only what changed: a whole list would undo what another person rated meanwhile. It goes to the
 * version it was made in (`shown`, the one on screen, also while another is being opened), also when it has to wait. False when the
 * server refused it.
 */
export function rateOne(mutate: (fn: () => Promise<unknown>) => Promise<boolean>, shown: string, id: string, patch: RatingPatch): Promise<boolean> {
  const at = madeIn(shown);
  return mutate(() => {
    const sent = queue.then(() => api.updateElement(id, { characteristic: patch }, at));
    waiting++;
    queue = sent.then(
      () => true,
      () => false,
    );
    void queue.then(() => waiting--);
    return sent;
  });
}
