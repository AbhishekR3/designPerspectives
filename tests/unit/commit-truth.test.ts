/** What dp says of a commit is what git did (Wave 17a): files left to git, taken out by a hook or saved meanwhile, a repair of a broken model, and a commit that is there although git failed after it. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { commitModel, commitOverview, commitState, commitUnlessDone } from "../../src/core/gitCommit.js";
import { gitPlace, isRefused } from "../../src/core/gitPlace.js";
import { acceptPrograms, programsOf } from "../../src/core/gitPrograms.js";
import { createElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { askFor, commit, done, filesIn, git, head, hook, message, ownGitWorld, put, refused, shopRepo, WHO } from "./commitFixture.js";

ownGitWorld();

const text = { title: "A change", why: "" };
const listed = (dir: string): string[] => (commitState(askFor(dir)).files?.list ?? []).map((f) => `${f.change} ${f.path}`);
const system = (dir: string, name: string): void => void new Project(dir).edit((ws) => createElement(ws, { kind: "softwareSystem", name }));
function accept(dir: string): void {
  const place = gitPlace(dir);
  if (isRefused(place)) expect.fail(place.reason);
  const named = programsOf(place, (t) => t);
  if (!named || isRefused(named)) expect.fail("no programs");
  acceptPrograms(place, named.hash, false);
}
/** A project in which these files of architecture/ are committed. */
function repoWith(...names: string[]): string {
  const dir = shopRepo();
  for (const f of names) put(dir, `architecture/${f}`, "one\n");
  git(dir, "add", "architecture");
  git(dir, "commit", "-q", "-m", "second");
  return dir;
}

describe("what is listed is what is committed", () => {
  it("a file that git was told to leave as it is (skip-worktree) is left to git, and named with the reason", async () => {
    const dir = repoWith("kept.txt", "gone.txt", "same.txt");
    for (const f of ["kept.txt", "gone.txt", "same.txt"]) git(dir, "update-index", "--skip-worktree", `architecture/${f}`);
    put(dir, "architecture/kept.txt", "two\n");
    fs.rmSync(path.join(dir, "architecture/gone.txt"));
    const nothing = commitState(askFor(dir));
    expect(nothing.refused).toEqual({
      code: "nothing",
      reason: "Nothing in architecture/ is different from the last commit. 1 file may have changed and is left out. Git was told to leave it as it is (git update-index --skip-worktree): kept.txt.",
    });
    expect(refused(await commit(dir)).code).toBe("nothing");
    put(dir, "architecture/new.txt", "x\n");
    expect(commitState(askFor(dir))).toMatchObject({ refused: null, files: { total: 1 }, unsure: 1, unsureFiles: [{ path: "kept.txt", why: "skip-worktree" }] });
    expect(done(await commit(dir)).files).toBe(1);
    expect(filesIn(dir)).toEqual(["architecture/new.txt"]);
  });

  it("a file that git was told not to look at (assume-unchanged) goes in by its name, changed or removed", async () => {
    const dir = repoWith("a.txt", "b.txt");
    for (const f of ["a.txt", "b.txt"]) git(dir, "update-index", "--assume-unchanged", `architecture/${f}`);
    put(dir, "architecture/a.txt", "two\n");
    fs.rmSync(path.join(dir, "architecture/b.txt"));
    expect(listed(dir)).toEqual(["changed a.txt", "removed b.txt"]);
    expect(done(await commit(dir))).toEqual(expect.not.objectContaining({ missing: expect.anything() }));
    expect(filesIn(dir)).toEqual(["architecture/a.txt", "architecture/b.txt"]);
    expect(commitState(askFor(dir)).refused?.code).toBe("nothing");
  });

  it("without links on the disk (core.symlinks) a file with the text of a link is that link", () => {
    const dir = shopRepo();
    fs.symlinkSync("workspace.json", path.join(dir, "architecture/link"));
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "a link");
    git(dir, "config", "core.symlinks", "false");
    fs.rmSync(path.join(dir, "architecture/link"));
    put(dir, "architecture/link", "workspace.json");
    expect(listed(dir)).toEqual([]);
    put(dir, "architecture/link", "other.json");
    expect(listed(dir)).toEqual(["changed link"]);
  });

  it("line ends alone are no change of a large file either", () => {
    const dir = shopRepo();
    git(dir, "config", "core.autocrlf", "true");
    // Over 32 MB it is read in pieces of 4 MB; lines of an odd length put a line end on every kind of border.
    const line = "x".repeat(1021);
    const lf = `${line}\n`.repeat(33 * 1024);
    const file = put(dir, "architecture/big.txt", lf);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "big");
    fs.writeFileSync(file, lf.replaceAll("\n", "\r\n"));
    expect(listed(dir)).toEqual([]);
    fs.appendFileSync(file, "\r");
    expect(listed(dir)).toEqual(["changed big.txt"]);
  });

  it("what dp keeps out of git in import/ stays out when the .gitignore there is gone", () => {
    const dir = shopRepo();
    for (const f of ["handoff/prompt.md", "handoff/bmo/a.md", "handoff-description.txt", "files/c1.source.txt", "bmo-suggestions.json", "files/c1.json", "evidence.json"])
      put(dir, `architecture/import/${f}`, "x\n");
    expect(listed(dir)).toEqual(["added import/evidence.json", "added import/files/c1.json"]);
  });

  it("names what is not in the commit although dp asked for it, and counts the rest", async () => {
    const names = Array.from({ length: 25 }, (_, i) => `out-${String(i).padStart(2, "0")}.txt`);
    const dir = repoWith(...names);
    for (const f of [...names, "in.txt"]) put(dir, `architecture/${f}`, "two\n");
    hook(dir, "pre-commit", "git reset -q -- architecture/out-*.txt");
    accept(dir);
    const c = done(await commit(dir));
    expect(c).toMatchObject({ files: 1, beside: [], missingTotal: 25 });
    expect(c.missing).toEqual(names.slice(0, 20).map((f) => `architecture/${f}`));
    expect(filesIn(dir)).toEqual(["architecture/in.txt"]);
    // A hook that takes everything out: git makes an empty commit.
    expect(done(await commit(dir))).toMatchObject({ files: 0, missingTotal: 25 });
    expect(filesIn(dir)).toEqual([]);
  });
});

