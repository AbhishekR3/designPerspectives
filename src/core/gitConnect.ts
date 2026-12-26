/**
 * Git commands that connect to a remote (DRF-07): how they sign in, and what a remote's no means in words.
 *
 * - First git's own way: the credential helpers of the person who runs dp, or their ssh keys. Nobody is asked anything. When the remote does
 *   not take that, once more with the saved token that was accepted with the address (gitTokenRun.ts). A public repository answers a question
 *   without a sign-in, so the no can come at the push itself.
 * - Only the protocol of the address may be used, and a redirect is not followed: it could lead to another host.
 * - ssh gets the person's own command (`GIT_SSH_COMMAND`, `core.sshCommand`), with two options before all others: ask nobody anything, and do
 *   not lend the keys on to the other computer.
 *
 * Right before each start the caller's `check` runs, with nothing awaited in between.
 */

import type { GitAddress } from "../shared/gitAddress.js";
import type { PushRefusal } from "../shared/types.js";
import type { ChildOutcome } from "./childRun.js";
import { refuse, settingOf, type GitPlace, type Refused } from "./gitPlace.js";
import { forAddress, runGitWithToken, type GitToken } from "./gitTokenRun.js";
import { runGitWrite, type GitWriteCall } from "./gitWriteRun.js";

/** How long a remote has to say what it has. */
export const LOOK_LIMIT_MS = 30_000;

// ------------------------------------------------------------------ how git connects

