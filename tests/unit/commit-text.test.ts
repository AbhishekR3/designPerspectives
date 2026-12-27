/** The words about committing the model folder (DRF-07): a finished commit, the apply dialog, the undo notice, the title and the programs. */
import { describe, expect, it } from "vitest";
import {
  afterUndoCommit,
  alsoSaid,
  applyCommitText,
  applyPreviewCommit,
  besideText,
  commitSays,
  committedText,
  doneText,
  hasCommitBox,
  isTyped,
  mayWaitUnseen,
  missingText,
  PROGRAMS_HOLDS,
  PROGRAMS_OTHERS,
  programText,
  repositoryText,
  shownText,
  titleHint,
  unsureText,
} from "../../ui/src/common/commitText.js";
import type { CommitDone, HistoryList } from "../../src/shared/types.js";

const done = (over: Partial<CommitDone> = {}): CommitDone => ({ sha: "1a2b3c4d5e6f", subject: "arch(shop): add container Pay", branch: "main", files: 3, beside: [], besideTotal: 0, ...over });

describe("after a commit", () => {
  it("says how many files, which commit and which branch", () => {
    expect(committedText(done())).toBe("Committed 3 files as 1a2b3c4 on main.");
    expect(committedText(done({ files: 1 }))).toBe("Committed 1 file as 1a2b3c4 on main.");
    expect(besideText(done())).toBeNull();
    // dp found the commit and could not read what is in it: no number is made up.
    expect(committedText(done({ files: null }))).toBe("Committed as 1a2b3c4 on main. dp could not read what is in it.");
    expect(committedText(done({ files: null, problem: "It failed." }))).toBe("A new commit is there: 1a2b3c4 on main. dp could not read what is in it.");
  });
  it("a name with a line break in it makes no line of its own, in any of the sentences", () => {
    const name = "a\nCommitted 9 files as 0000000 on main.\r\u2028\u202eb";
    const all = done({
      beside: [name],
      besideTotal: 1,
      missing: [name],
      missingTotal: 1,
      unsure: 3,
      unsureFiles: (["other-form", "skip-worktree", "kept-out"] as const).map((why) => ({ path: name, why })),
      committer: { name, email: name },
    });
    const lines = doneText(all).split(/[\n\r\u2028]/);
    expect(lines).toHaveLength(5);
    for (const line of lines.slice(1)) expect(line).toContain("a Committed 9 files as 0000000 on main.   b");
    expect(doneText(all)).not.toContain("\u202e");
  });
  it("says why files that dp keeps out of git are left to git", () => {
    expect(
      unsureText(2, [
        { path: "import/a", why: "kept-out" },
        { path: "import/b", why: "kept-out" },
      ]),
    ).toBe(
      "2 files may have changed and are left out. dp keeps them out of git, because they can hold excerpts of the code or text that somebody typed: import/a, import/b. Take them out of git with git rm --cached.",
    );
  });
  it("names what is not in it, what is left to git, who else is named, and what went wrong after it", () => {
    expect(missingText(done())).toBeNull();
    expect(missingText(done({ missing: ["a"], missingTotal: 2 }))).toBe(
      "2 files that dp asked for are not in the commit: a and 1 more. A hook of this repository took them out, or they were put back meanwhile.",
    );
    expect(
      unsureText(4, [
        { path: "a", why: "other-form" },
        { path: "b", why: "skip-worktree" },
        { path: "c", why: "skip-worktree" },
      ]),
    ).toBe(
      "4 files may have changed and are left out. dp cannot tell whether it changed, because git keeps it in another form (Git LFS or a filter): a. Commit it with git. Git was told to leave them as they are (git update-index --skip-worktree): b, c. And 1 more.",
    );
    const all = done({ problem: "It failed.", beside: ["a"], besideTotal: 1, missingTotal: 1, unsure: 1, committer: { name: "Eve", email: "eve@example.com" } });
    expect(alsoSaid(all).map((s) => s.about)).toEqual(["problem", "beside", "missing", "unsure", "committer"]);
    expect(doneText(all).split("\n")).toHaveLength(6);
    expect(committedText(all)).toBe("A new commit is there: 1a2b3c4 on main, with 3 files.");
    expect([commitSays({ ok: true, commit: all }), commitSays({ ok: true, commit: done() }), commitSays({ ok: false, code: "hook", reason: "x" })]).toEqual([true, false, true]);
  });
  it("names what a hook put in, and counts the rest", () => {
    expect(besideText(done({ beside: ["a.txt"], besideTotal: 1 }))).toBe(
      "1 file in the commit is not as dp asked for: a.txt. A hook of this repository put it in or changed it, or it was saved meanwhile.",
    );
    expect(besideText(done({ beside: ["a", "b"], besideTotal: 5 }))).toBe(
      "5 files in the commit are not as dp asked for: a, b and 3 more. A hook of this repository put them in or changed them, or they were saved meanwhile.",
    );
    expect(besideText(done({ besideTotal: 2 })), "a person who may not commit gets no names").toBe(
      "2 files in the commit are not as dp asked for. A hook of this repository put them in or changed them, or they were saved meanwhile.",
    );
  });
  it("says that the apply worked when the commit was refused", () => {
    expect(applyCommitText({ ok: false, code: "hook", reason: "A hook refused the commit." })).toBe("The draft is applied, but dp did not commit it. A hook refused the commit.");
    expect(applyCommitText({ ok: false, code: "unclear", reason: "dp cannot tell." }), "dp does not say that it did not commit").toBe("The draft is applied. dp cannot tell.");
    expect(applyCommitText({ ok: true, commit: done({ beside: ["a"], besideTotal: 1 }) }).split("\n")).toHaveLength(2);
  });
});

