/**
 * Saves of the step list of a flow. Each sends the whole list, so they go one after another, and each is worked out from the list the
 * one before it sent (`pendingSteps`), not from the list on screen when the button was drawn. Once all are answered and the model is
 * loaded again, the list of the model shows.
 */
import type { StepRow } from "../panels/flowStepsEdit";

let queue: Promise<boolean> = Promise.resolve(true);
/** Saves whose answer is not on screen yet. */
let open = 0;
let sending = 0;
/** A save was refused: the ones waiting behind it carry its change, so they are not sent, and nothing new is taken until all have ended. */
let refused = false;
let pending: { id: string; rows: StepRow[] } | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((tell) => tell());

export function watchSteps(tell: () => void): () => void {
  listeners.add(tell);
  return () => void listeners.delete(tell);
}

/** The newest list of this flow while it is on its way, else null. */
export const pendingSteps = (id: string): StepRow[] | null => (pending?.id === id ? pending.rows : null);

/** Done when every save asked for so far has been answered; false when the last was refused. An undo waits for it, as for ratings. */
export const stepsSent = (): Promise<boolean> => (sending ? queue : Promise.resolve(true));

/** Show `rows` at once and save them with `send`. False when this change was not saved. */
export function saveSteps(mutate: (fn: () => Promise<unknown>) => Promise<boolean>, id: string, rows: StepRow[], send: () => Promise<unknown>): Promise<boolean> {
  if (refused) return Promise.resolve(false);
  pending = { id, rows };
  open++;
  changed();
  let skipped = false;
  return mutate(() => {
    const sent = queue.then(async () => {
      if (refused) skipped = true;
      else await send();
    });
    sending++;
    queue = sent.then(
      () => !refused,
      () => {
        refused = true;
        return false;
      },
    );
    void queue.then(() => sending--);
    return sent;
  }).then((ok) => {
    if (--open === 0) {
      pending = null;
      refused = false;
      changed();
    }
    return ok && !skipped;
  });
}