/** The person's own ssh command with dp's options; undefined: git finds another program than ssh, which is left as it is. */
function sshCommand(place: GitPlace): string | undefined {
  const own = process.env.GIT_SSH_COMMAND || settingOf(place.settings, "core.sshcommand");
  if (!own) return process.env.GIT_SSH ? undefined : "ssh -o BatchMode=yes -o ForwardAgent=no";
  // Of an option given twice ssh takes the first.
  const m = /^(\s*(?:[^\s'"\\]*\/)?ssh)(?=\s|$)/.exec(own);
  return m?.[1] === undefined ? undefined : `${m[1]} -o BatchMode=yes -o ForwardAgent=no${own.slice(m[1].length)}`;
}

/** What every command that connects to this address gets. */
function connecting(call: GitWriteCall, address: GitAddress, place: GitPlace | null): GitWriteCall {
  const env: Record<string, string> = { GCM_INTERACTIVE: "never" };
  const ssh = address.kind === "ssh" && place !== null ? sshCommand(place) : undefined;
  if (ssh !== undefined) env.GIT_SSH_COMMAND = ssh;
  return {
    ...call,
    settings: [...(call.settings ?? []), "credential.interactive=false", ...(address.kind === "https" ? forAddress(address.address, "followRedirects=false") : [])],
    env: { ...env, ...call.env },
    protocols: address.kind,
  };
}

/** `git ls-remote` for the branches of a remote. The address stands in it, never a name that the repository gives a meaning. */
export const lookCall = (top: string, address: string, signal?: AbortSignal): GitWriteCall => ({
  top,
  args: ["ls-remote", "--heads", "--refs", "--upload-pack=git-upload-pack", address],
  timeoutMs: LOOK_LIMIT_MS,
  hooks: false,
  signal,
});
/** The same outside any repository: no setting of the project's counts. For a token, which needs nothing of the project to look. */
export const lookOutside = (call: GitWriteCall): GitWriteCall => ({ ...call, env: { ...call.env, GIT_DIR: "/dev/null" } });

// ------------------------------------------------------------------ what a remote's no means

const textOf = (o: ChildOutcome): string => ("stderr" in o ? o.stderr.toString("utf-8") : "");

/** What became of a sign-in that the remote did not take. */
type NoEntry = "none" | "wrong" | "forbidden" | "hidden" | "keys";
const NO_ENTRY: readonly (readonly [RegExp, NoEntry])[] = [
  // The second from a git that knows `credential.interactive`.
  [/could not read (?:Username|Password) for |unable to get password from user/, "none"],
  [/Authentication failed for |requested URL returned error: 401/, "wrong"],
  [/requested URL returned error: 403/, "forbidden"],
  [/^fatal: repository .* not found$|requested URL returned error: 404|Repository not found|does not appear to be a git repository/m, "hidden"],
  [/Permission denied \((?:publickey|password|keyboard)/, "keys"],
];
/** Null: it is not the sign-in that went wrong. */
export function noEntry(o: ChildOutcome): NoEntry | null {
  if (o.ok || o.why !== "exit") return null;
  const said = textOf(o);
  return NO_ENTRY.find(([text]) => text.test(said))?.[1] ?? null;
}

const OWN_NO: Readonly<Record<NoEntry, string>> = {
  none: "The remote asks for a sign-in, and git has none for it on the computer that runs dp.",
  wrong: "The remote refused the sign-in that git has on the computer that runs dp.",
  forbidden: "The remote does not allow this with the sign-in that git has on the computer that runs dp.",
  hidden: "The remote has nothing at this address, or hides it from the sign-in that git has on the computer that runs dp.",
  keys: "The remote refused the ssh keys of the computer that runs dp.",
};
/** The same for the saved token called `name`. */
export function tokenNo(no: NoEntry, name: string): string {
  switch (no) {
    case "none":
      return `The remote asks for a sign-in only after a hook of this repository has started, and dp hands out the saved token "${name}" only before that. Push with git.`;
    case "wrong":
    case "keys":
      return `The remote refused the saved token "${name}".`;
    case "forbidden":
      return `The remote does not allow this with the saved token "${name}".`;
    case "hidden":
      return `The remote has nothing at this address, or hides it from the saved token "${name}".`;
    default: {
      const never: never = no;
      return never;
    }
  }
}

/** Other reasons why git got no answer that it could use: none of them comes after the remote took anything, when git ends with 128. */
const NO_ANSWER: readonly (readonly [RegExp, PushRefusal, string])[] = [
  [/Could not resolve host/i, "unreachable", "The host of the remote was not found."],
  [/certificate/i, "unreachable", "The remote has a certificate that this computer does not trust, so dp did not go on."],
  [
    /Host key verification failed|HOST IDENTIFICATION HAS CHANGED/,
    "unreachable",
    "ssh on the computer that runs dp does not know this host, or knows it by another key. Connect to it once with ssh there.",
  ],
  [
    /Failed to connect|Couldn't connect|Connection refused|Connection timed out|Operation timed out|No route to host|Network is unreachable|Connection reset|Connection closed/i,
    "unreachable",
    "The remote could not be reached.",
  ],
  [/requested URL returned error: 3\d\d/, "refused", "The remote sends git on to another address, and dp does not follow it there. Write the address that the repository really has."],
  [/requested URL returned error: \d+/, "unreachable", "The remote answered with an error of its own. Try again later."],
  [/Could not read from remote repository/, "refused", "The remote did not let git in, or has nothing at this address."],
];

/** Why git could not do what it was asked for; the sign-in is looked at before (`noEntry`). `who`: who takes the time, "The remote". */
export function noAnswer(o: Exclude<ChildOutcome, { ok: true }>, who: string, limitMs: number): Refused<PushRefusal> {
  switch (o.why) {
    case "start":
      return o.errno === "ENOENT" ? refuse("no-git", "Git is not installed on the computer that runs dp, or dp cannot find it.") : refuse("failed", `dp could not start git (${o.errno ?? "error"}).`);
    case "timeout":
      return refuse("timeout", `${who} took longer than ${limitMs >= 120_000 ? `${limitMs / 60_000} minutes` : `${limitMs / 1000} seconds`}, so dp stopped git.`);
    case "too-large":
      return refuse("too-large", "The remote says more than dp can take in: it has too many branches.");
    case "cancelled":
      return refuse("failed", "It was stopped.");
    case "exit": {
      const said = textOf(o);
      const [, code, reason] = NO_ANSWER.find(([text]) => text.test(said)) ?? [null, "failed" as const, "Git ended with an error."];
      return refuse(code, reason);
    }
    default: {
      const never: never = o;
      return never;
    }
  }
}

// ------------------------------------------------------------------ git's own sign-in, then the token

export interface Connection {
  place: GitPlace;
  address: GitAddress;
  /** Whether everything still holds, or why git must not be started. Synchronous. */
  check: () => Refused<PushRefusal> | null;
  /** The saved token accepted with the address, opened now; null: none was. Why it cannot be used. */
  token: () => GitToken | Refused<PushRefusal> | null;
}

/** How one command ended. `by`: the saved token that the remote asked for and took; null: git's own sign-in, or none. */
export interface Connected {
  outcome: ChildOutcome;
  by: string | null;
  /** The remote let nobody in. */
  no?: Refused<PushRefusal>;
}

/** Run a command that connects. `withToken`: the same for the saved token. `tokenFirst`: the remote took that a moment ago, and not git's own sign-in. */
export async function signedIn(c: Connection, call: GitWriteCall, withToken: GitWriteCall = call, tokenFirst = false): Promise<Connected | Refused<PushRefusal>> {
  let own: Connected | null = null;
  if (!tokenFirst) {
    const stop = c.check();
    if (stop) return stop;
    const outcome = await runGitWrite(connecting(call, c.address, c.place));
    const no = noEntry(outcome);
    if (no === null) return { outcome, by: null };
    own = { outcome, by: null, no: refuse("refused", OWN_NO[no]) };
    if (c.address.kind !== "https") return own;
  }
  const stop = c.check();
  if (stop) return stop;
  const token = c.token();
  const alsoSaid = (code: PushRefusal, reason: string): Refused<PushRefusal> => refuse(code, own?.no ? `${own.no.reason} ${reason}` : reason);
  if (token === null) return own ?? refuse("refused", "No saved token was accepted with this address.");
  if ("code" in token) return own ? { ...own, no: alsoSaid(token.code, token.reason) } : token;
  const run = await runGitWithToken(connecting(withToken, c.address, c.place), c.address, token);
  const no = noEntry(run.outcome);
  return { outcome: run.outcome, by: run.token === "given" ? token.name : null, ...(no === null ? {} : { no: alsoSaid("refused", tokenNo(run.token === "late" ? "none" : no, token.name)) }) };
}

/** Ask a remote for its branches with this token and nothing else. */
export const lookWithToken = (top: string, address: GitAddress, token: GitToken) => runGitWithToken(connecting(lookOutside(lookCall(top, address.address)), address, null), address, token);

/** The branches in the answer of `lookCall`, by name; null: it is no such answer. */
export function branchesIn(o: Extract<ChildOutcome, { ok: true }>): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const line of o.stdout.toString("utf-8").split("\n").filter(Boolean)) {
    const m = /^([0-9a-f]{40}(?:[0-9a-f]{24})?)\trefs\/heads\/(.+)$/.exec(line);
    if (m?.[1] === undefined || m[2] === undefined) return null;
    out.set(m[2], m[1]);
  }
  return out;
}
