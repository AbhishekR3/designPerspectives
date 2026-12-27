/** What dp says of a push (DRF-07), for the page, for `dp push` and for the server's own reasons, so that all three say the same. Pure. */

import { nameInLine } from "./commitWords.js";
import type { PushDone, PushRefusal, PushState } from "./types.js";

const commits = (n: number): string => `${n} commit${n === 1 ? "" : "s"}`;

/** Of the commits that would go, the ones about something else than the project's architecture; null for none. */
export function otherText(n: number, other: number): string | null {
  if (!other) return null;
  if (other === n) return n === 1 ? "It changes something outside architecture/." : "All of them change something outside architecture/.";
  return `${other} of them ${other === 1 ? "changes" : "change"} something outside architecture/.`;
}

/** "5 commits not pushed, 3 of them not about the architecture". */
export function waitingText(n: number, other: number): string {
  if (!n) return "Nothing to push";
  const about = !other ? "" : other === n ? (n === 1 ? ", and it is not about the architecture" : ", none of them about the architecture") : `, ${other} of them not about the architecture`;
  return `${commits(n)} not pushed${about}`;
}

/** What this repository knows of its remote, without asking it. */
export function knownText(s: Pick<PushState, "hasRemote" | "known" | "branch">): string {
  if (s.hasRemote === null) return "dp cannot tell where this history is pushed.";
  if (!s.hasRemote) return "No remote is set, so dp does not push this history.";
  if (s.branch === null) return "This repository is on no branch, and dp pushes the branch it is on.";
  if (!s.known) return "Nothing was pushed from here yet.";
  const { commits: n, other } = s.known;
  return n ? `${waitingText(n, other)}, as of the last push or pull.` : "Everything was pushed, as of the last push or pull.";
}

export function pushedText(p: PushDone): string {
  const where = `${p.commits ? `${commits(p.commits)} to ` : ""}${nameInLine(p.branch)} ${p.commits ? "at" : "to"} ${nameInLine(p.address)}`;
  return [
    `Pushed ${where}${p.first ? ", which did not have this branch before" : ""}.`,
    ...(p.commits ? [] : ["It had the commits already, on another branch."]),
    ...(p.token === null ? [] : [`The remote took the saved token "${nameInLine(p.token)}".`]),
  ].join(" ");
}

/** Why there was no push, as a terminal says it: nothing is left on screen there to look at again. */
export const terminalReason = (no: { code: PushRefusal; reason: string }): string => (no.code === "changed" ? "Something changed since you were shown this. Run dp push again." : no.reason);

/** The remote has commits that are not here. dp never pulls. A command that people copy names no branch that means more than a name to a shell. */
export const pullFirst = (branch: string): string =>
  `The remote has commits this project does not have. Pull first (${/^\w[\w./-]*$/.test(branch) ? `git pull origin ${branch}` : "git pull, with this branch,"} in the project folder), then push again.`;

/** Said of an address of this computer itself, in a browser. */
export const LOOPBACK_REMOTE = "An address of this computer can be set only with `dp push --set-remote` in a terminal on the computer that runs dp.";
