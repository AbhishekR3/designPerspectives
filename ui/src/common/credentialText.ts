/** The host of a git token on the Credentials page (SEC-06), in words: the hint below the field, and what is wrong with what was typed. Pure. */

import { readGitHost } from "../../../src/shared/gitAddress.js";
import { GIT_TOKENS, type GitTokenProvider } from "../../../src/shared/gitTokens.js";

/** What the host is for, and what an empty field means. `has`: the host the token has now, when it gets a new value. */
export function hostHint(provider: GitTokenProvider, has?: string): string {
  const usual = GIT_TOKENS[provider].host;
  const empty = has ? `Left empty, it stays ${has}.` : usual ? `Left empty, it is ${usual}.` : "Leave it empty when this is not a git token.";
  return `The git host this token is for. dp gives it to no other host. ${empty}`;
}

/** Why the typed host cannot be saved, as a sentence, or null. An empty field is fine. */
export function hostProblem(typed: string): string | null {
  if (!typed.trim()) return null;
  const read = readGitHost(typed);
  return "problem" in read ? read.problem : null;
}
