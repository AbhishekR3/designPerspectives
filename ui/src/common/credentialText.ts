/** The Credentials page (SEC-06) in words: the host of a git token, and the key of BMO for a person who does not see the credentials. Pure. */

import { readGitHost } from "../../../src/shared/gitAddress.js";
import { GIT_TOKENS, type GitTokenProvider } from "../../../src/shared/gitTokens.js";
import type { BmoSettingsData } from "../../../src/shared/types.js";
import { permissionWords } from "./permissionText.js";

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

type KeyOf = Pick<BmoSettingsData, "provider" | "credential">;
/** The key that BMO uses, for a person who may change BMO's settings and does not see the credentials: which one is set, and who can choose another. `saved`: the settings as they are. */
export function keptKey(form: KeyOf, saved: KeyOf | null): string {
  const who = `Only a person with the permission ${permissionWords("credentials")} can choose`;
  if (form.credential) return `The credential “${form.credential}” is set, and it stays when you save. ${who} another one.`;
  const dropped = saved?.credential && saved.provider !== form.provider ? `The credential “${saved.credential}” is for the provider that is saved now, so it is not used for this one. ` : "";
  const now =
    form.provider === "openai-compatible" ? "No key is set, which is enough for a server on this computer only." : "No key is named, so dp uses the first one that is stored for this provider.";
  return `${dropped}${now} ${who} one.`;
}
