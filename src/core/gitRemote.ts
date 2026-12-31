/**
 * Where a project's commits are pushed to (DRF-07): the remote `origin` of its repository and no other, once somebody accepted its address on
 * this computer.
 *
 * - A repository says itself where it is pushed to, and one that came with a folder from somewhere else can name any place. So dp pushes only
 *   to an address that a person with `credentials` or `hub.admin` accepted here, or somebody with `dp push --set-remote` in a terminal. What
 *   counts is where a push really goes: git's word for it, after every setting that turns one address into another.
 * - Accepted addresses are kept in `git-remotes-accepted.json` next to dp's key file (acceptRecord.ts), under the repository's real folder,
 *   with the name of the saved token that may be used there. Another address in git's settings is not accepted, whoever wrote it.
 * - Git keeps what it knows of `origin` when another address takes the place of the one before, and would say of the new one what the old
 *   one has. So dp notes what git knew then, and what dp itself saw at the new address since (`After`).
 * - A person who may only push can propose an address. It is kept in `.dp/push.json` until somebody accepts it, and not in git's own
 *   settings: a `git push` in a terminal would go there too.
 * - A remote that dp cannot use is said without its address: that can hold a sign-in.
 *
 * Nothing here connects to anything. Whoever starts git asks `originOf` and `acceptedRemote` just before, with nothing in between.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readGitAddress, type GitAddress } from "../shared/gitAddress.js";
import { LOOPBACK_REMOTE } from "../shared/pushWords.js";
import type { PushRefusal, PushState } from "../shared/types.js";
import { readEntries, recordFile, writeEntries, type AcceptRecord, type EntryForm } from "./acceptRecord.js";
import { gitPlace, isRefused, isTrue, ofRepository, refuse, settingOf, type GitPlace, type Refused } from "./gitPlace.js";
import { gitText, GitTimeout, thisRepositoryAlone } from "./gitRun.js";
import { noTokenTo } from "./gitTokenRun.js";
import { GitBusy, gitJob, runGitWrite } from "./gitWriteRun.js";
import { logError, logLine } from "./logContext.js";
import { ModelError } from "./modelEdits.js";
import { ensureGitignored, USERS_DIR } from "./users.js";
import { atomicWrite, isObj, present, readPlainFile, realFolder, type Obj } from "./util.js";

// ------------------------------------------------------------------ what git has

export type Origin =
  | { kind: "none" }
  | { kind: "address"; address: GitAddress }
  /** One that dp does not push to. `problem`: why, without the address. `replaceable`: another address can take its place. */
  | { kind: "unusable"; problem: string; replaceable: boolean };

const unusable = (problem: string, replaceable = false): Origin => ({ kind: "unusable", problem, replaceable });

/** Every address that a push to `origin` goes to, as git ends up with them; null: there is no such remote. */
function pushedTo(top: string): string[] | null {
  try {
    return gitText(top, ["remote", "get-url", "--push", "--all", "origin"]).replace(/\n$/, "").split("\n");
  } catch (e) {
    if (e instanceof GitTimeout || !/No such remote/.test(String((e as { stderr?: unknown }).stderr ?? ""))) throw e;
    return null;
  }
}

/** The remote `origin` of a repository. */
export function originOf(place: GitPlace): Origin {
  const addresses = pushedTo(place.top);
  if (addresses === null) {
    const some = place.settings.some((s) => ofRepository(s) && s.key.startsWith("remote.origin."));
    return some ? unusable("This repository has a remote without an address. Repair it with git: git remote remove origin, then set the address here.") : { kind: "none" };
  }
  const set = (name: string): string | null | undefined => settingOf(place.settings, `remote.origin.${name}`);
  if (set("pushurl") !== undefined) return unusable("The remote of this repository has a separate address for pushing. Push with git.");
  if (addresses.length !== 1) return unusable("The remote of this repository has several addresses, and a push goes to all of them. Push with git.");
  if (isTrue(set("mirror"))) return unusable("The remote of this repository is a mirror, which takes over every branch and deletes others. Push with git.");
  if (set("vcs") !== undefined) return unusable("The remote of this repository is not a git server. Push with git.");
  const read = readGitAddress(addresses[0] ?? "");
  // What is wrong is not said: that sentence can name a part of the address.
  if ("problem" in read)
    return unusable(
      "dP does not push to the address that this repository has for its remote: it holds a sign-in, or is not a plain https or ssh address. Push with git, or set another address here.",
      true,
    );
  return { kind: "address", address: read };
}

