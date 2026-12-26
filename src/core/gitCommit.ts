/**
 * Committing a project's model folder (DRF-07): what a commit would hold now, why there can be none, and the commit itself.
 *
 * - Only `architecture/` is committed: exactly the files that a person was shown as changed, by name (`git commit --only`). What else
 *   is staged stays staged, and is not in the commit. dp never resets, stashes, switches, merges, rebases or amends.
 * - Looking (`commitState`) starts nothing that the repository names: dp compares the files itself (commitFiles.ts).
 * - The repository's hooks and settings count for the commit, as they would for a person, once somebody accepted them here
 *   (gitPrograms.ts). They are looked at again, with nothing in between, right before git is started.
 * - The commit is worked out again when it is made: `of` names what the person was shown, and anything else is refused ("changed").
 * - It worked when HEAD moved to a commit on top of the one before. Then dp reads what is in it, and says when a hook put something in
 *   beside. When it did not work, the index is put back (gitIndex.ts).
 *
 * One of these runs at a time in a repository (`gitJob`).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ChangeSet, CommitAnswer, CommitDone, CommitState, CommitText } from "../shared/types.js";
import { AppliedDraft } from "./applyStep.js";
import { refsInVersion } from "./attachmentRefs.js";
import { ATTACHMENTS_DIR } from "./attachments.js";
import type { ChildOutcome } from "./childRun.js";
import { contentIds, folderChanges, treeOf, type ChangedFile } from "./commitFiles.js";
import { alsoIn, commitMessage, messagePrefix, messageRest, messageSubject, oneLine, suggestedText, type AlsoCounts, type Trailers } from "./commitMessage.js";
import { commitsOnApply } from "./commitSetting.js";
import { diffModels } from "./diff.js";
import { GitError, headCommit, isModelFile, modelFilesAt, modelFrom, type ModelVersion } from "./git.js";
import { IndexBefore } from "./gitIndex.js";
import { gitPlace, isRefused, refuse, settingOf, type GitPlace, type GitSetting, type Refused } from "./gitPlace.js";
import { programsOf, programsRefusal, withOk } from "./gitPrograms.js";
import { gitText } from "./gitRun.js";
import { gitBusy, GitBusy, gitJob, literalPath, runGitWrite } from "./gitWriteRun.js";
import { logError } from "./logContext.js";
import { ModelError } from "./modelEdits.js";
import { ARCH_DIR, type Project } from "./project.js";
import { present, readPlainFile, terminalSafe } from "./util.js";

/** How long a commit may take, the repository's hooks included. */
export const COMMIT_LIMIT_MS = 120_000;
const ADD_LIMIT_MS = 60_000;
/** How many files the state lists, and how many of a commit's other files are named. */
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
  /** The request was made on the computer that runs dp. Only then does an OK for the repository's programs count without more, and git may sign with the owner's key. */
  here: boolean;
  /** The person may accept the repository's programs with this request. */
  canAccept: boolean;
  /** Takes secrets out of a text that is shown. Null: it could not, so the text is not shown. */
  mask: (text: string) => string | null;
}

/** What to commit. */
export interface CommitOrder {
  text: CommitText;
  /** `CommitState.of` as the person was shown it. Not there when nobody looked first (an apply). */
  of?: string;
  /** Commit only what this apply wrote (`ApplyRecord.files`, from the project's folder), and the attachments that the model then refers to. */
  apply?: { draft: string; files: readonly string[] };
}

const count = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;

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
function personOf(settings: readonly GitSetting[], as: "author" | "committer"): { name: string; email: string } | null {
  const part = (what: "name" | "email"): string => (process.env[`GIT_${as}_${what}`.toUpperCase()] || settingOf(settings, `${as}.${what}`) || settingOf(settings, `user.${what}`) || "").trim();
  const [name, email] = [part("name"), part("email")];
  return name && email ? { name, email } : null;
}

/** Why there can be no commit there now, whatever the files are. Cheap: it looks at a few files of git's. */
function blocked(place: GitPlace): Refused | null {
  const going = GOING_ON.find(([file]) => present(path.join(place.gitDir, file)));
  if (going) return refuse("in-progress", `Finish or stop the ${going[1]} that is going on in this repository, then commit.`);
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
  unsure: number;
  of: string;
}

