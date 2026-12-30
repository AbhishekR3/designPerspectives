/**
 * Says once that the server runs another version of dp than the one this page was loaded from: the page is old then, and only loading it again
 * brings the new one. Each answer about the project or the hub names the version (`dp`). Not in a static export, which has no server.
 */

import { changesOnTheirWay } from "../api";
import { isExport } from "../exportMode";
import { saveByLeaving } from "./leaveField";
import { notify } from "./notify";
import { askDiscard, confirmReload } from "./unsavedRegistry";

/** Any other version counts, an older one too: the page and the server have to be of one version. */
export const newerThanPage = (first: string | undefined, now: string | undefined): boolean => first !== undefined && now !== undefined && first !== now;

export const otherVersionText = (now: string): string => `The server now runs dp ${now}. Reload the page to use it.`;

/** The version of the first answer, which this page came with. */
let first: string | undefined;
const told = new Set<string>();

/** Every answer that names the server's version comes by here. */
export function serverSays(now: string | undefined): void {
  if (isExport() || now === undefined) return;
  first ??= now;
  if (!newerThanPage(first, now) || told.has(now)) return;
  told.add(now);
  notify.report(otherVersionText(now), { label: "Reload", run: () => void reload() });
}

/** A field that saves when it is left, and a comment that was not posted (`TextField`, common/comments.tsx). */
const TYPED = '[data-unsaved="true"], [data-unsent="true"]';

/** What is typed is saved, or the person says that it may go. */
async function reload(): Promise<void> {
  const field = document.activeElement;
  if (field instanceof HTMLElement && field.dataset.unsaved === "true") saveByLeaving(field);
  if (!(await confirmReload())) return;
  // A save that is on its way would be cut off. One that the server refuses leaves its text in the field, which is asked about.
  for (let i = 0; i < 40 && (changesOnTheirWay() || document.querySelector('[data-unsaved="true"]')); i++) await new Promise((done) => setTimeout(done, 50));
  if (document.querySelector(TYPED) && !(await askDiscard("A text on this page is not saved."))) return;
  window.location.reload();
}
