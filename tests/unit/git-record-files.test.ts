/** Files read from a commit (decisions, comments, the export's ref: copy): a committed name with a line break cannot pull in the index, a stash or another branch. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findRepo, recordFilesAt, resolveRef } from "../../src/core/git.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const git = (cwd: string, args: string[], input?: string) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, input, stdio: ["pipe", "pipe", "pipe"] }).toString();

/** A repo whose architecture/decisions/ holds a real decision and a file named "0000\n:local.txt", with local.txt only in the index. */
function plantedRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-git-names-"));
  dirs.push(root);
  git(root, ["init", "-q"]);
  const dec = path.join(root, "architecture", "decisions");
  fs.mkdirSync(dec, { recursive: true });
  fs.writeFileSync(path.join(dec, "0001-real.md"), "the real decision\n");
  git(root, ["add", "."]);
  // A tree entry whose name holds a line break, made with plumbing (no file system needs to allow it).
  const blob = git(root, ["hash-object", "-w", "--stdin"], "planted\n").trim();
  git(root, ["update-index", "--add", "--cacheinfo", `100644,${blob},architecture/decisions/0000\n:local.txt`]);
  git(root, ["commit", "-q", "-m", "planted"]);
  // Content that exists only in the index, never committed.
  fs.writeFileSync(path.join(root, "local.txt"), "LOCAL ONLY\n");
  git(root, ["add", "local.txt"]);
  return root;
}

describe("recordFilesAt", () => {
  it("skips a name with a line break and gives every other file its own bytes", () => {
    const root = plantedRepo();
    const repo = findRepo(path.join(root, "architecture"))!;
    const sha = resolveRef(repo, "HEAD");
    const files = recordFilesAt(repo, sha, "decisions");
    expect(files.map((f) => f.name)).toEqual(["0001-real.md"]);
    expect(files[0]!.data.toString()).toBe("the real decision\n");
    expect(files.some((f) => f.data.toString().includes("LOCAL ONLY"))).toBe(false);
  });
});
