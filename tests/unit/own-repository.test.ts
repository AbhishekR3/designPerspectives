/** A git repository of a project's own (Wave 17b, DRF-07, HUB-05): how dp makes one and takes it back, where it makes none, what a removal with files does to it, and `dp init --own-history`. */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gitPlace, isRefused } from "../../src/core/gitPlace.js";
import { programsOf, withOk } from "../../src/core/gitPrograms.js";
import { isMadeId, makeOwnRepository, ownRepositoryProblem, removalHistory, repositoryName } from "../../src/core/ownRepository.js";
import { initProject } from "../../src/core/project.js";
import type { ProjectHistoryRemoval } from "../../src/shared/types.js";
import { accept, commit, done, filesIn, git, head, hook, initRepo, ownGitWorld, put } from "./commitFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();
afterEach(() => vi.restoreAllMocks());

/** A project folder with an empty model and no repository. */
function shop(): string {
  const dir = path.join(tmpDir(), "shop");
  initProject(dir, { name: "Shop" });
  return dir;
}

/** Every file and folder below `dir` with its bytes, to see that nothing changed. */
const tree = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((e) => path.join(e.parentPath, e.name))
    .sort()
    .map((p) => (fs.lstatSync(p).isFile() ? `${p}\n${fs.readFileSync(p, "latin1")}` : p));

