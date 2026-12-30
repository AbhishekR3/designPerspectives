/**
 * Says once that the server runs another version of dp than the one this page was loaded from: the page is old then, and only loading it again
 * brings the new one. Each answer about the project or the hub names the version (`dp`). Not in a static export, which has no server.
 */

import { changesOnTheirWay } from "../api";
import { isExport } from "../exportMode";
import { saveByLeaving } from "./leaveField";
import { notify } from "./notify";
import { confirmReload } from "./unsavedRegistry";

/** Any other version counts, an older one too: the page and the server have to be of one version. */
export const newerThanPage = (first: string | undefined, now: string | undefined): boolean => first !== undefined && now !== undefined && first !== now;

export const otherVersionText = (now: string): string => `The server now runs dp ${now}. Reload the page to use it.`;

/** The version of the first answer, which this page came with. */
let first: string | undefined;
const told = new Set<string>();

/** For the next person who signs in: the notices of the one before are gone. */
export const forgetTold = (): void => told.clear();

/** Every answer that names the server's version comes by here. */
export function serverSays(now: string | undefined): void {
  if (isExport() || now === undefined) return;
  first ??= now;
  if (!newerThanPage(first, now) || told.has(now)) return;
  told.add(now);
  notify.standing(otherVersionText(now), { label: "Reload", run: () => void reload() });
}

/** What a reload would lose: a field that saves when it is left, a comment that was not posted, and a text that is in no form with a guard of its own. */
const TYPED = '[data-unsaved="true"], [data-unsent="true"], [data-typed="true"]';

const holders = new Set<() => boolean>();
/** A text that is kept while its field is not on the page. Returns the way to stop. */
export function holdsText(holds: () => boolean): () => void {
  holders.add(holds);
  return () => void holders.delete(holds);
}

/** What is typed is saved, or the person says that it may go. */
async function reload(): Promise<void> {
  const field = document.activeElement;
  if (field instanceof HTMLElement && field.dataset.unsaved === "true") saveByLeaving(field);
  // A save that is on its way would be cut off, so it has two seconds.
  for (let i = 0; i < 40 && (changesOnTheirWay() || document.querySelector('[data-unsaved="true"]')); i++) await new Promise((done) => setTimeout(done, 50));
  // A save that the server refused leaves no mark on its field, only the offer to copy what was typed, which would go with the page.
  const typed = changesOnTheirWay() || document.querySelector(TYPED) || notify.typedOffer() || [...holders].some((holds) => holds());
  if (await confirmReload(typed ? "A text on this page is not saved." : undefined)) window.location.reload();
}
