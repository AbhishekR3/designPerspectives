/**
 * Pushing the project's commits (DRF-07) on the History page: what a project's line shows, which buttons it has, the words of the two
 * dialogs and the choice of a saved token. Pure. The sentences that `dp push` says too are in `shared/pushWords.ts`.
 */

import { nameInLine } from "../../../src/shared/commitWords.js";
import { readGitAddress } from "../../../src/shared/gitAddress.js";
import { LOOPBACK_REMOTE, waitingText } from "../../../src/shared/pushWords.js";
import type { PushLook, PushRefusal, PushState, PushToken } from "../../../src/shared/types.js";
import { PROGRAMS_OTHERS } from "./commitText.js";
import { plural } from "./plural.js";

export { knownText, LOOPBACK_REMOTE as LOOPBACK, otherText, pushedText, waitingText } from "../../../src/shared/pushWords.js";
export { nameInLine };

/** Refusals that say the repository (or this server) is not one dp works in: nothing about its remote can be changed then. */
const NO_REMOTE_CHANGE: ReadonlySet<PushRefusal> = new Set(["no-git", "no-repository", "outside", "too-large", "read-only", "git-version"]);
/** Refusals that the line says in another way already, or that the Push dialog deals with. */
const SAID_ELSEWHERE: ReadonlySet<PushRefusal> = new Set(["no-remote", "remote", "not-accepted", "programs"]);

export interface PushLineView {
  /** "Push…" */
  push: boolean;
  /** The label of the button that opens the remote dialog; null: no button. */
  remote: string | null;
  /** This person may open the dialog to accept an address that waits. */
  accept: boolean;
  /** git has an `origin` that nobody accepted here. */
  notAccepted: boolean;
  /** Why no push can be made, where the line does not say it already. */
  refused: string | null;
}

export function lineView(s: PushState): PushLineView {
  const code = s.refused?.code;
  const fixed = !!code && NO_REMOTE_CHANGE.has(code);
  const change = (s.can || s.canAccept) && !fixed;
  return {
    push: s.can && !!s.remote?.accepted && (!code || code === "programs" || code === "busy"), // busy: for a moment, and the dialog asks anew
    remote: change ? (s.hasRemote ? "Change remote…" : "Set remote…") : null,
    accept: s.canAccept && !fixed,
    notAccepted: !!s.remote && !s.remote.accepted,
    refused: s.refused && !SAID_ELSEWHERE.has(s.refused.code) && (s.can || s.canAccept || s.refused.code === "several") ? s.refused.reason : null,
  };
}

/** Nothing to push, nothing that waits for someone and no problem: in the view of every project such a repository gets no line. */
export function isQuiet(s: PushState): boolean {
  const toPush = s.hasRemote && (!s.known || s.known.commits > 0);
  const waits = !!s.proposed || !!s.remoteProblem || (!!s.remote && !s.remote.accepted);
  return !toPush && !waits;
}

/**
 * Whether a project's box gets the push line. With one project on the page (`shown`) it always does. Among several, a repository that holds
 * more than one of them is shown once, with the first that is on the page: a project whose model cannot be read is not.
 */
export function showsPushLine(project: string, s: PushState, shown: readonly string[]): boolean {
  if (shown.length === 1) return true;
  const first = s.repository?.projects?.find((id) => shown.includes(id));
  if (first !== undefined && first !== project) return false;
  return !isQuiet(s);
}

export const listText = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export const NOT_ACCEPTED = "not accepted yet";
export const UNACCEPTED = "git has this address, and nobody has accepted it here.";
export const WAITS_FOR_ACCEPT = "Waits for someone who may accept it.";
export const proposedBy = (by: string | null, when: string): string => (by ? `Proposed by ${nameInLine(by)}, ${when}:` : `Proposed ${when}:`);

// ------------------------------------------------------------------ the Push dialog

export const ASKING = "Asking the remote…";
export const PUSHING = "Pushing… This can take a while. If you close this, the push goes on, and a notice says how it ended.";
/** The button that closes the dialog. A push that runs is not stopped by it, and where there is nothing to press there is nothing to cancel. */
export const closeLabel = (o: { pushing: boolean; plain: boolean }): string => (o.pushing || o.plain ? "Close" : "Cancel");
export const OUTSIDE_MARK = "outside architecture/";
export const FIRST_PUSH = "The remote does not have this branch yet.";
export const CHANGED = "Something changed since this was shown. Look at it again, then press Push.";
/** The count alone: how many are about something else stands in a note of its own (`otherText`). */
export const summaryText = (commits: number): string => (commits ? `${waitingText(commits, 0)}.` : "The remote has all of these commits already, on another branch. A push adds them to this one.");
export const pushButton = (commits: number): string => (commits ? `Push ${plural(commits, "commit")}` : "Push the branch");
/** "ahead" and "up-to-date" are no failures: the remote answered, and there is nothing to press. */
export const isPlain = (code: PushRefusal): boolean => code === "ahead" || code === "up-to-date";
export const maybeText = (reason: string): string => `${reason} dp may have pushed all the same. Look again before you push again.`;
/** Whether the remote's answer said more than the line on the page does. */
export const learnt = (line: Pick<PushState, "known">, now: Pick<PushState, "known">): boolean => line.known?.commits !== now.known?.commits || line.known?.other !== now.known?.other;
export const failedText = (code: PushRefusal, reason: string): string => (code === "unclear" || isPlain(code) ? reason : `dp did not push. ${reason}`);