/** The changed files now. "nothing" and the like come as a Refused. */
function planOf(place: GitPlace): Plan | Refused {
  const head = headCommit(place.top);
  const found = folderChanges(place, head);
  if (isRefused(found)) return found;
  const { files, unsure } = found;
  if (!files.length) {
    const more = unsure
      ? ` Of ${count(unsure, "file")} dp cannot tell, because git keeps ${unsure === 1 ? "it" : "them"} in another form (.gitattributes): commit ${unsure === 1 ? "it" : "them"} with git.`
      : "";
    return refuse("nothing", `Nothing in ${ARCH_DIR}/ is different from the last commit.${more}`);
  }
  const of = crypto
    .createHash("sha256")
    .update(JSON.stringify([place.branch, head, files.map((f) => [f.path, f.change, f.ids[0] ?? null])]))
    .digest("hex");
  return { head, files, unsure, of };
}

const CHANGED = "The model folder is not as it was shown to you any more. Look at it again, then commit.";
class NotAsShown extends Error {}

/** The model in the last commit, and in one that holds these files too. */
function versionsWith(place: GitPlace, head: string | null, files: readonly ChangedFile[]): { before: ModelVersion; after: ModelVersion } {
  const was = head === null ? new Map<string, Buffer>() : modelFilesAt({ cwd: place.top, prefix: place.prefix }, head);
  const now = new Map(was);
  for (const f of files) {
    if (!isModelFile(f.path)) continue;
    const data = f.change === "removed" ? null : readPlainFile(path.join(place.top, place.prefix, f.path)); // null: a link, which is no part of a model
    const id = f.ids[0];
    if (data && id && contentIds(id.length === 64 ? "sha256" : "sha1", data)[0] !== id) throw new NotAsShown(CHANGED);
    if (data) now.set(f.path, data);
    else now.delete(f.path);
  }
  const sorted = new Map([...now].sort(([a], [b]) => (a < b ? -1 : 1)));
  return { before: modelFrom(was, "in the last commit"), after: modelFrom(sorted, `in ${ARCH_DIR}/`) };
}