// ------------------------------------------------------------------ what was accepted

/** An address that somebody accepted for a repository. */
export interface AcceptedRemote {
  address: string;
  /** The saved token that may be used there, by its name; null: git's own sign-in only. */
  credential: string | null;
  at: string;
  /** What is known of it. When git had it already, all that git knows is of this one (`ALL_OF_IT`); else it took the place of another address, or of none. */
  after?: After;
}

/** What says something of an address that is the remote only since a while. */
interface After {
  /** Since when. */
  since: string;
  /** The refs that git had of the remote then, as `digestOf` says them: one that is still the same says nothing of this address. Null: too many to note, so none of git's does. */
  knew: string[] | null;
  /** What dp itself saw there last, by branch: the commit it was on, and when dp pushed there (null: it never did). */
  has: Record<string, SeenBranch>;
}
const ALL_OF_IT: After = { since: new Date(0).toISOString(), knew: [], has: {} };
interface SeenBranch {
  sha: string;
  at: string | null;
  /** The commit that git's own ref of the branch was on then; null: it had none. Once git has another word, what dp saw is older than that. */
  ref: string | null;
}
/** Of so many refs dp notes what they were. (The record holds every repository's, and a file of more than 4 MB is not read.) */
const KNEW_MAX = 5000;

const RECORD: AcceptRecord = { file: "git-remotes-accepted.json", again: "accept the addresses of your remotes again", showPath: false };
const FORM: EntryForm<AcceptedRemote> = {
  read: (v) => {
    if (!isObj(v)) return null;
    const { address, credential, at, after, ...others } = v;
    if (Object.keys(others).length) return null;
    if (typeof address !== "string" || "problem" in readGitAddress(address) || (credential !== null && typeof credential !== "string") || typeof at !== "string") return null;
    if (after === undefined) return { address, credential, at };
    const read = readAfter(after);
    return read && { address, credential, at, after: read };
  },
  // The digests in one text: a line for each would double the file.
  write: ({ address, credential, at, after }) => ({ address, credential, at, ...(after ? { after: { since: after.since, knew: after.knew && after.knew.join(" "), has: after.has } } : {}) }),
};

const isCommit = (v: unknown): v is string => typeof v === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v);
const isTime = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
function readAfter(v: unknown): After | null {
  if (!isObj(v) || Object.keys(v).sort().join() !== "has,knew,since") return null;
  const { since, knew, has } = v;
  if (!isTime(since) || !isObj(has) || (knew !== null && (typeof knew !== "string" || !/^(?:[0-9a-f]{12}(?: |$))*$/.test(knew)))) return null;
  const branches: [string, SeenBranch][] = [];
  for (const [branch, seen] of Object.entries(has)) {
    if (!isObj(seen) || Object.keys(seen).sort().join() !== "at,ref,sha") return null;
    const { sha, at, ref } = seen;
    if (!isCommit(sha) || !(at === null || isTime(at)) || !(ref === null || isCommit(ref))) return null;
    branches.push([branch, { sha, at, ref }]);
  }
  return { since, knew: knew === null ? null : knew.split(" ").filter(Boolean), has: Object.fromEntries(branches) };
}

// ------------------------------------------------------------------ what is known of it without asking

/** A ref that git keeps of a branch of the remote. */
interface HeardRef {
  name: string;
  sha: string;
  /** "commit", or what else somebody made it lead to. */
  type: string;
}
function refsOf(place: GitPlace): HeardRef[] {
  const refs = gitText(place.top, ["for-each-ref", "--format=%(objectname) %(objecttype) %(refname)", "refs/remotes/origin"]);
  return refs.split("\n").flatMap((l) => {
    const [sha, type, name] = l.split(" ");
    return sha && type && name ? [{ sha, type, name }] : [];
  });
}
const refOf = (refs: readonly HeardRef[], branch: string): string | null => refs.find((r) => r.name === `refs/remotes/origin/${branch}`)?.sha ?? null;
const digestOf = ({ sha, name }: HeardRef): string => crypto.createHash("sha256").update(`${sha} ${name}`).digest("hex").slice(0, 12);

