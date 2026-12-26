/** Pushing from repositories that are not plain ones (Wave 17c): a linked work tree, a shallow, a single-branch and a partial clone, odd branch names, a tag with the branch's name, another history at the remote, submodules, and links in .git where git notes what it pushed. */

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { lookAtRemote, pushState } from "../../src/core/gitPush.js";
import { gitJob } from "../../src/core/gitWriteRun.js";
import type { PushState } from "../../src/shared/types.js";
import { accept, git, head, hook, initRepo, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { acceptHere, bareRepo, gitServer, notPushed, pushAsk, pushed, pushSeen, savedFor, seen, standInSsh, TOKEN } from "./gitServerFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

const ADDRESS = "git@example.org:shop.git";
const state = (dir: string): PushState => pushState(pushAsk(dir), { push: true, accept: true });
const commitOf = (dir: string, rel: string, subject: string): string => {
  put(dir, rel, `${subject}\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", subject);
  return head(dir);
};
/** Every branch and tag of a repository, with its commit. */
const refsOf = (repo: string): Record<string, string> =>
  Object.fromEntries(
    git(repo, "for-each-ref", "--format=%(refname) %(objectname)")
      .split("\n")
      .filter(Boolean)
      .map((l) => l.split(" ") as [string, string]), // two words, as the format says
  );
/** A project whose accepted remote is an empty repository behind the stand-in for ssh. */
async function shopAndServer(): Promise<{ dir: string; bare: string; calls: () => string[] }> {
  const ssh = standInSsh();
  const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
  await acceptHere(dir, ADDRESS);
  return { dir, bare, calls: ssh.calls };
}

describe("a linked work tree", () => {
  it("pushes the branch it is on, to the address accepted in the repository's other tree, and never while git works in that one", async () => {
    const { dir, bare } = await shopAndServer();
    const tree = path.join(tmpDir(), "tree");
    git(dir, "worktree", "add", "-q", "-b", "side", tree);
    const mine = commitOf(tree, "architecture/side.txt", "on the side");
    expect(state(tree)).toMatchObject({ branch: "side", repository: { name: "tree", own: true }, remote: { address: ADDRESS, accepted: true }, refused: null });
    await gitJob(fs.realpathSync(path.join(dir, ".git")), async () => {
      expect(notPushed(await lookAtRemote(pushAsk(tree))).code).toBe("busy");
    });
    expect(pushed(await pushSeen(pushAsk(tree)))).toMatchObject({ branch: "side", sha: mine, commits: 2, first: true });
    expect(refsOf(bare)).toEqual({ "refs/heads/side": mine });
    // What the remote has is known in both trees; when a branch was pushed is known of that branch.
    expect(state(tree)).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
    expect(state(dir)).toMatchObject({ branch: "main", known: { commits: 0, other: 0 }, lastPush: null });
  });

  it("the repository's hook, which nobody accepted, does not start for it", async () => {
    const { dir, bare } = await shopAndServer();
    const tree = path.join(tmpDir(), "tree");
    git(dir, "worktree", "add", "-q", "-b", "side", tree);
    hook(dir, "pre-push", `touch "${tree}/ran"`);
    expect(notPushed(await pushSeen(pushAsk(tree))).code).toBe("programs");
    expect(refsOf(bare)).toEqual({});
    expect(fs.existsSync(path.join(tree, "ran"))).toBe(false);
  });
});

describe("a clone that does not hold all of the history", () => {
  /** A remote with three commits on main, and a clone of it whose address was accepted. */
  async function cloneOf(...options: string[]): Promise<{ dir: string; bare: string; root: string }> {
    const ssh = standInSsh();
    const [first, bare] = [shopRepo(), bareRepo(ssh.root)];
    for (const n of ["two", "three"]) commitOf(first, `architecture/${n}.txt`, n);
    git(first, "push", "-q", bare, "main");
    const dir = path.join(tmpDir(), "clone");
    git(first, "clone", "-q", ...options, pathToFileURL(bare).href, dir);
    // The same remote by the address that dp pushes to: what git knows of it still holds.
    git(dir, "remote", "set-url", "origin", ADDRESS);
    await acceptHere(dir, ADDRESS);
    return { dir, bare, root: ssh.root };
  }

  it("a shallow one: only the new commits count, and they are pushed", async () => {
    const { dir, bare } = await cloneOf("--depth=1");
    expect(git(dir, "rev-list", "--count", "HEAD").trim()).toBe("1");
    expect(state(dir)).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: null, refused: null });
    const mine = commitOf(dir, "architecture/four.txt", "four");
    expect(seen(await lookAtRemote(pushAsk(dir)))).toMatchObject({ commits: 1, other: 0, first: false, list: [{ subject: "four" }] });
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ commits: 1, sha: mine });
    expect(git(bare, "rev-list", "--count", "main").trim()).toBe("4");
  });

  it("a shallow one, to a remote without the rest: the remote's reason is said, and it takes nothing", async () => {
    const { dir, root } = await cloneOf("--depth=1");
    const empty = bareRepo(root, "empty.git");
    await acceptHere(dir, "git@example.org:empty.git");
    commitOf(dir, "architecture/four.txt", "four");
    expect(notPushed(await pushSeen(pushAsk(dir)))).toMatchObject({ code: "refused", reason: "The remote took nothing: shallow update not allowed." });
    expect(refsOf(empty)).toEqual({});
  });

  it("one of a single branch: a new branch that dp pushed counts as pushed, though git was told to hear of main only", async () => {
    const { dir, bare } = await cloneOf("--single-branch");
    expect(git(dir, "config", "remote.origin.fetch").trim()).toBe("+refs/heads/main:refs/remotes/origin/main");
    git(dir, "switch", "-q", "-c", "side");
    const mine = commitOf(dir, "architecture/four.txt", "four");
    expect(state(dir)).toMatchObject({ known: { commits: 1, other: 0 }, lastPush: null });
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ branch: "side", commits: 1, sha: mine });
    expect(refsOf(bare)["refs/heads/side"]).toBe(mine);
    expect(state(dir)).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
    // What the person set for this clone stays as it was.
    expect(git(dir, "config", "--get-all", "remote.origin.fetch").trim()).toBe("+refs/heads/main:refs/remotes/origin/main");
  });

  it("a partial one: neither the state nor the look fetches what is missing, and what is new is pushed", async () => {
    const server = await gitServer({ asks: "never" });
    const [first, bare] = [shopRepo(), bareRepo(server.root)];
    git(bare, "config", "uploadpack.allowFilter", "true");
    for (const n of ["two", "three"]) commitOf(first, `architecture/${n}.txt`, n);
    git(first, "rm", "-q", "architecture/two.txt");
    git(first, "commit", "-q", "-m", "without two");
    git(first, "push", "-q", bare, "main");
    const dir = path.join(tmpDir(), "clone");
    // Beside this process, which is the server.
    await promisify(execFile)("git", ["clone", "-q", "--filter=blob:none", `${server.url}/shop.git`, dir]);
    await acceptHere(dir, `${server.url}/shop.git`);
    const missing = (): number =>
      git(dir, "rev-list", "--objects", "--all", "--missing=print")
        .split("\n")
        .filter((l) => l.startsWith("?")).length;
    expect(missing()).toBeGreaterThan(0);
    accept(dir); // git's settings say that it is a partial one, which dp has no word for
    commitOf(dir, "README.md", "another readme");
    const [asked, before] = [server.requests.length, missing()];
    expect(state(dir)).toMatchObject({ known: { commits: 1, other: 1 } });
    expect(server.requests.length, "the state asks nobody").toBe(asked);
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ commits: 1, sha: head(dir) });
    expect(refsOf(bare)).toEqual({ "refs/heads/main": head(dir) });
    expect(missing()).toBe(before);
  });
});

describe("a repository of another make", () => {
  it.for([
    ["with sha256 names", "--object-format=sha256"],
    ["with its branches in tables", "--ref-format=reftable"],
  ] as const)("%s: the run with a token, the push and what is known afterwards", async ([, form], { skip }) => {
    const server = await gitServer({ user: "git", password: TOKEN });
    const [dir, bare] = [path.join(tmpDir(), "shop"), path.join(server.root, "shop.git")];
    fs.cpSync(path.join(shopRepo(), "architecture"), path.join(dir, "architecture"), { recursive: true });
    try {
      git(dir, "init", "-q", "-b", "main", "--template=", form);
    } catch {
      skip("this git does not have them");
    }
    git(dir, "init", "-q", "--bare", "-b", "main", "--template=", form, bare);
    const mine = commitOf(dir, "README.md", "first");
    await acceptHere(dir, `${server.url}/shop.git`, "gh");
    expect(pushed(await pushSeen(pushAsk(dir, { tokens: savedFor(server.host) })))).toMatchObject({ sha: mine, commits: 1, first: true, token: "gh" });
    expect(refsOf(bare)).toEqual({ "refs/heads/main": mine });
    expect(state(dir)).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
  });
});

describe("the name of a branch", () => {
  it.each([
    ["marks that git or a shell gives a meaning", `+a$(touch\${IFS}ran)\`touch\${IFS}ran\`;"x"'y'#12`],
    ["letters that are not ASCII", "stra\u00dfe/\u6771\u4eac"],
    ["the look of a log entry", "x@1/{2}"],
    ["the name HEAD", "HEAD"],
  ])("with %s: that branch is looked for, pushed and known afterwards", async (_, name) => {
    const { dir, bare } = await shopAndServer();
    git(dir, "update-ref", `refs/heads/${name}`, "HEAD");
    git(dir, "symbolic-ref", "HEAD", `refs/heads/${name}`);
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ branch: name, first: true });
    expect(refsOf(bare)).toEqual({ [`refs/heads/${name}`]: head(dir) });
    expect(state(dir)).toMatchObject({ branch: name, known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
    expect(notPushed(await lookAtRemote(pushAsk(dir))).code).toBe("up-to-date");
    commitOf(dir, "architecture/two.txt", "two");
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ branch: name, first: false, commits: 1 });
    expect(refsOf(bare)).toEqual({ [`refs/heads/${name}`]: head(dir) });
    expect(fs.existsSync(path.join(dir, "ran"))).toBe(false);
  });

  it("that a shell would run is in no command that dp tells people to copy", async () => {
    const { dir } = await shopAndServer();
    git(dir, "symbolic-ref", "HEAD", "refs/heads/main;touch${IFS}ran");
    commitOf(dir, "architecture/two.txt", "two");
    pushed(await pushSeen(pushAsk(dir)));
    git(dir, "commit", "-q", "--amend", "-m", "another two");
    const { code, reason } = notPushed(await lookAtRemote(pushAsk(dir)));
    expect(code).toBe("ahead");
    expect(reason).toContain("Pull first");
    expect(reason).not.toMatch(/touch|[;$]/);
  });

  it("the same as a tag's, here and at the remote: the branch is meant, and no tag moves", async () => {
    const { dir, bare } = await shopAndServer();
    const first = head(dir);
    git(dir, "tag", "main");
    git(dir, "tag", "origin/main");
    git(dir, "push", "-q", bare, "refs/tags/main");
    const second = commitOf(dir, "architecture/two.txt", "two");
    // The remote has a "main", but no branch of that name.
    expect(seen(await lookAtRemote(pushAsk(dir)))).toMatchObject({ first: true, commits: 2, list: [{ sha: second }, { sha: first }] });
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ sha: second });
    expect(refsOf(bare)).toEqual({ "refs/heads/main": second, "refs/tags/main": first });
    expect(state(dir)).toMatchObject({ known: { commits: 0 }, lastPush: { at: expect.any(String) } });
  });
});

