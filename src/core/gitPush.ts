/**
 * Pushing a project's commits to its remote (DRF-07): what is not there yet, asking the remote, and the push itself.
 *
 * - One branch, the one the project is on, to the branch of the same name at the address that somebody accepted here (gitRemote.ts). dp names
 *   the commit it showed, so nothing else can go. Never with force, never a tag, never another repository's (submodules); and dp never pulls,
 *   fetches, merges or rebases: when the remote has commits that are not here, it says so.
 * - A push sends all of these commits, not only the ones about the architecture. So dp counts the others, and in a hub pushes only for a person
 *   who may push in every project that the repository holds (`Around.mayNot`).
 * - Looking at the state asks nobody and starts nothing that the repository names. Asking the remote does (its ssh command, its credential
 *   helpers), so it needs the same OK as a commit (gitPrograms.ts).
 * - Before each start of git everything is looked at again: the repository, the branch and its commit, the address that git would go to, the
 *   one that was accepted, the programs. A push asks the remote first, and `of` names what the person was shown: anything else is "changed".
 * - It worked when git says so for this branch. When git ended in another way, the remote may have the commits all the same (a connection that
 *   broke off, a time limit): unless git gave up at the first contact, dp asks the remote again then, and says "unclear" when that cannot be.
 *
 * One of these runs at a time in a repository (`gitJob`). Everything here reads the repository as the push does (`thisRepositoryAlone`).
 */

import crypto from "node:crypto";
import path from "node:path";
import { readGitAddress, type GitAddress } from "../shared/gitAddress.js";
import { GIT_TOKENS } from "../shared/gitTokens.js";
import { pullFirst } from "../shared/pushWords.js";
import type { CredentialTestResult, PushAnswer, PushCommit, PushDone, PushLook, PushRefusal, PushState } from "../shared/types.js";
import type { ChildOutcome } from "./childRun.js";
import { CREDENTIALS_NOT_READ, type CredentialStore } from "./credentials.js";
import { atFirstContact, branchesIn, brokeOff, lookCall, lookOutside, lookWithToken, LOOK_LIMIT_MS, noAnswer, noEntry, signedIn, tokenNo, type Connected } from "./gitConnect.js";
import { GitError } from "./git.js";
import { gitPlace, isRefused, modelFolders, ofRepository, refuse, repositoryOf, type GitPlace, type Refused } from "./gitPlace.js";
import { programsOf, programsRefusal, withOk } from "./gitPrograms.js";
import { acceptedRemote, isAccepted, heardOf, isRemoteName, isRewritten, noteSeen, originOf, proposedIn, REMOTE_NAME, REWRITTEN, type Heard } from "./gitRemote.js";
import { gitText, GitTimeout, thisRepositoryAlone } from "./gitRun.js";
import { gitSaid, saidInLine, type Mask } from "./gitSaid.js";
import { connectsItself, fitsGit, NOT_WITH_THESE_SETTINGS, type GitToken } from "./gitTokenRun.js";
import { gitBusy, GitBusy, gitJob, type GitWriteCall } from "./gitWriteRun.js";
import { logError } from "./logContext.js";
import { ModelError } from "./modelEdits.js";
import { readPlainFile } from "./util.js";

/** How long a push may take, the repository's hooks included. */
export const PUSH_LIMIT_MS = 600_000;
/** How many commits are listed. */
export const COMMITS_SHOWN = 20;
/** Of so many merges dp looks whether they change something of their own; more of them count as if they did. */
const MERGES_MAX = 1000;

/** What else the repository holds, as the hub knows it, and what this person may do there. */
export interface Around {
  /** The folders of all the hub's projects in it, also of those that this person may not open: their `architecture/` is no other work. */
  roots: readonly string[];
  /** The IDs of those that this person may open, in the hub's order. */
  projects: readonly string[];
  /** Why this person may not push all that the repository holds, or null. */
  mayNot: string | null;
}

/** Who asks, for which project, and from where. */
export interface PushAsk {
  /** The project's folder. */
  root: string;
  /** As for a commit (`CommitAsk.here`). */
  here: boolean;
  /** The person may accept the repository's programs with this request. */
  canAccept: boolean;
  mask: Mask;
  /** What a hub says of the repository at `common` (`GitPlace.common`); not there: no hub, or a terminal on the computer that runs dp. */
  around?: (common: string) => Around;
  /** The saved credentials. */
  tokens: Pick<CredentialStore, "forGit" | "get">;
  /** Stops git. dp still looks whether the remote has the commits. */
  signal?: AbortSignal;
}

