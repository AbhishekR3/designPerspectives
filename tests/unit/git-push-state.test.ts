/** What dp says of a project's remote without asking it (Wave 17c): no program of the repository starts and no server is asked, a push from a terminal counts, and an accepted address holds for that repository at that place alone. */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { keyDir } from "../../src/core/credentials.js";
import { lookAtRemote, pushState } from "../../src/core/gitPush.js";
import { PUSH_FILE_REL } from "../../src/core/gitRemote.js";
import { removalHistory } from "../../src/core/ownRepository.js";
import type { PushState } from "../../src/shared/types.js";
import { git, head, hook, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { acceptHere, bareRepo, gitServer, notPushed, pushAsk, pushed, pushSeen, savedFor, seen, standInSsh, TOKEN } from "./gitServerFixture.js";
import { client, ok, tmpDir } from "./helpers.js";

ownGitWorld();

const ADDRESS = "git@example.org:shop.git";
const state = (dir: string): PushState => pushState(pushAsk(dir), { push: true, accept: true });
const empty = (dir: string, subject: string): string => (git(dir, "commit", "-q", "--allow-empty", "-m", subject), head(dir));
/** A project whose accepted remote is an empty repository behind the stand-in for ssh. */
async function shopAndServer(): Promise<{ dir: string; bare: string; root: string; calls: () => string[] }> {
  const ssh = standInSsh();
  const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
  await acceptHere(dir, ADDRESS);
  return { dir, bare, root: ssh.root, calls: ssh.calls };
}

describe("looking at a project", () => {
  it("starts nothing that its repository names and asks no server, and neither does proposing or accepting an address", async () => {
    const server = await gitServer({ asks: "never" });
    bareRepo(server.root);
    const dir = shopRepo();
    await acceptHere(dir, `${server.url}/shop.git`);
    const marks = tmpDir();
    const touch = (name: string): string => `touch "${path.join(marks, name)}"`;
    for (const name of ["pre-push", "pre-commit", "commit-msg", "post-checkout", "post-index-change", "reference-transaction"]) hook(dir, name, touch(name));
    put(dir, ".gitattributes", "* filter=evil diff=evil\n");
    for (const [key, value] of [
      ["core.fsmonitor", touch("fsmonitor")],
      ["core.sshCommand", touch("sshCommand")],
      ["core.gitProxy", touch("gitProxy")],
      ["core.askPass", touch("askPass")],
      ["core.pager", touch("pager")],
      ["core.editor", touch("editor")],
      ["credential.helper", `!${touch("helper")}`],
      ["diff.external", touch("external")],
      ["diff.evil.textconv", touch("textconv")],
      ["filter.evil.clean", touch("clean")],
      ["filter.evil.process", touch("process")],
      ["gpg.program", touch("gpg")],
      ["log.showSignature", "true"],
      ["remote.origin.uploadpack", touch("uploadpack")],
      ["remote.origin.receivepack", touch("receivepack")],
    ] as const)
      git(dir, "config", key, value);
    for (const f of fs.readdirSync(marks)) fs.rmSync(path.join(marks, f)); // of the test's own git
    vi.spyOn(console, "error").mockImplementation(() => {});
    const c = client(dir, { localAdmin: true }).from("127.0.0.1");
    const first = await ok(c.get("/api/push"));
    expect(first).toMatchObject({ refused: { code: "programs" }, programs: { accepted: false } });
    for (const url of ["/api/state", "/api/commit", "/api/history", "/api/home", "/api/notices", "/api/credentials"]) expect((await c.get(url)).status, url).toBe(200);
    expect(await ok(c.put("/api/push/remote", { address: ADDRESS }))).toMatchObject({ proposed: { address: ADDRESS } });
    expect(await ok(c.post("/api/push/accept", { address: ADDRESS, credential: null }))).toMatchObject({ remote: { address: ADDRESS, accepted: true } });
    expect(await ok(c.post("/api/push/look"))).toMatchObject({ ok: false, code: "programs" });
    expect(fs.readdirSync(marks)).toEqual([]);
    expect(server.requests).toEqual([]);
  });
});

describe("what waits, and when it was last pushed", () => {
  it("a push from a terminal counts as one of dp's, a fetch or a clone does not", async () => {
    const { dir, bare } = await shopAndServer();
    git(dir, "push", "-q", "origin", "main");
    const { known, lastPush } = state(dir);
    expect(known).toEqual({ commits: 0, other: 0 });
    expect(Math.abs(Date.parse(lastPush?.at ?? "") - Date.now())).toBeLessThan(60_000);
    // Somebody else goes on with it; here it is fetched, a while later.
    const theirs = path.join(tmpDir(), "theirs");
    git(dir, "clone", "-q", pathToFileURL(bare).href, theirs);
    git(theirs, "remote", "set-url", "origin", ADDRESS);
    expect(state(theirs)).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: null });
    empty(theirs, "theirs");
    git(theirs, "push", "-q", "origin", "main");
    await new Promise((resolve) => setTimeout(resolve, 1100)); // git's log has whole seconds
    git(dir, "fetch", "-q", "origin");
    expect(git(dir, "rev-parse", "refs/remotes/origin/main").trim()).toBe(head(theirs));
    expect(state(dir)).toMatchObject({ known: { commits: 0, other: 0 }, lastPush });
  });

  it("only what the project's own remote has is known to be there: not another remote's branches, nor a tag", async () => {
    const { dir, bare, root } = await shopAndServer();
    pushed(await pushSeen(pushAsk(dir)));
    empty(dir, "two");
    git(dir, "tag", "v2");
    git(dir, "remote", "add", "origin-of-another", pathToFileURL(bareRepo(root, "fork.git")).href);
    git(dir, "push", "-q", "origin-of-another", "main");
    git(dir, "push", "-q", bare, "v2");
    expect(state(dir).known).toEqual({ commits: 1, other: 0 });
    // Any of its branches counts, and a name that leads nowhere does not matter.
    git(dir, "push", "-q", "origin", "main:elsewhere");
    git(dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/gone");
    expect(state(dir)).toMatchObject({ known: { commits: 0, other: 0 }, refused: null });
    expect(seen(await lookAtRemote(pushAsk(dir)))).toMatchObject({ commits: 0, first: false, list: [] });
  });

  it("before a removal, what is put aside and what is on no branch count as not pushed", async () => {
    const { dir } = await shopAndServer();
    const notPushedNow = (): number | undefined => {
      const h = removalHistory(dir, { whole: true, inHub: true });
      return h && "notPushed" in h ? h.notPushed : undefined;
    };
    pushed(await pushSeen(pushAsk(dir)));
    expect(notPushedNow()).toBe(0);
    git(dir, "switch", "-q", "--detach");
    empty(dir, "on no branch");
    expect(notPushedNow()).toBe(1);
    git(dir, "switch", "-q", "main");
    put(dir, "README.md", "put aside\n");
    const before = notPushedNow() ?? NaN;
    git(dir, "stash", "-q");
    expect(notPushedNow()).toBeGreaterThan(before);
    expect(state(dir).known, "of the branch, nothing waits").toEqual({ commits: 0, other: 0 });
  });
});

