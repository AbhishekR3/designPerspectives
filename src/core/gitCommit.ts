/**
 * Committing a project's model folder (DRF-07): what a commit would hold now, why there can be none, and the commit itself.
 *
 * - Only `architecture/` is committed: exactly the files that a person was shown as changed, by name (`git commit --only`). What else
 *   is staged stays staged, and is not in the commit. dp never resets, stashes, switches, merges, rebases or amends.
 * - Looking (`commitState`) starts nothing that the repository names: dp compares the files itself (commitFiles.ts).
 * - The repository's hooks and settings count for the commit, as they would for a person, once somebody accepted them here
 *   (gitPrograms.ts). They are looked at again, with nothing in between, right before git is started.
 * - The commit is worked out again when it is made, and once more right before git is started: `of` names what the person was shown, and
 *   anything else is refused ("changed").
 * - It worked when dp's own commit is on the branch, whatever git's exit code says (gitNewCommit.ts). Then dp reads what is in it, and
 *   says what is not as it asked for. When it did not work, the index is put back (gitIndex.ts). When dp cannot tell, it says that.
 * - Everything here reads what the repository really holds, not what `git replace` puts in its place: git writes the commit that way.
 *
 * One of these runs at a time in a repository (`gitJob`).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { unsureText } from "../shared/commitWords.js";
import type { ChangeSet, CommitAnswer, CommitDone, CommitState, CommitText, GitPerson, LeftToGit } from "../shared/types.js";
import { AppliedDraft } from "./applyStep.js";
import { refsInVersion } from "./attachmentRefs.js";
import { ATTACHMENTS_DIR } from "./attachments.js";
import type { ChildOutcome } from "./childRun.js";
import { contentIds, folderChanges, type ChangedFile } from "./commitFiles.js";
import { alsoIn, commitMessage, messagePrefix, messageRest, oneLine, suggestedText, type AlsoCounts, type Trailers } from "./commitMessage.js";
import { onApplySetting } from "./commitSetting.js";
import { diffModels } from "./diff.js";
import { GitError, headCommit, isModelFile, modelFilesAt, modelFrom, type ModelVersion } from "./git.js";
import { IndexBefore } from "./gitIndex.js";
import { gitPlace, isRefused, isTrue, refuse, settingOf, type GitPlace, type GitSetting, type Refused } from "./gitPlace.js";
import { contentsOfCommit, newCommit, newWords, type CommitContents, type FoundCommit } from "./gitNewCommit.js";
import { mayStart, programsOf, programsRefusal, withOk, type NamedPrograms } from "./gitPrograms.js";
import { gitText, withoutReplacements } from "./gitRun.js";
import { outOfSubmodules } from "./gitSubmodules.js";
import { gitBusy, GitBusy, gitJob, literalPath, runGitWrite } from "./gitWriteRun.js";
import { logError } from "./logContext.js";
import { ModelError } from "./modelEdits.js";
import { ARCH_DIR, type Project } from "./project.js";
import { present, readPlainFile, terminalSafe } from "./util.js";

/** How long a commit may take, the repository's hooks included. */
export const COMMIT_LIMIT_MS = 120_000;
const ADD_LIMIT_MS = 60_000;
/** How many files the state lists, and how many are named of those that are not in the commit as they should be. */
export const FILES_SHOWN = 200;
export const BESIDE_SHOWN = 20;
/** How much of what git or a hook printed is shown: its last lines. */
const SAID_LINES = 20;
const SAID_CHARS = 2048;

/** Who asks, for which project, and from where. */
export interface CommitAsk {
  /** The project's main model: the folder on disk is what is committed. */
  main: Project;
  /** How the first line names the project: its ID in a hub, else its folder. */
  name: string;
  /** The signed-in person; null: sign-in is off. */
  person: string | null;
  /** The owner asks: a person who may run the hub, on the computer that runs dp. Only then does an OK for the repository's programs count without more, and git may sign with the owner's key. */
  here: boolean;
  /** The person may accept the repository's programs with this request. */
  canAccept: boolean;
  /** Takes secrets out of a text that is shown. Null: it could not, so the text is not shown. */
  mask: (text: string) => string | null;
  /** Stops git, and what the commit left behind is taken away. */
  signal?: AbortSignal;
}