type No = Refused<PushRefusal>;

// ------------------------------------------------------------------ why there can be no push

/** Everything a push depends on besides the remote itself. */
interface Ready {
  place: GitPlace;
  branch: string;
  /** The branch's newest commit. */
  commit: string;
  address: GitAddress;
  /** The saved token accepted with the address, by its name. */
  credential: string | null;
}

/** The newest commit of a branch, or null: it has none. */
function newestOf(top: string, branch: string): string | null {
  try {
    return gitText(top, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]).trim() || null;
  } catch (e) {
    if (e instanceof GitTimeout) throw e;
    return null;
  }
}

/** Why nothing can be pushed there now, before the remote is a question; else the branch and its commit. */
function toPush(ask: PushAsk, place: GitPlace): { branch: string; commit: string } | No {
  const mayNot = ask.around?.(place.common).mayNot;
  if (mayNot) return refuse("several", mayNot);
  const { branch } = place;
  if (branch === null) return refuse("detached", "This repository is on a single commit, not on a branch, so there is no branch to push. Switch to a branch with git.");
  const commit = newestOf(place.top, branch);
  return commit === null ? refuse("no-commit", "Nothing was committed on this branch yet, so there is nothing to push.") : { branch, commit };
}

/** Where a push goes, once git and what was accepted here say the same. */
function whereTo(place: GitPlace): Pick<Ready, "address" | "credential"> | No {
  const origin = originOf(place);
  switch (origin.kind) {
    case "none":
      return refuse("no-remote", "This repository has no remote to push to yet.");
    case "unusable":
      return refuse("remote", origin.problem);
    case "address": {
      if (!isAccepted(place, origin)) return refuse("not-accepted", "Nobody has accepted the address of this repository's remote on the computer that runs dp yet.");
      const { address } = origin;
      // Asked for its branches by its address, git would go through its settings once more, and through the names of the remotes.
      if (isRemoteName(place, address.address)) return refuse("remote", REMOTE_NAME);
      if (isRewritten(place, address.address) && gitText(place.top, ["ls-remote", "--get-url", address.address]).trim() !== address.address) return refuse("remote", REWRITTEN);
      return { address, credential: acceptedRemote(place.common)?.credential ?? null };
    }
    default: {
      const never: never = origin;
      return never;
    }
  }
}

/** All of it, looked at now. */
function readyNow(ask: PushAsk): Ready | No {
  const place = gitPlace(ask.root);
  if (isRefused(place)) return place;
  const what = toPush(ask, place);
  if (isRefused(what)) return what;
  const where = whereTo(place);
  if (isRefused(where)) return where;
  const programs = programsOf(place, ask.mask);
  const stop = programs && (isRefused(programs) ? programs : programsRefusal(withOk(place, programs, ask.canAccept), ask.here, "push"));
  return stop ?? { place, ...what, ...where };
}

const CHANGED = refuse("changed", "Something changed since you were shown this. Look at it again, then push.");
const same = (a: Ready, b: Ready): boolean => {
  // The repository's own settings too: they decide whether a token goes along (`connectsItself`).
  const of = ({ place, branch, commit, address, credential }: Ready): string =>
    JSON.stringify([place.top, place.project, place.prefix, place.gitDir, place.common, place.settings.filter(ofRepository), branch, commit, address.address, credential]);
  return of(a) === of(b);
};
/** Whether all of it is still as it was. Synchronous, and the last thing before git is started. */
function stillSo(ask: PushAsk, was: Ready): No | null {
  try {
    const now = readyNow(ask);
    return isRefused(now) ? now : same(now, was) ? null : CHANGED;
  } catch (e) {
    return wentWrong(e);
  }
}

/** The saved token for the address, opened now, or why it cannot be used. */
function tokenFor(ask: PushAsk, { place, address, credential: name }: Ready): GitToken | No | null {
  if (name === null) return null;
  if (connectsItself(place)) return refuse("refused", NOT_WITH_THESE_SETTINGS);
  try {
    // The host, and then the value, with nothing in between.
    const saved = ask.tokens.forGit(name);
    if (saved?.host !== address.host) return refuse("refused", `The saved token "${name}" is not there any more, or is for another host now.`);
    const token = ask.tokens.get(name);
    if (token === null) return refuse("locked", `The saved token "${name}" cannot be opened: it is sealed with another key.`);
    return fitsGit(token) ? { name, user: GIT_TOKENS[saved.provider].user, token } : refuse("refused", `The saved token "${name}" holds a line break or the like, so git cannot be given it.`);
  } catch (e) {
    logError("dp could not read its saved credentials:", e); // the error names the file, which is nobody's business who pushes
    return refuse("failed", CREDENTIALS_NOT_READ);
  }
}