describe("which history", () => {
  it("another one at the remote's branch, not here or fetched since, is one that dp does not push over", async () => {
    const { dir, bare } = await shopAndServer();
    const other = initRepo(tmpDir());
    const theirs = commitOf(other, "a.txt", "of another project");
    git(other, "push", "-q", bare, "main");
    expect(notPushed(await pushSeen(pushAsk(dir))).code).toBe("ahead");
    git(dir, "fetch", "-q", bare, "main:refs/remotes/origin/main");
    expect(git(dir, "log", "--format=%s", "refs/remotes/origin/main").trim()).toBe("of another project");
    expect(state(dir).known).toEqual({ commits: 1, other: 1 });
    expect(notPushed(await pushSeen(pushAsk(dir))).code).toBe("ahead");
    expect(refsOf(bare)).toEqual({ "refs/heads/main": theirs });
    // A branch that the remote does not have can go beside it.
    git(dir, "switch", "-q", "-c", "ours");
    expect(pushed(await pushSeen(pushAsk(dir)))).toMatchObject({ branch: "ours", commits: 1, first: true });
    expect(refsOf(bare)).toEqual({ "refs/heads/main": theirs, "refs/heads/ours": head(dir) });
  });

  it("one that never held architecture/: every commit is about something else", async () => {
    const { bare } = await shopAndServer();
    const dir = path.join(tmpDir(), "code");
    fs.cpSync(path.join(shopRepo(), "architecture"), path.join(dir, "architecture"), { recursive: true });
    initRepo(dir);
    put(dir, ".git/info/exclude", "architecture/\n");
    commitOf(dir, "src/a.ts", "one");
    commitOf(dir, "src/b.ts", "two");
    await acceptHere(dir, ADDRESS);
    const look = seen(await lookAtRemote(pushAsk(dir, { around: () => ({ roots: [dir], projects: ["code"], mayNot: null }) })));
    expect([look.commits, look.other, look.list.every((c) => c.other)]).toEqual([2, 2, true]);
    pushed(await pushSeen(pushAsk(dir)));
    expect(refsOf(bare)).toEqual({ "refs/heads/main": head(dir) });
  });
});

