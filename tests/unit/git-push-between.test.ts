/** A push beside other work (Wave 17c): two at once, one while a commit runs or a project is removed, what changes between the look and the push or while git connects, and a remote that never answers. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keyDir } from "../../src/core/credentials.js";
import { lookAtRemote } from "../../src/core/gitPush.js";
import { acceptedRemote } from "../../src/core/gitRemote.js";
import { createHubApp, initHub } from "../../src/server/hub.js";
import type { PushLook } from "../../src/shared/types.js";
import { accept, git, head, hook, ownGitWorld, shopRepo } from "./commitFixture.js";
import { acceptHere, bareRepo, gitServer, notPushed, pushAsk, savedFor, seen, standInSsh, TOKEN } from "./gitServerFixture.js";
import { Client, client, ok, tmpDir, type Res } from "./helpers.js";

ownGitWorld();

/** How long a remote has to answer, shortened: nobody waits 30 seconds. Null: as it is. */
const limit = vi.hoisted(() => ({ ms: null as number | null }));
vi.mock("../../src/core/gitWriteRun.js", async (original) => {
  const real = await original<typeof import("../../src/core/gitWriteRun.js")>();
  return { ...real, runGitWrite: (call: Parameters<typeof real.runGitWrite>[0]) => real.runGitWrite(limit.ms !== null && call.args[0] === "ls-remote" ? { ...call, timeoutMs: limit.ms } : call) };
});
afterEach(() => void (limit.ms = null));

const ADDRESS = "git@example.org:shop.git";
const local = (dir: string): Client => client(dir, { localAdmin: true }).from("127.0.0.1");
const mainAt = (bare: string): string => git(bare, "for-each-ref", "--format=%(objectname)", "refs/heads/main").trim();
const ofLook = async (c: Client): Promise<string> => {
  const look: PushLook = await ok(c.post("/api/push/look"));
  return seen(look).of;
};
const said = (r: Res): [number, unknown] => [r.status, r.json().code ?? (r.json().ok === true ? "done" : r.json())];
/** A hook that runs until `go` is called. */
function waiting(dir: string, name: string): { started: () => Promise<void>; go: () => void } {
  const [here, end] = [path.join(tmpDir(), "started"), path.join(tmpDir(), "end")];
  hook(dir, name, `touch "${here}"\ni=0\nwhile [ ! -f "${end}" ] && [ $i -lt 300 ]; do sleep 0.05; i=$((i+1)); done`);
  return { started: () => vi.waitUntil(() => fs.existsSync(here), { timeout: 10_000, interval: 20 }).then(() => undefined), go: () => fs.writeFileSync(end, "") };
}

/** A project whose accepted remote is an empty repository behind the stand-in for ssh. */
async function shopAndServer(): Promise<{ dir: string; bare: string; root: string; calls: () => string[] }> {
  const ssh = standInSsh();
  const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
  await acceptHere(dir, ADDRESS);
  return { dir, bare, root: ssh.root, calls: ssh.calls };
}

