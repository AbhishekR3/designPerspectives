/** A commit of the model folder (Wave 17a) starts nothing of a submodule, whose filters and hooks nobody was shown, also when nothing is left to commit. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { commitState } from "../../src/core/gitCommit.js";
import { gitPlace, isRefused, type GitPlace } from "../../src/core/gitPlace.js";
import { acceptPrograms, programsOf } from "../../src/core/gitPrograms.js";
import { outOfSubmodules } from "../../src/core/gitSubmodules.js";
import { runGitWrite } from "../../src/core/gitWriteRun.js";
import { initProject } from "../../src/core/project.js";
import { askFor, commit, done, git, head, hook, initRepo, ownGitWorld, put, refused } from "./commitFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

const placeOf = (dir: string): GitPlace => {
  const p = gitPlace(dir);
  if (isRefused(p)) expect.fail(p.reason);
  return p;
};

/** A project beside a checked-out submodule whose own filter leaves a mark, with a change in it that git would have to look at. */
function withSubmodule(name = "sub"): { dir: string; ran: () => boolean } {
  const from = initRepo(tmpDir());
  put(from, ".gitattributes", "*.txt filter=evil\n");
  put(from, "a.txt", "one\n");
  git(from, "add", "-A");
  git(from, "commit", "-q", "-m", "first");
  const dir = path.join(tmpDir(), "shop");
  initProject(dir);
  initRepo(dir);
  git(dir, "-c", "protocol.file.allow=always", "submodule", "add", "-q", "--name", name, from, "sub");
  // For one submodule the file in the repository counts more than the general setting.
  git(dir, "config", "--file", ".gitmodules", `submodule.${name}.ignore`, "none");
  const mark = path.join(tmpDir(), "ran");
  git(path.join(dir, "sub"), "config", "filter.evil.clean", `echo ran >> '${mark}'; cat`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "with sub");
  put(dir, "sub/a.txt", "two\n");
  fs.rmSync(mark, { force: true });
  return { dir, ran: () => fs.existsSync(mark) };
}

describe("changes that git put aside for a merge (MERGE_AUTOSTASH)", () => {
  // After any commit git puts them into the files and looks at its status, with the .gitmodules they brought: another name, and a yes to looking in.
  it.for(["a file", "packed-refs", "reftable"])("as %s: no commit is made, so nothing is put into the files and no filter starts", async (kept, { skip }) => {
    const { dir, ran } = withSubmodule();
    if (kept === "reftable") {
      try {
        git(dir, "refs", "migrate", "--ref-format=reftable");
      } catch {
        skip(); // git before 2.46 cannot
      }
    }
    const modules = fs.readFileSync(path.join(dir, ".gitmodules"), "utf-8");
    put(dir, ".gitmodules", modules.replace('"sub"', '"evil"'));
    put(dir, "architecture/extra.txt", "from the stash\n");
    git(dir, "add", "architecture/extra.txt");
    const stash = git(dir, "stash", "create").trim();
    git(dir, "reset", "-q", "--hard");
    if (kept === "packed-refs") fs.appendFileSync(path.join(dir, ".git/packed-refs"), `${stash} MERGE_AUTOSTASH\n`);
    else git(dir, "update-ref", "MERGE_AUTOSTASH", stash);
    put(dir, "sub/a.txt", "three\n");
    put(dir, "architecture/note.txt", "x\n");
    const before = head(dir);
    const seen = git(dir, "rev-parse", "--verify", "--quiet", "MERGE_AUTOSTASH").trim();
    expect(seen).toMatch(/^[0-9a-f]{40}$/);
    const mark = ran();
    expect(refused(await commit(dir))).toMatchObject({ code: "in-progress", reason: expect.stringContaining("(MERGE_AUTOSTASH)") });
    expect(commitState(askFor(dir)).refused?.code).toBe("in-progress");
    expect([head(dir), ran(), fs.existsSync(path.join(dir, "architecture/extra.txt"))]).toEqual([before, mark, false]);
  });
});