export interface Heard {
  /** Git's refs of the remote that say something of the address it has now. */
  refs: HeardRef[];
  /** What dp itself saw there, by branch: the commit (null: git has a later word of the branch), and when dp last pushed it there. */
  has: ReadonlyMap<string, { sha: string | null; at: string | null }>;
  /** Git's log of its refs says something of this address from then on (ms). */
  since: number;
}

/** What git and dp heard of the remote, where it leads now. */
export function heardOf(place: GitPlace, origin: Origin): Heard {
  const refs = refsOf(place);
  const accepted = acceptedRemote(place.common);
  // Somebody gave the remote another address with git, also one that dp does not take, and nothing says when: all that git knows can be of the accepted one.
  if (accepted && (origin.kind === "address" ? origin.address.address !== accepted.address : origin.kind === "unusable" && origin.replaceable)) return { refs: [], has: new Map(), since: Infinity };
  // Where nothing was ever accepted, dp knows of no other address than the one git has, so what git knows counts.
  const after = isAccepted(place, origin) ? accepted?.after : undefined;
  if (!after) return { refs, has: new Map(), since: -Infinity };
  const knew = after.knew && new Set(after.knew);
  const has = Object.entries(after.has).map(([branch, { sha, at, ref }]) => [branch, { sha: refOf(refs, branch) === ref ? sha : null, at }] as const);
  return { refs: knew ? refs.filter((r) => !knew.has(digestOf(r))) : [], has: new Map(has), since: Date.parse(after.since) };
}

/** dp saw that a branch is on this commit at the accepted address, or that it is not there (null); `pushed`: because dp just pushed it. Never throws: what was asked for is done. */
export function noteSeen(o: { place: GitPlace; address: string; branch: string; sha: string | null; pushed: boolean }, now: () => Date = () => new Date()): void {
  try {
    const { common } = o.place;
    const file = recordFile(RECORD);
    const entries = readEntries(RECORD, file, FORM);
    const entry = entries[common];
    if (!entry?.after || entry.address !== o.address) return;
    const has = new Map(Object.entries(entry.after.has));
    const was = has.get(o.branch);
    if (o.sha === null) {
      if (!has.delete(o.branch)) return;
    } else {
      const ref = refOf(refsOf(o.place), o.branch);
      if (!o.pushed && was?.sha === o.sha && was.ref === ref) return;
      has.set(o.branch, { sha: o.sha, at: o.pushed ? now().toISOString() : (was?.at ?? null), ref });
    }
    writeEntries(RECORD, file, FORM, { ...entries, [common]: { ...entry, after: { ...entry.after, has: Object.fromEntries(has) } } });
  } catch (e) {
    logError("dP could not note what the remote has:", e);
  }
}

/** The address accepted for the repository at `common` (`GitPlace.common`); null: none, or the record of them cannot be used. */
export function acceptedRemote(common: string): AcceptedRemote | null {
  try {
    return readEntries(RECORD, recordFile(RECORD), FORM)[common] ?? null;
  } catch {
    return null;
  }
}

/** Forget it: another repository that comes to that place is not the one it was accepted for. Never throws: a record that cannot be used accepts nothing either. */
export function forgetRemote(common: string): void {
  try {
    const file = recordFile(RECORD);
    const { [common]: entry, ...others } = readEntries(RECORD, file, FORM);
    if (entry) writeEntries(RECORD, file, FORM, others);
  } catch {
    // nothing is accepted then
  }
}

// ------------------------------------------------------------------ what was proposed

export const PUSH_FILE_REL = `${USERS_DIR}/push.json`;
type Proposed = NonNullable<PushState["proposed"]>;

/** What the file holds: {} when there is none; null when dp cannot use it. */
function readFile(root: string): Obj | null {
  const dir = path.join(root, USERS_DIR);
  if (present(dir) && !realFolder(dir)) return null;
  const file = path.join(root, PUSH_FILE_REL);
  const data = readPlainFile(file);
  if (data === null) return present(file) ? null : {};
  try {
    const doc: unknown = data.length > 64 * 1024 ? null : JSON.parse(data.toString("utf-8"));
    return isObj(doc) ? doc : null;
  } catch {
    return null;
  }
}

