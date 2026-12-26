/** The words about committing the model folder (DRF-07): a finished commit, the apply dialog, the undo notice, the title and the programs. */
import { describe, expect, it } from "vitest";
import { afterUndoCommit, applyCommitText, applyPreviewCommit, besideText, committedText, isTyped, programText, repositoryText, shownText, titleHint } from "../../ui/src/common/commitText.js";
import type { CommitDone } from "../../src/shared/types.js";

const done = (over: Partial<CommitDone> = {}): CommitDone => ({ sha: "1a2b3c4d5e6f", subject: "arch(shop): add container Pay", branch: "main", files: 3, beside: [], besideTotal: 0, ...over });

describe("after a commit", () => {
  it("says how many files, which commit and which branch", () => {
    expect(committedText(done())).toBe("Committed 3 files as 1a2b3c4 on main.");
    expect(committedText(done({ files: 1 }))).toBe("Committed 1 file as 1a2b3c4 on main.");
    expect(besideText(done())).toBeNull();
  });
  it("names what a hook put in, and counts the rest", () => {
    expect(besideText(done({ beside: ["a.txt"], besideTotal: 1 }))).toBe("A hook of this repository also put 1 file in, or changed it: a.txt.");
    expect(besideText(done({ beside: ["a", "b"], besideTotal: 5 }))).toBe("A hook of this repository also put 5 files in, or changed them: a, b and 3 more.");
  });
  it("says that the apply worked when the commit was refused", () => {
    expect(applyCommitText({ ok: false, code: "hook", reason: "A hook refused the commit." })).toBe("The draft is applied, but dp did not commit it. A hook refused the commit.");
    expect(applyCommitText({ ok: true, commit: done({ beside: ["a"], besideTotal: 1 }) }).split("\n")).toHaveLength(2);
  });
});

describe("before an apply and after an undo", () => {
  it("says on which branch, or why not", () => {
    expect(applyPreviewCommit({ branch: "main", refused: null })).toBe("dp will commit this on the branch main.");
    expect(applyPreviewCommit({ branch: null, refused: "Switch to a branch, then commit." })).toBe("dp would commit this, but: Switch to a branch, then commit.");
  });
  it("says that the commit stays", () => {
    expect(afterUndoCommit("undo", "1a2b3c4")).toBe("The commit 1a2b3c4 stays. What undo wrote is a new change that is not committed yet.");
    expect(afterUndoCommit("redo", "1a2b3c4")).toContain("What redo wrote");
  });
});

describe("the fields", () => {
  it("counts the first line in characters, with its fixed part", () => {
    expect(titleHint("arch(shop): ", "a".repeat(60))).toEqual({ text: '72 of 72 characters in the first line, "arch(shop):" included.', over: false });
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
  });
});
