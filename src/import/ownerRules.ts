/**
 * Who owns a folder by the CODEOWNERS file (COD-17). Pure. The patterns come from the repository, so they are matched with the
 * automaton of globs.ts, never with a regular expression made here, and one over 300 characters is not matched.
 */

import type { OwnerRule } from "../shared/types.js";

/** The rule that decides: the last one that matches. */
export interface OwnerMatch {
  owners: string[];
  path: string;
  line: number;
  pattern: string;
}

/**
 * The owners of `folder` ("." = the code folder), or null when no rule matches or the last match names nobody. A leading "/"
 * anchors, a pattern with no "/" inside matches at any depth, a trailing "/" means everything below, and "*" stops at "/".
 */
export function ownersOf(_rules: readonly OwnerRule[], _folder: string): OwnerMatch | null {
  throw new Error("not built yet");
}