describe("a submodule", () => {
  it("is not pushed, and nothing in it starts, whatever the settings ask for", async () => {
    const { dir, bare } = await shopAndServer();
    const from = initRepo(tmpDir());
    commitOf(from, "a.txt", "one");
    const theirs = path.join(tmpDir(), "theirs.git");
    git(from, "clone", "-q", "--bare", from, theirs);
    git(dir, "-c", "protocol.file.allow=always", "submodule", "add", "-q", theirs, "sub");
    const sub = path.join(dir, "sub");
    const before = refsOf(theirs);
    commitOf(sub, "a.txt", "never pushed");
    const mark = path.join(tmpDir(), "ran");
    // Where its hooks are, git says itself: its folder is in the .git of the repository that holds it.
    const hooks = path.resolve(sub, git(sub, "rev-parse", "--git-path", "hooks").trim());
    put(hooks, "pre-push", `#!/bin/sh\ntouch "${mark}"\n`, 0o755);
    for (const how of ["on-demand", "check", "only"]) {
      vi.stubEnv("GIT_CONFIG_GLOBAL", put(tmpDir(), "global", `[push]\n\trecurseSubmodules = ${how}\n[submodule]\n\trecurse = true\n[protocol "file"]\n\tallow = always\n`));
      const now = commitOf(dir, "architecture/more.txt", how);
      expect(pushed(await pushSeen(pushAsk(dir))).sha, how).toBe(now);
      expect(refsOf(bare), how).toEqual({ "refs/heads/main": now });
    }
    expect(refsOf(theirs)).toEqual(before);
    expect(fs.existsSync(mark)).toBe(false);
  });
});

