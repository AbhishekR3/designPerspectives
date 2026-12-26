/** What a repository's own files could make git do beside a commit from dp (Wave 17a): recorded conflict solutions, replaced objects, a file git should not have; and a sparse checkout. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { commitState } from "../../src/core/gitCommit.js";
import { initProject } from "../../src/core/project.js";
import { askFor, commit, done, filesIn, git, head, initRepo, ownGitWorld, put, refused, shopRepo } from "./commitFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

const listed = (dir: string): string[] => (commitState(askFor(dir)).files?.list ?? []).map((f) => `${f.change} ${f.path}`);

describe("recorded conflict solutions (rerere)", () => {
  /** A conflict as git records it: the file with it, its number, and what git keeps to know it again. */
  function conflict(): { text: string; id: string; preimage: Buffer } {
    const dir = initRepo(tmpDir());
    git(dir, "config", "rerere.enabled", "true");
    const save = (line: string, message: string): void => {
      put(dir, "f", `a\n${line}\nz\n`);
      git(dir, "add", "-A");
      git(dir, "commit", "-q", "-m", message);
    };
    save("base", "base");
    git(dir, "checkout", "-q", "-b", "other");
    save("other", "other");
    git(dir, "checkout", "-q", "main");
    save("mine", "mine");
    spawnSync("git", ["merge", "other"], { cwd: dir });
    const [id = ""] = fs.readdirSync(path.join(dir, ".git/rr-cache"));
    return { text: fs.readFileSync(path.join(dir, "f"), "utf-8"), id, preimage: fs.readFileSync(path.join(dir, ".git/rr-cache", id, "preimage")) };
  }

  it("git writes none after a commit from dp, also where .git/MERGE_RR names a file outside the project", async () => {
    const { text, id, preimage } = conflict();
    const planted = (): { dir: string; outside: string } => {
      const [dir, outside] = [shopRepo(), put(tmpDir(), "mine.txt", text)];
      put(dir, `.git/rr-cache/${id}/postimage`, "a\nPAYLOAD\nz\n");
      fs.writeFileSync(path.join(dir, `.git/rr-cache/${id}/preimage`), preimage);
      put(dir, ".git/MERGE_RR", `${id}\t${path.relative(fs.realpathSync(dir), fs.realpathSync(outside))}\0`);
      put(dir, "architecture/note.txt", "x\n");
      return { dir, outside };
    };
    const one = planted();
    expect(done(await commit(one.dir))).toMatchObject({ files: 1 });
    expect(fs.readFileSync(one.outside, "utf-8")).toBe(text);
    // The folder .git/rr-cache alone switches it on for git itself.
    const other = planted();
    git(other.dir, "add", "-A");
    git(other.dir, "commit", "-q", "-m", "by hand");
    expect(fs.readFileSync(other.outside, "utf-8")).toContain("PAYLOAD");
  });
});

describe("replaced objects (git replace)", () => {
  it("what is listed is what the commit then holds, not what differs from the replacement", async () => {
    const dir = shopRepo();
    put(dir, "architecture/hidden.txt", "x\n");
    git(dir, "add", "-A");
    const other = git(dir, "commit-tree", git(dir, "write-tree").trim(), "-m", "other").trim();
    git(dir, "reset", "-q");
    git(dir, "replace", head(dir), other);
    put(dir, "architecture/note.txt", "x\n");
    expect(listed(dir)).toEqual(["added hidden.txt", "added note.txt"]);
    expect(done(await commit(dir))).toMatchObject({ files: 2, besideTotal: 0 });
    expect(git(dir, "--no-replace-objects", "show", "--format=", "--name-only", "HEAD").trim().split("\n")).toEqual(["architecture/hidden.txt", "architecture/note.txt"]);
  });
});

describe("a file that dp keeps out of git and that git has", () => {
  const PROMPT = "import/handoff/prompt.md";
  function tracked(): string {
    const dir = shopRepo();
    for (const f of [PROMPT, "import/handoff-description.txt"]) put(dir, `architecture/${f}`, "x\n");
    git(dir, "add", "-f", "architecture");
    git(dir, "commit", "-q", "-m", "by mistake");
    return dir;
  }

  it("is left to git when it changed, with why, and one that git does not have stays unsaid", async () => {
    const dir = tracked();
    expect(commitState(askFor(dir))).not.toHaveProperty("unsure");
    put(dir, `architecture/${PROMPT}`, "secret\n");
    put(dir, "architecture/import/handoff/new.md", "x\n");
    expect(commitState(askFor(dir)).refused?.reason).toBe(
      "Nothing in architecture/ is different from the last commit. 1 file may have changed and is left out. dp keeps it out of git, because it can hold excerpts of the code or text that somebody typed: import/handoff/prompt.md. Take it out of git with git rm --cached.",
    );
    put(dir, "architecture/note.txt", "x\n");
    expect(commitState(askFor(dir))).toMatchObject({ files: { total: 1 }, unsure: 1, unsureFiles: [{ path: PROMPT, why: "kept-out" }] });
    // Staged by hand and not committed yet: git has it.
    git(dir, "add", "-f", "architecture/import/handoff/new.md");
    expect(commitState(askFor(dir)).unsure).toBe(2);
    expect(done(await commit(dir))).toMatchObject({ files: 1 });
    expect(filesIn(dir)).toEqual(["architecture/note.txt"]);
  });

  it("can be committed away", async () => {
    const dir = tracked();
    fs.rmSync(path.join(dir, "architecture/import"), { recursive: true });
    expect(listed(dir)).toEqual(["removed import/handoff-description.txt", `removed ${PROMPT}`]);
    expect(done(await commit(dir))).toMatchObject({ files: 2, besideTotal: 0 });
    expect(git(dir, "ls-tree", "-r", "--name-only", "HEAD")).not.toContain("handoff");
  });
});

