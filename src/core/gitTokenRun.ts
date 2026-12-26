/**
 * Running git with a saved token (DRF-07, SEC-06): the token is in no argument, no environment variable, no file and no setting, and
 * nothing but git itself gets it.
 *
 * - Git asks a credential helper for a sign-in. For this one command dp's own takes the place of all others, for the host of the address
 *   alone: a line of shell that writes one word to a pipe that only this command has (descriptor 3), and gives git what comes back. So the
 *   token is written when git asks for it, once, and the pipe is closed after that.
 * - A hook gets every open pipe and git's settings too, and could ask the same way. Git writes what it does (its "trace2" events) to the
 *   same pipe, one after the other, so dp sees a hook start before the hook can ask: from then on nothing is given, and the pipe is closed. A
 *   server that asks for the sign-in only after the pre-push hook ran does not get the token therefore; one that asks at the first request,
 *   as they do, had it before.
 * - The certificate of the server is always checked, also where a setting says not to, and a redirect is not followed.
 * - Everything git and the hooks print is searched for the token, in the forms it travels in, before anything else sees it.
 *
 * Who calls this has checked that the token may go to this address (gitConnect.ts).
 */

import type { GitAddress } from "../shared/gitAddress.js";
import type { ChildOutcome } from "./childRun.js";
import { ofRepository, type GitPlace } from "./gitPlace.js";
import { runGitWrite, type GitWriteCall } from "./gitWriteRun.js";

/** A saved token, opened. */
export interface GitToken {
  /** The credential's name. */
  name: string;
  /** What git signs in as. */
  user: string;
  token: string;
}

/** What the helper writes to say that git wants the sign-in. */
const ASK = "dp-token";
const HELPER = `!f() { test "$1" = get || exit 0; echo ${ASK} >&3; cat <&3; }; f`;

/**
 * Settings for one address, over all others that git has for it: of two settings for an address git takes the one that names more of it.
 * (`git -c` cannot take an address with "=", so such a one is named up to the folder before that.)
 */
export function forAddress(address: string, ...settings: string[]): string[] {
  const eq = address.indexOf("=");
  const at = eq < 0 ? address : address.slice(0, address.lastIndexOf("/", eq) + 1);
  return settings.flatMap((s) => [`http.${s}`, `http.${at}.${s}`]);
}

/** Whether git can be given this token: a line break in it would end the line that git reads, and begin another one. */
export const fitsGit = (token: string): boolean => token !== "" && !/[\p{Cc}\p{Cs}]/u.test(token);

/**
 * Settings of the repository's own that say how git connects or signs in, and what a remote is. The person at the computer can have such
 * settings; a repository that has them could send the token to another place, and no option of dp's switches all of them off.
 */
const CONNECTS = /^(?:http|credential|url|protocol)\.|^core\.(?:sshcommand|gitproxy|askpass)$|^remote\..*\.(?:proxy.*|pushurl)$/s;
export const NOT_WITH_THESE_SETTINGS = "This repository has settings of its own for how git connects, so dp does not hand it a token.";
export const connectsItself = (place: GitPlace): boolean => place.settings.some((s) => ofRepository(s) && CONNECTS.test(s.key));

/** The token in every form in which git, a server or a hook could print it, the longest first. */
function formsOf({ user, token }: GitToken): string[] {
  const forms = [`${user}:${token}`, token].flatMap((t) => [t, encodeURIComponent(t), Buffer.from(t).toString("base64"), Buffer.from(t).toString("base64url")]);
  return [...new Set(forms)].sort((a, b) => b.length - a.length);
}

/** What a program printed, without the token. Bytes that are no text stay as they are. */
function without(bytes: Buffer, forms: readonly string[]): Buffer {
  let text = bytes.toString("latin1");
  for (const f of forms) text = text.replaceAll(Buffer.from(f).toString("latin1"), "[the saved token]");
  return Buffer.from(text, "latin1");
}
const masked = (o: ChildOutcome, forms: readonly string[]): ChildOutcome => ("stdout" in o ? { ...o, stdout: without(o.stdout, forms), stderr: without(o.stderr, forms) } : o);

export interface TokenRun {
  /** Without the token in what was printed. */
  outcome: ChildOutcome;
  /** "none": nobody asked for a sign-in. "late": git asked after a hook had started, and got nothing. */
  token: "given" | "none" | "late";
}

/** Run one git command that signs in at `address` with this token and with nothing else. Started before this returns, as `runGitWrite`. */
export async function runGitWithToken(call: GitWriteCall, address: GitAddress, token: GitToken): Promise<TokenRun> {
  let gave: TokenRun["token"] = "none";
  let events = false;
  let hook = false;
  const line = (said: string): string | null => {
    if (said === ASK) {
      // Without git's events on the pipe dp could not tell whether a hook runs.
      if (gave === "given") return null;
      gave = events && !hook ? "given" : "late";
      return gave === "given" ? `username=${token.user}\npassword=${token.token}\n` : "";
    }
    events ||= said.startsWith("{");
    if (!said.includes('"child_class":"hook"')) return null;
    hook = true;
    return "";
  };
  const outcome = await runGitWrite({
    ...call,
    settings: [...(call.settings ?? []), "credential.helper=", `credential.https://${address.host}.helper=${HELPER}`, ...forAddress(address.address, "sslVerify=true")],
    env: { ...call.env, GIT_TRACE2_EVENT: "3" },
    line,
  });
  return { outcome: masked(outcome, formsOf(token)), token: gave };
}