describe("where git notes what it pushed", () => {
  it("a link in the way: nothing is asked or pushed, and what it leads to stays as it is", async () => {
    const { dir, calls } = await shopAndServer();
    pushed(await pushSeen(pushAsk(dir)));
    commitOf(dir, "architecture/two.txt", "two");
    const asked = calls().length;
    const holds = (at: string): string => (fs.statSync(at).isFile() ? fs.readFileSync(at, "utf-8") : JSON.stringify(fs.readdirSync(at, { recursive: true })));
    for (const rel of ["refs/remotes", "refs/remotes/origin", "refs/remotes/origin/main", "logs/refs/remotes/origin", "logs/refs/remotes/origin/main"]) {
      const [at, away] = [path.join(dir, ".git", rel), path.join(tmpDir(), "away")];
      fs.renameSync(at, away);
      fs.symlinkSync(away, at);
      const before = holds(away);
      expect(state(dir).refused, rel).toMatchObject({ code: "outside", reason: expect.stringContaining(`${rel} is a link`) });
      expect(notPushed(await pushSeen(pushAsk(dir))).code, rel).toBe("outside");
      expect(holds(away), rel).toBe(before);
      fs.rmSync(at);
      fs.renameSync(away, at);
    }
    expect(calls().length).toBe(asked);
    expect(pushed(await pushSeen(pushAsk(dir))).sha).toBe(head(dir));
  });
});

