/** Asking a git remote and pushing to it (Wave 17c): real pushes over https and ssh, which commits count as other work, a remote that is ahead, and what dp says when it cannot tell. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { lookAtRemote, pushCommits, pushState } from "../../src/core/gitPush.js";
import { gitPlace, isRefused } from "../../src/core/gitPlace.js";
import { gitSaid, saidInLine } from "../../src/core/gitSaid.js";
import { gitJob } from "../../src/core/gitWriteRun.js";
import { knownText } from "../../src/shared/pushWords.js";
import { accept, git, head, hook, initRepo, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { acceptHere, bareRepo, gitServer, notPushed, pushAsk, pushed, pushSeen, seen, standInSsh } from "./gitServerFixture.js";
import { tmpDir } from "./helpers.js";
import { scaleFactor } from "./largeModel.js";

ownGitWorld();

/** The time limit of a push, shortened: nobody waits ten minutes. Null: as it is. */
const limit = vi.hoisted(() => ({ ms: null as number | null }));
vi.mock("../../src/core/gitWriteRun.js", async (original) => {
  const real = await original<typeof import("../../src/core/gitWriteRun.js")>();
  return { ...real, runGitWrite: (call: Parameters<typeof real.runGitWrite>[0]) => real.runGitWrite(limit.ms !== null && call.args[0] === "push" ? { ...call, timeoutMs: limit.ms } : call) };
});