describe("making a repository", () => {
  it("makes a plain one with no commit, no hooks and an ID, that dp can commit to", async () => {
    const dir = shop();
    const { id } = makeOwnRepository(dir);
    expect(isMadeId(id)).toBe(true);
    expect(fs.readFileSync(path.join(dir, ".git", "dp-made"), "utf-8")).toBe(`${id}\n`);
    expect(git(dir, "symbolic-ref", "HEAD").trim()).toBe("refs/heads/main");
    expect(git(dir, "for-each-ref")).toBe("");
    expect(fs.existsSync(path.join(dir, ".git", "hooks"))).toBe(false);
    expect(fs.readFileSync(path.join(dir, ".gitignore"), "utf-8")).toContain(".dp/");
    done(await commit(dir));
    expect(filesIn(dir)).toContain("architecture/workspace.json");
    // The mark is git's own folder's: no commit holds it.
    expect(git(dir, "ls-files")).not.toContain("dp-made");
  });

  it("takes no template and no other form of repository from the person's settings", () => {
    const template = tmpDir();
    put(template, "hooks/pre-commit", "#!/bin/sh\nexit 1\n", 0o755);
    const global = put(tmpDir(), "gitconfig", `[init]\n\ttemplateDir = ${template}\n\tdefaultBranch = trunk\n\tdefaultRefFormat = reftable\n`);
    vi.stubEnv("GIT_CONFIG_GLOBAL", global);
    vi.stubEnv("GIT_TEMPLATE_DIR", template);
    const dir = shop();
    makeOwnRepository(dir);
    expect(fs.existsSync(path.join(dir, ".git", "hooks"))).toBe(false);
    expect(fs.existsSync(path.join(dir, ".git", "reftable"))).toBe(false);
    expect(git(dir, "symbolic-ref", "HEAD").trim()).toBe("refs/heads/main");
  });

  it("makes none where there is a .git of any kind, and changes nothing", () => {
    const kinds: Record<string, (dotGit: string) => void> = {
      folder: (p) => fs.mkdirSync(p),
      file: (p) => fs.writeFileSync(p, "gitdir: /nowhere\n"),
      link: (p) => fs.symlinkSync(path.join(tmpDir(), "gone"), p),
    };
    for (const [kind, make] of Object.entries(kinds)) {
      const dir = shop();
      make(path.join(dir, ".git"));
      const before = tree(dir);
      expect(ownRepositoryProblem(dir), kind).toBe("This folder has a .git already, so dp makes no history of its own there.");
      expect(() => makeOwnRepository(dir), kind).toThrow("This folder has a .git already");
      expect(tree(dir), kind).toEqual(before);
    }
  });

  it("makes none inside another repository, and names it, also for a folder that is not there yet or is reached through a link", () => {
    const repo = path.join(tmpDir(), "shop");
    fs.mkdirSync(repo);
    initRepo(repo);
    const inner = path.join(repo, "docs", "model");
    initProject(inner);
    const said = 'This folder is already inside the repository "shop"; its history is kept there.';
    expect(ownRepositoryProblem(inner)).toBe(said);
    expect(ownRepositoryProblem(path.join(repo, "new", "deeper"))).toBe(said);
    const link = path.join(tmpDir(), "link");
    fs.symlinkSync(inner, link);
    expect(ownRepositoryProblem(link)).toBe(said);
    expect(() => makeOwnRepository(inner)).toThrow(said);
    expect(fs.existsSync(path.join(inner, ".git"))).toBe(false);
    expect(repositoryName(inner)).toBe("shop");
    expect(repositoryName(tmpDir())).toBeNull();
  });

  it("says so when git is not there", () => {
    const dir = shop();
    vi.stubEnv("PATH", tmpDir());
    expect(ownRepositoryProblem(dir)).toMatch(/^Git is not installed on the computer that runs dp, or dp cannot find it/);
    expect(() => makeOwnRepository(dir)).toThrow(/^Git is not installed/);
    expect(fs.existsSync(path.join(dir, ".git"))).toBe(false);
  });

  it("takes back exactly what it made", () => {
    const dir = shop();
    const before = tree(dir);
    makeOwnRepository(dir).takeBack();
    expect(tree(dir)).toEqual(before);
    // A .gitignore that was there gets its bytes back, whatever they are.
    fs.writeFileSync(path.join(dir, ".gitignore"), Buffer.from([0x2a, 0x2e, 0xff, 0x0d, 0x0a]));
    const mine = tree(dir);
    const made = makeOwnRepository(dir);
    expect(fs.readFileSync(path.join(dir, ".gitignore"), "latin1")).toContain(".dp/");
    made.takeBack();
    expect(tree(dir)).toEqual(mine);
  });

  it("takes the repository away again when dp could not commit to it", () => {
    const bare = tmpDir(); // no model in it
    put(bare, "notes.txt", "mine\n");
    const before = tree(bare);
    expect(() => makeOwnRepository(bare)).toThrow(/took it away again/);
    expect(tree(bare)).toEqual(before);
    // A person whose shell names another repository for git: the new one is not made there either.
    const dir = shop();
    const mine = tree(dir);
    const elsewhere = path.join(tmpDir(), "elsewhere");
    vi.stubEnv("GIT_DIR", elsewhere);
    expect(() => makeOwnRepository(dir)).toThrow(/took it away again/);
    expect(tree(dir)).toEqual(mine);
    expect(fs.existsSync(elsewhere)).toBe(false);
  });

  it("makes nothing where somebody else made a .git just before, and never takes back what is not its own", () => {
    const dir = shop();
    const mkdir = fs.mkdirSync;
    const theirs = put(tmpDir(), "HEAD", "theirs\n");
    vi.spyOn(fs, "mkdirSync").mockImplementation((p, o) => {
      if (String(p).endsWith(".git") && !fs.existsSync(p)) fs.cpSync(path.dirname(theirs), String(p), { recursive: true });
      return mkdir(p, o);
    });
    expect(() => makeOwnRepository(dir)).toThrow("This folder has a .git already, so dp makes no history of its own there.");
    expect(fs.readdirSync(path.join(dir, ".git"))).toEqual(["HEAD"]);
    vi.restoreAllMocks();
    // One that came in the place of the one dp made.
    const other = shop();
    const made = makeOwnRepository(other);
    fs.renameSync(path.join(other, ".git"), path.join(other, "was"));
    initRepo(other);
    const mine = tree(path.join(other, ".git"));
    made.takeBack();
    expect(tree(path.join(other, ".git"))).toEqual(mine);
  });

  it("forgets the OK that somebody gave for the programs of a repository that was there before", () => {
    const dir = shop();
    initRepo(dir);
    hook(dir, "pre-commit", "exit 0");
    accept(dir);
    const ok = (): boolean => {
      const place = gitPlace(dir);
      if (isRefused(place)) expect.fail(place.reason);
      const named = programsOf(place, (t) => t);
      if (!named || isRefused(named)) expect.fail("no programs");
      return withOk(place, named, true).accepted;
    };
    expect(ok()).toBe(true);
    fs.rmSync(path.join(dir, ".git"), { recursive: true });
    makeOwnRepository(dir);
    hook(dir, "pre-commit", "exit 0");
    expect(ok()).toBe(false);
  });
});

/** A state that stands for something. */
const STATE = expect.stringMatching(/^[0-9a-f]{64}$/);