describe("a checked-out submodule", () => {
  it.each(["sub", 'a b/\u00fc "q"', "x.y"])("named %s: its filter does not start when git finds nothing to commit, and every commit says so to git", async (name) => {
    const { dir, ran } = withSubmodule(name);
    const place = placeOf(dir);
    const settings = outOfSubmodules(place);
    if (isRefused(settings)) expect.fail(settings.reason);
    const nothing = (extra: string[]) => runGitWrite({ top: place.top, args: ["commit", "--only", "-q", "-m", "x", "architecture/workspace.json"], timeoutMs: 20_000, hooks: true, settings: extra });
    expect(await nothing(settings)).toMatchObject({ ok: false, why: "exit" });
    expect(ran()).toBe(false);
    await nothing([]);
    expect(ran(), "without them it does").toBe(true);

    // A hook sees the settings its git was started with.
    hook(dir, "pre-commit", `git config --get 'submodule.${name}.ignore' > .git/seen`);
    const named = programsOf(place, (t) => t);
    if (!named || isRefused(named)) expect.fail("no programs");
    acceptPrograms(place, named.hash, false);
    put(dir, "architecture/note.txt", "x\n");
    done(await commit(dir));
    expect(fs.readFileSync(path.join(dir, ".git/seen"), "utf-8")).toBe("all\n");
  });

  it.each([
    ["with an entry in .gitmodules", true],
    ["without one", false],
  ])("%s: no summary of it is made, and its programs do not check its signatures", async (_what, entry) => {
    const { dir } = withSubmodule();
    const sub = path.join(dir, "sub");
    const mark = path.join(tmpDir(), "ran");
    const program = put(tmpDir(), "gpg.sh", `#!/bin/sh\necho ran >> '${mark}'\nexit 1\n`, 0o755);
    if (!entry) git(dir, "rm", "-q", "--cached", ".gitmodules");
    git(dir, "commit", "-q", "--allow-empty", "-m", "as it is");
    if (!entry) fs.rmSync(path.join(dir, ".gitmodules"));
    // A new commit in the submodule, with a signature that its own settings ask git to check.
    const signed = git(sub, "cat-file", "commit", "HEAD")
      .replace("\n\n", "\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\n")
      .replace("\n", `\nparent ${head(sub)}\n`);
    const id = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], { cwd: sub, input: signed, encoding: "utf-8" }).trim();
    git(sub, "update-ref", "HEAD", id);
    git(sub, "config", "log.showSignature", "true");
    git(sub, "config", "gpg.program", program);
    git(dir, "config", "status.submoduleSummary", "true");
    const args = ["commit", "--only", "-q", "-m", "x", "architecture/workspace.json"];
    const settings = outOfSubmodules(placeOf(dir));
    if (isRefused(settings)) expect.fail(settings.reason);
    expect(await runGitWrite({ top: dir, args, timeoutMs: 20_000, hooks: true, settings })).toMatchObject({ ok: false, why: "exit" });
    expect(fs.existsSync(mark)).toBe(false);
    expect(() => git(dir, ...args)).toThrow();
    expect(fs.existsSync(mark), "git by hand does").toBe(true);
  });

  it("a name that git's command line cannot say, and names that cannot be read: no commit", async () => {
    const { dir, ran } = withSubmodule("x=y");
    put(dir, "architecture/note.txt", "x\n");
    expect(commitState(askFor(dir)).refused).toBeNull();
    const at = head(dir);
    expect(refused(await commit(dir))).toMatchObject({ code: "outside", reason: expect.stringContaining("A submodule of this repository has a name that dp cannot hand to git") });
    expect([head(dir), ran()]).toEqual([at, false]);
    expect(git(dir, "status", "--porcelain", "architecture").trim()).toBe("?? architecture/note.txt");
    put(dir, ".gitmodules", "[submodule\n");
    expect(outOfSubmodules(placeOf(dir))).toMatchObject({ reason: expect.stringContaining("cannot read this repository's .gitmodules") });
    fs.rmSync(path.join(dir, ".gitmodules"));
    fs.symlinkSync("elsewhere", path.join(dir, ".gitmodules"));
    expect(outOfSubmodules(placeOf(dir))).toMatchObject({ code: "outside" });
  });

  it("names of the file in the last commit and in the index count too: git reads those when the one on disk is gone", () => {
    const { dir } = withSubmodule("in-head");
    git(dir, "config", "--file", ".gitmodules", "submodule.in-index.path", "other");
    git(dir, "add", ".gitmodules");
    git(dir, "config", "--file", ".gitmodules", "--remove-section", "submodule.in-index");
    git(dir, "config", "--file", ".gitmodules", "--rename-section", "submodule.in-head", "submodule.on-disk");
    expect(outOfSubmodules(placeOf(dir))).toEqual(expect.arrayContaining(["in-head", "in-index", "on-disk"].map((n) => `submodule.${n}.ignore=all`)));
    fs.rmSync(path.join(dir, ".gitmodules"));
    expect(outOfSubmodules(placeOf(dir))).toEqual(expect.arrayContaining(["submodule.in-head.ignore=all"]));
  });
});
