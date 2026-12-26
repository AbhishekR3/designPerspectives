/** Asking a git remote and pushing to it (Wave 17c): real pushes over https and ssh, which commits count as other work, a remote that is ahead, and what dp says when it cannot tell. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { lookAtRemote, pushCommits, pushState } from "../../src/core/gitPush.js";
import { gitJob } from "../../src/core/gitWriteRun.js";
import { accept, git, head, hook, initRepo, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { acceptHere, bareRepo, gitServer, notPushed, pushAsk, pushed, pushSeen, seen, standInSsh } from "./gitServerFixture.js";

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