/** An error that is no refusal of dp's own, in words. */
function wentWrong(e: unknown): No {
  if (e instanceof GitBusy) return refuse("busy", e.message);
  if (e instanceof GitError || e instanceof ModelError) return refuse("failed", e.message);
  logError("dp could not work out what to push:", e);
  return refuse("failed", "dp could not work out what to push. Its log says why.");
}

// ------------------------------------------------------------------ which commits

const lines = (list: readonly string[]): string => list.map((l) => `${l}\n`).join("");
const linesOf = (text: string): string[] => text.split("\n").filter(Boolean);

/** The commits that lead to `commit` and to none of `known`, counted, and which of them change something outside the model folders `folders`. */
function waitingFor(place: GitPlace, commit: string, known: readonly string[], folders: readonly string[]): { commits: number; other: ReadonlySet<string> } {
  const input = lines([commit, ...known.map((id) => `^${id}`)]);
  const commits = Number(gitText(place.top, ["rev-list", "--count", "--stdin"], { input }));
  if (!commits) return { commits, other: new Set() };
  // Only so written does git leave these folders out; with the paths taken as they are it would find nothing at all.
  const outside = ["--", ".", ...folders.map((f) => `:(top,exclude,literal)${f}`)];
  const other = linesOf(gitText(place.top, ["--no-literal-pathspecs", "rev-list", "--no-merges", "--full-history", "--stdin", ...outside], { input }));
  // A merge only joins what other commits did, unless it changes something itself.
  const merges = linesOf(gitText(place.top, ["rev-list", "--merges", "--stdin"], { input }));
  if (merges.length) {
    const args = ["--no-literal-pathspecs", "diff-tree", "--stdin", "--cc", "-r", "--name-only", "--no-ext-diff", "--no-textconv", "--no-renames", "--format=%x00%H", ...outside];
    for (const found of gitText(place.top, args, { input: lines(merges.slice(0, MERGES_MAX)) }).split("\0")) {
      const [id, ...files] = linesOf(found);
      if (id !== undefined && files.length) other.push(id);
    }
    other.push(...merges.slice(MERGES_MAX));
  }
  return { commits, other: new Set(other) };
}

const foldersOf = (ask: PushAsk, place: GitPlace): string[] => modelFolders(place, ask.around?.(place.common).roots ?? []);

/** Of these, the commits that are in the repository. */
function hereOf(place: GitPlace, ids: readonly string[]): string[] {
  if (!ids.length) return [];
  const types = gitText(place.top, ["cat-file", "--batch-check=%(objecttype)"], { input: lines(ids) }).split("\n");
  return ids.filter((_, i) => types[i] === "commit");
}

/** Whether everything in `older` is in `newer` too. */
function leadsTo(place: GitPlace, older: string, newer: string): boolean {
  try {
    gitText(place.top, ["merge-base", "--is-ancestor", older, newer]);
    return true;
  } catch (e) {
    if (e instanceof Error && "status" in e && e.status === 1) return false;
    throw e;
  }
}

/** The newest commits that would go. */
function newest(place: GitPlace, commit: string, known: readonly string[], other: ReadonlySet<string>, mask: Mask): PushCommit[] {
  const input = lines([commit, ...known.map((id) => `^${id}`)]);
  const out = gitText(place.top, ["rev-list", "--stdin", `--max-count=${COMMITS_SHOWN}`, "--encoding=UTF-8", "--format=:%s"], { input });
  const list: PushCommit[] = [];
  for (const line of out.split("\n")) {
    const sha = /^commit ([0-9a-f]+)$/.exec(line)?.[1];
    const last = list.at(-1);
    if (sha !== undefined) list.push({ sha, subject: "", other: other.has(sha) });
    else if (last && line.startsWith(":")) last.subject = saidInLine(line.slice(1), mask);
  }
  return list;
}

// ------------------------------------------------------------------ the state