/** What to commit. */
export interface CommitOrder {
  text: CommitText;
  /** `CommitState.of` as the person was shown it. Not there when nobody looked first (an apply). */
  of?: string;
  /** Commit only what this apply wrote (`ApplyRecord.files`, from the project's folder), and the attachments that the model then refers to. */
  apply?: { draft: string; files: readonly string[] };
}

// ------------------------------------------------------------------ why there can be no commit

const GOING_ON = [
  ["MERGE_HEAD", "merge"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
  ["sequencer", "cherry-pick or revert"],
  ["BISECT_LOG", "bisect"],
] as const;

/** The person git names, as it looks for them: for the author or the committer first, then the general one. Null when a part is missing: git would make one up. */
function personOf(settings: readonly GitSetting[], as: "author" | "committer"): GitPerson | null {
  const part = (what: "name" | "email"): string => (process.env[`GIT_${as}_${what}`.toUpperCase()] || settingOf(settings, `${as}.${what}`) || settingOf(settings, `user.${what}`) || "").trim();
  const [name, email] = [part("name"), part("email")];
  return name && email ? { name, email } : null;
}
/** The committer, when it is another person than the author: a repository's own settings can name anybody. */
const otherCommitter = (author: GitPerson | null, committer: GitPerson | null): { committer?: GitPerson } =>
  committer && (committer.name !== author?.name || committer.email !== author.email) ? { committer } : {};

/**
 * Whether git holds changes that it put aside for a merge or a pull (`--autostash`). After any commit it puts them into the files and
 * looks at its status then, with whatever `.gitmodules` they brought: files change that nobody was shown, and programs of a submodule
 * can start. It is a ref, so it need not be a file of its own.
 */
function heldBack(top: string): boolean {
  try {
    return gitText(top, ["rev-parse", "--verify", "--quiet", "MERGE_AUTOSTASH"]).trim() !== "";
  } catch (e) {
    if (e instanceof Error && "status" in e && e.status === 1) return false;
    throw e;
  }
}
const HELD_BACK = refuse(
  "in-progress",
  "Git put changes of yours aside for a merge or a pull (MERGE_AUTOSTASH), and would put them into your files with the next commit. Finish that merge or pull with git, then commit.",
);

/** Why there can be no commit there now, whatever the files are. Cheap: it looks at a few files of git's. */
function blocked(place: GitPlace): Refused | null {
  const going = GOING_ON.find(([file]) => present(path.join(place.gitDir, file)));
  if (going) return refuse("in-progress", `Finish or stop the ${going[1]} that is going on in this repository, then commit.`);
  if (heldBack(place.top)) return HELD_BACK;
  if (place.branch === null) return refuse("detached", "This repository is on a single commit, not on a branch, so a new commit would belong to none. Switch to a branch with git, then commit.");
  const lock = ["index.lock", "HEAD.lock"]
    .map((f) => path.join(place.gitDir, f))
    .concat(path.join(place.common, "refs", "heads", `${place.branch}.lock`))
    .find(present);
  if (lock) {
    return refuse(
      "locked",
      `Another git command is running in this repository. Wait until it has ended. If none is running, one that was cut off left the file ${path.basename(lock)} in the repository's git folder: remove it, then commit.`,
    );
  }
  if (!personOf(place.settings, "author") || !personOf(place.settings, "committer")) {
    return refuse(
      "identity",
      'Git does not know whom to name in the commit. Run this once on the computer that runs dp: git config --global user.name "Your Name", and git config --global user.email "you@example.com".',
    );
  }
  return null;
}

/** An error that is no refusal of dp's own, in words. */
function wentWrong(e: unknown): Refused {
  if (e instanceof GitError || e instanceof ModelError) return refuse("failed", e.message);
  const code = (e as NodeJS.ErrnoException).code;
  if (code === "EACCES" || code === "EPERM") return refuse("failed", `dp may not read a file in ${ARCH_DIR}/ or in the repository's git folder.`);
  logError("dp could not commit the model folder:", e);
  return refuse("failed", "dp could not work out what to commit. Its log says why.");
}

// ------------------------------------------------------------------ what a commit would hold

interface Plan {
  head: string | null;
  files: ChangedFile[];
  /** `FolderChanges.unsure`. */
  unsure: LeftToGit[];
  of: string;
}

/** The changed files now, possibly none. */
function planOf(place: GitPlace): Plan | Refused {
  const head = headCommit(place.top);
  const found = folderChanges(place, head);
  if (isRefused(found)) return found;
  const { files, unsure } = found;
  const of = crypto
    .createHash("sha256")
    .update(JSON.stringify([place.branch, head, files.map(asShown)]))
    .digest("hex");
  return { head, files, unsure, of };
}
/** What makes a file the one that was shown. */
const asShown = (f: ChangedFile): (string | null)[] => [f.path, f.change, f.ids[0] ?? null];

/** The number of files left to git, and the first of them. Nothing for none. */
const leftToGit = (list: readonly LeftToGit[]): { unsure?: number; unsureFiles?: LeftToGit[] } => (list.length ? { unsure: list.length, unsureFiles: list.slice(0, BESIDE_SHOWN) } : {});

function nothingToCommit({ unsure }: Plan): Refused {
  const said = `Nothing in ${ARCH_DIR}/ is different from the last commit.`;
  return refuse("nothing", unsure.length ? `${said} ${unsureText(unsure.length, unsure.slice(0, BESIDE_SHOWN))}` : said);
}

const CHANGED = "The model folder is not as it was shown to you any more. Look at it again, then commit.";
class NotAsShown extends Error {}

/**
 * The model in the last commit, and in one that holds these files too. Null: it cannot be read because the last commit's own files
 * cannot. That stops no commit, or the one that repairs them could not be made either. Files on disk that cannot be read do (GitError).
 */
function versionsWith(place: GitPlace, head: string | null, files: readonly ChangedFile[]): { before: ModelVersion | null; after: ModelVersion | null } {
  const was = head === null ? new Map<string, Buffer>() : modelFilesAt({ cwd: place.top, prefix: place.prefix }, head);
  const now = new Map(was);
  const fromDisk = new Map<string, Buffer>();
  for (const f of files) {
    if (!isModelFile(f.path)) continue;
    const data = f.change === "removed" ? null : readPlainFile(path.join(place.top, place.prefix, f.path)); // null: a link, which is no part of a model
    const id = f.ids[0];
    if (data && id && contentIds(id.length === 64 ? "sha256" : "sha1", data)[0] !== id) throw new NotAsShown(CHANGED);
    now.delete(f.path);
    if (data) for (const m of [now, fromDisk]) m.set(f.path, data);
  }
  const inFolder = `in ${ARCH_DIR}/`;
  const sorted = new Map([...now].sort(([a], [b]) => (a < b ? -1 : 1)));
  let before: ModelVersion;
  try {
    before = modelFrom(was, "in the last commit");
  } catch (e) {
    if (!(e instanceof GitError)) throw e;
    modelFrom(fromDisk, inFolder); // throws when the files on disk are at fault
    return { before: null, after: attempt(() => modelFrom(sorted, inFolder)) };
  }
  return { before, after: modelFrom(sorted, inFolder) };
}
function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch (e) {
    if (e instanceof GitError) return null;
    throw e;
  }
}

