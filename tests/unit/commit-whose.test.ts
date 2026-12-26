/** Whose commit is on the branch after dp asked git for one (Wave 17a): somebody else's at the same moment, a repository without a reflog, a hook that puts another in its place, and a git that does not answer any more. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commitState } from "../../src/core/gitCommit.js";
import type { CommitState } from "../../src/shared/types.js";
import { accept, askFor, commit, done, filesIn, git, head, hook, message, ownGitWorld, put, refused, shopRepo } from "./commitFixture.js";
import { client, ok } from "./helpers.js";

/** `before`: runs once, right before dp starts git for the commit. `silent`: the reading commands after it that git does not answer. */
const seam = vi.hoisted(() => ({ before: null as (() => void) | null, silent: null as ((args: readonly string[]) => boolean) | null, asked: false }));
vi.mock("../../src/core/gitWriteRun.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/core/gitWriteRun.js")>();
  return {
    ...real,
    runGitWrite: async (call: Parameters<typeof real.runGitWrite>[0]) => {
      if (call.args[0] !== "commit") return real.runGitWrite(call);
      seam.before?.();
      seam.before = null;
      const out = await real.runGitWrite(call);
      seam.asked = true;
      return out;
    },
  };
});
vi.mock("../../src/core/gitRun.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/core/gitRun.js")>();
  return {
    ...real,
    gitText: (...a: Parameters<typeof real.gitText>) => {
      if (seam.asked && seam.silent?.(a[1])) throw new real.GitTimeout();
      return real.gitText(...a);
    },
  };
});

ownGitWorld();
afterEach(() => void Object.assign(seam, { before: null, silent: null, asked: false }));

/** Somebody else's commit of one file, made beside the index, as another program can while dp's git holds the lock. */
const THEIRS = [
  "GIT_INDEX_FILE=.git/theirs; export GIT_INDEX_FILE; unset GIT_REFLOG_ACTION",
  "git read-tree HEAD; git add architecture/note.txt",
  'c=$(git commit-tree -p HEAD -m theirs "$(git write-tree)")',
  'git update-ref -m "commit: theirs" HEAD "$c"',
].join("\n");
const REWRITE = 'printf "[T-1] " | cat - "$1" > "$1.new" && mv "$1.new" "$1"';
const END_GIT = "kill $PPID; sleep 1";
/** From now on the repository says nothing of where HEAD was. */
function withoutLog(dir: string): void {
  git(dir, "config", "core.logAllRefUpdates", "false");
  fs.rmSync(path.join(dir, ".git/logs"), { recursive: true });
}
/** Two new files to commit, and the index before. */
function twoFiles(dir: string): Buffer {
  put(dir, "architecture/note.txt", "x\n");
  put(dir, "architecture/other.txt", "x\n");
  return fs.readFileSync(path.join(dir, ".git/index"));
}
const indexOf = (dir: string): Buffer => fs.readFileSync(path.join(dir, ".git/index"));
const short = (dir: string): string => head(dir).slice(0, 7);
const cannotTell = (dir: string): string => `A new commit is there (${short(dir)} on main), and dp cannot tell whether it is the one it asked for. Look at it with git before you commit again.`;

describe("somebody else commits one of the files while dp's commit runs, and git refuses dp's", () => {
  it("is not dp's commit: git's log of where HEAD was has not dp's words for it", async () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", THEIRS);
    accept(dir);
    const index = twoFiles(dir);
    const r = refused(await commit(dir));
    expect(r).toMatchObject({ code: "hook", reason: "Git, or a hook of this repository, refused the commit. Nothing was committed.", output: expect.stringContaining("cannot lock ref 'HEAD'") });
    expect([message(dir), filesIn(dir)]).toEqual(["theirs", ["architecture/note.txt"]]);
    expect(indexOf(dir).equals(index)).toBe(true);
    expect(commitState(askFor(dir)).files?.list).toEqual([{ path: "other.txt", change: "added" }]);
  });

  it("without such a log dp says that it cannot tell, and puts the index back", async () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", THEIRS);
    accept(dir);
    withoutLog(dir);
    const index = twoFiles(dir);
    const r = refused(await commit(dir));
    expect(r).toMatchObject({ code: "unclear", reason: cannotTell(dir), output: expect.stringContaining("cannot lock ref") });
    expect(indexOf(dir).equals(index)).toBe(true);
  });

  it("without a log, one that holds nothing dp asked for is somebody else's all the same", async () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", THEIRS.replace("architecture/note.txt", "README.md"));
    accept(dir);
    withoutLog(dir);
    twoFiles(dir);
    put(dir, "README.md", "theirs\n");
    expect(refused(await commit(dir))).toMatchObject({ code: "hook", reason: expect.stringContaining("Nothing was committed.") });
    expect(filesIn(dir)).toEqual(["README.md"]);
  });

  it("an apply is not said to be in a commit that may be somebody else's", async () => {
    const dir = shopRepo();
    const c = client(dir, { localAdmin: true }).from("127.0.0.1");
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    await ok(c.at(`draft:${id}`).post("/api/elements", { kind: "softwareSystem", name: "Payments" }));
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
    hook(dir, "pre-commit", THEIRS.replace("architecture/note.txt", "architecture/workspace.json"));
    accept(dir);
    withoutLog(dir);
    const { of }: CommitState = await ok(c.get("/api/commit"));
    expect(await ok(c.post("/api/commit", { of, title: "x", why: "" }))).toMatchObject({ ok: false, code: "unclear", reason: cannotTell(dir) });
    expect((await ok(c.post("/api/undo"))).applied).not.toHaveProperty("commit");
  });
});