describe("a save while dp commits", () => {
  // A new file makes dp tell git of it first, and what is written while that runs is there before the commit starts.
  it("is not committed unseen: look again, and the index is as it was", async () => {
    for (const late of ["note.txt", "later.txt"]) {
      const dir = shopRepo();
      put(dir, "architecture/note.txt", "x\n");
      const ask = askFor(dir);
      const [at, index] = [head(dir), fs.readFileSync(path.join(dir, ".git/index"))];
      const answer = commitModel(ask, { text, of: commitState(ask).of });
      put(dir, `architecture/${late}`, "saved meanwhile\n");
      expect(refused(await answer)).toMatchObject({ code: "changed", reason: expect.stringContaining("Look at it again") });
      expect(head(dir)).toBe(at);
      expect(fs.readFileSync(path.join(dir, ".git/index")).equals(index)).toBe(true);
    }
  });

  it("after an apply only what the apply wrote counts", async () => {
    const go = async (late: string) => {
      const dir = shopRepo();
      put(dir, "architecture/note.txt", "x\n");
      const answer = commitUnlessDone(askFor(dir), { text, apply: { draft: "d", files: ["architecture/note.txt"] } });
      put(dir, `architecture/${late}`, "saved meanwhile\n");
      return { dir, answer: await answer };
    };
    const same = await go("note.txt");
    expect(same.answer).toEqual({ ok: false, code: "changed", reason: "Somebody saved the model again before dp could commit what the apply wrote. Commit it on the History page." });
    const other = await go("later.txt");
    expect(other.answer).toMatchObject({ ok: true, commit: { files: 1, besideTotal: 0 } });
    expect(filesIn(other.dir)).toEqual(["architecture/note.txt"]);
  });

  it("a hook that comes meanwhile is not started", async () => {
    const dir = shopRepo();
    put(dir, "architecture/note.txt", "x\n");
    const answer = commit(dir);
    hook(dir, "pre-commit", "touch .git/ran");
    expect(refused(await answer).code).toBe("programs");
    expect(fs.existsSync(path.join(dir, ".git/ran"))).toBe(false);
  });
});