describe("two things at once", () => {
  it("of two pushes that were asked for together one is made, and the other is told that git is at work", async () => {
    const { dir, bare } = await shopAndServer();
    const c = local(dir);
    const of = await ofLook(c);
    const both = await Promise.all([c.post("/api/push", { of }), c.post("/api/push", { of })]);
    expect(both.map(said).sort()).toEqual([
      [200, "done"],
      [409, "busy"],
    ]);
    expect(mainAt(bare)).toBe(head(dir));
    expect(await ok(c.post("/api/push", { of }))).toMatchObject({ ok: false, code: "up-to-date" });
  });

  it("while a commit runs nothing is pushed, and while a push runs nothing is committed", async () => {
    const { dir, bare } = await shopAndServer();
    const c = local(dir);
    const first = head(dir);
    const change = async (name: string) => {
      await ok(c.post("/api/elements", { kind: "softwareSystem", name }));
      return { of: (await ok(c.get("/api/commit"))).of, title: name, why: "" };
    };
    const [committing, pushing] = [waiting(dir, "pre-commit"), waiting(dir, "pre-push")];
    accept(dir);
    const of = await ofLook(c);
    const commit = c.post("/api/commit", await change("Till"));
    await committing.started();
    expect((await ok(c.get("/api/push"))).refused).toMatchObject({ code: "busy" });
    expect(said(await c.post("/api/push", { of }))).toEqual([409, "busy"]);
    committing.go();
    expect(said(await commit)).toEqual([200, "done"]);
    // What was shown is not what is there now.
    expect(said(await c.post("/api/push", { of }))).toEqual([409, "changed"]);
    expect(mainAt(bare)).toBe("");

    const [second, order] = [head(dir), await change("Bank")];
    expect(second).not.toBe(first);
    const push = c.post("/api/push", { of: await ofLook(c) });
    await pushing.started();
    expect(said(await c.post("/api/commit", order))).toEqual([409, "busy"]);
    expect(head(dir)).toBe(second);
    pushing.go();
    expect(said(await push)).toEqual([200, "done"]);
    expect(mainAt(bare)).toBe(second);
  });

  it("a project is not removed from its hub while it is pushed", async () => {
    const ssh = standInSsh();
    const bare = bareRepo(ssh.root);
    const hub = path.join(tmpDir(), "hub");
    initHub(hub, { name: "Hub" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const c = new Client("", {}, createHubApp(hub, { localAdmin: true }).app).from("127.0.0.1");
    await ok(c.post("/api/hub/projects", { id: "till", name: "Till", ownHistory: true }));
    const till = path.join(hub, "till");
    git(till, "add", "-A");
    git(till, "commit", "-q", "-m", "first");
    await acceptHere(till, ADDRESS);
    const pushing = waiting(till, "pre-push");
    accept(till);
    const mine = c.header("X-DP-Project", "till");
    const push = mine.post("/api/push", { of: await ofLook(mine) });
    await pushing.started();
    const { paths, history } = await ok(c.get("/api/hub/projects/till/removal"));
    for (const body of [{}, { deleteFiles: true, paths, historyState: history.state }]) {
      const no = await c.req("DELETE", "/api/hub/projects/till", body);
      expect([no.status, no.json().detail]).toEqual([409, expect.stringContaining("dp is running git in this repository at the moment. The project was not removed.")]);
    }
    pushing.go();
    expect(said(await push)).toEqual([200, "done"]);
    expect(mainAt(bare)).toBe(head(till));
    expect(await ok(mine.get("/api/push"))).toMatchObject({ remote: { accepted: true }, known: { commits: 0 } });
  });
});

describe("between the look and the push", () => {
  it.each<[string, (o: { dir: string }) => unknown, string]>([
    ["somebody accepts another address", ({ dir }) => acceptHere(dir, "git@example.org:other.git"), "changed"],
    ["the address is changed by hand", ({ dir }) => git(dir, "remote", "set-url", "origin", "git@example.org:other.git"), "not-accepted"],
    ["the address is accepted no longer", () => fs.rmSync(path.join(keyDir(), "git-remotes-accepted.json")), "not-accepted"],
    ["the project is on another branch with the same commit", ({ dir }) => git(dir, "switch", "-q", "-c", "side"), "changed"],
    ["the repository has a hook that nobody saw", ({ dir }) => hook(dir, "pre-push", "touch ran"), "programs"],
  ])("%s: nothing goes anywhere", async (_, change, code) => {
    const { dir, bare, root } = await shopAndServer();
    const other = bareRepo(root, "other.git");
    const c = local(dir);
    const of = await ofLook(c);
    await change({ dir });
    expect(said(await c.post("/api/push", { of }))).toEqual([409, code]);
    for (const repo of [bare, other]) expect(git(repo, "for-each-ref")).toBe("");
    expect(fs.existsSync(path.join(dir, "ran"))).toBe(false);
  });
});

describe("while git connects", () => {
  const common = (dir: string): string => fs.realpathSync(path.join(dir, ".git"));

  it.each<[string, (o: { dir: string; address: string }) => unknown, string]>([
    ["the address is changed", ({ dir }) => git(dir, "remote", "set-url", "origin", "https://127.0.0.1:9/shop.git"), "not-accepted"],
    ["the address is accepted for no token any more", ({ dir, address }) => acceptOnly(dir, address), "changed"],
    ["the repository says how git connects", ({ dir }) => git(dir, "config", "http.proxy", "http://127.0.0.1:9"), "programs"],
    ["the repository gets a new commit", ({ dir }) => git(dir, "commit", "-q", "--allow-empty", "-m", "late"), "changed"],
    ["the project goes to another branch", ({ dir }) => git(dir, "switch", "-q", "-c", "side"), "changed"],
  ])("%s before dp hands out the saved token: the token stays here", async (_, change, code) => {
    let changed = false;
    const server = await gitServer({
      user: "git",
      password: TOKEN,
      before: () => {
        if (!changed) change({ dir, address });
        changed = true;
        return false;
      },
    });
    const dir = shopRepo();
    const bare = bareRepo(server.root);
    const address = `${server.url}/shop.git`;
    await acceptHere(dir, address, "gh");
    expect(notPushed(await lookAtRemote(pushAsk(dir, { tokens: savedFor(server.host) }))).code).toBe(code);
    expect(changed).toBe(true);
    expect(server.requests.map((r) => r.signIn).filter(Boolean)).toEqual([]);
    expect(mainAt(bare)).toBe("");
  });

  /** The record as it is after somebody accepted the address without a token. (Accepting waits for git's one job, so a test writes it.) */
  function acceptOnly(dir: string, address: string): void {
    const file = path.join(keyDir(), "git-remotes-accepted.json");
    fs.writeFileSync(file, JSON.stringify({ version: 1, accepted: { [common(dir)]: { address, credential: null, at: "2026-12-26T00:00:00.000Z" } } }), { mode: 0o600 });
    expect(acceptedRemote(common(dir))).toMatchObject({ address, credential: null });
  }

  it("a remote that takes the connection and says nothing: dp stops waiting, and the repository is free again", async () => {
    const server = await gitServer({ asks: "never", before: () => true });
    const dir = shopRepo();
    bareRepo(server.root);
    await acceptHere(dir, `${server.url}/shop.git`);
    const c = local(dir);
    limit.ms = 700;
    expect(await ok(c.post("/api/push/look"))).toEqual({ ok: false, code: "timeout", reason: "The remote took longer than 30 seconds, so dp stopped git." });
    limit.ms = null;
    server.options.before = undefined;
    expect((await ok(c.get("/api/push"))).refused).toBeNull();
    expect(await ok(c.post("/api/push/look"))).toMatchObject({ ok: true, commits: 1 });
  });
});
