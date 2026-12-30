/**
 * The drawings of the logos, which come in a file of their own: only when a page shows the first technology that has one, and never before the page
 * itself. Which text has a logo is known without them (src/shared/logos.ts), so each place keeps the room for its logo and nothing moves when they come.
 */
import { LOGOS_ANSWER, LOGOS_FILE, type LogoDrawings } from "../../../src/shared/logos";
import { inSnapshot, isExport, snapshotAnswer } from "../exportMode";

let drawings: LogoDrawings | null = null;
let asked = false;
let loading: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

async function load(): Promise<LogoDrawings> {
  // An export holds the drawings of the technologies that its model names.
  if (isExport()) return inSnapshot(LOGOS_ANSWER) ? ((await snapshotAnswer(LOGOS_ANSWER)) as LogoDrawings) : {};
  const answer = await fetch(LOGOS_FILE);
  if (!answer.ok) throw new Error(String(answer.status));
  return (await answer.json()) as LogoDrawings;
}

/** For `useSyncExternalStore`. The first one who listens has the file loaded. */
export function subscribeLogos(listener: () => void): () => void {
  listeners.add(listener);
  if (!asked) {
    asked = true;
    loading = load()
      .then((d) => {
        drawings = d;
        for (const l of listeners) l();
      })
      // Without them each name stands there as before. The next part of the page that shows one asks again.
      .catch(() => (asked = false));
  }
  return () => void listeners.delete(listener);
}

export const logoDrawings = (): LogoDrawings | null => drawings;

/** How long a picture waits for logos that are still on their way. It is made without them then. */
const PATIENCE_MS = 3000;
/** When the logos of what is on the page are drawn, or will not be. Nothing is loaded for it. */
export const logosSettled = (): Promise<unknown> => Promise.race([loading, new Promise((done) => setTimeout(done, PATIENCE_MS))]);
