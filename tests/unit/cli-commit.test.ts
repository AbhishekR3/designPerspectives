/** `dp commit` (Wave 17a): commits architecture/ alone, lists the repository's programs until they are accepted, sets the commit on apply, and its exit codes. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COMMIT_EXIT } from "../../src/cli.js";
import { commitsOnApply } from "../../src/core/commitSetting.js";
import { keyDir } from "../../src/core/credentials.js";
import { initHub } from "../../src/server/hub.js";
import { filesIn, git, head, hook, initRepo, message, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", "commit", ...args], { encoding: "utf-8", env: process.env });

describe("dp commit", () => {
  it("commits the model folder with a message, and says when there is nothing left", () => {
    const dir = shopRepo();
    put(dir, "architecture/note.txt", "x\n");
    put(dir, "README.md", "not this\n");
    const made = dp(dir, "-m", "Add a note\n\nAsked for.\nTwice.");
    expect(made.status, made.stderr).toBe(COMMIT_EXIT.done);
    expect(made.stdout).toBe(`Committed 1 file as ${head(dir).slice(0, 7)} on main: arch(shop): Add a note\n`);
    expect(message(dir)).toBe("arch(shop): Add a note\n\nWhy: Asked for.\n  Twice.\n\nChanges: 0 added, 0 changed, 0 removed\nAlso: 1 other file");
    expect(filesIn(dir)).toEqual(["architecture/note.txt"]);
    const again = dp(dir);
    expect([again.status, again.stdout, again.stderr]).toEqual([COMMIT_EXIT.refused, "", "Nothing in architecture/ is different from the last commit.\n"]);
  });

  it("without a message it makes a title; the programs of the repository are listed and refused until they are accepted", () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "echo x > hooked.txt; git add hooked.txt");
    git(dir, "config", "gpg.program", "run \u001b[31mthis");
    put(dir, "architecture/note.txt", "x\n");
    const before = head(dir);
    const asked = dp(dir);
    expect(asked.status).toBe(COMMIT_EXIT.refused);
    expect(asked.stderr).toContain("  hook pre-commit, from .git/hooks/pre-commit\n");
    expect(asked.stderr).toMatch(/ {2}setting gpg\.program, from \.git\/config: run +\[31mthis\n/);
    expect(asked.stderr).toContain("dp commit --accept-programs");
    expect(asked.stderr).not.toContain("\u001b");
    expect(head(dir)).toBe(before);
    const made = dp(dir, "--accept-programs");
    expect(made.status, made.stderr).toBe(COMMIT_EXIT.done);
    expect(made.stdout).toContain("Accepted for commits made on this computer:\n  hook pre-commit");
    expect(made.stdout).toContain("on main: arch(shop): update other files\n");
    expect(made.stdout).toContain("A hook of this repository also put in, or changed: hooked.txt\n");
    // Accepted once: the next commit does not ask.
    put(dir, "architecture/note.txt", "y\n");
    expect(dp(dir).status).toBe(COMMIT_EXIT.done);
    // For people on other computers only when it is said; the same programs may be widened to that.
    const accepted = () => Object.values((JSON.parse(fs.readFileSync(path.join(keyDir(), "git-programs-accepted.json"), "utf-8")) as { accepted: Record<string, { elsewhere?: boolean }> }).accepted);
    expect(accepted().map((a) => a.elsewhere)).toEqual([undefined]);
    put(dir, "architecture/note.txt", "z\n");
    const alone = dp(dir, "--also-elsewhere");
    expect([alone.status, alone.stderr]).toEqual([COMMIT_EXIT.refused, "--also-elsewhere goes with --accept-programs.\n"]);
    const wider = dp(dir, "--accept-programs", "--also-elsewhere");
    expect(wider.stdout, wider.stderr).toContain("Accepted for every commit from dp, also when it is asked for on another computer:");
    expect(accepted().map((a) => a.elsewhere)).toEqual([true]);
  });

  it("a hook that says no: what it printed, and exit 1", () => {
    const dir = shopRepo();
    hook(dir, "commit-msg", "echo 'password=hunter2hunter2 is wrong' >&2; exit 1");
    put(dir, "architecture/note.txt", "x\n");
    const r = dp(dir, "--accept-programs");
    expect(r.status).toBe(COMMIT_EXIT.refused);
    expect(r.stderr).toMatch(/refused the commit\. Nothing was committed\.\npassword=\S*\n$/);
    expect(r.stderr).not.toContain("hunter2");
  });

  it("--on-apply sets the setting and commits nothing", () => {
    const dir = shopRepo();
    put(dir, "architecture/note.txt", "x\n");
    const before = head(dir);
    expect(dp(dir, "--on-apply", "on").status).toBe(COMMIT_EXIT.done);
    expect(commitsOnApply(dir)).toBe(true);
    expect(dp(dir, "--on-apply", "off").status).toBe(COMMIT_EXIT.done);
    expect(commitsOnApply(dir)).toBe(false);
    expect(dp(dir, "--on-apply", "maybe").status).not.toBe(0);
    expect(head(dir)).toBe(before);
    put(dir, ".dp/commit.json", "{ half");
    const damaged = dp(dir, "--on-apply", "on");
    expect([damaged.status, damaged.stderr]).toEqual([COMMIT_EXIT.refused, expect.stringContaining("damaged")]);
  });

  it("a folder with no model, one outside a repository, and a project of a hub, which goes by its ID", () => {
    expect(dp(tmpDir()).status).toBe(COMMIT_EXIT.noModel);
    const hub = path.join(tmpDir(), "hub");
    initHub(hub, { name: "Hub" });
    const { projects } = JSON.parse(fs.readFileSync(path.join(hub, "hub.json"), "utf-8")) as { projects: { id: string; path: string }[] };
    const { id, path: folder } = projects[0]!;
    fs.renameSync(path.join(hub, folder), path.join(hub, "another-name"));
    fs.writeFileSync(path.join(hub, "hub.json"), JSON.stringify({ version: 1, name: "Hub", catalog: null, projects: [{ id, path: "another-name" }] }));
    const dir = path.join(hub, "another-name");
    fs.rmSync(path.join(dir, ".git"), { recursive: true, force: true }); // the demo brings a history of its own
    expect([dp(dir).status, dp(dir).stderr]).toEqual([COMMIT_EXIT.refused, expect.stringContaining("git init")]);
    initRepo(hub);
    const made = dp(dir, "-m", "First");
    expect(made.stdout, made.stderr).toContain(`arch(${id}): First`);
    expect(filesIn(hub).every((f) => f.startsWith("another-name/architecture/"))).toBe(true);
  });
});
