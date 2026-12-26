/** Committing architecture/ (Wave 17a) in repositories of other kinds: work trees, submodules, line ends and filters, odd file names and modes, links, and what was staged by hand. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { commitState } from "../../src/core/gitCommit.js";
import { gitPlace, isRefused } from "../../src/core/gitPlace.js";
import { acceptPrograms, programsOf } from "../../src/core/gitPrograms.js";
import { initProject, Project } from "../../src/core/project.js";
import { createElement } from "../../src/core/modelEdits.js";
import { askFor, commit, done, filesIn, git, head, hook, initRepo, ownGitWorld, put, refused, shopRepo } from "./commitFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

const system = (dir: string, name: string): void => void new Project(dir).edit((ws) => createElement(ws, { kind: "softwareSystem", name }));
const status = (dir: string): string[] => git(dir, "status", "--porcelain", "-uall").split("\n").filter(Boolean);
const paths = (dir: string): string[] => (commitState(askFor(dir)).files?.list ?? []).map((f) => `${f.change} ${f.path}`);
const indexOf = (dir: string): Buffer => fs.readFileSync(path.resolve(dir, git(dir, "rev-parse", "--git-path", "index").trim()));
/** The names in a commit's model folder, as they are (no quoting). */
const namesIn = (dir: string): string[] => git(dir, "ls-tree", "-r", "-z", "--name-only", "HEAD", "architecture").split("\0").filter(Boolean);
function accept(dir: string): void {
  const place = gitPlace(dir);
  if (isRefused(place)) expect.fail(place.reason);
  const named = programsOf(place, (t) => t);
  if (!named || isRefused(named)) expect.fail("no programs");
  acceptPrograms(place, named.hash, false);
}

describe("a sha256 repository", () => {
  it("added, changed, removed and CRLF files; a refused commit leaves the index as it was", async () => {
    const dir = path.join(tmpDir(), "shop");
    initProject(dir);
    put(dir, "architecture/old.txt", "old\n");
    put(dir, "architecture/lines.txt", "a\nb\n");
    git(dir, "init", "-q", "-b", "main", "--template=", "--object-format=sha256");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    put(dir, "architecture/lines.txt", "a\r\nb\r\n");
    expect(commitState(askFor(dir)).refused?.code).toBe("nothing");
    fs.rmSync(path.join(dir, "architecture/old.txt"));
    put(dir, "architecture/new.txt", "new\n");
    system(dir, "Payments");
    hook(dir, "pre-commit", "exit 1");
    accept(dir);
    const before = indexOf(dir);
    expect(refused(await commit(dir)).code).toBe("hook");
    expect(indexOf(dir).equals(before)).toBe(true);
    fs.rmSync(path.join(dir, ".git/hooks"), { recursive: true });
    const c = done(await commit(dir));
    expect([c.files, c.besideTotal, c.sha.length]).toEqual([3, 0, 64]);
  });
});

describe("a linked work tree", () => {
  it("asks for the repository's hooks, and a refused commit leaves this tree's index alone", async () => {
    const dir = shopRepo();
    const tree = path.join(tmpDir(), "tree");
    git(dir, "worktree", "add", "-q", "-b", "side", tree);
    hook(dir, "pre-commit", "exit 1");
    put(tree, "architecture/note.txt", "x\n");
    expect(refused(await commit(tree)).code).toBe("programs");
    accept(dir);
    const [before, main] = [indexOf(tree), indexOf(dir)];
    expect(refused(await commit(tree)).code).toBe("hook");
    expect(indexOf(tree).equals(before)).toBe(true);
    expect(indexOf(dir).equals(main)).toBe(true);
  });

  it("a merge that goes on in this tree stops it, one in the main tree does not", async () => {
    const dir = shopRepo();
    const tree = path.join(tmpDir(), "tree");
    git(dir, "worktree", "add", "-q", "-b", "side", tree);
    put(tree, "architecture/note.txt", "x\n");
    put(dir, ".git/MERGE_HEAD", head(dir));
    done(await commit(tree));
    fs.rmSync(path.join(dir, ".git/MERGE_HEAD"));
    put(tree, "architecture/note.txt", "y\n");
    const gitDir = git(tree, "rev-parse", "--absolute-git-dir").trim();
    fs.writeFileSync(path.join(gitDir, "MERGE_HEAD"), head(tree));
    expect(refused(await commit(tree)).code).toBe("in-progress");
  });

  it("a hooks folder that only this tree's own settings name is asked about", async () => {
    const dir = shopRepo();
    const tree = path.join(tmpDir(), "tree");
    git(dir, "worktree", "add", "-q", "-b", "side", tree);
    const hooks = tmpDir();
    put(hooks, "pre-commit", "#!/bin/sh\nexit 0\n", 0o755);
    git(dir, "config", "extensions.worktreeConfig", "true");
    git(tree, "config", "--worktree", "core.hooksPath", hooks);
    put(tree, "architecture/note.txt", "x\n");
    expect(commitState(askFor(tree)).programs?.list.map((p) => `${p.kind} ${p.name}`)).toEqual(expect.arrayContaining(["hook pre-commit", "setting core.hookspath"]));
    expect(refused(await commit(tree)).code).toBe("programs");
    put(dir, "architecture/note.txt", "x\n");
    expect(commitState(askFor(dir)).programs, "the main tree does not use it").toBeNull();
  });
});