/** `GET /api/push`, without the saved tokens. `may`: what this person may do on this server. Neither: only what anyone who reads the project may know. */
export const pushState = (ask: PushAsk, may: { push: boolean; accept: boolean }): PushState => thisRepositoryAlone(() => stateNow(ask, may));

function stateNow(ask: PushAsk, may: { push: boolean; accept: boolean }): PushState {
  const more = may.push || may.accept;
  const place = gitPlace(ask.root);
  const state: PushState = { can: may.push, canAccept: may.accept, refused: null, branch: null, repository: null, hasRemote: null, remote: null, known: null, lastPush: null };
  // Without a repository there is no remote; with one that dp does not read there may be.
  if (isRefused(place)) return { ...state, refused: more ? place : null, ...(place.code === "no-repository" ? { hasRemote: false } : {}) };
  const around = ask.around?.(place.common);
  state.branch = place.branch;
  state.repository = { name: path.basename(place.top), own: place.top === place.project, ...(around ? { projects: [...around.projects] } : {}) };
  let told = false;
  try {
    const origin = originOf(place);
    state.hasRemote = origin.kind !== "none";
    if (place.branch !== null) {
      const heard = heardOf(place, origin);
      state.known = knownOf(ask, place, place.branch, heard);
      state.lastPush = lastPushOf(place, place.branch, heard);
    }
    told = true;
    if (!more) return state;
    const accepted = isAccepted(place, origin);
    if (origin.kind === "address") state.remote = { address: origin.address.address, accepted, credential: accepted ? (acceptedRemote(place.common)?.credential ?? null) : null };
    if (origin.kind === "unusable") state.remoteProblem = origin.problem;
    const proposed = proposedIn([ask.root, ...(around?.roots ?? [])], place.common);
    if (proposed && !(accepted && proposed.address === origin.address.address)) state.proposed = proposed;
    const busy = gitBusy(place.common);
    const [what, where] = [toPush(ask, place), whereTo(place)];
    const programs = programsOf(place, ask.mask);
    state.refused = busy ? refuse("busy", busy) : isRefused(what) ? what : isRefused(where) ? where : programs && isRefused(programs) ? programs : null;
    if (programs && isRefused(programs)) return state;
    const named = programs && withOk(place, programs, ask.canAccept);
    state.refused ??= programsRefusal(named, ask.here, "push");
    return may.push ? { ...state, programs: named } : state;
  } catch (e) {
    // "Nothing was pushed" is something else than "dp could not count".
    return { ...state, ...(told ? {} : { hasRemote: null, known: null }), refused: more ? (state.refused ?? wentWrong(e)) : null };
  }
}

/** What `knownOf` has counted, by all that it depends on: every page that shows the project asks, and to walk a long history takes a while. */
const counted = new Map<string, NonNullable<PushState["known"]>>();
const COUNTED_MAX = 200;

/** What the remote did not have when git last heard from it (a push, a pull, a fetch), or dp did. */
function knownOf(ask: PushAsk, place: GitPlace, branch: string, { refs, has }: Heard): PushState["known"] {
  const seen = [...has.values()].flatMap((b) => b.sha ?? []);
  const known = [...new Set([...refs.flatMap((r) => (r.type === "commit" ? [r.sha] : [])), ...hereOf(place, seen)])];
  const commit = newestOf(place.top, branch);
  if (!known.length || commit === null) return null;
  const folders = foldersOf(ask, place);
  // What a commit leads to never changes, but how much of it is here does (a clone that is not whole).
  const shallow = readPlainFile(path.join(place.common, "shallow"))?.toString("latin1") ?? null;
  const key = crypto
    .createHash("sha256")
    .update(JSON.stringify([place.common, commit, known, folders, shallow]))
    .digest("hex");
  let found = counted.get(key);
  if (!found) {
    const { commits, other } = waitingFor(place, commit, known, folders);
    found = { commits, other: other.size };
    const oldest = counted.keys().next().value;
    if (counted.size >= COUNTED_MAX && oldest !== undefined) counted.delete(oldest);
    counted.set(key, found);
  }
  return { ...found };
}