/** What the message says of these files. */
function contentsOf(place: GitPlace, head: string | null, files: readonly ChangedFile[]): { cs: ChangeSet; also: AlsoCounts } {
  const { before, after } = versionsWith(place, head, files);
  const cs = diffModels(before, after, head ?? "empty");
  const rolesListed = cs.settings.some((c) => c.kind === "role");
  return {
    cs,
    also: alsoIn(
      files.map((f) => f.path),
      cs.summary.layout,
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
export function commitState(ask: CommitAsk): CommitState {
  const onApply = commitsOnApply(ask.main.root);
  const place = gitPlace(ask.main.root);
  if (isRefused(place)) return { can: true, refused: place, ...NOWHERE, onApply };
  const state: CommitState = { can: true, refused: null, ...whereOf(place), onApply, author: personOf(place.settings, "author") ?? undefined, prefix: messagePrefix(ask.name) };
  try {
    const busy = gitBusy(place.common);
    state.refused = busy ? refuse("busy", busy) : blocked(place);
    const programs = programsOf(place, ask.mask);
    if (programs && isRefused(programs)) state.refused ??= programs;
    else state.programs = programs && withOk(place, programs, ask.canAccept);
    const plan = planOf(place);
    if (isRefused(plan)) {
      state.refused ??= plan;
      return state;
    }
    const { cs, also } = contentsOf(place, plan.head, plan.files);
    // Programs nobody accepted are in `programs`, with the way to accept them. Accepted ones that count only here have no other place to be said.
    if (state.programs?.accepted) state.refused ??= programsRefusal(state.programs, ask.here);
    return {
      ...state,
      summary: cs.summary,
      of: plan.of,
      files: { list: plan.files.slice(0, FILES_SHOWN).map((f) => ({ path: f.path, change: f.change })), total: plan.files.length },
      ...(plan.unsure ? { unsure: plan.unsure } : {}),
      suggested: suggestedText(cs, also),
      rest: messageRest(cs, also, trailersOf(ask)),
    };
  } catch (e) {
    return { ...state, refused: state.refused ?? (e instanceof NotAsShown ? refuse("changed", e.message) : wentWrong(e)) };
  }
}

/** The same for anyone who may read the project: where it is committed, and how many parts of the model are not committed yet. */
export function commitOverview(root: string): Overview {
  const place = gitPlace(root);
  if (isRefused(place)) return NOWHERE;
  try {
    const plan = planOf(place);
    if (!isRefused(plan)) return { ...whereOf(place), summary: contentsOf(place, plan.head, plan.files).cs.summary };
  } catch {
    // It cannot be worked out: the summary stays out.
  }
  return whereOf(place);
}

/** Whether a commit could be made now, and on which branch, without looking at the project's files. */
export function commitOutlook(ask: CommitAsk): { branch: string | null; refused: string | null } {
  const place = gitPlace(ask.main.root);
  if (isRefused(place)) return { branch: null, refused: place.reason };
  const busy = gitBusy(place.common);
  const why = busy ? refuse("busy", busy) : (blocked(place) ?? programsStop(ask, place));
  return { branch: place.branch, refused: why?.reason ?? null };
}

/** Why the repository's programs keep this request from a commit; null: it names none, or somebody accepted them. */
function programsStop(ask: CommitAsk, place: GitPlace): Refused | null {
  const programs = programsOf(place, ask.mask);
  if (programs === null || isRefused(programs)) return programs;
  return programsRefusal(withOk(place, programs, ask.canAccept), ask.here);
}

// ------------------------------------------------------------------ the commit

const no = ({ code, reason }: Refused, output?: string): CommitAnswer => ({ ok: false, code, reason, ...(output ? { output } : {}) });

/** Commit the model folder. Never throws: what went wrong is the answer. */
export async function commitModel(ask: CommitAsk, order: CommitOrder): Promise<CommitAnswer> {
  try {
    const place = gitPlace(ask.main.root);
    if (isRefused(place)) return no(place);
    return await gitJob(place.common, () => commitNow(ask, order, place));
  } catch (e) {
    if (e instanceof GitBusy) return no(refuse("busy", e.message));
    if (e instanceof NotAsShown) return no(refuse("changed", e.message));
    return no(wentWrong(e));
  }
}

const sameList = (paths: readonly string[]): string => paths.map((p) => `${p}\0`).join("");

async function commitNow(ask: CommitAsk, order: CommitOrder, place: GitPlace): Promise<CommitAnswer> {
  const why = blocked(place);
  if (why) return no(why);
  const plan = planOf(place);
  if (isRefused(plan)) return no(plan);
  if (order.of !== undefined && order.of !== plan.of) return no(refuse("changed", CHANGED));
  const files = order.apply ? ofApply(place, plan, order.apply.files) : plan.files;
  if (!files.length) return no(refuse("nothing", "The apply changed nothing that git does not have already."));
  const { cs, also } = contentsOf(place, plan.head, files);
  const prefix = messagePrefix(ask.name);
  const text = oneLine(order.text.title) ? order.text : { ...order.text, title: suggestedText(cs, also).title };
  const message = commitMessage(prefix, text, messageRest(cs, also, trailersOf(ask, order.apply?.draft)));

  const stopped = programsStop(ask, place);
  if (stopped) return no(stopped);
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
      args: ["add", "--intent-to-add", "--pathspec-from-file=-", "--pathspec-file-nul"],
      input: sameList(unknown),
      timeoutMs: ADD_LIMIT_MS,
      hooks: false,
    });
    index.afterAdd(unknown);
    if (!added.ok) return undone(whyNot(added, "Git could not take in the new files."), added);
  }

  // Time has passed. From here to the start of the commit nothing is awaited.
  let late: Refused | null;
  try {
    const again = gitPlace(ask.main.root);
    late = isRefused(again)
      ? again
      : samePlace(again, place) && headCommit(place.top) === plan.head
        ? programsStop(ask, again)
        : refuse("changed", "Somebody changed the repository at the same time. Look at it again, then commit.");
  } catch (e) {
    late = wentWrong(e);
  }
  if (late) return undone(late);
  const made = await runGitWrite({
    top: place.top,
    args: ["commit", "--only", "--quiet", "--cleanup=whitespace", ...(ask.here ? [] : ["--no-gpg-sign"]), `--message=${message}`, "--pathspec-from-file=-", "--pathspec-file-nul"],
    input: sameList(paths.map(literalPath)),
    timeoutMs: COMMIT_LIMIT_MS,
    hooks: true,
  });

  const commit = commitSince(place.top, plan.head);
  // A hook that runs after the commit can fail, or take too long: the commit is there all the same. But it must be dp's own.
  if (!commit || (!made.ok && commit.subject !== messageSubject(prefix, text.title))) {
    return undone(made.ok ? refuse("failed", "Git said that it made the commit, but dp cannot find it on the branch.") : whyNot(made, "Git, or a hook of this repository, refused the commit."), made);
  }
  const all: CommitDone = { sha: commit.sha, subject: commit.subject, branch: place.branch ?? "", files: files.length, beside: [], besideTotal: 0 };
  try {
    const { held, beside } = lookAt(place, commit.sha, plan.head, files);
    markApplies(ask.main, place, commit.sha, held);
    return { ok: true, commit: { ...all, files: held.length, beside: beside.slice(0, BESIDE_SHOWN), besideTotal: beside.length } };
  } catch (e) {
    logError("dp made a commit, but could not look at what is in it:", e);
    return { ok: true, commit: all };
  }
}