describe("submodules", () => {
  it("a commit in a submodule stages nothing in the repository that holds it", async () => {
    const [from, outer] = [shopRepo(), initRepo(tmpDir())];
    git(outer, "-c", "protocol.file.allow=always", "submodule", "add", "-q", from, "sub");
    git(outer, "commit", "-q", "-m", "with sub");
    const sub = path.join(outer, "sub");
    put(sub, "architecture/note.txt", "x\n");
    const [at, index] = [head(outer), indexOf(outer)];
    done(await commit(sub));
    expect(head(outer)).toBe(at);
    expect(indexOf(outer).equals(index)).toBe(true);
  });

  it("a submodule inside architecture/ is not committed, moved on or not", async () => {
    const [other, dir] = [shopRepo(), shopRepo()];
    git(dir, "-c", "protocol.file.allow=always", "submodule", "add", "-q", other, "architecture/vendor");
    git(dir, "commit", "-q", "-m", "with vendor");
    git(path.join(dir, "architecture/vendor"), "commit", "-q", "--allow-empty", "-m", "moved on");
    put(dir, "architecture/note.txt", "x\n");
    expect(paths(dir)).toEqual(["added note.txt"]);
    done(await commit(dir));
    expect(filesIn(dir)).toEqual(["architecture/note.txt"]);
  });
});

describe("line ends and filters", () => {
  it("core.autocrlf: CRLF files are no change until their content is, and what is committed is not reported as something else", async () => {
    const dir = shopRepo();
    git(dir, "config", "core.autocrlf", "true");
    const model = path.join(dir, "architecture/workspace.json");
    fs.writeFileSync(model, fs.readFileSync(model, "utf-8").replace(/\n/g, "\r\n"));
    expect(commitState(askFor(dir)).refused?.code).toBe("nothing");
    put(dir, "architecture/new.txt", "one\r\ntwo\r\n");
    fs.writeFileSync(model, fs.readFileSync(model, "utf-8").replace('"name": "Shop"', '"name": "Shop 2"'));
    const c = done(await commit(dir));
    expect([c.files, c.besideTotal]).toEqual([2, 0]);
    expect(git(dir, "show", "HEAD:architecture/new.txt")).toBe("one\ntwo\n");
    expect(git(dir, "show", "HEAD:architecture/workspace.json")).not.toContain("\r");
    expect(commitState(askFor(dir)).refused?.code).toBe("nothing");
  });

  it("a clean filter of the person's own global settings: nothing to accept, a new file is filtered, a later change is left to git", async () => {
    const dir = shopRepo();
    const home = put(tmpDir(), "gitconfig", '[filter "upper"]\n\tclean = tr a-z A-Z\n');
    vi.stubEnv("GIT_CONFIG_GLOBAL", home);
    put(dir, ".gitattributes", "architecture/notes/* filter=upper\n");
    put(dir, "architecture/notes/a.txt", "abc\n");
    expect(commitState(askFor(dir)).programs).toBeNull();
    const c = done(await commit(dir));
    expect([c.files, c.besideTotal]).toEqual([1, 0]);
    expect(git(dir, "show", "HEAD:architecture/notes/a.txt")).toBe("ABC\n");
    put(dir, "architecture/notes/a.txt", "abcd\n");
    put(dir, "architecture/plain.txt", "p\n");
    expect(commitState(askFor(dir))).toMatchObject({ unsure: 1, files: { total: 1 } });
    done(await commit(dir));
    expect(filesIn(dir)).toEqual(["architecture/plain.txt"]);
    expect(git(dir, "show", "HEAD:architecture/notes/a.txt")).toBe("ABC\n");
  });
});

