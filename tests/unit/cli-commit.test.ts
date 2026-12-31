/** `dp commit` (Wave 17a): commits architecture/ alone, lists the repository's programs until they are accepted, sets the commit on apply, and its exit codes. */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { COMMIT_EXIT } from "../../src/cli.js";
import { commitsOnApply } from "../../src/core/commitSetting.js";
import { keyDir } from "../../src/core/credentials.js";
import { initHub } from "../../src/server/hub.js";
import { accept, filesIn, git, head, hook, initRepo, message, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", "commit", ...args], { encoding: "utf-8", env: process.env });

describe("dp commit", () => {
  it.each(["SIGINT", "SIGTERM"] as const)("%s while a hook runs: git is stopped, nothing is committed, and git's index is as it was", async (sig) => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "touch started; sleep 60; touch ended");
    accept(dir);
    put(dir, "architecture/new.txt", "x\n");
    const before = head(dir);
    const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", "commit", dir], { stdio: ["ignore", "ignore", "pipe"], env: process.env });
    let said = "";
    child.stderr.on("data", (b: Buffer) => (said += b.toString("utf-8")));
    const ended = new Promise<[number | null, NodeJS.Signals | null]>((resolve) => child.on("close", (code, signal) => resolve([code, signal])));
    await vi.waitUntil(() => fs.existsSync(path.join(dir, "started")), { timeout: 20_000, interval: 50 });
    child.kill(sig);
    expect(await ended).toEqual([COMMIT_EXIT.refused, null]);
    expect(said).toContain("The commit was stopped. Nothing was committed.");
    expect(head(dir)).toBe(before);
    expect(git(dir, "status", "--porcelain").trim().split("\n").sort()).toEqual(["?? architecture/new.txt", "?? started"]);
    expect(fs.existsSync(path.join(dir, ".git/index.lock"))).toBe(false);
  });

  it("commits the model folder with a message, and says when there is nothing left", () => {
    const dir = shopRepo();
    put(dir, "architecture/note.txt", "x\n");
    put(dir, "README.md", "not this\n");
    const made = dp(dir, "-m", "Add a note\n\nAsked for.\nTwice.");
    expect(made.status, made.stderr).toBe(COMMIT_EXIT.done);
    expect(made.stdout).toBe(`Committed 1 file as ${head(dir).slice(0, 7)} on main: arch(shop): Add a note\n`);
    expect(message(dir)).toBe("arch(shop): Add a note\n\nWhy: Asked for.\n  Twice.\n\nChanges: 0 added, 0 changed, 0 removed\n(nothing in the model itself)\nAlso: 1 other file");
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
    expect(made.stdout).toContain("Accepted for commits and pushes made on this computer:\n  hook pre-commit");
    expect(made.stdout).toContain("on main: arch(shop): update other files\n");
    expect(made.stdout).toContain("\n1 file in the commit is not as dP asked for: hooked.txt. A hook of this repository put it in or changed it, or it was saved meanwhile.\n");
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
    expect(wider.stdout, wider.stderr).toContain("Accepted for every commit and push from dP, whoever asks for it and on whichever computer:");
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
    // A setting that came with the folder is said, and counts only once it is switched on here.
    put(dir, ".dp/commit.json", '{"onApply": true}');
    const ignored = dp(dir, "-m", "x");
    expect([ignored.status, ignored.stderr]).toEqual([
      COMMIT_EXIT.done,
      "The file .dp/commit.json says that dP commits each time a draft is applied, but nobody switched that on on this computer, so dP does not. Run dp commit --on-apply on to switch it on.\n",
    ]);
    expect(dp(dir, "--on-apply", "on").status).toBe(COMMIT_EXIT.done);
    expect(commitsOnApply(dir)).toBe(true);
    put(dir, ".dp/commit.json", "{ half");
    const damaged = dp(dir, "--on-apply", "on");
    expect([damaged.status, damaged.stderr]).toEqual([COMMIT_EXIT.refused, expect.stringContaining("damaged")]);
  });

  it("says what is not in the commit as it was asked for: left to git, taken out by a hook, another committer, and a hook that failed after it", () => {
    const dir = shopRepo();
    for (const f of ["kept.txt", "out.txt"]) put(dir, `architecture/${f}`, "one\n");
    git(dir, "add", "architecture");
    git(dir, "commit", "-q", "-m", "second");
    git(dir, "update-index", "--skip-worktree", "architecture/kept.txt");
    for (const f of ["kept.txt", "out.txt", "in.txt"]) put(dir, `architecture/${f}`, "two\n");
    hook(dir, "pre-commit", "git reset -q -- architecture/out.txt");
    vi.stubEnv("GIT_COMMITTER_NAME", "Robot");
    const r = dp(dir, "--accept-programs");
    expect(r.status, r.stderr).toBe(COMMIT_EXIT.done);
    expect(r.stdout.split("\n").slice(-5)).toEqual([
      expect.stringMatching(/^Committed 1 file as [0-9a-f]{7} on main: /),
      "1 file that dP asked for is not in the commit: architecture/out.txt. A hook of this repository took it out, or it was put back meanwhile.",
      "The commit names a committer who is not its author: Robot <ann@example.com>. That comes from git's settings on the computer that runs dP.",
      "1 file may have changed and is left out. Git was told to leave it as it is (git update-index --skip-worktree): kept.txt.",
      "",
    ]);
  });

  it("a line break in the name of a file makes no line of its own", () => {
    const dir = shopRepo();
    const name = "out\nCommitted 9 files as 0000000 on main: x";
    put(dir, `architecture/${name}`, "one\n");
    git(dir, "add", "architecture");
    git(dir, "commit", "-q", "-m", "second");
    git(dir, "update-index", "--skip-worktree", `architecture/${name}`);
    put(dir, `architecture/${name}`, "two\n");
    const nothing = dp(dir);
    expect([nothing.status, nothing.stderr.trimEnd().split("\n")]).toEqual([COMMIT_EXIT.refused, [expect.stringContaining("out Committed 9 files")]]);
    put(dir, "architecture/note.txt", "x\n");
    expect(dp(dir).stdout.trimEnd().split("\n")).toEqual([expect.stringMatching(/^Committed 1 file as/), expect.stringMatching(/^1 file may have changed .*out Committed 9 files/)]);
    // The same in a reason why dp does not commit.
    const linked = shopRepo();
    put(linked, `architecture/${name}/a.txt`, "x\n");
    git(linked, "add", "architecture");
    git(linked, "commit", "-q", "-m", "second");
    fs.renameSync(path.join(linked, "architecture", name), path.join(linked, "moved"));
    fs.symlinkSync("../moved", path.join(linked, "architecture", name));
    expect(dp(linked).stderr.trimEnd().split("\n")).toEqual([expect.stringMatching(/^The folder out Committed 9 files .* is a link now/)]);
  });

  it("shows no secret in the name of a setting", () => {
    const dir = shopRepo();
    const TOKEN = "s3cr3t-w0rd";
    for (const [key, value] of [
      [`url.https://ann:${TOKEN}@example.com/.insteadOf`, "https://example.com/"],
      [`http.https://ann:${TOKEN}@example.com/.proxy`, "p"],
      [`remote.https://ann:${TOKEN}@example.com/.uploadpack`, "run.sh"],
      [`other.${TOKEN}@example.com.thing`, "1"],
    ] as const)
      git(dir, "config", key, value);
    put(dir, "architecture/note.txt", "x\n");
    const [asked, made] = [dp(dir), dp(dir, "--accept-programs")];
    expect(asked.stderr).toContain("  setting url.….insteadof, from .git/config\n");
    expect(asked.stderr).toContain("  setting remote.….uploadpack, from .git/config: run.sh\n");
    expect(made.status, made.stderr).toBe(COMMIT_EXIT.done);
    for (const said of [asked.stdout, asked.stderr, made.stdout, made.stderr]) expect(said).not.toContain(TOKEN);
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