describe("a reason that names a file", () => {
  it("stays one line when the name has a line break in it", () => {
    const name = "a\nCommitted 9 files";
    const reason = (change: (at: string, dir: string) => void): string | undefined => {
      const dir = shopRepo();
      put(dir, `architecture/${name}/in.txt`, "x\n");
      put(dir, `architecture/${name}.txt`, "x\n");
      git(dir, "add", "-A");
      git(dir, "commit", "-q", "-m", "second");
      change(path.join(dir, "architecture", name), dir);
      return commitState(askFor(dir)).refused?.reason;
    };
    const linked = reason((at, dir) => {
      fs.renameSync(at, path.join(dir, "moved"));
      fs.symlinkSync("../moved", at);
    });
    expect(linked).toBe("The folder a Committed 9 files/ in architecture/ is a link now, and git has files in it. Commit with git.");
    const folder = reason((at) => {
      fs.rmSync(`${at}.txt`);
      fs.mkdirSync(`${at}.txt`);
    });
    expect(folder).toBe("The file a Committed 9 files.txt in architecture/ is a folder now, and git would take nothing in it. Commit with git.");
  });
});

describe("a sparse checkout", () => {
  /** A project with a record in two folders, of which only `decisions/` (or, `out`, nothing of architecture/) is checked out. */
  function sparse(form: "--cone" | "--no-cone", out = false): string {
    const dir = shopRepo();
    for (const f of ["architecture/decisions/0001-a.md", "architecture/reference/n.md", "src/a.txt"]) put(dir, f, "one\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "second");
    const cone = out ? ["src"] : ["architecture/decisions"];
    const patterns = out ? ["/src/"] : ["/architecture/*", "!/architecture/*/", "/architecture/decisions/"];
    git(dir, "sparse-checkout", "set", form, ...(form === "--cone" ? cone : patterns));
    return dir;
  }

  it.each(["--cone", "--no-cone"] as const)("%s: files that are not checked out are not gone, and a new one outside that part is committed", async (form) => {
    const dir = sparse(form);
    expect(fs.existsSync(path.join(dir, "architecture/reference"))).toBe(false);
    expect(commitState(askFor(dir)), "its settings are no programs").toMatchObject({ programs: null, refused: { code: "nothing" } });
    put(dir, "architecture/comments/new.json", "{}\n");
    put(dir, "architecture/note.txt", "x\n");
    put(dir, "architecture/reference/n.md", "two\n");
    expect(listed(dir)).toEqual(["added comments/new.json", "added note.txt", "changed reference/n.md"]);
    expect(done(await commit(dir))).toMatchObject({ files: 3, besideTotal: 0 });
    expect(filesIn(dir)).toEqual(["architecture/comments/new.json", "architecture/note.txt", "architecture/reference/n.md"]);
    expect(git(dir, "status", "--porcelain")).toBe("");
    // Git takes them off the disk again: that is no removal.
    git(dir, "sparse-checkout", "reapply");
    expect(fs.existsSync(path.join(dir, "architecture/reference/n.md"))).toBe(false);
    expect(refused(await commit(dir)).code).toBe("nothing");
  });

  it.each(["--cone", "--no-cone"] as const)("%s: architecture/ itself is outside it: dp says that there is no model, and a new one there is committed over the old", async (form) => {
    const dir = sparse(form, true);
    expect(fs.existsSync(path.join(dir, "architecture"))).toBe(false);
    initProject(dir, { name: "Shop again" });
    put(dir, "architecture/new.txt", "x\n");
    expect(listed(dir)).toEqual(["added new.txt", "changed workspace.json"]);
    expect(done(await commit(dir))).toMatchObject({ files: 2, besideTotal: 0 });
    expect(git(dir, "ls-tree", "-r", "--name-only", "HEAD"), "what is not checked out stays").toContain("architecture/decisions/0001-a.md");
  });
});