/** The address that waits in this project for somebody to accept it. It is only shown, so it does not matter that the file can come with a folder; one that dp would not take is none. */
export function proposedRemote(root: string): Proposed | null {
  const p = readFile(root)?.proposed;
  if (!isObj(p) || typeof p.address !== "string" || typeof p.at !== "string" || Number.isNaN(Date.parse(p.at))) return null;
  const read = readGitAddress(p.address);
  if ("problem" in read || read.loopback) return null;
  return { address: read.address, by: typeof p.by === "string" ? p.by.slice(0, 200) : null, at: p.at };
}

/**
 * The newest address proposed in one of these projects, which share the repository at `common`, unless somebody accepted one there since: they
 * have one remote together, so it does not matter in which of them it was proposed.
 */
export function proposedIn(roots: readonly string[], common: string): Proposed | null {
  const settled = Date.parse(acceptedRemote(common)?.at ?? "");
  const open = roots.flatMap((root) => proposedRemote(root) ?? []).filter((p) => !(Date.parse(p.at) < settled));
  return open.reduce<Proposed | null>((newest, p) => (newest && Date.parse(newest.at) >= Date.parse(p.at) ? newest : p), null);
}

/** Write the proposal, or take it out (null). Fields dp does not know stay. */
function writeProposal(root: string, proposed: Proposed | null): void {
  const doc = readFile(root);
  if (doc === null && proposed === null) return; // nothing in it counts
  if (doc === null) throw new ModelError(`dP cannot use ${PUSH_FILE_REL}: it is damaged, or a link. Remove the file, then propose the address again.`);
  if (proposed === null && doc.proposed === undefined) return;
  const dir = path.join(root, USERS_DIR);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  ensureGitignored(root);
  const { proposed: _was, ...others } = doc;
  atomicWrite(path.join(root, PUSH_FILE_REL), `${JSON.stringify(proposed ? { ...others, proposed } : others, null, 2)}\n`, 0o600);
}

/** The address in a request. A ModelError says what is wrong with it. `terminal`: it was typed in a terminal on this computer. */
function wanted(typed: string, terminal: boolean): GitAddress {
  const read = readGitAddress(typed);
  if ("problem" in read) throw new ModelError(read.problem);
  if (read.loopback && !terminal) throw new ModelError(LOOPBACK_REMOTE);
  return read;
}

/** Whether the repository has this address for `origin` and somebody accepted it. */
export function isAccepted(place: GitPlace, origin: Origin): origin is Extract<Origin, { kind: "address" }> {
  return origin.kind === "address" && acceptedRemote(place.common)?.address === origin.address.address;
}

/**
 * Propose an address (`by`: the signed-in person). The newest counts, so to propose the one that is accepted takes back what was proposed, in
 * all the projects of the repository (`projectsIn`, as in `AcceptOrder`). Null: done.
 */
export function proposeRemote(root: string, typed: string, by: string | null, now: () => Date = () => new Date(), projectsIn: AcceptOrder["projectsIn"] = () => []): Refused<PushRefusal> | null {
  const { address } = wanted(typed, false);
  return thisRepositoryAlone(() => {
    const place = gitPlace(root);
    if (isRefused(place)) return place;
    const origin = originOf(place);
    if (isAccepted(place, origin) && origin.address.address === address) {
      writeProposal(root, null);
      settle(projectsIn(place.common));
    } else writeProposal(root, { address, by, at: now().toISOString() });
    return null;
  });
}

// ------------------------------------------------------------------ accepting

export interface AcceptOrder {
  address: string;
  /** The saved token that may be used there, or null. */
  credential: string | null;
  /** The host that a saved token is for; null: there is no such token, or it is for none. */
  hostOf: (name: string) => string | null;
  /** It is done in a terminal on the computer that runs dp: only there an address of this computer itself may be set. */
  terminal: boolean;
  /** The folders of the hub's projects in the repository at `common`: what was proposed there is settled too. */
  projectsIn?: (common: string) => readonly string[];
  /** Who accepts, for the log. */
  who: string;
}

/** Git's own settings turn this address into another one, or into this one. */
export const isRewritten = (place: GitPlace, address: string): boolean =>
  place.settings.some((s) => /^url\..*\.(?:insteadof|pushinsteadof)$/s.test(s.key) && s.value !== null && address.startsWith(s.value)); // an empty value is the start of every address
