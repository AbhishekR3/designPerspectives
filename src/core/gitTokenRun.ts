/**
 * Running git and seeing whether a hook of the repository ran, and running it with a saved token (DRF-07, SEC-06): the token is in no
 * argument, no environment variable, no file and no setting, and nothing but git itself gets it.
 *
 * - Git asks a credential helper for a sign-in. For this one command dp's own takes the place of all others, for the host of the address
 *   alone: a line of shell that writes one word to a pipe that only this command has (`LINE_FD`), and gives git what comes back. So the
 *   token is written when git asks for it, once, and the pipe is closed after that.
 * - A hook gets every open pipe and git's settings too, and could ask the same way. Git writes what it does (its "trace2" events) to the
 *   same pipe, one after the other, so dp sees a hook start before the hook can ask: from then on nothing is given, and the pipe is closed. A
 *   server that asks for the sign-in only after the pre-push hook ran does not get the token therefore; one that asks at the first request,
 *   as they do, had it before.
 * - A push without the token has the same pipe, for the events alone: what a hook prints looks like git's own words or the remote's, so only
 *   the events tell whose no it was.
 * - The certificate of the server is always checked, also where a setting says not to, and a redirect is not followed.
 * - Everything git and the hooks print is searched for the token, in the forms it travels in, before anything else sees it.
 *
 * Who calls this has checked that the token may go to this address (gitConnect.ts).
 */

import type { GitAddress } from "../shared/gitAddress.js";
import { LINE_FD, type ChildOutcome } from "./childRun.js";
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
const HELPER = `!f() { test "$1" = get || exit 0; echo ${ASK} >&${LINE_FD}; cat <&${LINE_FD}; }; f`;

/**
 * Settings for one address, over all others that git has for it: of two settings for an address git takes the one that names more of it.
 * (`git -c` cannot take an address with "=", so such a one is named up to the folder before that.)
 */
export function forAddress(address: string, ...settings: string[]): string[] {
  const eq = address.indexOf("=");
  const at = eq < 0 ? address : address.slice(0, address.lastIndexOf("/", eq) + 1);
  return settings.flatMap((s) => [`http.${s}`, `http.${at}.${s}`]);
}

/**
 * Why no saved token goes to this address, or null. `git -c` takes no address with "=", and a setting that the person or the repository has
 * for exactly this one would count more than dp's: it could switch off the look at the certificate, or follow a redirect.
 */
export const noTokenTo = (address: string): string | null =>
  address.includes("=") ? 'The address has a "=" in it, and there git does not hold to all that dp tells it, so dp hands out no saved token for it. Push with git.' : null;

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

/** What git's events say of the hooks of one command. */
export interface HooksSeen {
  /** One started, or git did not say what it does, so that one may have. */
  started: boolean;
  /** The pre-push hook ended with a no, so git sent nothing. */
  saidNo: boolean;
}
export const NO_HOOKS: HooksSeen = { started: false, saidNo: false };

/** Reads git's events, one line each. The hooks can run git too: those write to the same pipe, and say so in their "sid". */
class Events {
  private top: string | undefined;
  private started = false;
  private saidNo = false;
  private readonly prePush = new Set<string>();

  /** True: a hook starts, or started before. */
  read(line: string): boolean {
    const sid = /"sid":"([^"]*)"/.exec(line)?.[1];
    this.top ??= sid;
    if (line.includes('"child_class":"hook"')) this.started = true;
    const child = /"child_id":(\d+)/.exec(line)?.[1];
    if (child === undefined || sid === undefined || sid !== this.top) return this.started;
    if (line.includes('"hook_name":"pre-push"')) this.prePush.add(child);
    const code = /"event":"child_exit"/.test(line) ? /"code":(-?\d+)/.exec(line)?.[1] : undefined;
    if (code !== undefined && code !== "0" && this.prePush.has(child)) this.saidNo = true;
    return this.started;
  }

  /** Git speaks, and no hook has started. */
  get noHookYet(): boolean {
    return this.top !== undefined && !this.started;
  }
  get hooks(): HooksSeen {
    return { started: !this.noHookYet, saidNo: this.saidNo };
  }
}
/** What makes git write its events to the pipe. */
const EVENTS = { GIT_TRACE2_EVENT: String(LINE_FD) }; // git takes one digit

/** Run one git command with git's own sign-in, and see what its hooks did. Started before this returns, as `runGitWrite`. */
export async function runGitWatched(call: GitWriteCall): Promise<{ outcome: ChildOutcome; hooks: HooksSeen }> {
  if (!call.hooks) return { outcome: await runGitWrite(call), hooks: NO_HOOKS };
  const events = new Events();
  // The answer ends dp's side of the pipe: a hook that reads there does not wait.
  const outcome = await runGitWrite({ ...call, env: { ...call.env, ...EVENTS }, line: (said) => (events.read(said) ? "" : null) });
  return { outcome, hooks: events.hooks };
}

export interface TokenRun {
  /** Without the token in what was printed. */
  outcome: ChildOutcome;
  hooks: HooksSeen;
  /** "none": nobody asked for a sign-in. "late": git asked after a hook had started, and got nothing. */
  token: "given" | "none" | "late";
}

/** Run one git command that signs in at `address` with this token and with nothing else. Started before this returns, as `runGitWrite`. */
export async function runGitWithToken(call: GitWriteCall, address: GitAddress, token: GitToken): Promise<TokenRun> {
  let gave: TokenRun["token"] = "none";
  const events = new Events();
  const line = (said: string): string | null => {
    if (said === ASK) {
      // Without git's events on the pipe dp could not tell whether a hook runs.
      if (gave === "given") return null;
      gave = events.noHookYet ? "given" : "late";
      return gave === "given" ? `username=${token.user}\npassword=${token.token}\n` : "";
    }
    return events.read(said) ? "" : null;
  };
  const outcome = await runGitWrite({
    ...call,
    settings: [...(call.settings ?? []), "credential.helper=", `credential.https://${address.host}.helper=${HELPER}`, ...forAddress(address.address, "sslVerify=true")],
    env: { ...call.env, ...EVENTS },
    line,
  });
  return { outcome: masked(outcome, formsOf(token)), hooks: events.hooks, token: gave };
}
