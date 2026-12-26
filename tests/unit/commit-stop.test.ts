/** A commit that takes too long (Wave 17a): git, the hook and the hook's own child are stopped, the index is as before and no lock is left. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { gitPlace, isRefused } from "../../src/core/gitPlace.js";
import { acceptPrograms, programsOf } from "../../src/core/gitPrograms.js";
import { commit, git, head, hook, ownGitWorld, put, refused, shopRepo } from "./commitFixture.js";

/** The time limits, shortened: nobody waits 120 seconds. `add`: null keeps the one of git add. Every other command keeps its own. */
const limit = vi.hoisted(() => ({ ms: 1000, add: null as number | null }));
vi.mock("../../src/core/gitWriteRun.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/core/gitWriteRun.js")>();
  return {
    ...real,
    runGitWrite: (call: Parameters<typeof real.runGitWrite>[0]) =>
      real.runGitWrite(call.args[0] === "commit" ? { ...call, timeoutMs: limit.ms } : call.args[0] === "add" && limit.add !== null ? { ...call, timeoutMs: limit.add } : call),
  };
});

ownGitWorld();

function accept(dir: string): void {
  const place = gitPlace(dir);
  if (isRefused(place)) expect.fail(place.reason);
  const named = programsOf(place, (t) => t);
  if (!named || isRefused(named)) expect.fail("no programs");
  acceptPrograms(place, named.hash, false);
}
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pidIn = (dir: string, name: string): number => Number(fs.readFileSync(path.join(dir, ".git", name), "utf-8"));
const locks = (dir: string): string[] => (fs.readdirSync(path.join(dir, ".git"), { recursive: true }) as string[]).filter((f) => f.endsWith(".lock"));

describe("a commit over its time", () => {
  it.each(["pre-commit", "commit-msg"])("a sleeping %s hook and its child are gone, the index is as before, no lock is left", async (name) => {
    const dir = shopRepo();
    hook(dir, name, "sleep 60 & echo $! > .git/child\necho $$ > .git/hookpid\necho working >&2\nwait");
    accept(dir);
    put(dir, "README.md", "staged\n");
    git(dir, "add", "README.md");
    put(dir, "architecture/new.txt", "x\n");
    const [at, index] = [head(dir), fs.readFileSync(path.join(dir, ".git/index"))];
    const r = refused(await commit(dir));
    expect(r).toMatchObject({ code: "timeout", reason: expect.stringContaining("Nothing was committed"), output: expect.stringContaining("working") });
    await vi.waitFor(() => expect([alive(pidIn(dir, "child")), alive(pidIn(dir, "hookpid"))]).toEqual([false, false]));
    expect(head(dir)).toBe(at);
    expect(fs.readFileSync(path.join(dir, ".git/index")).equals(index)).toBe(true);
    expect(locks(dir)).toEqual([]);
  });

  it("a hook that will not end on SIGTERM is killed all the same", { timeout: 20_000 }, async () => {
    const dir = shopRepo();
    hook(dir, "pre-commit", "trap '' TERM\necho $$ > .git/hookpid\nsleep 60 & echo $! > .git/child\nwait");
    accept(dir);
    put(dir, "architecture/new.txt", "x\n");
    const at = head(dir);
    expect(refused(await commit(dir)).code).toBe("timeout");
    await vi.waitFor(() => expect([alive(pidIn(dir, "child")), alive(pidIn(dir, "hookpid"))]).toEqual([false, false]), { timeout: 9000, interval: 100 });
    expect(head(dir)).toBe(at);
    expect(locks(dir)).toEqual([]);
    expect(git(dir, "status", "--porcelain").trim()).toBe("?? architecture/new.txt");
  });

  it("a hook after the commit that takes too long: the commit is there and is reported", async () => {
    const dir = shopRepo();
    hook(dir, "post-commit", "sleep 60");
    accept(dir);
    put(dir, "architecture/new.txt", "x\n");
    const r = await commit(dir);
    expect(r).toMatchObject({ ok: true, commit: { sha: head(dir), files: 1 } });
  });

  it("git that takes too long to take in new files is named with its own limit, and no hook is blamed", async () => {
    const dir = shopRepo();
    put(dir, "architecture/new.txt", "x\n");
    limit.add = 1;
    try {
      expect(refused(await commit(dir))).toMatchObject({ code: "timeout", reason: "Git took longer than 60 seconds, so dp stopped it. Nothing was committed." });
    } finally {
      limit.add = null;
    }
    expect(git(dir, "status", "--porcelain").trim()).toBe("?? architecture/new.txt");
  });

  it("the same when a hook rewrote the first line of the message", async () => {
    const dir = shopRepo();
    hook(dir, "commit-msg", 'printf "[T-1] " | cat - "$1" > "$1.new" && mv "$1.new" "$1"');
    hook(dir, "post-commit", "sleep 60");
    accept(dir);
    put(dir, "architecture/new.txt", "x\n");
    const at = head(dir);
    const r = await commit(dir);
    expect(head(dir), "the commit is on the branch").not.toBe(at);
    expect(r).toMatchObject({ ok: true, commit: { sha: head(dir) } });
  });
});