const both = { push: true, accept: true };
const commitOf = (dir: string, files: Record<string, string>, subject: string): string => {
  for (const [rel, text] of Object.entries(files)) put(dir, rel, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", subject);
  return head(dir);
};
/** What an ssh remote's branch is on, or null. */
const branchAt = (bare: string, branch = "main"): string | null => {
  try {
    return git(bare, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`).trim();
  } catch {
    return null;
  }
};
/** A project whose accepted remote is an empty repository behind the stand-in for ssh. */
async function overSsh(script?: string): Promise<{ dir: string; bare: string; calls: () => string[] }> {
  const ssh = standInSsh(script);
  const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
  await acceptHere(dir, "git@example.org:shop.git");
  return { dir, bare, calls: ssh.calls };
}

describe("a push", () => {
  it("over ssh: the state before, the look, the push, and the state after it", async () => {
    const { dir, bare, calls } = await overSsh();
    const ask = pushAsk(dir);
    expect(pushState(ask, both)).toEqual({
      can: true,
      canAccept: true,
      refused: null,
      branch: "main",
      repository: { name: "shop", own: true },
      hasRemote: true,
      remote: { address: "git@example.org:shop.git", accepted: true, credential: null },
      known: null,
      lastPush: null,
      programs: null,
    });
    expect(calls()).toEqual([]); // the state asks nobody

    const look = seen(await lookAtRemote(ask));
    expect(look).toEqual({
      ok: true,
      address: "git@example.org:shop.git",
      branch: "main",
      commits: 1,
      other: 1, // README.md is in it too
      first: true,
      list: [{ sha: head(dir), subject: "first", other: true }],
      of: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(branchAt(bare)).toBeNull();
    expect(pushed(await pushCommits(ask, look.of))).toEqual({ address: "git@example.org:shop.git", branch: "main", sha: head(dir), commits: 1, first: true, token: null });
    expect(branchAt(bare)).toBe(head(dir));
    expect(calls().every((c) => c.startsWith("-o BatchMode=yes -o ForwardAgent=no "))).toBe(true);

    const after = pushState(ask, both);
    expect(after).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
    expect(Math.abs(Date.parse(after.lastPush!.at) - Date.now())).toBeLessThan(60_000);
    expect(notPushed(await lookAtRemote(ask))).toEqual({ ok: false, code: "up-to-date", reason: "The remote has every commit of this branch already." });
  });

  it("another address: what the one before has says nothing of it, until git or dp hears from it", async () => {
    const { dir, bare } = await overSsh();
    const [ask, now] = [pushAsk(dir), () => pushState(pushAsk(dir), both)];
    pushed(await pushSeen(ask));
    const first = now().lastPush;
    expect(now().known).toEqual({ commits: 0, other: 0 });

    const other = bareRepo(path.dirname(bare), "other.git");
    await acceptHere(dir, "git@example.org:other.git");
    expect(now()).toMatchObject({ hasRemote: true, known: null, lastPush: null });
    await acceptHere(dir, "git@example.org:other.git"); // accepted once more: still nothing was heard
    expect(now().known).toBeNull();
    // The same commits go there, so git's own word for the remote stays as it was: dp remembers that it pushed.
    expect(pushed(await pushSeen(ask))).toMatchObject({ commits: expect.any(Number), first: true });
    expect(branchAt(other)).toBe(head(dir));
    expect(now()).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
    expect(Date.parse(now().lastPush!.at)).toBeGreaterThanOrEqual(Date.parse(first!.at));

    // Back to the first, and a push with git itself: from then on git's word counts.
    await acceptHere(dir, "git@example.org:shop.git");
    expect(now().known).toBeNull();
    commitOf(dir, { "architecture/note.txt": "x" }, "A note");
    git(dir, "push", "-q", "origin", "main");
    expect(now()).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
  });

  it("another address: a push of one branch there says nothing of the others", async () => {
    const { dir, bare } = await overSsh();
    const now = () => pushState(pushAsk(dir), both);
    pushed(await pushSeen(pushAsk(dir)));
    git(dir, "switch", "-q", "-c", "side");
    commitOf(dir, { "architecture/side.txt": "x" }, "On the side");
    pushed(await pushSeen(pushAsk(dir)));
    git(dir, "switch", "-q", "main");
    for (const [name, between] of [
      ["b.git", () => {}],
      ["c.git", () => void commitOf(dir, { "architecture/more.txt": "x" }, "More on main")],
    ] as const) {
      const other = bareRepo(path.dirname(bare), name);
      await acceptHere(dir, `git@example.org:${name}`);
      between();
      pushed(await pushSeen(pushAsk(dir)));
      expect(now(), name).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
      git(dir, "switch", "-q", "side");
      expect(now(), name).toMatchObject({ branch: "side", known: { commits: 1, other: 0 }, lastPush: null });
      expect(branchAt(other, "side"), name).toBeNull();
      // Pushed there by dp, and then once more in a terminal.
      pushed(await pushSeen(pushAsk(dir)));
      const by = Date.parse(now().lastPush?.at ?? "");
      expect(now().known, name).toEqual({ commits: 0, other: 0 });
      vi.stubEnv("GIT_COMMITTER_DATE", `@${Math.floor(by / 1000) + 60} +0000`);
      git(dir, "commit", "-q", "--allow-empty", "-m", "Later");
      git(dir, "push", "-q", "origin", "side");
      expect(now(), name).toMatchObject({ known: { commits: 0 }, lastPush: { at: new Date((Math.floor(by / 1000) + 60) * 1000).toISOString() } });
      git(dir, "reset", "-q", "--hard", "HEAD~1");
      vi.stubEnv("GIT_COMMITTER_DATE", undefined);
      git(dir, "switch", "-q", "main");
    }
  });

  it("another address: a fetch of what else is there does not bring back what git knew of the one before", async () => {
    const { dir, bare } = await overSsh();
    const now = () => pushState(pushAsk(dir), both);
    pushed(await pushSeen(pushAsk(dir)));
    const other = bareRepo(path.dirname(bare), "other.git");
    const theirs = initRepo(tmpDir());
    commitOf(theirs, { "theirs.txt": "x" }, "theirs");
    git(theirs, "push", "-q", other, "HEAD:theirs");
    await acceptHere(dir, "git@example.org:other.git");
    git(dir, "fetch", "-q", "origin");
    expect(git(dir, "for-each-ref", "refs/remotes/origin/theirs")).not.toBe("");
    expect(now()).toMatchObject({ known: { commits: 1, other: 1 }, lastPush: null });
    // What it has of this history counts as soon as git hears of it.
    git(dir, "push", "-q", other, "HEAD:refs/heads/release");
    git(dir, "fetch", "-q", "origin");
    expect(now()).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: null });
  });

  it("the same repository by another address: what a look sees there counts, though nothing was pushed", async () => {
    const { dir } = await overSsh();
    const now = () => pushState(pushAsk(dir), both);
    pushed(await pushSeen(pushAsk(dir)));
    await acceptHere(dir, "other@example.org:shop.git");
    expect(now()).toMatchObject({ known: null, lastPush: null });
    expect(notPushed(await lookAtRemote(pushAsk(dir))).code).toBe("up-to-date");
    expect(now()).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: null });
    commitOf(dir, { "architecture/a.txt": "x" }, "One more");
    expect(now().known).toEqual({ commits: 1, other: 0 });
    // And a look that finds an older one.
    await acceptHere(dir, "git@example.org:shop.git");
    expect(now().known).toBeNull();
    expect(seen(await lookAtRemote(pushAsk(dir))).commits).toBe(1);
    expect(now()).toMatchObject({ known: { commits: 1, other: 0 }, lastPush: null });
  });

  it("another address: what dp saw there counts until git or a look has a later word of the branch", async () => {
    const { dir, bare } = await overSsh();
    const now = () => pushState(pushAsk(dir), both);
    const other = bareRepo(path.dirname(bare), "other.git");
    await acceptHere(dir, "git@example.org:other.git");
    pushed(await pushSeen(pushAsk(dir)));
    git(dir, "switch", "-q", "-c", "side");
    const first = commitOf(dir, { "architecture/a.txt": "x" }, "One");
    commitOf(dir, { "architecture/b.txt": "x" }, "Two");
    pushed(await pushSeen(pushAsk(dir)));
    expect(now()).toMatchObject({ known: { commits: 0 }, lastPush: { at: expect.any(String) } });
    // Somebody sets it back there, and git hears of it.
    git(other, "update-ref", "refs/heads/side", first);
    git(dir, "fetch", "-q", "origin");
    expect(now()).toMatchObject({ known: { commits: 1 }, lastPush: { at: expect.any(String) } });
    // It is gone there: git hears of that too.
    git(other, "update-ref", "-d", "refs/heads/side");
    git(dir, "fetch", "-q", "--prune", "origin");
    expect(now().known).toEqual({ commits: 2, other: 0 });
    // The same, seen in a look alone.
    pushed(await pushSeen(pushAsk(dir)));
    git(dir, "update-ref", "-d", "refs/remotes/origin/side");
    git(other, "update-ref", "-d", "refs/heads/side");
    expect(seen(await lookAtRemote(pushAsk(dir)))).toMatchObject({ first: true, commits: 2 });
    expect(now()).toMatchObject({ known: { commits: 2, other: 0 }, lastPush: null });
  });

  it("over https with git's own sign-in: only this branch goes, no tag and no other branch, whatever the settings ask for", async () => {
    const server = await gitServer({ user: "ann", password: "own-words" });
    const [dir, bare] = [shopRepo(), bareRepo(server.root)];
    const global = put(
      dir,
      "../global",
      '[credential]\n\thelper = "!f() { echo username=ann; echo password=own-words; }; f"\n[push]\n\tfollowTags = true\n\tdefault = matching\n\tgpgSign = true\n\tpushOption = ci.skip\n',
    );
    vi.stubEnv("GIT_CONFIG_GLOBAL", global);
    git(dir, "branch", "side");
    git(dir, "tag", "-a", "v1", "-m", "one");
    git(dir, "config", "remote.origin.push", "+refs/heads/*:refs/heads/*");
    await acceptHere(dir, `${server.url}/shop.git`);
    accept(dir);
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ commits: 1, first: true, token: null });
    expect(git(bare, "for-each-ref", "--format=%(refname)").trim()).toBe("refs/heads/main");
  });

  it("git and dp say no when the remote has commits that are not here; dp never pulls, and never pushes over them", async () => {
    const { dir, bare } = await overSsh();
    pushed(await pushSeen(pushAsk(dir)));
    // Somebody else pushed: known to nobody here.
    const other = shopRepo();
    git(other, "fetch", "-q", bare, "main");
    git(other, "reset", "-q", "--hard", "FETCH_HEAD");
    const theirs = commitOf(other, { "theirs.txt": "x\n" }, "theirs");
    git(other, "push", "-q", bare, "HEAD:main");
    commitOf(dir, { "architecture/mine.txt": "x\n" }, "mine");
    const said = notPushed(await lookAtRemote(pushAsk(dir)));
    expect(said).toEqual({ ok: false, code: "ahead", reason: "The remote has commits this project does not have. Pull first (git pull origin main in the project folder), then push again." });
    // Fetched, but not merged: still ahead.
    git(dir, "fetch", "-q", bare, "main");
    expect(notPushed(await lookAtRemote(pushAsk(dir))).code).toBe("ahead");
    expect(branchAt(bare)).toBe(theirs);
  });

  it("somebody pushes between dp's look and git's push: the same answer, or a new look", async () => {
    const { dir, bare } = await overSsh();
    pushed(await pushSeen(pushAsk(dir)));
    const [first, other] = [head(dir), shopRepo()];
    commitOf(dir, { "architecture/mine.txt": "x\n" }, "mine");
    const theirs = commitOf(other, { "theirs.txt": "x\n" }, "theirs");
    git(other, "push", "-q", bare, "HEAD:refs/other/x");
    const they = (from: string) => `git --git-dir="${bare}" update-ref refs/heads/main ${from}`;
    put(bare, "../on-push", they(theirs));
    expect(notPushed(await pushSeen(pushAsk(dir)))).toMatchObject({ code: "ahead", reason: expect.stringContaining("Pull first") });
    expect(branchAt(bare)).toBe(theirs);
    // While git's hook runs git has heard already what the remote had.
    put(bare, "../on-push", "");
    git(bare, "update-ref", "refs/heads/main", first);
    hook(dir, "pre-push", they(theirs));
    accept(dir);
    expect(notPushed(await pushSeen(pushAsk(dir)))).toMatchObject({ code: "changed" });
    expect(branchAt(bare)).toBe(theirs);
  });

  it("what the person was shown is what goes: another commit here, or there, is changed", async () => {
    const { dir, bare } = await overSsh();
    const ask = pushAsk(dir);
    const look = seen(await lookAtRemote(ask));
    commitOf(dir, { "architecture/more.txt": "x\n" }, "more");
    expect(notPushed(await pushCommits(ask, look.of))).toEqual({ ok: false, code: "changed", reason: "Something changed since you were shown this. Look at it again, then push." });
    expect(branchAt(bare)).toBeNull();
    const again = seen(await lookAtRemote(ask));
    git(dir, "push", "-q", bare, "HEAD~1:refs/heads/main");
    expect(notPushed(await pushCommits(ask, again.of)).code).toBe("changed");
  });

  it("the branch and its commit are those of the last look, also when they change while git connects", async () => {
    const { dir, bare } = await overSsh();
    const [ask, before] = [pushAsk(dir), head(dir)];
    const look = seen(await lookAtRemote(ask));
    hook(dir, "pre-push", "git commit -q --allow-empty -m late");
    accept(dir);
    pushed(await pushCommits(ask, look.of));
    expect(head(dir)).not.toBe(before);
    expect(branchAt(bare)).toBe(before);
  });

  it("one git job at a time in a repository", async () => {
    const { dir } = await overSsh();
    let end = (): void => {};
    const running = gitJob(fs.realpathSync(path.join(dir, ".git")), () => new Promise<void>((resolve) => (end = resolve)));
    expect(notPushed(await lookAtRemote(pushAsk(dir)))).toMatchObject({ code: "busy", reason: expect.stringContaining("already running git") });
    expect(pushState(pushAsk(dir), both).refused?.code).toBe("busy");
    end();
    await running;
    expect((await lookAtRemote(pushAsk(dir))).ok).toBe(true);
  });
});

describe("which commits are not about the architecture", () => {
  it("files outside, root commits and merges that change something themselves count; a merge that only joins does not", async () => {
    const { dir } = await overSsh();
    pushed(await pushSeen(pushAsk(dir)));
    commitOf(dir, { "architecture/a.txt": "a\n" }, "the model");
    git(dir, "switch", "-q", "-c", "side");
    commitOf(dir, { "src/main.ts": "1\n", "architecture/b.txt": "b\n" }, "both");
    git(dir, "switch", "-q", "main");
    commitOf(dir, { "architecture/c.txt": "c\n" }, "the model again");
    git(dir, "merge", "-q", "--no-ff", "-m", "joins", "side");
    const joins = seen(await lookAtRemote(pushAsk(dir)));
    expect([joins.commits, joins.other, joins.first]).toEqual([4, 1, false]);
    expect(joins.list.map((c) => [c.subject, c.other])).toEqual(
      expect.arrayContaining([
        ["joins", false],
        ["both", true],
        ["the model", false],
        ["the model again", false],
      ]),
    );
    git(dir, "switch", "-q", "side");
    commitOf(dir, { "architecture/d.txt": "d\n" }, "on the side");
    git(dir, "switch", "-q", "main");
    git(dir, "merge", "-q", "--no-ff", "--no-commit", "side");
    commitOf(dir, { "src/added.ts": "by hand\n" }, "joins and adds");
    const adds = seen(await lookAtRemote(pushAsk(dir)));
    expect([adds.commits, adds.other]).toEqual([6, 2]);
    expect(adds.list[0]).toMatchObject({ subject: "joins and adds", other: true });
    expect(pushState(pushAsk(dir), both).known).toEqual({ commits: 6, other: 2 });
  });

  it("the model folders of the hub's other projects in the repository are not other work, whatever they are called", async () => {
    const { root } = standInSsh();
    const top = path.dirname(shopRepo());
    fs.rmSync(path.join(top, "shop", ".git"), { recursive: true });
    const odd = ["shop", "a [b]*", "Über", ":(top)x"];
    for (const name of odd.slice(1)) fs.cpSync(path.join(top, "shop"), path.join(top, name), { recursive: true });
    initRepo(top);
    git(top, "add", "-A");
    git(top, "commit", "-q", "-m", "first");
    git(top, "push", "-q", bareRepo(root), "HEAD:main");
    const dir = path.join(top, "shop");
    await acceptHere(dir, "git@example.org:shop.git");
    for (const name of odd) commitOf(top, { [`${name}/architecture/n.txt`]: "x\n" }, `the model of ${name}`);
    commitOf(top, { "bank/architecture/n.txt": "x\n" }, "a project of nobody's");
    const roots = odd.map((name) => path.join(top, name));
    const around = () => ({ roots, projects: ["shop"], mayNot: null });
    expect(seen(await lookAtRemote(pushAsk(dir, { around })))).toMatchObject({ commits: 5, other: 1, list: [{ subject: "a project of nobody's", other: true }, {}, {}, {}, {}] });
    // In a terminal it is this project's own folder.
    expect(seen(await lookAtRemote(pushAsk(dir)))).toMatchObject({ commits: 5, other: 4 });
    // A folder that git has under another spelling of its name, and one that is not committed yet.
    expect(pushState(pushAsk(dir, { around: () => ({ roots: [...roots, path.join(top, "gone")], projects: [], mayNot: null }) }), both).repository).toEqual({
      name: path.basename(top),
      own: false,
      projects: [],
    });
  });

  it("the newest 20 are listed, without secrets and on one line each", async () => {
    const { dir } = await overSsh();
    for (let i = 0; i < 22; i++) git(dir, "commit", "-q", "--allow-empty", "-m", `n${i} \u001b[31mhunter2 \u202e${"x".repeat(i === 21 ? 300 : 1)}`);
    const look = seen(await lookAtRemote(pushAsk(dir, { mask: (t) => t.replaceAll("hunter2", "***") })));
    expect([look.commits, look.list.length]).toEqual([23, 20]);
    expect(look.list[1]?.subject).toMatch(/^n20 \*\*\* +x$/);
    expect([...(look.list[0]?.subject ?? "")].length).toBe(200);
  });
});

describe("when git ends without an answer", () => {
  it("ssh breaks off after the remote took the commits: git ends as at a first contact that failed, and dp looks again", async () => {
    const { dir, bare } = await overSsh();
    // The server's own git is gone right after it wrote the branch.
    put(bare, "hooks/reference-transaction", '#!/bin/sh\n[ "$1" = committed ] && kill -9 $PPID\nexit 0\n', 0o755);
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ sha: head(dir), commits: 1 });
    expect(branchAt(bare)).toBe(head(dir));
  });

  it("ssh breaks off before that: dp says that it looked, and that the remote may still be at work", async () => {
    const { dir, bare } = await overSsh();
    put(bare, "hooks/pre-receive", "#!/bin/sh\nkill -9 $PPID\n", 0o755);
    expect(notPushed(await pushSeen(pushAsk(dir)))).toMatchObject({
      code: "unreachable",
      reason: "The connection to the remote broke off. The remote did not have the commits right after that, but it may still be at work. Look again before you push again.",
    });
    expect(branchAt(bare)).toBeNull();
  });

  it("no way in at the push: git sent nothing, so dp does not ask a second time", async () => {
    const { dir, bare, calls } = await overSsh();
    put(bare, "../on-push", 'echo "ERROR: this key may only read." >&2; exit 1');
    expect(notPushed(await pushSeen(pushAsk(dir)))).toMatchObject({
      code: "refused",
      reason: "The remote did not let git in, or has nothing at this address.",
      output: expect.stringContaining("may only read"),
    });
    expect(calls().map((c) => /git-\w+-pack/.exec(c)?.[0])).toEqual(["git-upload-pack", "git-upload-pack", "git-receive-pack"]); // what is shown, the look before the push, the push
  });

  it("a hook that changes the repository's settings does not keep dp from looking again", async () => {
    const server = await gitServer({ asks: "never", cutAfterPush: true });
    const [dir, bare] = [shopRepo(), bareRepo(server.root)];
    await acceptHere(dir, `${server.url}/shop.git`);
    hook(dir, "pre-push", "git config lfs.https://git.example.org/x.access basic; git commit -q --allow-empty -m 'made by the hook'");
    accept(dir);
    const before = head(dir);
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ sha: before });
    expect(branchAt(bare)).toBe(before);
  });

  it("the connection breaks after the remote took the commits: dp looks again, and it is a push", async () => {
    const server = await gitServer({ asks: "never", cutAfterPush: true });
    const [dir, bare] = [shopRepo(), bareRepo(server.root)];
    await acceptHere(dir, `${server.url}/shop.git`);
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ sha: head(dir), commits: 1 });
    expect(branchAt(bare)).toBe(head(dir));
  });

  it("the remote is gone after that: unclear, never failed", async () => {
    const server = await gitServer({ asks: "never", cutAfterPush: true });
    const [dir] = [shopRepo(), bareRepo(server.root)];
    await acceptHere(dir, `${server.url}/shop.git`);
    let took = false;
    server.options.before = (req, res) => {
      if (took) {
        res.destroy();
        return true;
      }
      took = req.method === "POST" && !!req.url?.endsWith("/git-receive-pack");
      return false;
    };
    expect(notPushed(await pushSeen(pushAsk(dir)))).toMatchObject({
      code: "unclear",
      reason: expect.stringMatching(/could not ask the remote whether it has the commits\. Look again before you push again\.$/),
    });
  });

  it("somebody pushes on top before dp looks again: unclear, not that the commits did not arrive", async () => {
    const server = await gitServer({ asks: "never", cutAfterPush: true });
    const [dir, bare] = [shopRepo(), bareRepo(server.root)];
    await acceptHere(dir, `${server.url}/shop.git`);
    let took = false;
    server.options.before = (req) => {
      if (took && branchAt(bare) === head(dir)) {
        const top = git(bare, "-c", "user.name=T", "-c", "user.email=t@example.org", "commit-tree", "-p", "main", "-m", "On top", "main^{tree}").trim();
        git(bare, "update-ref", "refs/heads/main", top);
      }
      took ||= req.method === "POST" && !!req.url?.endsWith("/git-receive-pack");
      return false;
    };
    expect(notPushed(await pushSeen(pushAsk(dir)))).toMatchObject({ code: "unclear", reason: expect.stringContaining("somebody else pushed there, maybe on top of yours") });
    expect(git(bare, "rev-parse", "main^").trim()).toBe(head(dir));
  });

  it("the words of a hook that let the push through are not the remote's", async () => {
    const server = await gitServer({ asks: "never" });
    const [dir] = [shopRepo(), bareRepo(server.root)];
    await acceptHere(dir, `${server.url}/shop.git`);
    hook(dir, "pre-push", 'echo "curl: (22) The requested URL returned error: 403" >&2; echo "fatal: Authentication failed for x" >&2; echo "done" >&2');
    accept(dir);
    server.options.before = (req, res) => {
      if (req.method !== "POST" || !req.url?.endsWith("/git-receive-pack")) return false;
      res.writeHead(504).end();
      return true;
    };
    expect(notPushed(await pushSeen(pushAsk(dir)))).toMatchObject({
      code: "unreachable",
      reason: "The remote answered with an error of its own. Try again later. The remote did not have the commits right after that, but it may still be at work. Look again before you push again.",
      output: expect.stringContaining("Authentication failed for x"),
    });
  });

  it("a time limit, or a person who stops it, while the hook of the remote works", async () => {
    const { dir, bare } = await overSsh();
    put(bare, "hooks/pre-receive", "#!/bin/sh\nsleep 30\n", 0o755);
    limit.ms = 1500;
    try {
      const late = notPushed(await pushSeen(pushAsk(dir)));
      expect(late).toMatchObject({
        code: "timeout",
        reason: expect.stringMatching(/^Git, with the hooks of this repository, took longer than 10 minutes, so dp stopped git\. The remote did not have the commits right after that/),
      });
    } finally {
      limit.ms = null;
    }
    const stop = new AbortController();
    const look = seen(await lookAtRemote(pushAsk(dir)));
    const running = pushCommits(pushAsk(dir, { signal: stop.signal }), look.of);
    setTimeout(() => stop.abort(), 1500);
    expect(notPushed(await running)).toMatchObject({ code: "failed", reason: expect.stringMatching(/^It was stopped\. The remote did not have the commits/) });
    expect(branchAt(bare)).toBeNull();
  });

  it("the server's hook says no, and so does the repository's own: who it was, and what was printed", async () => {
    const { dir, bare } = await overSsh();
    put(bare, "hooks/pre-receive", `#!/bin/sh\necho "no commits on ${"$"}(basename "$PWD") today" >&2\nexit 1\n`, 0o755);
    expect(notPushed(await pushSeen(pushAsk(dir)))).toMatchObject({
      code: "refused",
      reason: "The remote took nothing: pre-receive hook declined.",
      output: expect.stringContaining("no commits on shop.git today"),
    });
    hook(dir, "pre-push", `echo "tests fail in ${dir}/src" >&2; exit 1`);
    accept(dir);
    const own = notPushed(await pushSeen(pushAsk(dir)));
    expect(own).toMatchObject({ code: "hook", reason: "The pre-push hook of this repository refused the push.", output: expect.stringContaining("tests fail in ./src") });
    expect(branchAt(bare)).toBeNull();
  });
});

describe("what the repository's own hook prints", () => {
  it("goes where the hook sends it: what dp hears from git does not come in between", async () => {
    const { dir } = await overSsh();
    // How a script keeps the output of git and lets its errors through a filter.
    hook(dir, "pre-push", `got=$( { git rev-parse --abbrev-ref HEAD 2>&1 1>&3 | cat >&2; } 3>&1 )\nprintf '%s' "$got" > "${dir}/got"`);
    accept(dir);
    pushed(await pushSeen(pushAsk(dir)));
    expect(fs.readFileSync(path.join(dir, "got"), "utf-8")).toBe("main");
  });

  it("in the form of git's answer is not git's answer: the last line counts", async () => {
    const { dir, bare } = await overSsh();
    hook(dir, "pre-push", "printf '!\\tx:refs/heads/main\\t[rejected] (fetch first)\\n'");
    accept(dir);
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ sha: head(dir) });
    expect(branchAt(bare)).toBe(head(dir));
  });

  it.each(["The requested URL returned error: 404", "fatal: Could not read from remote repository.", "fatal: Authentication failed for 'https://x.example'", "Connection refused"])(
    "%s, and says no: it is the hook's no, over ssh too",
    async (text) => {
      const { dir } = await overSsh();
      hook(dir, "pre-push", `echo "${text}" >&2; exit 128`);
      accept(dir);
      expect(notPushed(await pushSeen(pushAsk(dir)))).toMatchObject({ code: "hook", reason: "The pre-push hook of this repository refused the push.", output: expect.stringContaining(text) });
    },
  );
});

