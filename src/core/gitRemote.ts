/**
 * Where a project's commits are pushed to (DRF-07): the remote `origin` of its repository and no other, once somebody accepted its address on
 * this computer.
 *
 * - A repository says itself where it is pushed to, and one that came with a folder from somewhere else can name any place. So dp pushes only
 *   to an address that a person with `credentials` or `hub.admin` accepted here, or somebody with `dp push --set-remote` in a terminal. What
 *   counts is where a push really goes: git's word for it, after every setting that turns one address into another.
 * - Accepted addresses are kept in `git-remotes-accepted.json` next to dp's key file (acceptRecord.ts), under the repository's real folder,
 *   with the name of the saved token that may be used there. Another address in git's settings is not accepted, whoever wrote it.
 * - A person who may only push can propose an address. It is kept in `.dp/push.json` until somebody accepts it, and not in git's own
 *   settings: a `git push` in a terminal would go there too.
 * - A remote that dp cannot use is said without its address: that can hold a sign-in.
 *
 * Nothing here connects to anything. Whoever starts git asks `originOf` and `acceptedRemote` just before, with nothing in between.
 */

import fs from "node:fs";
import path from "node:path";
import { readGitAddress, type GitAddress } from "../shared/gitAddress.js";
import { LOOPBACK_REMOTE } from "../shared/pushWords.js";
import type { PushRefusal, PushState } from "../shared/types.js";
import { readEntries, recordFile, writeEntries, type AcceptRecord, type EntryForm } from "./acceptRecord.js";
import { gitPlace, isRefused, isTrue, ofRepository, refuse, settingOf, type GitPlace, type Refused } from "./gitPlace.js";
import { gitText, GitTimeout, thisRepositoryAlone } from "./gitRun.js";
import { GitBusy, gitJob, runGitWrite } from "./gitWriteRun.js";
import { logLine } from "./logContext.js";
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
      "dp does not push to the address that this repository has for its remote: it holds a sign-in, or is not a plain https or ssh address. Push with git, or set another address here.",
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
}

const RECORD: AcceptRecord = { file: "git-remotes-accepted.json", again: "accept the addresses of your remotes again", showPath: false };
const FORM: EntryForm<AcceptedRemote> = {
  read: (v) => {
    if (!isObj(v) || Object.keys(v).length !== 3) return null;
    const { address, credential, at } = v;
    if (typeof address !== "string" || "problem" in readGitAddress(address) || (credential !== null && typeof credential !== "string") || typeof at !== "string") return null;
    return { address, credential, at };
  },
  write: ({ address, credential, at }) => ({ address, credential, at }),
};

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

/** The address that waits for somebody to accept it. It is only shown, so it does not matter that the file can come with a folder; one that dp would not take is none. */
export function proposedRemote(root: string): Proposed | null {
  const p = readFile(root)?.proposed;
  if (!isObj(p) || typeof p.address !== "string" || typeof p.at !== "string" || Number.isNaN(Date.parse(p.at))) return null;
  const read = readGitAddress(p.address);
  if ("problem" in read || read.loopback) return null;
  return { address: read.address, by: typeof p.by === "string" ? p.by.slice(0, 200) : null, at: p.at };
}

/** Write the proposal, or take it out (null). Fields dp does not know stay. */
function writeProposal(root: string, proposed: Proposed | null): void {
  const doc = readFile(root);
  if (doc === null && proposed === null) return; // nothing in it counts
  if (doc === null) throw new ModelError(`dp cannot use ${PUSH_FILE_REL}: it is damaged, or a link. Remove the file, then propose the address again.`);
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

/** Propose an address (`by`: the signed-in person). Proposing the one that is accepted takes back what was proposed. Null: done. */
export function proposeRemote(root: string, typed: string, by: string | null, now: () => Date = () => new Date()): Refused<PushRefusal> | null {
  const { address } = wanted(typed, false);
  return thisRepositoryAlone(() => {
    const place = gitPlace(root);
    if (isRefused(place)) return place;
    const origin = originOf(place);
    writeProposal(root, isAccepted(place, origin) && origin.address.address === address ? null : { address, by, at: now().toISOString() });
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
  /** Who accepts, for the log. */
  who: string;
}

/** Git's own settings turn this address into another one, or into this one. */
export const isRewritten = (place: GitPlace, address: string): boolean => place.settings.some((s) => /^url\..*\.(?:insteadof|pushinsteadof)$/s.test(s.key) && !!s.value && address.startsWith(s.value));
export const REWRITTEN = "Git's settings on the computer that runs dp turn this address into another one (insteadOf). Write the address that git ends up with, or push with git.";

/** Give the repository this address for `origin`, unless it has it, and record that it was accepted here. Null: done. A ModelError when something is wrong with the order. */
export async function acceptRemote(root: string, o: AcceptOrder, now: () => Date = () => new Date()): Promise<Refused<PushRefusal> | null> {
  const { address, kind, host } = wanted(o.address, o.terminal);
  if (o.credential !== null) {
    if (kind !== "https") throw new ModelError("A saved token goes only with an https address: with ssh, git signs in with the keys of the computer that runs dp.");
    const forHost = o.hostOf(o.credential);
    if (forHost === null) throw new ModelError(`There is no saved token "${o.credential}" that is for a git host.`);
    if (forHost !== host) throw new ModelError(`The saved token "${o.credential}" is for ${forHost}, and dp gives it to no other host.`);
  }
  const setIt = async (place: GitPlace): Promise<Refused<PushRefusal> | null> => {
    const has = (origin: Origin): boolean => origin.kind === "address" && origin.address.address === address;
    const origin = originOf(place);
    if (origin.kind === "unusable" && !origin.replaceable) return refuse("remote", origin.problem);
    const file = recordFile(RECORD);
    readEntries(RECORD, file, FORM); // refused before anything is written
    if (!has(origin)) {
      if (isRewritten(place, address)) return refuse("remote", REWRITTEN);
      const set = await runGitWrite({ top: place.top, args: ["remote", origin.kind === "none" ? "add" : "set-url", "--", "origin", address], hooks: false, timeoutMs: 20_000 });
      const after = gitPlace(root);
      if (isRefused(after)) return after;
      if (!set.ok || !has(originOf(after))) return refuse("failed", "Git did not take the address into the settings of this repository, so nothing was accepted.");
    }
    writeEntries(RECORD, file, FORM, { ...readEntries(RECORD, file, FORM), [place.common]: { address, credential: o.credential, at: now().toISOString() } });
    writeProposal(root, null);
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