describe("what a removal with files does to the history", () => {
  /** A project whose repository dp made, with one commit of its model. */
  async function owned(): Promise<{ dir: string; id: string }> {
    const dir = shop();
    const { id } = makeOwnRepository(dir);
    done(await commit(dir));
    return { dir, id };
  }
  const kept = (dir: string, gitByDp?: string, inHub = true): ProjectHistoryRemoval => {
    const h = removalHistory(dir, { whole: false, inHub, gitByDp });
    if (!h || "unknown" in h) expect.fail("no answer about the history");
    return h;
  };

  it("goes when dp made it and only the model is in it; there may be no commit yet", async () => {
    const { dir, id } = await owned();
    expect(kept(dir, id)).toEqual({ commits: 1, notPushed: 1, goes: true, state: STATE });
    const fresh = shop();
    expect(kept(fresh, makeOwnRepository(fresh).id)).toEqual({ commits: 0, notPushed: 0, goes: true, state: null });
    expect(removalHistory(shop(), { whole: false, inHub: true })).toBeNull();
  });

  /** One more commit of the model alone. */
  function again(dir: string, name: string): string {
    put(dir, `architecture/${name}.md`, `${name}\n`);
    git(dir, "add", "architecture");
    git(dir, "commit", "-q", "-m", name);
    return head(dir);
  }

  it("counts every commit that goes: of every branch and tag, of a branch with nothing on it yet, and what was fetched", async () => {
    const { dir, id } = await owned();
    again(dir, "two");
    git(dir, "checkout", "-q", "-b", "topic");
    again(dir, "three");
    expect(kept(dir, id).commits).toBe(3);
    git(dir, "checkout", "-q", "--orphan", "new");
    expect(kept(dir, id)).toMatchObject({ commits: 3, goes: true, state: STATE });
    again(dir, "other");
    git(dir, "checkout", "-q", "--detach");
    git(dir, "branch", "-q", "-D", "new");
    expect(kept(dir, id).commits).toBe(4);
    // Another repository's commits, which only FETCH_HEAD leads to.
    const from = await owned();
    git(from.dir, "checkout", "-q", "--orphan", "far");
    again(from.dir, "far");
    git(dir, "fetch", "-q", from.dir, "far");
    expect(git(dir, "for-each-ref", "--contains", head(from.dir))).toBe("");
    expect(kept(dir, id)).toMatchObject({ commits: 5, goes: true });
  });

  it("gives another state for each thing that is added, and the same one while nothing is", async () => {
    const { dir, id } = await owned();
    const seen = [kept(dir, id).state];
    git(dir, "status");
    expect(kept(dir, id).state).toBe(seen[0]);
    const changes: [string, () => unknown][] = [
      ["a commit", () => again(dir, "two")],
      ["a branch", () => git(dir, "branch", "side")],
      ["another current branch at the same commit", () => git(dir, "checkout", "-q", "side")],
      ["no current branch", () => git(dir, "checkout", "-q", "--detach")],
      ["a tag", () => git(dir, "tag", "v1")],
      ["a tag of its own", () => git(dir, "tag", "-a", "v2", "-m", "two")],
      ["a stash", () => (put(dir, "architecture/two.md", "changed\n"), git(dir, "stash", "-q"))],
      ["a branch less", () => git(dir, "branch", "-q", "-D", "side")],
    ];
    for (const [what, change] of changes) {
      change();
      const { state } = kept(dir, id);
      expect(state, what).toMatch(/^[0-9a-f]{64}$/);
      expect(seen, what).not.toContain(state);
      seen.push(state);
    }
  });

  it("is not misled by what dp was started with for git", async () => {
    const { dir, id } = await owned();
    put(dir, "notes.txt", "mine\n");
    git(dir, "add", "notes.txt");
    const other = await owned();
    const empty = tmpDir();
    const before = kept(dir, id);
    expect(before.goes).toBe(false);
    for (const [name, value] of [
      ["GIT_INDEX_FILE", path.join(empty, "index")],
      ["GIT_DIR", path.join(other.dir, ".git")],
      ["GIT_COMMON_DIR", path.join(other.dir, ".git")],
      ["GIT_WORK_TREE", other.dir],
      ["GIT_OBJECT_DIRECTORY", path.join(other.dir, ".git", "objects")],
      ["GIT_SHALLOW_FILE", put(empty, "shallow", `${head(dir)}\n`)],
      ["GIT_NAMESPACE", "else"],
      ["GIT_CEILING_DIRECTORIES", path.dirname(dir)],
    ] as const) {
      vi.stubEnv(name, value);
      expect(kept(dir, id), name).toEqual(before);
      vi.stubEnv(name, undefined);
    }
  });

  it("stays when dp did not make it, when the hub does not say so, or when the folder is outside the hub", async () => {
    const { dir, id } = await owned();
    expect(kept(dir)).toMatchObject({ goes: false, why: "The hub has no record that dp made it.", commits: 1 });
    expect(kept(dir, "0".repeat(32))).toMatchObject({ goes: false, why: "The hub has no record that dp made it." });
    expect(kept(dir, id, false)).toMatchObject({ goes: false, why: "The project's folder is outside the hub." });
    fs.rmSync(path.join(dir, ".git", "dp-made"));
    expect(kept(dir, id)).toMatchObject({ goes: false, why: "dp did not make it." });
  });

  const foreign: Record<string, (dir: string) => void> = {
    "a commit on the current branch": (dir) => {
      put(dir, "README.md", "mine\n");
      git(dir, "add", "README.md");
      git(dir, "commit", "-q", "-m", "mine");
    },
    "a commit on another branch": (dir) => {
      git(dir, "checkout", "-q", "-b", "side");
      put(dir, "src/main.ts", "mine\n");
      git(dir, "add", "src");
      git(dir, "commit", "-q", "-m", "mine");
      git(dir, "checkout", "-q", "main");
    },
    "a file that a later commit took out again": (dir) => {
      put(dir, "notes.txt", "mine\n");
      git(dir, "add", "notes.txt");
      git(dir, "commit", "-q", "-m", "mine");
      git(dir, "rm", "-q", "notes.txt");
      git(dir, "commit", "-q", "-m", "gone");
    },
    "a stash": (dir) => {
      put(dir, "notes.txt", "mine\n");
      git(dir, "add", "notes.txt");
      git(dir, "stash", "-q");
    },
    "a commit that was taken back": (dir) => {
      put(dir, "notes.txt", "mine\n");
      git(dir, "add", "notes.txt");
      git(dir, "commit", "-q", "-m", "mine");
      git(dir, "reset", "-q", "--hard", "HEAD~1");
    },
    "a file that is staged": (dir) => {
      put(dir, "notes.txt", "mine\n");
      git(dir, "add", "notes.txt");
    },
    "a commit in which the model's folder is a file": (dir) => {
      git(dir, "checkout", "-q", "--orphan", "side");
      git(dir, "rm", "-q", "-r", "--cached", ".");
      const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: dir, input: "mine" }).toString().trim();
      git(dir, "update-index", "--add", "--cacheinfo", `100644,${blob},architecture`);
      git(dir, "commit", "-q", "-m", "mine");
      git(dir, "checkout", "-q", "-f", "main");
    },
    "a commit in which .gitignore is a folder": (dir) => {
      git(dir, "checkout", "-q", "--orphan", "side");
      git(dir, "rm", "-q", "-r", "--cached", ".");
      const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: dir, input: "mine" }).toString().trim();
      git(dir, "update-index", "--add", "--cacheinfo", `100644,${blob},.gitignore/x`);
      git(dir, "commit", "-q", "-m", "mine");
      git(dir, "checkout", "-q", "-f", "main");
    },
    "a commit that was only fetched": (dir) => {
      const other = initRepo(tmpDir());
      put(other, "notes.txt", "mine\n");
      git(other, "add", "notes.txt");
      git(other, "commit", "-q", "-m", "mine");
      git(dir, "fetch", "-q", other, "main");
    },
    "a folder whose name starts like the model's": (dir) => {
      put(dir, "architecture-old/x.txt", "mine\n");
      git(dir, "add", "architecture-old");
      git(dir, "commit", "-q", "-m", "mine");
    },
  };
  it.each(Object.entries(foreign))("stays when it holds somebody's own work: %s", async (_name, change) => {
    const { dir, id } = await owned();
    change(dir);
    expect(kept(dir, id)).toMatchObject({ goes: false, why: "It holds other files than the project's model, in a commit, a stash or what is staged." });
    // The whole folder goes with all that is in it, and the person is told how many commits that is.
    expect(removalHistory(dir, { whole: true, inHub: true, gitByDp: id })).toMatchObject({ goes: true, state: STATE });
  });

  it("stays when a tag leads to a file or a folder, and when a part of its history is not there", async () => {
    const tagged = "It has a tag, or something like one, that leads to no commit.";
    for (const what of ["HEAD:architecture/workspace.json", "HEAD:architecture"]) {
      const { dir, id } = await owned();
      git(dir, "tag", "mine", git(dir, "rev-parse", what).trim());
      expect(kept(dir, id), what).toMatchObject({ goes: false, why: tagged });
      git(dir, "tag", "-a", "deep", "-m", "deep", "mine");
      git(dir, "tag", "-d", "mine");
      expect(kept(dir, id), what).toMatchObject({ goes: false, why: tagged });
      expect(removalHistory(dir, { whole: true, inHub: true, gitByDp: id })).toMatchObject({ goes: true, commits: 1 });
    }
    for (const file of ["shallow", "info/grafts"]) {
      const { dir, id } = await owned();
      put(dir, `.git/${file}`, `${head(dir)}\n`);
      expect(kept(dir, id), file).toMatchObject({ goes: false, why: "Only a part of its history is there, so dp cannot see all of it." });
    }
  });

  it("stays while another work tree uses it, or when it holds submodules", async () => {
    const { dir, id } = await owned();
    git(dir, "worktree", "add", "-q", path.join(tmpDir(), "tree"), "-b", "side");
    expect(kept(dir, id)).toMatchObject({ goes: false, why: "Another folder works with it (git worktree)." });
    const other = await owned();
    put(other.dir, ".git/modules/lib/HEAD", "ref: refs/heads/main\n");
    expect(kept(other.dir, other.id)).toMatchObject({ goes: false, why: "It holds the history of other repositories too (submodules)." });
  });

  it("stays when .git is a link or a file that leads to another folder, also when the whole folder goes", async () => {
    const { dir, id } = await owned();
    const moved = path.join(tmpDir(), "moved.git");
    fs.renameSync(path.join(dir, ".git"), moved);
    fs.symlinkSync(moved, path.join(dir, ".git"));
    const stays = { commits: 0, notPushed: 0, goes: false, why: "It is in another folder, which stays.", state: null };
    for (const whole of [true, false]) expect(removalHistory(dir, { whole, inHub: true, gitByDp: id })).toEqual(stays);
    fs.rmSync(path.join(dir, ".git"));
    fs.writeFileSync(path.join(dir, ".git"), `gitdir: ${moved}\n`);
    expect(removalHistory(dir, { whole: true, inHub: true, gitByDp: id })).toEqual(stays);
  });

  it("a .git that git cannot read stays, and stops the removal of a whole folder; a repository around it is not taken for it", async () => {
    const { dir, id } = await owned();
    initRepo(path.dirname(dir));
    fs.rmSync(path.join(dir, ".git", "HEAD"));
    expect(kept(dir, id)).toEqual({ commits: 0, notPushed: 0, goes: false, why: "Git cannot read it.", state: null });
    expect(removalHistory(dir, { whole: true, inHub: true, gitByDp: id })).toEqual({ unknown: "Git cannot read it." });
  });

  it("reads names of files that are no text, and a commit that git would show as another one", async () => {
    const { dir, id } = await owned();
    const real = head(dir);
    // A replacement hides a commit with other files behind one that has the model only.
    put(dir, "notes.txt", "mine\n");
    git(dir, "add", "notes.txt");
    git(dir, "commit", "-q", "-m", "mine");
    git(dir, "replace", head(dir), real);
    expect(kept(dir, id)).toMatchObject({ goes: false, commits: 2 });
    const odd = await owned();
    const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: odd.dir, input: "x" }).toString().trim();
    execFileSync("git", ["update-index", "-z", "--index-info"], { cwd: odd.dir, input: Buffer.concat([Buffer.from(`100644 ${blob}\t`), Buffer.from([0xff, 0xfe]), Buffer.from([0])]) });
    expect(kept(odd.dir, odd.id)).toMatchObject({ goes: false });
  });
});