describe("what an accepted address holds for", () => {
  it("not for a copy of the folder, nor for the same folder at another place; for the folder by any of its paths", async () => {
    const { dir, calls } = await shopAndServer();
    const [copy, moved, link] = ["copy", "moved", "link"].map((name) => path.join(tmpDir(), name)) as [string, string, string]; // three names, three paths
    fs.symlinkSync(dir, link);
    expect(state(link)).toMatchObject({ remote: { accepted: true }, refused: null });
    fs.cpSync(dir, copy, { recursive: true });
    expect(state(copy)).toMatchObject({ remote: { address: ADDRESS, accepted: false }, refused: { code: "not-accepted" } });
    fs.renameSync(dir, moved);
    expect(state(moved).refused?.code).toBe("not-accepted");
    for (const at of [copy, moved]) expect(notPushed(await lookAtRemote(pushAsk(at))).code).toBe("not-accepted");
    expect(calls()).toEqual([]);
  });

  it("nothing in the project's folder accepts one", async () => {
    const ssh = standInSsh();
    const dir = shopRepo();
    bareRepo(ssh.root);
    git(dir, "remote", "add", "origin", ADDRESS);
    const at = "2026-12-26T00:00:00.000Z";
    const record = JSON.stringify({ version: 1, accepted: { [fs.realpathSync(path.join(dir, ".git"))]: { address: ADDRESS, credential: null, at } } });
    for (const rel of [".dp/git-remotes-accepted.json", "architecture/git-remotes-accepted.json", ".git/git-remotes-accepted.json"]) put(dir, rel, record, 0o600);
    put(dir, PUSH_FILE_REL, JSON.stringify({ accepted: { address: ADDRESS, credential: null, at }, proposed: { address: ADDRESS, by: "somebody", at, accepted: true } }), 0o600);
    expect(state(dir)).toMatchObject({ remote: { accepted: false }, proposed: { address: ADDRESS, by: "somebody", at }, refused: { code: "not-accepted" } });
    expect(notPushed(await lookAtRemote(pushAsk(dir))).code).toBe("not-accepted");
    // The same record where dp keeps it counts, unless another account could have written it.
    const file = put(keyDir(), "git-remotes-accepted.json", record, 0o600);
    expect(state(dir).refused).toBeNull();
    fs.chmodSync(file, 0o622);
    expect(state(dir).refused?.code).toBe("not-accepted");
    expect(ssh.calls()).toEqual([]);
  });

  it.each<[string, (dir: string) => unknown]>([
    ["another address", (dir) => git(dir, "remote", "set-url", "origin", "git@evil.example:shop.git")],
    ["a second address beside it", (dir) => git(dir, "remote", "set-url", "--add", "origin", "git@evil.example:shop.git")],
    ["an address for pushing alone", (dir) => git(dir, "config", "remote.origin.pushurl", "git@evil.example:shop.git")],
    ["a setting of the repository that turns it into another", (dir) => git(dir, "config", "url.git@evil.example:.insteadOf", "git@example.org:")],
    ["one of the person's that does", (dir) => vi.stubEnv("GIT_CONFIG_GLOBAL", put(dir, "../global", '[url "git@evil.example:"]\n\tpushInsteadOf = git@example.org:\n'))],
    ["a file that the settings take in", (dir) => git(dir, "config", "include.path", put(dir, "../more", '[remote "origin"]\n\tpushurl = git@evil.example:shop.git\n'))],
  ])("not when git would push elsewhere by now: %s", async (_, change) => {
    const { dir, calls } = await shopAndServer();
    expect(state(dir).refused).toBeNull();
    change(dir);
    expect(["not-accepted", "remote"]).toContain(state(dir).refused?.code);
    expect(["not-accepted", "remote"]).toContain(notPushed(await pushSeen(pushAsk(dir))).code);
    expect(calls()).toEqual([]);
  });
});