describe("a model in the last commit that dp cannot read", () => {
  const BROKEN = "{ half";
  function broken(): { dir: string; good: string } {
    const dir = shopRepo();
    const good = fs.readFileSync(path.join(dir, "architecture/workspace.json"), "utf-8");
    put(dir, "architecture/workspace.json", BROKEN);
    git(dir, "commit", "-qam", "broken");
    put(dir, "architecture/workspace.json", good);
    return { dir, good };
  }

  it("does not stop the commit that repairs it; the message says so in place of the changes", async () => {
    const { dir } = broken();
    system(dir, "Payments");
    const state = commitState(askFor(dir));
    expect(state).toMatchObject({ refused: null, summary: null, files: { total: 1 }, suggested: { title: "repair the model files", why: "" } });
    expect(commitOverview(dir)).toMatchObject({ branch: "main", summary: null });
    done(await commit(dir, { text: { title: "Repair", why: "" } }));
    expect(message(dir)).toBe("arch(shop): Repair\n\nChanges: not known\n(dp could not read the model in the commit before)");
    system(dir, "Stock");
    expect(commitState(askFor(dir)).summary).toMatchObject({ added: 1 });
  });

  it("another file can be committed beside it, and a model on disk that is broken too cannot", async () => {
    const { dir } = broken();
    const ask = askFor(dir);
    put(dir, "architecture/workspace.json", BROKEN);
    put(dir, "architecture/note.txt", "x\n");
    done(await commitModel(ask, { text }));
    expect(filesIn(dir)).toEqual(["architecture/note.txt"]);
    put(dir, "architecture/workspace.json", "{ another half");
    expect(refused(await commitModel(ask, { text }))).toMatchObject({ code: "failed", reason: expect.stringContaining("in architecture/ cannot be read") });
  });
});

describe("a commit that is there although git failed after it", () => {
  const REWRITE = 'printf "[T-1] " | cat - "$1" > "$1.new" && mv "$1.new" "$1"';

  it.each([
    ["a hook rewrote the first line", "A change", REWRITE],
    ["git composed the letters of the title", "Cafe\u0301", "exit 0"],
  ])("is named, with what went wrong: %s", async (_what, title, commitMsg) => {
    const dir = shopRepo();
    hook(dir, "commit-msg", commitMsg);
    hook(dir, "post-commit", "echo stopping >&2; kill $PPID; sleep 1"); // it ends git itself
    accept(dir);
    put(dir, "architecture/note.txt", "x\n");
    const r = await commit(dir, { text: { title, why: "" } });
    expect(r).toMatchObject({
      ok: true,
      commit: { sha: head(dir), files: 1, problem: "After the commit, git or a hook of this repository ended with an error." },
      output: expect.stringContaining("stopping"),
    });
    expect(commitState(askFor(dir)).refused?.code).toBe("nothing");
  });

  it("somebody else's commit at the same time is not taken for dp's", async () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", 'git update-ref refs/heads/main "$(git commit-tree -p HEAD -m other "HEAD^{tree}")"');
    accept(dir);
    put(dir, "architecture/note.txt", "x\n");
    const at = head(dir);
    expect(refused(await commit(dir)).reason).toContain("Nothing was committed");
    expect([git(dir, "rev-parse", "HEAD^").trim(), git(dir, "log", "-1", "--format=%s").trim()]).toEqual([at, "other"]);
    expect(listed(dir)).toEqual(["added note.txt"]);
  });
});

describe("the committer", () => {
  it("is shown before and after when it is not the author: a repository's own settings can name anybody", async () => {
    const dir = shopRepo();
    put(dir, "architecture/note.txt", "x\n");
    expect(commitState(askFor(dir))).not.toHaveProperty("committer");
    for (const name of ["GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"]) vi.stubEnv(name, "");
    git(dir, "config", "committer.name", "Eve");
    git(dir, "config", "committer.email", "eve@example.com");
    const eve = { name: "Eve", email: "eve@example.com" };
    expect(commitState(askFor(dir))).toMatchObject({ author: WHO, committer: eve });
    expect(done(await commit(dir)).committer).toEqual(eve);
    expect(git(dir, "log", "-1", "--format=%an %cn").trim()).toBe(`${WHO.name} Eve`);
  });
});
