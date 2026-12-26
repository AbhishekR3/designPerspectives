/** Committing the model folder (DRF-07) in words: the panel on the History page, the Apply dialog and the undo notice. Pure. */

import type { CommitAnswer, CommitDone, CommitFile, CommitText, GitProgram } from "../../../src/shared/types.js";
import { plural } from "./plural.js";

/** The longest first line of a commit message, in characters (the server cuts a longer one). */
export const SUBJECT_MAX = 72;

/** A commit's short name, as `git log --oneline` shows it. */
const short = (sha: string): string => sha.slice(0, 7);

export const committedText = (c: CommitDone): string => `Committed ${plural(c.files, "file")} as ${short(c.sha)} on ${c.branch}.`;

/** What a hook put into the commit beside what dp asked for, or null. The server names the first of them only. */
export function besideText(c: CommitDone): string | null {
  if (!c.besideTotal) return null;
  const more = c.besideTotal - c.beside.length;
  const names = `${c.beside.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return `A hook of this repository also put ${plural(c.besideTotal, "file")} in, or changed ${c.besideTotal === 1 ? "it" : "them"}: ${names}.`;
}

/** What became of the commit made when a draft was applied. A refusal never undoes the apply, so it says so first. */
export function applyCommitText(a: CommitAnswer): string {
  if (!a.ok) return `The draft is applied, but dp did not commit it. ${a.reason}`;
  const beside = besideText(a.commit);
  return beside ? `${committedText(a.commit)}\n${beside}` : committedText(a.commit);
}

/** Said before an apply, when dp commits after it. */
export function applyPreviewCommit(c: { branch: string | null; refused: string | null }): string {
  if (c.refused) return `dp would commit this, but: ${c.refused}`;
  return c.branch ? `dp will commit this on the branch ${c.branch}.` : "dp will commit this.";
}

/** Said after an undo or a redo of an apply that dp had committed. */
export const afterUndoCommit = (way: "undo" | "redo", sha: string): string => `The commit ${short(sha)} stays. What ${way} wrote is a new change that is not committed yet.`;

/** How long the first line is, with its fixed part, and whether it is cut. Counted in characters, not in UTF-16 units. */
export function titleHint(prefix: string, title: string): { text: string; over: boolean } {
  const n = [...`${prefix}${title.trim()}`].length;
  const over = n > SUBJECT_MAX;
  const text = `${n} of ${SUBJECT_MAX} characters in the first line, "${prefix.trim()}" included.`;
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

/** Said of files that git keeps in another form, such as Git LFS: dp cannot tell whether they changed, so it leaves them out. */
export const unsureText = (n: number): string =>
  `${plural(n, "more file")} may have changed. git keeps ${n === 1 ? "it" : "them"} in another form (Git LFS or a filter), so dp cannot tell and leaves ${n === 1 ? "it" : "them"} out: commit ${n === 1 ? "it" : "them"} with git.`;

const CHANGE_WORDS: Record<CommitFile["change"], string> = { added: "new", changed: "changed", removed: "removed" };
export const fileChange = (f: CommitFile): string => CHANGE_WORDS[f.change];

/** One program the repository names, in words. A value the server does not give is not made up. */
export const programText = (p: GitProgram): string => `${p.kind === "hook" ? "Hook" : "Setting"} ${p.name}, from ${p.from}${p.value === undefined ? "" : `: ${p.value}`}`;

export const PROGRAMS_INTRO =
  "This repository names programs that git would start on the computer that runs dp. dp commits only after somebody there has accepted them, and asks again when they change.";
export const PROGRAMS_SCRIPTS = "Scripts inside the project that a hook calls are not covered by this.";
export const PROGRAMS_ELSEWHERE_RISK = "Hooks run files of the project, and people who plan code changes in drafts can change those files.";
export const PROGRAMS_SOMEONE_ELSE = "Someone with the permission to run the hub must accept them on the computer that runs dp, or with `dp commit --accept-programs` there.";
