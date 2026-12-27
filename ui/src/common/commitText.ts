/** Committing the model folder (DRF-07) in words: the panel on the History page, the Apply dialog and the undo notice. Pure. */

import { alsoSaid, doneText } from "../../../src/shared/commitWords.js";
import type { ApplyPreviewResponse, CommitAnswer, CommitFile, CommitText, GitProgram, HistoryList } from "../../../src/shared/types.js";

// What dp says of a commit itself is shared with `dp commit`.
export { alsoSaid, besideText, committedText, committerText, doneText, missingText, ON_APPLY_IGNORED, unsureText } from "../../../src/shared/commitWords.js";

/** The longest first line of a commit message, in characters (the server cuts a longer one). */
export const SUBJECT_MAX = 72;

/** A commit's short name, as `git log --oneline` shows it. */
const short = (sha: string): string => sha.slice(0, 7);

type Waiting = HistoryList["projects"][number];
/** Whether the model itself has changes that are not committed. */
export const modelChanged = ({ uncommitted: u }: Waiting): boolean => !!u && u.added + u.changed + u.removed > 0;
/** Whether History has a box about committing this project. A first commit is offered wherever it waits. With one project shown (`alone`) there is a box without model changes too: comments or drafts may be waiting. */
export const hasCommitBox = (p: Waiting, alone: boolean): boolean => modelChanged(p) || (p.git && p.mayCommit && (p.noCommitYet || alone));
/** Said once below the boxes when a project that the person may commit has none: what is no change to a model is not in the numbers the server sends. */
export const MAY_WAIT = "Only changes to the models show here. Choose one project to commit what else may wait there: comments, layout or drafts.";
export const mayWaitUnseen = (projects: readonly Waiting[]): boolean => projects.some((p) => p.git && p.mayCommit && !hasCommitBox(p, projects.length === 1));

/** What became of the commit made when a draft was applied. A refusal never undoes the apply, so it says so first. "unclear": nobody knows whether dp committed it. */
export const applyCommitText = (a: CommitAnswer): string =>
  a.ok ? doneText(a.commit) : a.code === "unclear" ? `The draft is applied. ${a.reason}` : `The draft is applied, but dp did not commit it. ${a.reason}`;
/** Whether there is more to read in that than that the commit was made. */
export const commitSays = (a: CommitAnswer): boolean => !a.ok || alsoSaid(a.commit).length > 0;

/** Said before an apply, when dp commits after it. */
export function applyPreviewCommit(c: NonNullable<ApplyPreviewResponse["commit"]>): string {
  if (c.refused) return `dp would commit this, but: ${c.refused}`;
  const said = c.branch ? `dp will commit this on the branch ${c.branch}.` : "dp will commit this.";
  return c.runsCode ? `${said} The programs that the repository names run then, and they may start code that this draft writes: look at its code files first.` : said;
}

/** Said while a draft is applied. The hooks of a repository can take minutes. */
export const applyingText = (commits: boolean): string => (commits ? "Applying, then committing. The hooks of the repository can take a while." : "Applying…");

/** Said after an undo of an apply that dp had committed. A redo says nothing: it writes again what the commit holds. */
export const afterUndoCommit = (sha: string): string => `The commit ${short(sha)} stays. What undo wrote is a new change that is not committed yet.`;

/** How long the first line is, with its fixed part, and whether it is cut. Counted in characters, not in UTF-16 units. */
export function titleHint(prefix: string, title: string): { text: string; over: boolean } {
  const n = [...`${prefix}${title.trim()}`].length;
  const over = n > SUBJECT_MAX;
  const text = `${n} of ${SUBJECT_MAX} characters in the first line.`;
  return { text: over ? `${text} The rest of the line is cut off.` : text, over };
}

/** The two fields as they show: what the person typed, else what dp suggests (which may change when the state is read again). */
export const shownText = (typed: Partial<CommitText>, suggested: CommitText | undefined): CommitText => ({
  title: typed.title ?? suggested?.title ?? "",
  why: typed.why ?? suggested?.why ?? "",
});

/** True when a field holds something of the person's own, which closing would lose. */
export const isTyped = (typed: Partial<CommitText>, suggested: CommitText | undefined): boolean => {
  const now = shownText(typed, suggested);
  return now.title !== (suggested?.title ?? "") || now.why !== (suggested?.why ?? "");
};

export const repositoryText = (r: { name: string; own: boolean }): string => (r.own ? `The repository ${r.name}` : `The repository ${r.name}, which also holds other files`);

export const authorText = (a: { name: string; email: string }): string =>
  `The commit will name ${a.name} <${a.email}>. This comes from git's own settings on the computer that runs dp, not from who is signed in here.`;

const CHANGE_WORDS: Record<CommitFile["change"], string> = { added: "new", changed: "changed", removed: "removed" };
export const fileChange = (f: CommitFile): string => CHANGE_WORDS[f.change];

/** One program the repository names, in words. A value the server does not give is not made up. */
export const programText = (p: GitProgram): string => `${p.kind === "hook" ? "Hook" : "Setting"} ${p.name}, from ${p.from}${p.value === undefined ? "" : `: ${p.value}`}`;

export const PROGRAMS_INTRO =
  "This repository names programs that git would start on the computer that runs dp. dp commits only after somebody there has accepted them, and asks again when they change.";
/** One OK holds for both, in whichever dialog it is given. */
export const PROGRAMS_HOLDS = "One OK holds for commits and pushes. Scripts inside the project that a hook calls are not covered by it.";
/** What an OK for what is asked for here only leaves out. */
export const PROGRAMS_OTHERS = "commits and pushes asked for from another computer, or by someone without the permission to run the hub";
export const PROGRAMS_ELSEWHERE_RISK = "Hooks run files of the project, and people who plan code changes in drafts can change those files.";
export const PROGRAMS_SOMEONE_ELSE = "Someone with the permission to run the hub must accept them on the computer that runs dp, or with `dp commit --accept-programs` there.";