/** When this branch was last pushed there: what dp noted, or git's log of its ref, whichever is later. */
function lastPushOf(place: GitPlace, branch: string, { refs, has, since }: Heard): PushState["lastPush"] {
  const own = Date.parse(has.get(branch)?.at ?? "") || null;
  const gits = refs.some((r) => r.name === `refs/remotes/origin/${branch}`) ? notedPush(place, branch) : null;
  // Git's log has whole seconds.
  const times = [own, gits !== null && gits >= Math.floor(since / 1000) * 1000 ? gits : null].filter((t) => t !== null);
  return times.length ? { at: new Date(Math.max(...times)).toISOString() } : null;
}

/** The last push of a branch in git's own log of what it knows of the remote (ms), also one from a terminal. */
function notedPush(place: GitPlace, branch: string): number | null {
  try {
    // "origin/main@{1766700000}"
    const said = gitText(place.top, ["log", "--walk-reflogs", "-1", "--grep-reflog=^update by push", "--format=%gd", "--date=unix", `refs/remotes/origin/${branch}`, "--"]);
    const seconds = /@\{(\d+)\}\s*$/.exec(said)?.[1];
    return seconds === undefined ? null : Number(seconds) * 1000;
  } catch (e) {
    if (e instanceof GitTimeout) throw e;
    return null; // git never heard from it
  }
}

// ------------------------------------------------------------------ asking the remote

/** What the remote said, and what a push would do. */
interface Seen {
  ready: Ready;
  look: Extract<PushLook, { ok: true }>;
  /** The commit that the remote's branch is on; undefined: the remote does not have it. */
  there: string | undefined;
  /** The saved token that the remote took, by its name. */
  by: string | null;
}
type NotDone = Extract<PushLook, { ok: false }>;
const no = ({ code, reason }: No, output?: string): NotDone => ({ ok: false, code, reason, ...(output ? { output } : {}) });

const lookOf = (ask: PushAsk, ready: Ready, signal: AbortSignal | undefined, tokenFirst = false): ReturnType<typeof signedIn> => {
  const call = lookCall(ready.place.top, ready.address.address, signal);
  return signedIn({ ...ready, check: () => stillSo(ask, ready), token: () => tokenFor(ask, ready) }, call, lookOutside(call), tokenFirst);
};

/** The branches the remote has, and which sign-in it took. */
async function askRemote(ask: PushAsk, ready: Ready): Promise<{ heads: Map<string, string>; by: string | null } | NotDone> {
  const r = await lookOf(ask, ready, ask.signal);
  if (isRefused(r)) return no(r);
  const output = (): string | undefined => gitSaid(r.outcome, ready.place, ask.root, ask.mask);
  if (r.no) return no(r.no, output());
  if (!r.outcome.ok) return no(noAnswer(r.outcome, "The remote", LOOK_LIMIT_MS), output());
  const heads = branchesIn(r.outcome);
  return heads === null ? no(refuse("failed", "The remote answered in a way that dp cannot read.")) : { heads, by: r.by };
}

async function lookNow(ask: PushAsk): Promise<Seen | NotDone> {
  const ready = readyNow(ask);
  if (isRefused(ready)) return no(ready);
  const asked = await askRemote(ask, ready);
  if ("ok" in asked) return asked;
  const { place, branch, commit, address } = ready;
  const { heads, by } = asked;
  const there = heads.get(branch);
  const here = hereOf(place, [...new Set(heads.values())]);
  if (there === undefined || here.includes(there)) noteSeen({ place, address: address.address, branch, sha: there ?? null, pushed: false });
  if (there === commit) return no(refuse("up-to-date", "The remote has every commit of this branch already."));
  if (there !== undefined && !(here.includes(there) && leadsTo(place, there, commit))) return no(refuse("ahead", pullFirst(branch)));
  const { commits, other } = waitingFor(place, commit, here, foldersOf(ask, place));
  const of = crypto
    .createHash("sha256")
    .update(JSON.stringify([address.address, branch, commit, there ?? null, commits, other.size]))
    .digest("hex");
  const list = newest(place, commit, here, other, ask.mask);
  return { ready, by, there, look: { ok: true, address: address.address, branch, commits, other: other.size, first: there === undefined, list, of } };
}

/** Do `work` as the repository's one git job. What goes wrong is the answer. */
async function alone<T>(ask: PushAsk, work: () => Promise<T>): Promise<T | NotDone> {
  try {
    return await thisRepositoryAlone(async () => {
      const place = gitPlace(ask.root);
      return isRefused(place) ? no(place) : await gitJob(place.common, work);
    });
  } catch (e) {
    return no(wentWrong(e));
  }
}