export const REWRITTEN = "Git's settings on the computer that runs dP turn this address into another one (insteadOf). Write the address that git ends up with, or push with git.";

/** Git takes an address for the name of a remote when it has one of that name, in its settings or (a name without "/") in a file of an older git, and goes where that leads. */
export const isRemoteName = (place: GitPlace, address: string): boolean =>
  place.settings.some((s) => s.key.startsWith(`remote.${address}.`)) || (!address.includes("/") && ["remotes", "branches"].some((dir) => present(path.join(place.common, dir, address))));
export const REMOTE_NAME = "Git's settings have another remote whose name is the address of this one, so git could go somewhere else. Remove that remote with git, or push with git.";

const ELSEWHERE = "The address of this remote is not in the repository's own settings file (.git/config), but in another one that git reads too. Change it there with git.";

/** What was proposed in these projects is settled. Never throws: a proposal that stays is older than what was accepted, and not shown any more. */
function settle(roots: readonly string[]): void {
  for (const root of new Set(roots)) {
    try {
      writeProposal(root, null);
    } catch (e) {
      logError("dP could not take out a proposed address:", e);
    }
  }
}

/** Give the repository this address for `origin`, unless it has it, and record that it was accepted here. Null: done. A ModelError when something is wrong with the order. */
export async function acceptRemote(root: string, o: AcceptOrder, now: () => Date = () => new Date()): Promise<Refused<PushRefusal> | null> {
  const { address, kind, host } = wanted(o.address, o.terminal);
  if (o.credential !== null) {
    if (kind !== "https") throw new ModelError("A saved token goes only with an https address: with ssh, git signs in with the keys of the computer that runs dP.");
    const forHost = o.hostOf(o.credential);
    if (forHost === null) throw new ModelError(`There is no saved token "${o.credential}" that is for a git host.`);
    if (forHost !== host) throw new ModelError(`The saved token "${o.credential}" is for ${forHost}, and dP gives it to no other host.`);
    const not = noTokenTo(address);
    if (not) throw new ModelError(not);
  }
  const setIt = async (place: GitPlace): Promise<Refused<PushRefusal> | null> => {
    const has = (origin: Origin): boolean => origin.kind === "address" && origin.address.address === address;
    const origin = originOf(place);
    if (origin.kind === "unusable" && !origin.replaceable) return refuse("remote", origin.problem);
    const file = recordFile(RECORD);
    const was = readEntries(RECORD, file, FORM)[place.common]; // refused before anything is written
    const another = !has(origin) || (was !== undefined && was.address !== address);
    const refs = another ? refsOf(place) : [];
    const at = now().toISOString();
    const after: After = another ? { since: at, knew: refs.length > KNEW_MAX ? null : refs.map(digestOf), has: {} } : (was?.after ?? ALL_OF_IT);
    if (!has(origin)) {
      if (isRewritten(place, address)) return refuse("remote", REWRITTEN);
      // Git changes this one file. With the address in another one it would write a second address beside the first, and a push goes to both.
      const own = path.join(place.common, "config");
      if (place.settings.some((s) => s.key === "remote.origin.url" && s.file !== own)) return refuse("remote", ELSEWHERE);
      const set = await runGitWrite({ top: place.top, args: ["remote", origin.kind === "none" ? "add" : "set-url", "--", "origin", address], hooks: false, timeoutMs: 20_000 });
      const then = gitPlace(root);
      if (isRefused(then)) return then;
      if (!set.ok || !has(originOf(then))) return refuse("failed", "Git did not take the address into the settings of this repository, so nothing was accepted.");
    }
    writeEntries(RECORD, file, FORM, { ...readEntries(RECORD, file, FORM), [place.common]: { address, credential: o.credential, at, after } });
    settle([root, ...(o.projectsIn?.(place.common) ?? [])]);
    // A terminal says it itself.
    if (!o.terminal) logLine(`The remote of ${place.top} is accepted (by ${o.who}): ${address}${o.credential === null ? "" : `, with the saved token "${o.credential}"`}`);
    return null;
  };
  return thisRepositoryAlone(async () => {
    const place = gitPlace(root);
    if (isRefused(place)) return place;
    try {
      return await gitJob(place.common, () => setIt(place));
    } catch (e) {
      if (e instanceof GitBusy) return refuse("busy", e.message);
      throw e;
    }
  });
}