/** What the message says of these files. `cs` null: the model in the last commit cannot be read, so there is nothing to compare with. */
function contentsOf(place: GitPlace, head: string | null, files: readonly ChangedFile[]): { cs: ChangeSet | null; also: AlsoCounts } {
  const { before, after } = versionsWith(place, head, files);
  const cs = before && after && diffModels(before, after, head ?? "empty");
  const rolesListed = cs?.settings.some((c) => c.kind === "role") ?? false;
  return {
    cs,
    also: alsoIn(
      files.map((f) => f.path),
      cs?.summary.layout ?? 0,
      rolesListed,
    ),
  };
}

/** Of the changed files, the ones an apply wrote, and the attachments that the model then refers to. */
function ofApply(place: GitPlace, plan: Plan, written: readonly string[]): ChangedFile[] {
  const wrote = plan.files.filter((f) => isUnder(`${ARCH_DIR}/${f.path}`, written));
  const stored = plan.files.filter((f) => f.change === "added" && f.path.startsWith(`${ATTACHMENTS_DIR}/`));
  if (!wrote.length || !stored.length) return wrote;
  const { after } = versionsWith(place, plan.head, wrote);
  if (after === null) return wrote;
  const named = new Set(refsInVersion(after.workspace, after.decisions).map((r) => r.hash));
  const wanted = new Set([...wrote, ...stored.filter((f) => named.has(path.posix.parse(f.path).name))]);
  return plan.files.filter((f) => wanted.has(f));
}