describe("file names, modes and links", () => {
  const ODD = [
    "with space.txt",
    'a "quoted" name.txt',
    "it's.txt",
    "star*.txt",
    "[ab].txt",
    "a",
    "-leading.txt",
    "--amend",
    "new\nline.txt",
    "tab\there.txt",
    "\u00e9-composed.txt",
    "u\u0308-decomposed.txt",
    ":(exclude)x",
    "back\\slash.txt",
  ];

  it("commits each odd name as itself, keeps a match of its pattern out, and sees a change and a removal of each", async () => {
    const dir = shopRepo();
    for (const f of ODD) put(dir, `architecture/odd/${f}`, "x\n");
    // What the patterns in those names would also match, outside architecture/.
    put(dir, "starry.txt", "mine\n");
    put(dir, "b", "mine\n");
    const c = done(await commit(dir));
    expect([c.files, c.besideTotal]).toEqual([ODD.length, 0]);
    const found = namesIn(dir).filter((f) => f.startsWith("architecture/odd/"));
    expect(found.map((f) => f.normalize("NFC")).sort()).toEqual(ODD.map((f) => `architecture/odd/${f}`.normalize("NFC")).sort());
    expect(commitState(askFor(dir)).refused?.code, "nothing is left").toBe("nothing");
    for (const f of ODD) put(dir, `architecture/odd/${f}`, "y\n");
    expect(done(await commit(dir))).toMatchObject({ files: ODD.length, besideTotal: 0 });
    for (const f of ODD) fs.rmSync(path.join(dir, "architecture/odd", f));
    expect(done(await commit(dir))).toMatchObject({ files: ODD.length, besideTotal: 0 });
    expect(namesIn(dir).filter((f) => f.includes("odd/"))).toEqual([]);
    expect(status(dir).sort()).toEqual(["?? b", "?? starry.txt"]);
  });

  it("with git told not to compose names, both Unicode forms still go in as they are", async () => {
    const dir = shopRepo();
    git(dir, "config", "core.precomposeunicode", "false");
    put(dir, "architecture/\u00e9.txt", "x\n");
    put(dir, "architecture/u\u0308.txt", "x\n");
    expect(done(await commit(dir))).toMatchObject({ files: 2, besideTotal: 0 });
    expect(commitState(askFor(dir)).refused?.code).toBe("nothing");
  });

  it("a project whose own folder has an odd name", async () => {
    const top = initRepo(tmpDir());
    const dir = path.join(top, "-my [shop] * \u00e9 'x'");
    initProject(dir);
    put(top, "m/architecture/other.txt", "not mine\n");
    expect(done(await commit(dir))).toMatchObject({ files: 2, besideTotal: 0 });
    expect(status(top)).toEqual(["?? m/architecture/other.txt"]);
  });

  it("an executable bit is kept; the bit alone is no change for dp", async () => {
    const dir = shopRepo();
    put(dir, "architecture/run.sh", "#!/bin/sh\n", 0o755);
    done(await commit(dir));
    expect(git(dir, "ls-tree", "HEAD", "architecture/run.sh")).toMatch(/^100755 /);
    put(dir, "architecture/run.sh", "#!/bin/sh\necho\n");
    done(await commit(dir));
    expect(git(dir, "ls-tree", "HEAD", "architecture/run.sh")).toMatch(/^100755 /);
    fs.chmodSync(path.join(dir, "architecture/run.sh"), 0o644);
    expect(commitState(askFor(dir)).refused?.code).toBe("nothing");
  });

  it("links: to a folder outside, to nothing, a file that became one, and another target; nothing outside is read or committed", async () => {
    const dir = shopRepo();
    const outside = tmpDir();
    put(outside, "secret.txt", "SECRET-OUTSIDE\n");
    const arch = path.join(dir, "architecture");
    put(dir, "architecture/plain.txt", "p\n");
    done(await commit(dir));
    fs.symlinkSync(outside, path.join(arch, "folder"));
    fs.symlinkSync("/nowhere/at/all", path.join(arch, "dangling"));
    fs.rmSync(path.join(arch, "plain.txt"));
    fs.symlinkSync(path.join(outside, "secret.txt"), path.join(arch, "plain.txt"));
    expect(paths(dir)).toEqual(["added dangling", "added folder", "changed plain.txt"]);
    const c = done(await commit(dir));
    expect([c.files, c.besideTotal]).toEqual([3, 0]);
    for (const f of ["folder", "dangling", "plain.txt"]) expect(git(dir, "ls-tree", "HEAD", `architecture/${f}`), f).toMatch(/^120000 /);
    expect(git(dir, "show", "HEAD:architecture/plain.txt")).toBe(path.join(outside, "secret.txt"));
    fs.rmSync(path.join(arch, "dangling"));
    fs.symlinkSync("/nowhere/else", path.join(arch, "dangling"));
    fs.rmSync(path.join(arch, "plain.txt"));
    put(dir, "architecture/plain.txt", "p\n");
    expect(paths(dir)).toEqual(["changed dangling", "changed plain.txt"]);
    expect(done(await commit(dir))).toMatchObject({ files: 2, besideTotal: 0 });
  });
});

