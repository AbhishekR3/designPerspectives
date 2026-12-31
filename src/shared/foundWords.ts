/** What is said of the code that a search found for a BMO prompt (Wave 14b, COD-19): the same words on the page and in `dp bmo run`. Pure. */

import type { BmoPreview, BmoSentFile } from "./types.js";

/** "120-158" for a part of a file; null for one sent from its first line. */
export const lineRange = (f: Pick<BmoSentFile, "first" | "lines">): string | null => (f.first === undefined ? null : `${f.first}-${f.first + f.lines - 1}`);

/** "found by search: retry, payment" for an excerpt that a search found; null for any other. */
export const foundBy = (f: Pick<BmoSentFile, "found">): string | null => (f.found ? `found by search: ${f.found.words.join(", ")}` : null);

/** One or two sentences on the search of a request. */
export function searchText(s: NonNullable<BmoPreview["search"]>): string {
  // The note of a search that did not run says so itself, and why.
  if (s.note?.startsWith(NOT_SEARCHED)) return s.note;
  const what = s.pieces
    ? `dP searched the code for the words of the request and added ${s.pieces === 1 ? "1 part of a file" : `${s.pieces} parts of files`}.`
    : "dP searched the code for the words of the request and found nothing that fits.";
  return s.note === undefined ? what : `${what} ${s.note}`;
}

/** How the note of a search that did not run begins. */
export const NOT_SEARCHED = "The code was not searched:";