/** Whether a path is one of these, or in a folder that is. */
const isUnder = (p: string, these: readonly string[]): boolean => these.some((w) => p === w || p.startsWith(`${w}/`));

const trailersOf = (ask: CommitAsk, draft?: string): Trailers => ({
  ...(draft === undefined ? {} : { draft }),
  ...(ask.person === null ? {} : { by: { how: draft === undefined ? "Committed-by" : "Applied-by", name: ask.person } }),
});

// ------------------------------------------------------------------ looking

type Overview = Pick<CommitState, "branch" | "repository" | "summary">;
const NOWHERE: Overview = { branch: null, repository: null, summary: null };
const whereOf = (place: GitPlace): Overview => ({ branch: place.branch, repository: { name: path.basename(place.top), own: place.top === place.project }, summary: null });

/** `GET /api/commit` for a person who holds `commit`. */
export const commitState = (ask: CommitAsk): CommitState => withoutReplacements(() => stateNow(ask));

function stateNow(ask: CommitAsk): CommitState {
  const place = gitPlace(ask.main.root);
  if (isRefused(place)) return { can: true, refused: place, ...NOWHERE, ...settingSaid(ask.main.root) };
  const author = personOf(place.settings, "author");
  const state: CommitState = {
    can: true,
    refused: null,
    ...whereOf(place),
    ...settingSaid(ask.main.root),
    author: author ?? undefined,
    ...otherCommitter(author, personOf(place.settings, "committer")),
    prefix: messagePrefix(ask.name),
  };
  try {
    const busy = gitBusy(place.common);
    state.refused = busy ? refuse("busy", busy) : blocked(place);
    const programs = programsOf(place, ask.mask);
    if (programs && isRefused(programs)) state.refused ??= programs;
    else state.programs = programs && withOk(place, programs, ask.canAccept);
    const plan = planOf(place);
    if (isRefused(plan) || !plan.files.length) {
      state.refused ??= isRefused(plan) ? plan : nothingToCommit(plan);
      return state;
    }
    const { cs, also } = contentsOf(place, plan.head, plan.files);
    // Programs nobody accepted are in `programs`, with the way to accept them. Accepted ones that count only here have no other place to be said.
    if (state.programs?.accepted) state.refused ??= programsRefusal(state.programs, ask.here);
    return {
      ...state,
      summary: cs?.summary ?? null,
      of: plan.of,
      files: { list: plan.files.slice(0, FILES_SHOWN).map((f) => ({ path: f.path, change: f.change })), total: plan.files.length },
      ...leftToGit(plan.unsure),
      suggested: suggestedText(cs, also),
      rest: messageRest(cs, also, trailersOf(ask)),
    };
  } catch (e) {
    return { ...state, refused: state.refused ?? (e instanceof NotAsShown ? refuse("changed", e.message) : wentWrong(e)) };
  }
}