export const PUSH_PROGRAMS_INTRO =
  "This repository names programs that git would start on the computer that runs dp. dp asks the remote and pushes only after somebody there has accepted them, and asks again when they change.";
/** For a screen reader: the list of programs comes in with nothing else said. */
export const PUSH_PROGRAMS_WAIT = "This repository names programs that have to be accepted before dp asks the remote.";
export const PUSH_PROGRAMS_ELSEWHERE = `Also for commits and pushes ${PROGRAMS_OTHERS}`;
export const PUSH_PROGRAMS_SOMEONE_ELSE = "Someone with the permission to run the hub must accept them on the computer that runs dp, or with `dp push --accept-programs` there.";

// ------------------------------------------------------------------ the remote dialog

export const NO_TOKEN = "None: use git's own sign-in on the computer that runs dp";
export const SSH_KEYS = "An ssh address signs in with the ssh keys of the computer that runs dp: there is no token to choose.";
export const ACCEPT_MEANS = "Once an address is accepted, everyone who may push in this project can push there.";
export const PROPOSE_MEANS = "Someone who may accept addresses has to accept it before dp pushes there.";
export const SAME_ADDRESS = "This is the accepted address already.";
export const TAKES_BACK = "This is the accepted address already. Taking the proposal back leaves it as it is.";
export const ANSWERED = "The remote answered. Whether it takes a push shows only at a push: a remote that anyone may read answers without a sign-in.";
export const PROPOSED_NOTICE = "The address is proposed. Someone who may accept addresses has to accept it.";
export const SET_NOTICE = "The remote is set.";
export const TAKEN_BACK_NOTICE = "The proposal is taken back.";

const acceptedIs = (s: Pick<PushState, "remote">, address: string): boolean => !!s.remote?.accepted && s.remote.address === address.trim();

/** What is wrong with the address in the field. `leaving`: as the person leaves the field, where an accepted address of this computer is fine. */
export function addressProblem(typed: string, s: Pick<PushState, "remote">, leaving = false): string | null {
  const read = readGitAddress(typed);
  if ("problem" in read) return leaving && !typed.trim() ? null : read.problem;
  if (read.loopback && !(leaving && acceptedIs(s, typed))) return LOOPBACK_REMOTE;
  return null;
}

/** "Test connection" asks the address and with the token that are set: not offered with another address typed, and "set-first" with another token chosen. */
export function testable(s: Pick<PushState, "can" | "remote">, typed: string, picked: string | null): "yes" | "no" | "set-first" {
  if (!s.can || !acceptedIs(s, typed)) return "no";
  return picked !== null && picked !== (s.remote?.credential ?? "") ? "set-first" : "yes";
}
export const SET_FIRST = "To test the connection with this choice, press Set remote first.";

export type TokenChoice = { kind: "unknown" } | { kind: "ssh" } | { kind: "none"; host: string } | { kind: "choose"; host: string; tokens: PushToken[] };

/** Which saved tokens can go with an address: those for its host. */
export function tokenChoice(tokens: readonly PushToken[] | undefined, typed: string): TokenChoice {
  const read = readGitAddress(typed);
  if ("problem" in read) return { kind: "unknown" };
  if (read.kind === "ssh") return { kind: "ssh" };
  const fit = (tokens ?? []).filter((t) => t.host === read.host);
  return fit.length ? { kind: "choose", host: read.host, tokens: fit } : { kind: "none", host: read.host };
}

/** The token to send with an address: the one chosen, when it fits the host and opens; with none chosen yet, the one the address has now. "" is none. */
export function chosenToken(choice: TokenChoice, picked: string | null, s: Pick<PushState, "remote">, typed: string): string {
  if (choice.kind !== "choose") return "";
  const want = picked ?? (s.remote && s.remote.address === typed.trim() ? (s.remote.credential ?? "") : "");
  return choice.tokens.some((t) => t.name === want && !t.locked) ? want : "";
}

export const tokenLabel = (t: PushToken): string => (t.locked ? `${t.name} (locked: cannot be opened here)` : t.name);

/** What a press of "Test connection" found. `answered`: the remote was reached, whatever it has. */
export function testResult(r: PushLook): { answered: boolean; text: string; output?: string } {
  if (r.ok) return { answered: true, text: ANSWERED };
  if (isPlain(r.code)) return { answered: true, text: `The remote answered. ${r.reason}` };
  return { answered: false, text: r.reason, output: r.output };
}