const samePlace = (a: GitPlace, b: GitPlace): boolean => a.top === b.top && a.project === b.project && a.gitDir === b.gitDir && a.common === b.common && a.branch === b.branch;

/** The commit that was made on top of `head`: the first one, should a hook have made more. */
function commitSince(top: string, head: string | null): { sha: string; subject: string } | null {
  const now = headCommit(top);
  if (now === null || now === head) return null;
  const rows = gitText(top, ["rev-list", "--first-parent", "--parents", "--max-count=100", now, ...(head === null ? [] : [`^${head}`])]).trim();
  const [sha, ...parents] = (rows.split("\n").at(-1) ?? "").split(" ");
  if (!sha || parents.length !== (head === null ? 0 : 1) || (parents[0] ?? null) !== head) return null;
  return { sha, subject: gitText(top, ["show", "-s", "--format=%s", sha]).trim() };
}

/** What is in the commit. `held`: the asked files. `beside`: what nobody asked for, or an asked file with another content, from the top folder. */
function lookAt(place: GitPlace, sha: string, head: string | null, files: readonly ChangedFile[]): { held: string[]; beside: string[] } {
  const inIt = gitText(place.top, ["diff-tree", "-r", "-z", "--name-only", "--no-renames", "--no-ext-diff", "--no-commit-id", ...(head === null ? ["--root", sha] : [head, sha])])
    .split("\0")
    .filter(Boolean);
  const tree = treeOf(place, sha);
  const asked = new Map(files.map((f) => [place.prefix + f.path, f]));
  const held: string[] = [];
  const beside: string[] = [];
  for (const file of inIt) {
    const f = asked.get(file);
    if (f) held.push(f.path);
    const id = tree.get(file)?.id;
    if (!f || (f.change === "removed" ? id !== undefined : id === undefined || (!f.otherForm && !f.ids.includes(id)))) beside.push(file);
  }
  return { held, beside: beside.sort() };
}

/** The applies that this commit holds whole: undoing one later says so. */
function markApplies(main: Project, place: GitPlace, sha: string, held: readonly string[]): void {
  const applies = main.undoStack.flatMap(([, , , effect]) => (effect instanceof AppliedDraft && !effect.committed ? [effect] : []));
  if (!applies.length) return;
  const rest = folderChanges(place, sha);
  if (isRefused(rest)) return;
  for (const a of applies) {
    const written = a.written();
    const wrote = (p: string): boolean => isUnder(`${ARCH_DIR}/${p}`, written);
    if (held.some(wrote) && !rest.files.some((f) => wrote(f.path))) a.committed = sha.slice(0, 7);
  }
}

// ------------------------------------------------------------------ what git said

/** Why a git command did not do its work. `refused`: the sentence for a command that ended by itself and said no. */
function whyNot(o: Exclude<ChildOutcome, { ok: true }>, refused: string): Refused {
  const nothing = "Nothing was committed.";
  if (o.why === "start") {
    return o.errno === "ENOENT"
      ? refuse("no-git", "Git is not installed on the computer that runs dp, or dp cannot find it.")
      : refuse("failed", `dp could not start git (${o.errno ?? "error"}). ${nothing}`);
  }
  if (o.why === "timeout") return refuse("timeout", `Git, with the hooks of this repository, took longer than ${COMMIT_LIMIT_MS / 1000} seconds, so dp stopped it. ${nothing}`);
  if (o.why !== "exit") return refuse("failed", `The commit was stopped. ${nothing}`);
  if (/\.lock': File exists/.test(o.stderr.toString("utf-8"))) return refuse("locked", `Another git command was running in this repository at the same time. ${nothing} Try again.`);
  return refuse("hook", `${refused} ${nothing}`);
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