/** Whether dp commits when a draft is applied, and whether the folder says so without anyone here having switched it on. */
export function settingSaid(root: string): Pick<CommitState, "onApply" | "onApplyIgnored"> {
  const setting = onApplySetting(root);
  return { onApply: setting === "on", ...(setting === "ignored" ? { onApplyIgnored: true } : {}) };
}

/** The same for anyone who may read the project: where it is committed, and how many parts of the model are not committed yet. */
export function commitOverview(root: string): Overview {
  const place = gitPlace(root);
  if (isRefused(place)) return NOWHERE;
  try {
    return withoutReplacements(() => {
      const plan = planOf(place);
      return { ...whereOf(place), summary: isRefused(plan) || !plan.files.length ? null : (contentsOf(place, plan.head, plan.files).cs?.summary ?? null) };
    });
  } catch {
    return whereOf(place); // it cannot be worked out: the summary stays out
  }
}

/** Whether a commit could be made now, and on which branch, without looking at the project's files. `starts`: git may start a program for it that the repository names. */
export function commitOutlook(ask: CommitAsk): { branch: string | null; refused: string | null; starts: boolean } {
  const place = gitPlace(ask.main.root);
  if (isRefused(place)) return { branch: null, refused: place.reason, starts: false };
  const busy = gitBusy(place.common);
  const programs = programsOf(place, ask.mask);
  const why = busy ? refuse("busy", busy) : (blocked(place) ?? stopped(ask, place, programs));
  return { branch: place.branch, refused: why?.reason ?? null, starts: why === null && programs !== null && !isRefused(programs) && programs.list.some(mayStart) };
}

/** Why the repository's programs keep this request from a commit; null: it names none, or somebody accepted them. */
function stopped(ask: CommitAsk, place: GitPlace, programs: NamedPrograms | Refused | null = programsOf(place, ask.mask)): Refused | null {
  if (programs === null || isRefused(programs)) return programs;
  return programsRefusal(withOk(place, programs, ask.canAccept), ask.here);
}

// ------------------------------------------------------------------ the commit

const no = ({ code, reason }: Refused, output?: string): CommitAnswer => ({ ok: false, code, reason, ...(output ? { output } : {}) });

/** Commit the model folder. Never throws: what went wrong is the answer. */
export const commitModel = async (ask: CommitAsk, order: CommitOrder): Promise<CommitAnswer> =>
  (await commitUnlessDone(ask, order)) ?? no(refuse("nothing", "The apply changed nothing that git does not have already."));

/** The same. Null: git has everything already that the apply wrote. */
export async function commitUnlessDone(ask: CommitAsk, order: CommitOrder): Promise<CommitAnswer | null> {
  try {
    const place = gitPlace(ask.main.root);
    if (isRefused(place)) return no(place);
    return await gitJob(place.common, () => withoutReplacements(() => commitNow(ask, order, place)));
  } catch (e) {
    if (e instanceof GitBusy) return no(refuse("busy", e.message));
    if (e instanceof NotAsShown) return no(refuse("changed", e.message));
    return no(wentWrong(e));
  }
}

const sameList = (paths: readonly string[]): string => paths.map((p) => `${p}\0`).join("");

const MOVED = refuse("changed", "Somebody changed the repository at the same time. Look at it again, then commit.");
const SAVED_SINCE = refuse("changed", "Somebody saved the model again before dp could commit what the apply wrote. Commit it on the History page.");
/**
 * Whoever applies gets the answer to it, also without the permission to commit. So a reason names no file outside architecture/ and .git:
 * they may read architecture/ anyway, and one in .git is there to be removed or repaired.
 */
const APPLY_LEFT_TO_GIT = refuse(
  "nothing",
  "What the apply wrote is in files that dp leaves to git: git keeps them in another form (Git LFS or a filter), or was told to leave them as they are. Commit them with git.",
);