describe("a clone of one branch", () => {
  it("another branch counts as pushed once dp pushed it, and a mapping of the repository's own comes first", async () => {
    const { root } = standInSsh();
    const [first, bare] = [shopRepo(), bareRepo(root)];
    git(first, "push", "-q", bare, "main");
    const dir = path.join(path.dirname(first), "clone");
    git(first, "clone", "-q", "--single-branch", "--branch", "main", `file://${bare}`, dir);
    git(dir, "remote", "set-url", "origin", "git@example.org:shop.git");
    await acceptHere(dir, "git@example.org:shop.git");
    git(dir, "switch", "-q", "-c", "side");
    commitOf(dir, { "architecture/a.txt": "a\n" }, "on the side");
    expect(pushState(pushAsk(dir), both).known).toEqual({ commits: 1, other: 0 });
    pushed(await pushSeen(pushAsk(dir)));
    expect(pushState(pushAsk(dir), both)).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
    const branches = (): string => git(bare, "for-each-ref", "--format=%(refname)");
    expect(branches()).toBe("refs/heads/main\nrefs/heads/side\n");
    expect(git(dir, "config", "--get-all", "remote.origin.fetch")).toBe("+refs/heads/main:refs/remotes/origin/main\n");

    git(dir, "config", "--add", "remote.origin.fetch", "+refs/heads/team/*:refs/remotes/origin/ours/*");
    git(dir, "switch", "-q", "-c", "team/till");
    commitOf(dir, { "architecture/b.txt": "b\n" }, "of the team");
    pushed(await pushSeen(pushAsk(dir)));
    expect(git(dir, "for-each-ref", "--format=%(refname)", "refs/remotes")).toBe("refs/remotes/origin/main\nrefs/remotes/origin/ours/till\nrefs/remotes/origin/side\n");
    expect(branches()).toBe("refs/heads/main\nrefs/heads/side\nrefs/heads/team/till\n");
  });
});

