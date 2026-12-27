/** What dp says of a file behind a mapped object that is not the same in two versions: in the change list, in `dp diff` and to BMO. Pure. */

import type { CodeChange } from "./types.js";

/** In lower case. A file that is in both versions was neither added nor removed: only its place in the model came or went. */
export function fileChangeWords({ change, mapping, edited }: CodeChange["files"][number]): string {
  if (!mapping) return change;
  const place = change === "added" ? "mapped now" : "not mapped any more";
  if (edited) return `${place}, and changed`;
  return `${place} (${change === "added" ? "the file was there" : "the file stays"})`;
}