describe("what a person staged by hand", () => {
  it("several staged files outside stay staged; a partly staged file inside is committed as it is on disk", async () => {
    const dir = shopRepo();
    for (const f of ["one.txt", "two.txt", "README.md"]) put(dir, f, "staged\n");
    git(dir, "add", "-A");
    put(dir, "architecture/part.txt", "staged half\n");
    git(dir, "add", "architecture/part.txt");
    put(dir, "architecture/part.txt", "staged half\nand the rest\n");
    const staged = git(dir, "ls-files", "--stage", "one.txt", "two.txt", "README.md");
    expect(done(await commit(dir))).toMatchObject({ files: 1, besideTotal: 0 });
    expect(git(dir, "show", "HEAD:architecture/part.txt")).toBe("staged half\nand the rest\n");
    expect(git(dir, "ls-files", "--stage", "one.txt", "two.txt", "README.md")).toBe(staged);
    expect(status(dir).sort()).toEqual(["A  one.txt", "A  two.txt", "M  README.md"]);
  });

  it("a removal and a rename staged with git, a file marked git add -N, and one taken out of git but kept and changed", async () => {
    const dir = shopRepo();
    for (const f of ["gone.txt", "from.txt", "untracked.txt"]) put(dir, `architecture/${f}`, `${f}\n`);
    done(await commit(dir));
    git(dir, "rm", "-q", "architecture/gone.txt");
    git(dir, "mv", "architecture/from.txt", "architecture/to.txt");
    git(dir, "rm", "-q", "--cached", "architecture/untracked.txt");
    put(dir, "architecture/untracked.txt", "changed\n");
    put(dir, "architecture/meant.txt", "meant\n");
    git(dir, "add", "-N", "architecture/meant.txt");
    expect(paths(dir)).toEqual(["removed from.txt", "removed gone.txt", "added meant.txt", "added to.txt", "changed untracked.txt"]);
    expect(done(await commit(dir))).toMatchObject({ files: 5, besideTotal: 0 });
    expect(status(dir)).toEqual([]);
  });

  it("a refused commit gives back exactly what was staged inside architecture/, by hand included", async () => {
    const dir = shopRepo();
    put(dir, "architecture/part.txt", "staged half\n");
    git(dir, "add", "architecture/part.txt");
    put(dir, "architecture/part.txt", "the rest\n");
    put(dir, "architecture/meant.txt", "meant\n");
    git(dir, "add", "-N", "architecture/meant.txt");
    put(dir, "architecture/new.txt", "n\n");
    hook(dir, "pre-commit", "exit 1");
    accept(dir);
    const before = indexOf(dir);
    expect(refused(await commit(dir)).code).toBe("hook");
    expect(indexOf(dir).equals(before)).toBe(true);
  });

  it("a file git was told to leave out of the work tree, there and changed: what is shown is what is committed", async () => {
    const dir = shopRepo();
    put(dir, "architecture/sparse.txt", "one\n");
    done(await commit(dir));
    git(dir, "update-index", "--skip-worktree", "architecture/sparse.txt");
    put(dir, "architecture/sparse.txt", "two\n");
    put(dir, "architecture/other.txt", "o\n");
    const shown = commitState(askFor(dir)).files?.total;
    const c = done(await commit(dir));
    expect(c.files).toBe(shown);
  });
});