describe("what is shown of a text of somebody else's", () => {
  const SECRET = "hunter2-hunter2";
  const mask = (t: string): string => t.replaceAll(SECRET, "***");

  it("a commit's name of 1 MB that is made to be slow holds nobody up", async () => {
    const { dir } = await overSsh();
    for (const text of [`\u001b${";#".repeat(2 ** 19)}`, "\u001b[".repeat(2 ** 19), " ".repeat(2 ** 20) + "x", "x ".repeat(2 ** 19)])
      execFileSync("git", ["commit", "-q", "--allow-empty", "--cleanup=verbatim", "-F", "-"], { cwd: dir, input: `n${text}\n` });
    const from = performance.now();
    const { list } = seen(await lookAtRemote(pushAsk(dir, { mask: (t) => (expect(t.length).toBeLessThanOrEqual(4096), t) })));
    expect(performance.now() - from).toBeLessThan(4000 * scaleFactor);
    expect(list).toHaveLength(5);
    for (const c of list) expect([...c.subject].length).toBeLessThanOrEqual(200);
  });

  it("is cut before it is searched, and never through a secret", () => {
    // Without the codes the end of what is read is in what is shown.
    const codes = "\u001b[0m".repeat(1022);
    for (let n = 0; n < 24; n++) {
      const line = saidInLine(`${codes}${"y".repeat(n)} ${SECRET} and more`, mask);
      expect(line, String(n)).not.toMatch(/hunt/);
    }
    expect(saidInLine("z".repeat(5000), mask)).toBe("…");
    expect(saidInLine(`a \u001b]0;title\u0007b ${SECRET}\u001b[3`, mask)).toBe("a b ***");
  });

  it("of what a program printed the last 64 KB are read, from a line's start", () => {
    const place = gitPlace(shopRepo());
    if (isRefused(place)) expect.fail(place.reason);
    const said = (text: string): string | undefined => {
      const all = Buffer.from(text);
      // As gitWriteRun.ts keeps it.
      return gitSaid({ ok: false, why: "exit", code: 1, signal: null, stdout: Buffer.alloc(0), stderr: all.subarray(-64 * 1024) }, place, place.top, mask);
    };
    const codes = (bytes: number): string => "\u001b[0m".repeat(Math.floor(bytes / 4)) + "\u001b[0m".slice(4 - (bytes % 4) || 4);
    for (const kept of [3, 8, SECRET.length]) {
      const rest = ` of ours\nthe end`;
      const text = said(`first\n${SECRET}${codes(64 * 1024 - kept - rest.length)}${rest}`);
      expect(text).toBe("the end");
    }
    expect(said("x".repeat(70_000))).toBeUndefined();
    expect(said(`one\n${SECRET}\ntwo`)).toBe("one\n***\ntwo");
  });
});