const LOOK = "Look at it with git before you commit again.";
const UNSEEN = refuse("unclear", `Git was asked for the commit and then did not answer dp any more, so dp could not see whether it was made. ${LOOK}`);
const UNSEEN_MADE = refuse("unclear", `Git said that it made the commit and then did not answer dp any more, so dp cannot say which one it is. ${LOOK}`);

async function commitNow(ask: CommitAsk, order: CommitOrder, place: GitPlace): Promise<CommitAnswer | null> {
  const why = blocked(place);
  if (why) return no(why);
  const plan = planOf(place);
  if (isRefused(plan)) return no(plan);
  if (order.of !== undefined && order.of !== plan.of) return no(plan.files.length ? refuse("changed", CHANGED) : nothingToCommit(plan));
  const { apply } = order;
  const files = apply ? ofApply(place, plan, apply.files) : plan.files;
  const left = apply ? plan.unsure.filter((f) => isUnder(`${ARCH_DIR}/${f.path}`, apply.files)) : [];
  if (!files.length) return apply ? (left.length ? no(APPLY_LEFT_TO_GIT) : null) : no(nothingToCommit(plan));
  const { cs, also } = contentsOf(place, plan.head, files);
  const text = oneLine(order.text.title) ? order.text : { ...order.text, title: suggestedText(cs, also).title };
  const message = commitMessage(messagePrefix(ask.name), text, messageRest(cs, also, trailersOf(ask, apply?.draft)));

  const stop = stopped(ask, place);
  if (stop) return no(stop);
  const paths = files.filter((f) => !f.folderNow).map((f) => place.prefix + f.path);
  const unknown = files.filter((f) => f.unknown).map((f) => place.prefix + f.path);
  const index = unknown.length ? new IndexBefore(place) : null;
  /** After a commit that was not made. */
  const undone = async (r: Refused, said?: ChildOutcome): Promise<CommitAnswer> => {
    const back = index === null || (await index.putBack().catch(() => false));
    return no(back ? r : refuse(r.code, `${r.reason} Git still has the new files marked as to be added (git add -N).`), said && saidBy(said, place, ask));
  };
  if (index) {
    const added = await runGitWrite({
      top: place.top,
      // In a sparse checkout git takes a new file outside the part that is checked out only when it is told to.
      args: ["add", "--intent-to-add", ...(isTrue(settingOf(place.settings, "core.sparsecheckout")) ? ["--sparse"] : []), "--pathspec-from-file=-", "--pathspec-file-nul"],
      input: sameList(unknown),
      timeoutMs: ADD_LIMIT_MS,
      hooks: false,
      signal: ask.signal,
    });
    index.afterAdd(unknown);
    if (!added.ok) return undone(whyNot(added, ADDING), added);
  }

  // Time has passed, and somebody may have saved. From here to the start of the commit nothing is awaited.
  let settings: string[] | Refused;
  try {
    settings = stillSo(ask, place, plan, apply ? files : null);
  } catch (e) {
    settings = wentWrong(e);
  }
  if (isRefused(settings)) return undone(settings);
  const words = newWords();
  const made = await runGitWrite({
    top: place.top,
    args: ["commit", "--only", "--quiet", "--cleanup=whitespace", ...(ask.here ? [] : ["--no-gpg-sign"]), `--message=${message}`, "--pathspec-from-file=-", "--pathspec-file-nul"],
    input: sameList(paths.map(literalPath)),
    timeoutMs: COMMIT_LIMIT_MS,
    hooks: true,
    signal: ask.signal,
    settings,
    reflog: words,
  });
  const output = made.ok ? undefined : saidBy(made, place, ask);

  let commit: FoundCommit | null;
  try {
    commit = newCommit(place.top, plan.head, { words, message, ok: made.ok });
  } catch (e) {
    logError("dp asked git for a commit, and git did not answer after that:", e);
    index?.putBackBytes();
    return no(made.ok ? UNSEEN_MADE : UNSEEN, output);
  }
  if (!commit) return undone(made.ok ? refuse("failed", "Git said that it made the commit, but dp cannot find it on the branch.") : whyNot(made, COMMITTING), made);
  let holds: CommitContents | null = null;
  try {
    holds = contentsOfCommit(place, commit, files);
  } catch (e) {
    logError("There is a new commit, but dp could not look at what is in it:", e);
  }
  if (commit.whose === "unclear") {
    // Git refused dp's, and nothing that dp asked for is in this one: it is somebody else's.
    if (!made.ok && holds && !holds.held.length) return undone(whyNot(made, COMMITTING), made);
    index?.putBackBytes();
    return no(refuse("unclear", `A new commit is there (${commit.sha.slice(0, 7)} on ${place.branch}), and dp cannot tell whether it is the one it asked for. ${LOOK}`), output);
  }
  let done: CommitDone = {
    sha: commit.sha,
    subject: oneLine(message.split("\n")[0] ?? ""),
    branch: place.branch ?? "",
    files: holds?.total ?? null,
    beside: holds?.beside.slice(0, BESIDE_SHOWN) ?? [],
    besideTotal: holds?.beside.length ?? 0,
    ...(holds?.missing.length ? { missing: holds.missing.slice(0, BESIDE_SHOWN), missingTotal: holds.missing.length } : {}),
    ...leftToGit(left),
    ...(made.ok ? {} : { problem: wentWrongAfter(made) }),
  };
  try {
    done = { ...done, ...saidIn(place.top, commit.sha) };
    if (holds) markApplies(ask.main, place, commit.sha, holds.held);
  } catch (e) {
    logError("dp made a commit, but could not read it again:", e);
  }
  return { ok: true, commit: done, ...(output ? { output } : {}) };
}