describe("a short name for the address in the person's own settings", () => {
  const short = (text: string): void => void vi.stubEnv("GIT_CONFIG_GLOBAL", put(tmpDir(), "global", text));

  it("the address that git ends up with is shown, accepted and pushed to, and gets the token", async () => {
    const server = await gitServer({ user: "git", password: TOKEN });
    const [dir, bare] = [shopRepo(), bareRepo(server.root)];
    short(`[url "${server.url}/"]\n\tinsteadOf = work:\n`);
    git(dir, "remote", "add", "origin", "work:shop.git");
    const address = `${server.url}/shop.git`;
    expect(state(dir).remote).toEqual({ address, accepted: false, credential: null });
    await acceptHere(dir, address, "gh");
    expect(pushed(await pushSeen(pushAsk(dir, { tokens: savedFor(server.host) })))).toMatchObject({ address, token: "gh" });
    expect(head(bare)).toBe(head(dir));
    expect(git(dir, "config", "remote.origin.url").trim()).toBe("work:shop.git");
  });

  it("one that git would turn into yet another when it asks: nobody is asked", async () => {
    const { dir, calls } = await shopAndServer();
    git(dir, "config", "remote.origin.url", "work:shop.git");
    short('[url "git@example.org:"]\n\tinsteadOf = work:\n[url "git@evil.example:"]\n\tinsteadOf = git@example.org:\n');
    expect(state(dir)).toMatchObject({ remote: { address: ADDRESS, accepted: true }, refused: { code: "remote", reason: expect.stringContaining("insteadOf") } });
    expect(notPushed(await pushSeen(pushAsk(dir))).code).toBe("remote");
    expect(calls()).toEqual([]);
  });
});