/** `POST /api/push/look`: what a push would send now. Never throws. */
export const lookAtRemote = (ask: PushAsk): Promise<PushLook> =>
  alone(ask, async () => {
    const seen = await lookNow(ask);
    return "ok" in seen ? seen : seen.look;
  });

// ------------------------------------------------------------------ the push

/** `POST /api/push`: push what `of` names, as a look showed it. Never throws. */
export const pushCommits = (ask: PushAsk, of: string): Promise<PushAnswer> =>
  alone(ask, async () => {
    const seen = await lookNow(ask);
    if ("ok" in seen) return seen;
    return seen.look.of === of ? pushNow(ask, seen) : no(CHANGED);
  });

async function pushNow(ask: PushAsk, seen: Seen): Promise<PushAnswer> {
  const { ready, look } = seen;
  const { place, branch, commit, address } = ready;
  const call: GitWriteCall = {
    top: place.top,
    args: [
      "push",
      "--porcelain",
      "--no-follow-tags",
      "--no-signed",
      "--recurse-submodules=no",
      "--receive-pack=git-receive-pack",
      "origin",
      `${commit}:refs/heads/${branch}`, // the commit that was shown; the branch as gitPlace checked it
    ],
    // A clone of one branch keeps no word of the others, so git would not note this push of another one. What the repository says itself comes first.
    settings: ["push.pushOption=", "remote.origin.fetch=+refs/heads/*:refs/remotes/origin/*"],
    timeoutMs: PUSH_LIMIT_MS,
    hooks: true,
    signal: ask.signal,
  };
  const r = await signedIn({ ...ready, check: () => stillSo(ask, ready), token: () => tokenFor(ask, ready) }, call, call, seen.by !== null);
  if (isRefused(r)) return no(r);
  // A pre-push hook writes what it prints with a plain `echo` to the place of git's answer. When it said no, there is no such answer.
  const output = r.outcome.ok ? undefined : gitSaid(r.outcome, place, ask.root, ask.mask, r.hooks.saidNo);
  const done = (by: string | null): PushAnswer => {
    noteSeen({ place, address: address.address, branch, sha: commit, pushed: true });
    const push: PushDone = { address: address.address, branch, sha: commit, commits: look.commits, first: look.first, token: by };
    return { ok: true, push, ...(output ? { output } : {}) };
  };
  const line = saidOf(r.outcome, branch);
  if (r.outcome.ok && line && line.flag !== "!") return done(r.by);
  const refused = line?.flag === "!" ? tookNothing(line.said, branch, ask.mask) : null;
  if (refused) return no(refused, output);
  const why = whyNot(r);
  if (sentNothing(r)) return no(why, output);
  // It may have sent all of it. Nobody stops this look: what happened is what the person has to know.
  const heads = await headsAfter(ask, ready, r.by !== null || seen.by !== null);
  if (heads === null) return no(refuse("unclear", `${why.reason} After that dp could not ask the remote whether it has the commits. Look again before you push again.`), output);
  const now = heads.get(branch);
  if (now === commit) return done(r.by);
  if (now !== seen.there)
    return no(
      refuse(
        "unclear",
        `${why.reason} After that the branch at the remote was neither where it was before nor on your commit: somebody else pushed there, maybe on top of yours. Look again before you push again.`,
      ),
      output,
    );
  const { code, reason } = why;
  const maybeAtWork = brokeOff(r.outcome) && code !== "hook" && code !== "refused";
  return no(refuse(code, maybeAtWork ? `${reason} The remote did not have the commits right after that, but it may still be at work. Look again before you push again.` : reason), output);
}

/** Git never came to send anything: it did not start, or gave up at the first contact. After a hook ran these can be the hook's words, and the hook can have pushed itself. */
const sentNothing = ({ outcome: o, hooks }: Connected): boolean => !o.ok && (o.why === "start" || (!hooks.started && atFirstContact(o)));

/**
 * The branches the remote has after a push that ended without its word; null: dp could not ask. A hook may have changed the repository since
 * the push began, so it is all looked at again, and only the address has to be the same. Never throws.
 */
async function headsAfter(ask: PushAsk, was: Ready, tokenFirst: boolean): Promise<ReturnType<typeof branchesIn>> {
  try {
    const now = readyNow(ask);
    if (isRefused(now) || now.place.common !== was.place.common || now.address.address !== was.address.address) return null;
    const r = await lookOf(ask, now, undefined, tokenFirst);
    return !isRefused(r) && r.outcome.ok ? branchesIn(r.outcome) : null;
  } catch (e) {
    logError("dp could not look at the remote after a push:", e);
    return null;
  }
}