/**
 * Whether everything is still as it was planned: the repository, the files (of an apply only what it wrote; `asked` null: all of them)
 * and the OK for the programs. The settings that this commit needs, or why it must not be made. Synchronous, and the last thing before
 * git is started.
 */
function stillSo(ask: CommitAsk, was: GitPlace, plan: Plan, asked: readonly ChangedFile[] | null): string[] | Refused {
  const place = gitPlace(ask.main.root);
  if (isRefused(place)) return place;
  const now = planOf(place);
  if (isRefused(now)) return now;
  if (!samePlace(place, was) || now.head !== plan.head) return MOVED;
  if (heldBack(place.top)) return HELD_BACK;
  if (asked === null && now.of !== plan.of) return refuse("changed", CHANGED);
  const found = new Set(now.files.map((f) => JSON.stringify(asShown(f))));
  if (asked?.some((f) => !found.has(JSON.stringify(asShown(f))))) return SAVED_SINCE;
  return stopped(ask, place) ?? outOfSubmodules(place);
}

const samePlace = (a: GitPlace, b: GitPlace): boolean => (["top", "project", "prefix", "gitDir", "common", "branch"] as const).every((k) => a[k] === b[k]);

/** The first line of a commit's message as a hook may have left it, and the committer when that is not the author. */
function saidIn(top: string, sha: string): Pick<CommitDone, "subject" | "committer"> {
  const [name = "", email = "", byName = "", byEmail = "", subject = ""] = gitText(top, ["show", "-s", "--format=%an%x00%ae%x00%cn%x00%ce%x00%s", sha]).split("\0");
  return { subject: subject.trim(), ...otherCommitter({ name, email }, { name: byName, email: byEmail }) };
}

/**
 * The applies that this commit holds whole: undoing one later says so, and names this commit from now on. One that is undone at the
 * moment is not in it any more, so should it be taken again, the commit that held it before is not the one to name.
 */
