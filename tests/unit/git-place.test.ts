/** Where dp commits (Wave 17a): the project's repository found by dp and by git, and every one refused that would write to another place. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { gitPlace, isRefused, type GitPlace } from "../../src/core/gitPlace.js";
import { gitText } from "../../src/core/gitRun.js";
import { initProject } from "../../src/core/project.js";
import { commit, done, git, head, initRepo, ownGitWorld, put, refused, shopRepo } from "./commitFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

const placeOf = (dir: string): GitPlace => {
  const p = gitPlace(dir);
  if (isRefused(p)) expect.fail(`${p.code}: ${p.reason}`);
  return p;
};
const whyNot = (dir: string) => {
  const p = gitPlace(dir);
  if (!isRefused(p)) expect.fail("it was accepted");
  expect(p.reason, "no absolute path").not.toContain(path.dirname(fs.realpathSync(dir)));
  return p;
};

describe("a repository dp commits to", () => {
  it("the project's own, and one that holds the project in a folder", () => {
    const dir = shopRepo();
    const real = fs.realpathSync(dir);
    expect(placeOf(dir)).toMatchObject({ top: real, project: real, prefix: "architecture/", gitDir: path.join(real, ".git"), common: path.join(real, ".git"), branch: "main" });
    const inner = path.join(dir, "apps", "till");
    initProject(inner);
    expect(placeOf(inner)).toMatchObject({ top: real, project: path.join(real, "apps", "till"), prefix: "apps/till/architecture/" });
  });

  it("a linked work tree, with the settings and hooks of the repository it belongs to", async () => {
    const dir = shopRepo();
    const tree = path.join(tmpDir(), "tree");
    git(dir, "worktree", "add", "-q", "-b", "side", tree);
    const real = fs.realpathSync(tree);
    expect(placeOf(tree)).toMatchObject({ top: real, branch: "side", common: path.join(fs.realpathSync(dir), ".git") });
    put(tree, "architecture/note.txt", "x\n");
    const before = head(dir);
    expect(done(await commit(tree)).branch).toBe("side");
    expect(head(dir)).toBe(before);
    expect(git(dir, "log", "-1", "--format=%s", "side").trim()).toBe("arch(tree): A change");
  });

  it("one that keeps its branches in tables, not in files", async ({ skip }) => {
    const dir = path.join(tmpDir(), "shop");
    initProject(dir);
    try {
      git(dir, "init", "-q", "-b", "main", "--template=", "--ref-format=reftable");
    } catch {
      skip(); // git before 2.45 does not have them
    }
    expect(gitPlace(dir)).toMatchObject({ branch: "main" });
    expect(done(await commit(dir)).branch).toBe("main");
    expect(git(dir, "log", "-1", "--format=%s", "main").trim()).toBe("arch(shop): A change");
  });

  it("a submodule whose settings lead back to it", async () => {
    const [from, outer] = [shopRepo(), initRepo(tmpDir())];
    git(outer, "-c", "protocol.file.allow=always", "submodule", "add", "-q", from, "sub");
    const sub = path.join(outer, "sub");
    expect(placeOf(sub).top).toBe(fs.realpathSync(sub));
    put(sub, "architecture/note.txt", "x\n");
    done(await commit(sub));
    expect(git(sub, "status", "--short")).toBe("");
  });

  it("on no branch: that is for the commit to refuse", () => {
    const dir = shopRepo();
    git(dir, "checkout", "-q", "--detach");
    expect(placeOf(dir).branch).toBeNull();
  });
});

describe("refused", () => {
  it("no repository, and a model folder that is a link or a repository of its own", () => {
    const dir = path.join(tmpDir(), "plain");
    initProject(dir);
    expect(whyNot(dir).code).toBe("no-repository");
    const linked = shopRepo();
    fs.renameSync(path.join(linked, "architecture"), path.join(linked, "elsewhere"));
    fs.symlinkSync("elsewhere", path.join(linked, "architecture"));
    expect(whyNot(linked).code).toBe("outside");
    const own = shopRepo();
    initRepo(path.join(own, "architecture"));
    expect(whyNot(own)).toMatchObject({ code: "outside", reason: expect.stringContaining("repository of its own") });
  });

  it("a .git that is a link, or a file that names a repository which does not know this folder", () => {
    const victim = shopRepo();
    const link = path.join(tmpDir(), "link");
    initProject(link);
    fs.symlinkSync(path.join(victim, ".git"), path.join(link, ".git"));
    expect(whyNot(link).code).toBe("outside");
    const file = path.join(tmpDir(), "file");
    initProject(file);
    put(file, ".git", `gitdir: ${path.join(victim, ".git")}\n`);
    expect(whyNot(file).code).toBe("outside");
    // A work tree's folder in the repository, named by another folder than its own.
    const tree = path.join(tmpDir(), "tree");
    git(victim, "worktree", "add", "-q", "-b", "side", tree);
    put(file, ".git", fs.readFileSync(path.join(tree, ".git"), "utf-8"));
    expect(whyNot(file).code).toBe("outside");
  });

  it("settings that lead elsewhere: core.worktree, core.bare, an extension dp does not know", () => {
    const elsewhere = tmpDir();
    for (const [key, value] of [
      ["core.worktree", elsewhere],
      ["core.bare", "true"],
      ["extensions.newthing", "true"],
    ] as const) {
      const dir = shopRepo();
      git(dir, "config", key, value);
      if (key === "extensions.newthing") git(dir, "config", "core.repositoryformatversion", "1");
      expect(whyNot(dir).code, key).toBe("outside");
    }
  });

  it("a link among what git would write to, and what it leads to stays untouched", async () => {
    const names = ["COMMIT_EDITMSG", "config", "index", "logs", "logs/HEAD", "logs/refs/heads/main", "refs/heads/main", "refs/heads", "objects/ab"];
    for (const name of names) {
      const dir = shopRepo();
      const at = path.join(dir, ".git", name);
      const victim = path.join(tmpDir(), "victim");
      if (fs.existsSync(at)) fs.renameSync(at, victim);
      else if (name === "objects/ab") fs.mkdirSync(victim);
      else fs.writeFileSync(victim, "mine\n");
      fs.symlinkSync(victim, at);
      const was = fs.statSync(victim).isFile() ? fs.readFileSync(victim) : null;
      put(dir, "architecture/note.txt", "x\n");
      expect(whyNot(dir), name).toMatchObject({ code: "outside", reason: expect.stringContaining(name) });
      expect(refused(await commit(dir)).code, name).toBe("outside");
      if (was) expect(fs.readFileSync(victim).equals(was), name).toBe(true);
    }
  });

  it("a hook may be a link: teams keep hooks in the work tree", () => {
    const dir = shopRepo();
    put(dir, "tools/pre-commit", "#!/bin/sh\n", 0o755);
    fs.mkdirSync(path.join(dir, ".git", "hooks"));
    fs.symlinkSync("../../tools/pre-commit", path.join(dir, ".git", "hooks", "pre-commit"));
    placeOf(dir);
  });

  it("what dp was started with cannot name another repository", () => {
    const [dir, other] = [shopRepo(), shopRepo()];
    vi.stubEnv("GIT_DIR", path.join(other, ".git"));
    expect(whyNot(dir).code).toBe("outside");
  });
});

describe("a folder that looks like a repository inside architecture/", () => {
  it("is not taken for one, by the readers or by a commit", async () => {
    const dir = shopRepo();
    const [arch, ran] = [path.join(dir, "architecture"), path.join(tmpDir(), "ran")];
    // The files of a bare repository, as a commit can bring them.
    git(arch, "init", "-q", "--bare", "--template=", ".");
    put(arch, "hooks/pre-commit", `#!/bin/sh\ntouch '${ran}'\n`, 0o755);
    git(dir, "config", "--file", path.join(arch, "config"), "core.fsmonitor", `touch '${ran}'; true`);
    expect(() => gitText(arch, ["rev-parse", "--show-prefix"])).toThrow(/bare repository/);
    const place = placeOf(dir);
    expect(place.gitDir).toBe(path.join(fs.realpathSync(dir), ".git"));
    done(await commit(dir));
    expect(git(dir, "log", "-1", "--format=%s").trim()).toBe("arch(shop): A change");
    expect(fs.existsSync(ran)).toBe(false);
  });
});