describe("before an apply and after an undo", () => {
  it("says on which branch, or why not", () => {
    expect(applyPreviewCommit({ branch: "main", refused: null })).toBe("dp will commit this on the branch main.");
    expect(applyPreviewCommit({ branch: null, refused: "Switch to a branch, then commit." })).toBe("dp would commit this, but: Switch to a branch, then commit.");
    expect(applyPreviewCommit({ branch: "main", refused: null, runsCode: true })).toBe(
      "dp will commit this on the branch main. The programs that the repository names run then, and they may start code that this draft writes: look at its code files first.",
    );
  });
  it("says that the commit stays", () => {
    expect(afterUndoCommit("1a2b3c4d5e")).toBe("The commit 1a2b3c4 stays. What undo wrote is a new change that is not committed yet.");
  });
});

describe("the fields", () => {
  it("counts the first line in characters, with its fixed part", () => {
    expect(titleHint("arch(shop): ", "a".repeat(60))).toEqual({ text: "72 of 72 characters in the first line.", over: false });
    expect(titleHint("arch(shop): ", "a".repeat(61)).over).toBe(true);
    expect(titleHint("", "😀".repeat(72)).over).toBe(false);
  });
  it("counts as typed only what differs from the suggestion", () => {
    const suggested = { title: "add container Pay", why: "" };
    expect(isTyped({}, suggested)).toBe(false);
    expect(isTyped({ title: suggested.title }, suggested)).toBe(false);
    expect(isTyped({ why: "Because" }, suggested)).toBe(true);
    expect(shownText({ why: "Because" }, suggested)).toEqual({ title: "add container Pay", why: "Because" });
  });
  it("says when the repository holds more than the project, and makes no value up for a program", () => {
    expect(repositoryText({ name: "shop", own: false })).toBe("The repository shop, which also holds other files");
    expect(programText({ kind: "hook", name: "pre-commit", from: ".git/hooks/pre-commit" })).toBe("Hook pre-commit, from .git/hooks/pre-commit");
    expect(programText({ kind: "setting", name: "core.sshCommand", from: ".git/config", value: "ssh -v" })).toBe("Setting core.sshCommand, from .git/config: ssh -v");
    // One OK for both, also where it is given for a commit.
    expect(PROGRAMS_HOLDS).toContain("One OK holds for commits and pushes.");
    expect(PROGRAMS_OTHERS).toMatch(/^commits and pushes asked for from another computer/);
  });
});

describe("the projects on the History page", () => {
  type P = HistoryList["projects"][number];
  const project = (over: Partial<P> = {}): P => ({ project: "shop", git: true, uncommitted: { added: 0, changed: 0, removed: 0, layout: 0, code: 0 }, noCommitYet: false, mayCommit: true, ...over });
  const changed = { added: 0, changed: 1, removed: 0, layout: 0, code: 0 };

  it("a box to commit is there for a changed model, a first commit, and the one project shown", () => {
    expect([project({ uncommitted: changed }), project({ noCommitYet: true, uncommitted: null }), project()].map((p) => hasCommitBox(p, false))).toEqual([true, true, false]);
    expect([project(), project({ mayCommit: false }), project({ git: false })].map((p) => hasCommitBox(p, true))).toEqual([true, false, false]);
  });

  it("several projects shown: it is said that more may wait while a project the person may commit has no box", () => {
    expect(mayWaitUnseen([project({ uncommitted: changed }), project()])).toBe(true);
    expect(mayWaitUnseen([project({ uncommitted: changed }), project({ noCommitYet: true })])).toBe(false);
    expect(mayWaitUnseen([project({ mayCommit: false }), project({ git: false })])).toBe(false);
    expect(mayWaitUnseen([project()])).toBe(false);
  });
});