describe("somebody else's commit lands between dp's last look and git's start", () => {
  it.each([
    ["with a log", false],
    ["without one, by the message", true],
  ])("dp names its own, which stands on top of that one: %s", async (_what, noLog) => {
    const dir = shopRepo();
    if (noLog) withoutLog(dir);
    twoFiles(dir);
    seam.before = () => {
      put(dir, "README.md", "theirs\n");
      git(dir, "commit", "-q", "-m", "theirs", "--", "README.md");
    };
    const c = done(await commit(dir));
    expect(c).toMatchObject({ sha: head(dir), subject: "arch(shop): A change", files: 2, besideTotal: 0 });
    expect(message(dir, "HEAD^")).toBe("theirs");
  });
});

describe("git failed after the commit", () => {
  it("without a log dp's is known by its message, and not at all once a hook wrote another", async () => {
    for (const rewritten of [false, true]) {
      const dir = shopRepo();
      if (rewritten) hook(dir, "commit-msg", REWRITE);
      hook(dir, "post-commit", END_GIT);
      accept(dir);
      withoutLog(dir);
      twoFiles(dir);
      const r = await commit(dir, { text: { title: "Cafe\u0301", why: "Two\n\n\nparts  " } });
      if (rewritten) expect(refused(r)).toMatchObject({ code: "unclear", reason: cannotTell(dir) });
      else expect(done(r)).toMatchObject({ sha: head(dir), files: 2, problem: expect.stringContaining("ended with an error") });
      // Git wrote the index with its commit, so it is not put back.
      expect(git(dir, "status", "--porcelain")).toBe("");
    }
  });

  it("a hook that puts another commit in the place of dp's, and hides that from git's log: dp cannot tell", async () => {
    const dir = shopRepo();
    hook(dir, "post-commit", `[ -e .git/once ] && exit 0\ntouch .git/once\nunset GIT_REFLOG_ACTION\ngit commit -q --amend -m mine\n${END_GIT}`);
    accept(dir);
    twoFiles(dir);
    expect(refused(await commit(dir))).toMatchObject({ code: "unclear", reason: cannotTell(dir) });
  });

  it("a hook that amends dp's commit: the one on the branch is named", async () => {
    const dir = shopRepo();
    hook(dir, "post-commit", "[ -e .git/once ] && exit 0\ntouch .git/once\ngit commit -q --amend -m amended");
    accept(dir);
    twoFiles(dir);
    expect(done(await commit(dir))).toMatchObject({ sha: head(dir), subject: "amended", files: 2 });
  });
});

describe("git does not answer any more after the commit", () => {
  it("dp says that it could not see whether the commit was made, not that it failed", async () => {
    const dir = shopRepo();
    twoFiles(dir);
    seam.silent = () => true;
    const at = head(dir);
    const r = refused(await commit(dir));
    expect(r).toEqual({
      ok: false,
      code: "unclear",
      reason: "Git said that it made the commit and then did not answer dp any more, so dp cannot say which one it is. Look at it with git before you commit again.",
    });
    expect(head(dir)).not.toBe(at);
    expect(git(dir, "status", "--porcelain"), "the index that git wrote with its commit stays").toBe("");
  });

  it("the index is put back when git left it as it was", async () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "exit 1");
    accept(dir);
    const index = twoFiles(dir);
    seam.silent = () => true;
    expect(refused(await commit(dir))).toMatchObject({
      code: "unclear",
      reason: "Git was asked for the commit and then did not answer dp any more, so dp could not see whether it was made. Look at it with git before you commit again.",
    });
    expect(indexOf(dir).equals(index)).toBe(true);
  });

  it("a commit that is found and cannot be looked into is named without a count", async () => {
    const dir = shopRepo();
    twoFiles(dir);
    seam.silent = (args) => args[0] === "diff-tree";
    expect(done(await commit(dir))).toEqual({ sha: head(dir), subject: "arch(shop): A change", branch: "main", files: null, beside: [], besideTotal: 0 });
  });
});