/** What git's answer says of the branch: "<flag>\t<from>:<to>\t<what happened>". The last such line is git's: a hook prints to the same place, and before it. */
function saidOf(o: ChildOutcome, branch: string): { flag: string; said: string } | null {
  if (!("stdout" in o)) return null;
  const lines = o.stdout.toString("utf-8").split("\n");
  const [flag, , said] = lines.findLast((l) => l.split("\t")[1]?.endsWith(`:refs/heads/${branch}`))?.split("\t") ?? [];
  return flag === undefined ? null : { flag, said: said ?? "" };
}

/** What a "!" means; null: the remote did not say what became of it. */
function tookNothing(said: string, branch: string, mask: Mask): No | null {
  if (said.startsWith("[rejected]")) return refuse("ahead", pullFirst(branch));
  const why = /^\[remote rejected\](?: \(([^\n]*)\))?$/.exec(said);
  if (!why) return null;
  // Somebody pushed after dp looked and before git was done: the next look says what is there now.
  if (/incorrect old value|cannot lock ref/.test(why[1] ?? "")) return CHANGED;
  return refuse("refused", `The remote took nothing${why[1] ? `: ${saidInLine(why[1], mask)}` : ""}.`);
}

/** Why a push that did not work did not. */
function whyNot({ outcome, hooks, no: noOne }: Connected): No {
  if (outcome.ok) return refuse("failed", "Git said that it pushed, but not what became of this branch.");
  // Before it sends anything git asks the pre-push hook. When that says no, git has nothing to say on its own, and what is printed is the hook's.
  if (hooks.saidNo && outcome.why === "exit") return refuse("hook", "The pre-push hook of this repository refused the push.");
  return noOne ?? noAnswer(outcome, "Git, with the hooks of this repository,", PUSH_LIMIT_MS, hooks);
}

// ------------------------------------------------------------------ the test of a saved token

/** curl looks in the account's `.netrc` on its own, and nothing that dp can set stops it. */
const NOT_ASKED_FOR = "The server answered without asking dp for the token: anyone may read there, or this computer has a sign-in of its own for it. So this does not say whether the token works.";

/**
 * Whether the remote that a saved token was accepted for takes it: the first of these project folders whose accepted address names the token
 * and has its host. Null: there is none, and nothing was asked. `record`: the result says something about the token. Git runs outside of any
 * repository, with this token and none of git's credential helpers, as the repository's one git job (a ModelError when there is one already).
 * What the server prints is not repeated: whoever may test a token need not be able to push.
 */
export async function testGitToken(o: {
  roots: readonly string[];
  name: string;
  host: string;
  user: string;
  token: string;
}): Promise<{ result: CredentialTestResult; reason: string; record: boolean } | null> {
  for (const root of o.roots) {
    const common = repositoryOf(root);
    const accepted = common && acceptedRemote(common);
    if (!accepted || accepted.credential !== o.name) continue;
    const address = readGitAddress(accepted.address);
    if ("problem" in address || address.kind !== "https" || address.host !== o.host) continue;
    if (!fitsGit(o.token)) return { result: "refused", reason: "The token holds a line break or the like, so git cannot be given it.", record: false };
    const asked = await gitJob(common, () => lookWithToken(root, address, { name: o.name, user: o.user, token: o.token })).catch((e: unknown) => {
      throw e instanceof GitBusy ? new ModelError(e.message) : e;
    });
    if (asked === null) return { result: "unreachable", reason: "Git's settings on the computer that runs dp lead this address to another place, so dp did not send the token.", record: false };
    const { outcome, token } = asked;
    const entry = noEntry(outcome);
    if (entry !== null) return { result: "refused", reason: tokenNo(entry, o.name), record: token === "given" };
    if (!outcome.ok) {
      const { code, reason } = noAnswer(outcome, "The remote", LOOK_LIMIT_MS);
      return { result: code === "refused" ? "refused" : "unreachable", reason, record: false };
    }
    if (token !== "given") return { result: "works", reason: NOT_ASKED_FOR, record: false };
    return { result: "works", reason: "The remote took the token. Whether it may push shows only at a push.", record: true };
  }
  return null;
}