describe("the state, when git cannot count", () => {
  it("is not that nothing was pushed, for nobody", async () => {
    const { dir } = await overSsh();
    pushed(await pushSeen(pushAsk(dir)));
    const lost = commitOf(dir, { "architecture/a.txt": "x" }, "One");
    commitOf(dir, { "architecture/b.txt": "x" }, "Two");
    fs.rmSync(path.join(dir, ".git/objects", lost.slice(0, 2), lost.slice(2)), { force: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const nobody = pushState(pushAsk(dir), { push: false, accept: false });
    expect(nobody).toMatchObject({ hasRemote: null, known: null, lastPush: null, refused: null });
    expect(knownText(nobody)).toBe("dp cannot tell where this history is pushed.");
    expect(pushState(pushAsk(dir), both)).toMatchObject({ hasRemote: null, known: null, refused: { code: "failed" } });
  });
});

describe("the state, asked again and again", () => {
  it("counts the commits once for a branch and what is known of the remote, and anew when one of them changed", async () => {
    const { dir } = await overSsh();
    pushed(await pushSeen(pushAsk(dir)));
    commitOf(dir, { "architecture/a.txt": "a\n" }, "two");
    const [bin, log] = [tmpDir(), path.join(tmpDir(), "calls")];
    const real = execFileSync("which", ["git"], { encoding: "utf-8" }).trim();
    put(bin, "git", `#!/bin/sh\necho "$@" >> "${log}"\nexec "${real}" "$@"\n`, 0o755);
    vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH ?? ""}`);
    const counts = (): number => fs.readFileSync(log, "utf-8").split("rev-list --count").length - 1;
    const known = () => pushState(pushAsk(dir), both).known;
    expect([known(), known(), known()]).toEqual(Array(3).fill({ commits: 1, other: 0 }));
    expect(counts()).toBe(1);
    commitOf(dir, { "src/a.ts": "a\n" }, "three");
    expect([known(), known()]).toEqual(Array(2).fill({ commits: 2, other: 1 }));
    expect(counts()).toBe(2);
    // The same commits, and another project of the hub that has its model there.
    const around = () => ({ roots: [path.join(dir, "src")], projects: [], mayNot: null });
    put(dir, "src/architecture/w.json", "{}");
    pushState(pushAsk(dir, { around }), both);
    expect(counts()).toBe(3);
    git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    expect(known()).toEqual({ commits: 0, other: 0 });
  });
});

describe("what a remote's no means", () => {
  const look = async (address: string): Promise<{ code: string; reason: string }> => {
    const dir = shopRepo();
    await acceptHere(dir, address);
    return notPushed(await lookAtRemote(pushAsk(dir)));
  };

  it("over https: no sign-in, a wrong one, nothing there, an error, a certificate, nobody there", async () => {
    const server = await gitServer({ password: "x" });
    bareRepo(server.root);
    const address = `${server.url}/shop.git`;
    expect(await look(address)).toMatchObject({ code: "refused", reason: "The remote asks for a sign-in, and git has none for it on the computer that runs dp." });
    vi.stubEnv("GIT_CONFIG_GLOBAL", put(server.root, "global", '[credential]\n\thelper = "!f() { echo username=ann; echo password=wrong; }; f"\n'));
    expect(await look(address)).toMatchObject({ code: "refused", reason: "The remote refused the sign-in that git has on the computer that runs dp." });
    server.options.asks = "never";
    expect(await look(`${server.url}/none.git`)).toMatchObject({ code: "refused", reason: expect.stringContaining("nothing at this address") });
    server.options.before = (_, res) => !!res.writeHead(503).end();
    expect(await look(address)).toMatchObject({ code: "unreachable", reason: expect.stringContaining("an error of its own") });
    vi.stubEnv("GIT_SSL_CAINFO", "");
    expect(await look(address)).toMatchObject({ code: "unreachable", reason: expect.stringContaining("certificate") });
    await server.close();
    expect(await look(address)).toMatchObject({ code: "unreachable", reason: "The remote could not be reached." });
  });

  it("over ssh: the keys, a host that ssh does not know, nobody there", async () => {
    const says = async (text: string) => {
      standInSsh(`echo "${text}" >&2; exit 255`);
      return look("git@example.org:shop.git");
    };
    expect(await says("git@example.org: Permission denied (publickey).")).toMatchObject({ code: "refused", reason: "The remote refused the ssh keys of the computer that runs dp." });
    expect(await says("Host key verification failed.")).toMatchObject({ code: "unreachable", reason: expect.stringContaining("Connect to it once with ssh there") });
    expect(await says("ssh: connect to host example.org port 22: Connection refused")).toMatchObject({ code: "unreachable" });
    expect(await says("You may not.")).toMatchObject({ code: "refused", reason: "The remote did not let git in, or has nothing at this address." });
  });

  it("a branch whose name holds what JavaScript takes for the end of a line is a branch like others", async () => {
    const { dir, bare } = await overSsh();
    pushed(await pushSeen(pushAsk(dir)));
    git(bare, "update-ref", "refs/heads/a\u2028b", "refs/heads/main");
    commitOf(dir, { "architecture/a.txt": "a\n" }, "two");
    expect(seen(await lookAtRemote(pushAsk(dir))).commits).toBe(1);
  });

  it("the person's own ssh command keeps its options, after dp's two; another program is left as it is", async () => {
    const ssh = standInSsh();
    const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
    await acceptHere(dir, "ssh://git@example.org:2222/shop.git");
    expect(bare).toContain(ssh.root);
    vi.stubEnv("GIT_CONFIG_GLOBAL", put(ssh.root, "global", "[core]\n\tsshCommand = ssh -i ~/.ssh/work\n"));
    await lookAtRemote(pushAsk(dir));
    expect(ssh.calls().at(-1)).toMatch(/^-o BatchMode=yes -o ForwardAgent=no -i .*\.ssh\/work .*-p 2222 git@example\.org/);
    vi.stubEnv("GIT_SSH_COMMAND", "true");
    const calls = ssh.calls().length;
    await lookAtRemote(pushAsk(dir));
    expect(ssh.calls().length).toBe(calls);
  });
});