describe("what git and ssh are started with", () => {
  it("ssh finds the person's agent and asks nobody; git writes no trace of what it does, whatever dp was started with", async () => {
    const traces = tmpDir();
    const env = path.join(tmpDir(), "env");
    for (const [name, value] of Object.entries({
      SSH_AUTH_SOCK: "/tmp/agent.sock",
      SSH_AGENT_PID: "4711",
      SSH_ASKPASS: "/bin/false",
      GIT_ASKPASS: "/bin/false",
      DP_SECRET_KEY: "a key for a test",
      GIT_TRACE: path.join(traces, "trace"),
      GIT_TRACE_CURL: path.join(traces, "curl"),
      GIT_TRACE_PACKET: path.join(traces, "packet"),
      GIT_TRACE_SETUP: path.join(traces, "setup"),
      GIT_TRACE2: path.join(traces, "two"),
      GIT_TRACE2_EVENT: path.join(traces, "events"),
      GIT_TRACE_REDACT: "0",
      GIT_CURL_VERBOSE: "1",
    }))
      vi.stubEnv(name, value);
    standInSsh(`env > "${env}"; exit 255`);
    const dir = shopRepo();
    for (const f of fs.readdirSync(traces)) fs.rmSync(path.join(traces, f)); // of the test's own git
    await acceptHere(dir, ADDRESS);
    await lookAtRemote(pushAsk(dir));
    const got = Object.fromEntries(
      fs
        .readFileSync(env, "utf-8")
        .split("\n")
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
    expect(got).toMatchObject({ SSH_AUTH_SOCK: "/tmp/agent.sock", SSH_AGENT_PID: "4711", SSH_ASKPASS_REQUIRE: "never", GIT_ASKPASS: "", GIT_TERMINAL_PROMPT: "0" });
    for (const name of ["SSH_ASKPASS", "DP_SECRET_KEY", "GIT_TRACE", "GIT_TRACE_CURL", "GIT_CURL_VERBOSE", "GIT_TRACE2_EVENT"]) expect(got).not.toHaveProperty(name);
    expect(fs.readdirSync(traces)).toEqual([]);
  });

  it("a server that asks for a sign-in starts none of the programs that would ask the person for one", async () => {
    const server = await gitServer({ user: "git", password: "something" });
    const [dir, asked] = [shopRepo(), path.join(tmpDir(), "asked")];
    bareRepo(server.root);
    await acceptHere(dir, `${server.url}/shop.git`);
    const program = put(tmpDir(), "ask", `#!/bin/sh\ntouch "${asked}"\necho something\n`, 0o755);
    vi.stubEnv("GIT_CONFIG_GLOBAL", put(tmpDir(), "global", `[core]\n\taskPass = ${program}\n`));
    for (const name of ["GIT_ASKPASS", "SSH_ASKPASS"]) vi.stubEnv(name, program);
    vi.stubEnv("DISPLAY", ":0");
    expect(notPushed(await lookAtRemote(pushAsk(dir)))).toMatchObject({ code: "refused", reason: expect.stringContaining("git has none for it") });
    expect(fs.existsSync(asked)).toBe(false);
  });
});