function markApplies(main: Project, place: GitPlace, sha: string, held: readonly string[]): void {
  const touched = (steps: Project["undoStack"]): AppliedDraft[] =>
    steps.flatMap(([, , , effect]) => (effect instanceof AppliedDraft && held.some((p) => isUnder(`${ARCH_DIR}/${p}`, effect.written())) ? [effect] : []));
  for (const a of touched(main.redoStack)) a.committed = null;
  const applies = touched(main.undoStack);
  if (!applies.length) return;
  const rest = folderChanges(place, sha);
  if (isRefused(rest)) return;
  for (const a of applies) {
    const written = a.written();
    if (!rest.files.some((f) => isUnder(`${ARCH_DIR}/${f.path}`, written))) a.committed = sha.slice(0, 7);
  }
}

// ------------------------------------------------------------------ what git said

/** A git command that writes, in words. */
interface GitStep {
  limitMs: number;
  /** Who took too long. */
  who: string;
  /** For a command that ended by itself and said no. */
  no: Refused;
}
const ADDING: GitStep = { limitMs: ADD_LIMIT_MS, who: "Git", no: refuse("failed", "Git could not take in the new files.") };
const COMMITTING: GitStep = { limitMs: COMMIT_LIMIT_MS, who: "Git, with the hooks of this repository,", no: refuse("hook", "Git, or a hook of this repository, refused the commit.") };

type NotDone = Exclude<ChildOutcome, { ok: true }>;

/** Why a git command did not do its work. */
function whyNot(o: NotDone, { limitMs, who, no: said }: GitStep): Refused {
  const nothing = "Nothing was committed.";
  if (o.why === "start") {
    return o.errno === "ENOENT"
      ? refuse("no-git", "Git is not installed on the computer that runs dp, or dp cannot find it.")
      : refuse("failed", `dp could not start git (${o.errno ?? "error"}). ${nothing}`);
  }
  if (o.why === "timeout") return refuse("timeout", `${who} took longer than ${limitMs / 1000} seconds, so dp stopped it. ${nothing}`);
  if (o.why !== "exit" || o.signal !== null) return refuse("failed", `The commit was stopped. ${nothing}`);
  if (/\.lock': File exists/.test(o.stderr.toString("utf-8"))) return refuse("locked", `Another git command was running in this repository at the same time. ${nothing} Try again.`);
  return refuse(said.code, `${said.reason} ${nothing}`);
}

/** What went wrong when the commit was there already. */
function wentWrongAfter(o: NotDone): string {
  if (o.why === "timeout") return `After the commit, a hook of this repository took longer than ${COMMIT_LIMIT_MS / 1000} seconds, so dp stopped it.`;
  if (o.why === "cancelled") return "After the commit, a hook of this repository was stopped.";
  return "After the commit, git or a hook of this repository ended with an error.";
}

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The last lines that git or a hook printed, for people: no secret, no colour, and not where the project and the home folder are. */
function saidBy(o: ChildOutcome, place: GitPlace, ask: CommitAsk): string | undefined {
  if (!("stderr" in o)) return undefined;
  let text = stripVTControlCharacters((o.stderr.length ? o.stderr : o.stdout).toString("utf-8"));
  const home = os.homedir();
  const realHome = present(home) ? fs.realpathSync(home) : home;
  const asOpened = path.resolve(ask.main.root, path.relative(place.project, place.top));
  const names: [string, string][] = [
    [place.gitDir, ".git"],
    [place.common, ".git"],
    [place.top, "."],
    [asOpened, "."],
    [realHome, "~"],
    [home, "~"],
  ];
  for (const [dir, name] of names) if (dir.length > 1) text = text.replace(new RegExp(`${escaped(dir)}(?![\\p{L}\\p{N}_-])`, "gu"), name);
  const masked = ask.mask(text);
  if (masked === null) return undefined;
  const lines = terminalSafe(masked)
    .split("\n")
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .slice(-SAID_LINES);
  const all = lines.join("\n");
  return all.length > SAID_CHARS ? `…${all.slice(1 - SAID_CHARS)}` : all;
}