describe("dp init --own-history", () => {
  const tsx = path.resolve("node_modules/.bin/tsx");
  const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });

  it("makes an empty model and a repository with no commit in it", () => {
    const dir = path.join(tmpDir(), "new", "shop");
    const r = dp("init", dir, "--own-history", "--name", "Shop");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Made a git repository for the project. It has no commit yet");
    expect(fs.existsSync(path.join(dir, "architecture", "workspace.json"))).toBe(true);
    expect(fs.existsSync(path.join(dir, ".git", "dp-made"))).toBe(true);
    expect(git(dir, "for-each-ref")).toBe("");
  });

  it("refuses before anything is written: with --hub, with --demo, inside a repository, and over a model", () => {
    const dir = path.join(tmpDir(), "shop");
    for (const [args, said] of [
      [["--hub"], /is for one project/],
      [["--demo"], /comes with a made-up history already/],
    ] as const) {
      const r = dp("init", dir, "--own-history", ...args);
      expect([r.status, fs.existsSync(dir)], r.stderr).toEqual([1, false]);
      expect(r.stderr).toMatch(said);
    }
    const repo = initRepo(path.dirname(dir));
    const inside = dp("init", dir, "--own-history");
    expect([inside.status, fs.existsSync(dir)]).toEqual([1, false]);
    expect(inside.stderr).toContain(`This folder is already inside the repository "${path.basename(repo)}"`);
    const has = shop();
    const before = tree(has);
    const over = dp("init", has, "--own-history");
    expect(over.status).toBe(1);
    expect(over.stderr).toContain("Not overwriting");
    expect(tree(has)).toEqual(before);
  }, 60_000);
});
