/** What dp says of a commit (DRF-07), for the page, for `dp commit` and for the server's own reasons, so that all three say the same. Pure. */

import type { CommitDone, GitPerson, LeftToGit } from "./types.js";

const files = (n: number): string => `${n} file${n === 1 ? "" : "s"}`;

/** The name of a file, or of a person, as it may stand in a sentence: a line break in it would make a line of its own, which reads as if dp had said it. Every control character, and every one that turns the direction of the text, is a space. */
// eslint-disable-next-line no-control-regex
export const nameInLine = (name: string): string => name.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, " ");
const listed = (names: readonly string[]): string => names.map(nameInLine).join(", ");

/** ": a, b and 3 more"; "" when no name is given (a person who may not commit gets the count alone). */
function named(names: readonly string[], total: number): string {
  if (!names.length) return "";
  return `: ${listed(names)}${total > names.length ? ` and ${total - names.length} more` : ""}`;
}

/** The commit, its branch, and how many files are in it (for a person who does not see the whole project: only the first two). */
export function committedText(c: CommitDone): string {
  const where = `${c.sha.slice(0, 7)} on ${nameInLine(c.branch)}`;
  if (c.partial) return `Committed as ${where}.`;
  if (c.files === null) return `${c.problem ? `A new commit is there: ${where}.` : `Committed as ${where}.`} dP could not read what is in it.`;
  return c.problem ? `A new commit is there: ${where}, with ${files(c.files)}.` : `Committed ${files(c.files)} as ${where}.`;
}

/** Files in the commit that dp did not ask for, or with another content; null for none. dp cannot know who did it. */
export function besideText(c: CommitDone): string | null {
  const n = c.besideTotal;
  if (!n) return null;
  const who = n === 1 ? "A hook of this repository put it in or changed it, or it was saved meanwhile." : "A hook of this repository put them in or changed them, or they were saved meanwhile.";
  return `${files(n)} in the commit ${n === 1 ? "is" : "are"} not as dP asked for${named(c.beside, n)}. ${who}`;
}

/** Files dp asked for that the commit does not hold; null for none. */
export function missingText(c: CommitDone): string | null {
  const n = c.missingTotal ?? 0;
  if (!n) return null;
  const who = n === 1 ? "A hook of this repository took it out, or it was put back meanwhile." : "A hook of this repository took them out, or they were put back meanwhile.";
  return `${files(n)} that dP asked for ${n === 1 ? "is" : "are"} not in the commit${named(c.missing ?? [], n)}. ${who}`;
}

/** Said of files that changed, or may have, and that dp leaves to git. `list`: the first of them, with why. */
export function unsureText(n: number, list: readonly LeftToGit[] = []): string {
  const of = (why: LeftToGit["why"]): string[] => list.filter((f) => f.why === why).map((f) => f.path);
  const [form, skip, kept] = [of("other-form"), of("skip-worktree"), of("kept-out")];
  const said: string[] = [];
  if (form.length) {
    const [it, them] = form.length === 1 ? ["it", "it"] : ["they", "them"];
    said.push(`dP cannot tell whether ${it} changed, because git keeps ${them} in another form (Git LFS or a filter): ${listed(form)}. Commit ${them} with git.`);
  }
  if (skip.length) said.push(`Git was told to leave ${skip.length === 1 ? "it as it is" : "them as they are"} (git update-index --skip-worktree): ${listed(skip)}.`);
  if (kept.length) {
    const [it, holds] = kept.length === 1 ? ["it", "it can hold"] : ["them", "they can hold"];
    said.push(`dP keeps ${it} out of git, because ${holds} excerpts of the code or text that somebody typed: ${listed(kept)}. Take ${it} out of git with git rm --cached.`);
  }
  if (list.length && n > list.length) said.push(`And ${n - list.length} more.`);
  return [`${files(n)} may have changed and ${n === 1 ? "is" : "are"} left out.`, ...said].join(" ");
}

/** Said when git names another person as the committer than as the author. A repository's own settings can do that. */
export const committerText = (p: GitPerson): string =>
  `The commit names a committer who is not its author: ${nameInLine(p.name)} <${nameInLine(p.email)}>. That comes from git's settings on the computer that runs dP.`;

/** What there is to say of a commit after `committedText`. Empty: it is just as dp asked for. */
export interface AlsoSaid {
  about: "problem" | "beside" | "missing" | "unsure" | "committer";
  text: string;
}
export function alsoSaid(c: CommitDone): AlsoSaid[] {
  const all: Record<AlsoSaid["about"], string | null> = {
    problem: c.problem ?? null,
    beside: besideText(c),
    missing: missingText(c),
    unsure: c.unsure ? unsureText(c.unsure, c.unsureFiles) : null,
    committer: c.committer ? committerText(c.committer) : null,
  };
  return (["problem", "beside", "missing", "unsure", "committer"] as const).flatMap((about) => (all[about] === null ? [] : [{ about, text: all[about] }]));
}

/** A commit in full, one line for each thing. */
export const doneText = (c: CommitDone): string => [committedText(c), ...alsoSaid(c).map((s) => s.text)].join("\n");

/** A setting to commit on apply that came with the folder: nobody switched it on here, so it does not count. */
export const ON_APPLY_IGNORED = "The file .dp/commit.json says that dP commits each time a draft is applied, but nobody switched that on on this computer, so dP does not.";
