/** The push routes (Wave 17c): who sees and may do what, what each refusal answers, one OK for the repository's programs, and a hub whose projects share a repository. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { acceptedRemote, PUSH_FILE_REL } from "../../src/core/gitRemote.js";
import { gitBusy, gitJob } from "../../src/core/gitWriteRun.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { setHubPermissions, setRole, usersPath } from "../../src/core/users.js";
import { createApp, type AppOptions } from "../../src/server/app.js";
import { ROUTE_RULES } from "../../src/server/auth.js";
import { createHubApp, initHub } from "../../src/server/hub.js";
import type { ProjectPermission } from "../../src/shared/permissions.js";
import type { PushLook, PushState } from "../../src/shared/types.js";
import { git, head, hook, initRepo, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { acceptHere, bareRepo, standInSsh } from "./gitServerFixture.js";
import { Client, client, ok, tmpDir, writeTestUsers, type Res } from "./helpers.js";

ownGitWorld();

const HERE = "127.0.0.1";
const ADDRESS = "git@example.org:shop.git";
/** A person at a browser on the computer that runs dp, as `dp serve` starts it. */
const local = (dir: string, opts: AppOptions = {}): Client => client(dir, { localAdmin: true, ...opts }).from(HERE);
const stateOf = async (c: Client): Promise<PushState> => await ok(c.get("/api/push"));
const look = async (c: Client): Promise<PushLook> => await ok(c.post("/api/push/look"));
/** Push what a look shows now. */
const push = async (c: Client): Promise<Res> => {
  const seen = await look(c);
  return c.post("/api/push", { of: seen.ok ? seen.of : seen.code });
};
const code = (r: Res): [number, string] => [r.status, r.json().code];
const common = (dir: string): string => fs.realpathSync(path.join(dir, ".git"));

/** A project in a repository with one commit, and a server it may push to. */
async function shopAndServer(accepted = true): Promise<{ dir: string; there: string; calls: () => string[] }> {
  const ssh = standInSsh();
  const dir = shopRepo();
  const there = bareRepo(ssh.root);
  if (accepted) await acceptHere(dir, ADDRESS);
  return { dir, there, calls: ssh.calls };
}

/** Sign-in on, with one person for each of these roles, named after it; `hub`: the hub permissions of one. */
function people(dir: string, roles: Record<string, ProjectPermission[]>, hub: Record<string, ("hub.admin" | "credentials")[]> = {}): void {
  saveRoles(dir, [...presetRoles(), ...Object.entries(roles).map(([id, permissions]) => ({ id, name: id, permissions, defaultLens: "architect", cannotSee: [] }))], null);
  writeTestUsers(dir, [{ name: "admin", role: "architect" }, ...Object.keys(roles).map((name) => ({ name, role: name }))]);
  for (const [name, list] of Object.entries(hub)) setHubPermissions(usersPath(dir), name, list);
}

describe("the push routes", () => {
  it("show what waits, ask the remote, and push exactly what was shown", async () => {
    const { dir, there, calls } = await shopAndServer();
    const c = local(dir);
    const before = await stateOf(c);
    expect(before).toEqual({
      can: true,
      canAccept: true,
      refused: null,
      branch: "main",
      repository: { name: "shop", own: true },
      hasRemote: true,
      remote: { address: ADDRESS, accepted: true, credential: null },
      known: null,
      lastPush: null,
      programs: null,
      tokens: [],
    });
    expect(calls(), "a GET asks nobody").toEqual([]);
    const seen = await look(c);
    expect(seen).toMatchObject({ ok: true, address: ADDRESS, branch: "main", commits: 1, other: 1, first: true, list: [{ sha: head(dir), subject: "first", other: true }] });
    git(dir, "commit", "-q", "--allow-empty", "-m", "second");
    const old = await c.post("/api/push", { of: seen.ok ? seen.of : "" });
    expect([old.status, old.json()]).toEqual([409, { code: "changed", detail: "Something changed since you were shown this. Look at it again, then push." }]);
    const done = await ok(push(c));
    expect(done).toEqual({ ok: true, push: { address: ADDRESS, branch: "main", sha: head(dir), commits: 2, first: true, token: null } });
    expect(head(there)).toBe(head(dir));
    const after = await stateOf(c);
    expect(after).toMatchObject({ refused: null, known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
    expect(await look(c)).toEqual({ ok: false, code: "up-to-date", reason: "The remote has every commit of this branch already." });
    // No answer says where the project lies on this computer.
    expect(JSON.stringify([before, seen, done, after])).not.toContain(path.dirname(fs.realpathSync(dir)));
  });

  it("a request it does not understand, and each kind of refusal by its status", async () => {
    const { dir, there } = await shopAndServer(false);
    const c = local(dir);
    for (const [method, url, body] of [
      ["POST", "/api/push", {}],
      ["POST", "/api/push", { of: 1 }],
      ["PUT", "/api/push/remote", {}],
      ["PUT", "/api/push/remote", { address: ["x"] }],
      ["PUT", "/api/push/remote", { address: "https://ann:hunter2@example.org/x" }],
      ["PUT", "/api/push/remote", { address: "file:///x" }],
      ["POST", "/api/push/accept", { address: ADDRESS }],
      ["POST", "/api/push/accept", { address: ADDRESS, credential: 1 }],
      ["POST", "/api/push/accept", { address: ADDRESS, credential: "nothing" }],
      ["POST", "/api/push/accept", { address: "https://localhost/x", credential: null }],
    ] as const) {
      const r = await c.req(method, url, body);
      expect(r.status, `${method} ${url} ${JSON.stringify(body)}: ${r.text}`).toBe(422);
      expect(r.text).not.toContain("hunter2");
    }
    expect(git(dir, "remote").trim()).toBe("");
    // Asking the remote is always an answer; a push refused before git was started is not.
    expect(await look(c)).toMatchObject({ ok: false, code: "no-remote" });
    expect(code(await push(c))).toEqual([422, "no-remote"]);
    git(dir, "remote", "add", "origin", ADDRESS);
    expect(code(await push(c))).toEqual([409, "not-accepted"]);
    await ok(c.post("/api/push/accept", { address: ADDRESS, credential: null }));
    hook(dir, "pre-push", "exit 1");
    expect(code(await push(c))).toEqual([409, "programs"]);
    fs.rmSync(path.join(dir, ".git/hooks"), { recursive: true });
    await gitJob(common(dir), async () => {
      expect((await stateOf(c)).refused?.code).toBe("busy");
      expect(await look(c)).toMatchObject({ ok: false, code: "busy" });
      expect(code(await push(c))).toEqual([409, "busy"]);
      expect(code(await c.post("/api/push/accept", { address: ADDRESS, credential: null }))).toEqual([409, "busy"]);
    });
    git(dir, "switch", "-q", "--detach");
    expect(code(await push(c))).toEqual([422, "detached"]);
    git(dir, "switch", "-q", "main");
    // What the remote says is an answer.
    git(there, "config", "receive.denyCurrentBranch", "refuse");
    git(there, "config", "receive.denyDeletes", "true");
    put(there, "hooks/pre-receive", "#!/bin/sh\necho 'not today' >&2\nexit 1\n", 0o755);
    const no = await push(c);
    expect([no.status, no.json()]).toEqual([200, { ok: false, code: "refused", reason: "The remote took nothing: pre-receive hook declined.", output: expect.stringContaining("not today") }]);
  });

  it("a version from git and a read-only server push nothing; a draft does not matter", async () => {
    const { dir, there, calls } = await shopAndServer();
    const c = local(dir);
    const old = c.at("ref:HEAD");
    expect((await stateOf(old)).refused?.code).toBe("git-version");
    expect(code(await old.post("/api/push/look"))).toEqual([422, "git-version"]);
    expect(code(await old.post("/api/push", { of: "x" }))).toEqual([422, "git-version"]);
    const closed = local(dir, { readOnly: true });
    expect(await stateOf(closed)).toEqual({
      can: false,
      canAccept: false,
      refused: null,
      branch: "main",
      repository: { name: "shop", own: true },
      hasRemote: true,
      remote: null,
      known: null,
      lastPush: null,
    });
    for (const [method, url] of [
      ["POST", "/api/push/look"],
      ["POST", "/api/push"],
      ["PUT", "/api/push/remote"],
      ["POST", "/api/push/accept"],
    ] as const)
      expect((await closed.req(method, url, { of: "x", address: ADDRESS, credential: null })).status, url).toBe(403);
    expect(calls()).toEqual([]);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    expect((await push(c.at(`draft:${id}`))).status).toBe(200);
    expect(head(there)).toBe(head(dir));
  });

  it("a person who closes the page while dp asks the remote: git is stopped, and the repository is free again", async () => {
    const started = path.join(tmpDir(), "started");
    standInSsh(`touch "${started}"; exec sleep 60`);
    const dir = shopRepo();
    await acceptHere(dir, ADDRESS);
    const app = createApp(dir, { localAdmin: true });
    const stop = new AbortController();
    const from = performance.now();
    const asked = app.request("/api/push/look", { method: "POST", signal: stop.signal });
    await vi.waitUntil(() => fs.existsSync(started), { timeout: 10_000, interval: 20 });
    expect(gitBusy(common(dir))).not.toBeNull();
    stop.abort();
    expect(await (await asked).json()).toMatchObject({ ok: false, code: "failed", reason: "It was stopped." });
    expect(performance.now() - from).toBeLessThan(15_000);
    expect(gitBusy(common(dir))).toBeNull();
  });

  it("saved credentials that dp cannot read: the state is still told, and no answer says where the file is", async () => {
    const { dir } = await shopAndServer();
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = local(dir);
    await acceptHere(dir, "https://127.0.0.1:9/shop.git", "gh");
    put(dir, ".dp/credentials.json", "{ not json");
    const state = await c.get("/api/push");
    expect([state.status, state.json()]).toMatchObject([200, { remote: { accepted: true, credential: "gh" }, tokens: [] }]);
    const accept = await c.post("/api/push/accept", { address: "https://git.example.org/x.git", credential: "gh" });
    expect([accept.status, accept.json().detail]).toEqual([422, "dp cannot read its saved credentials. Its log says why."]);
    expect(state.text + accept.text).not.toContain(path.basename(path.dirname(dir)));
    expect(said.mock.calls.flat().join("\n")).toContain("is not a credentials file");
  });

  it("one OK for the repository's programs: accepted for commits with the hash of the push, both go; and a push from elsewhere takes the wider one", async () => {
    const { dir, there, calls } = await shopAndServer();
    const c = local(dir);
    hook(dir, "pre-push", 'echo "$1 $2" > ran.txt');
    const { programs, refused } = await stateOf(c);
    expect(refused?.code).toBe("programs");
    expect(programs).toMatchObject({ accepted: false, elsewhere: false, canAccept: true, list: [{ kind: "hook", name: "pre-push" }] });
    expect((await ok(c.get("/api/commit"))).programs.hash).toBe(programs?.hash);
    expect(await look(c)).toMatchObject({ ok: false, code: "programs" });
    expect(calls()).toEqual([]);
    const accept = (over = {}) => c.header("X-DP-Local", "1").post("/api/commit/programs", { hash: programs?.hash, ...over });
    await ok(accept());
    expect(await stateOf(c)).toMatchObject({ refused: null, programs: { accepted: true } });
    await ok(push(c));
    expect(head(there)).toBe(head(dir));
    expect(fs.readFileSync(path.join(dir, "ran.txt"), "utf-8")).toBe(`origin ${ADDRESS}\n`);
    // Somebody else's browser: not before that is said too.
    const far = c.from("192.0.2.7");
    git(dir, "commit", "-q", "--allow-empty", "-m", "second");
    expect((await stateOf(far)).refused).toMatchObject({ code: "programs", reason: expect.stringContaining("dp push --accept-programs --also-elsewhere") });
    expect(code(await far.post("/api/push", { of: "x" }))).toEqual([409, "programs"]);
    await ok(accept({ elsewhere: true }));
    await ok(push(far));
    expect(head(there)).toBe(head(dir));
  });
});

describe("who may do what", () => {
  it("`push` pushes and proposes; accepting takes `credentials` or `hub.admin`; a reader sees how much waits and not where it goes", async () => {
    expect(ROUTE_RULES).toMatchObject({ "POST /api/push": "push", "POST /api/push/look": "push", "PUT /api/push/remote": "push", "POST /api/push/accept": "push.accept" });
    const { dir, there } = await shopAndServer(false);
    people(dir, { pusher: ["open", "push"], reader: ["open", "commit", "edit"], keeper: ["open"], chief: ["open"] }, { keeper: ["credentials"], chief: ["hub.admin"] });
    const c = local(dir);
    const [pusher, reader, keeper, chief] = await Promise.all(["pusher", "reader", "keeper", "chief"].map((n) => c.as(n)));
    if (!pusher || !reader || !keeper || !chief) expect.fail("four people");

    const other = "git@example.org:other.git";
    const asked = async (who: Client): Promise<[number, number, number, number]> => [
      (await who.put("/api/push/remote", { address: other })).status,
      (await who.post("/api/push/accept", { address: ADDRESS, credential: null })).status,
      (await who.post("/api/push/look")).status,
      (await who.post("/api/push", { of: "x" })).status,
    ];
    expect(await asked(reader)).toEqual([403, 403, 403, 403]);
    expect(fs.existsSync(path.join(dir, PUSH_FILE_REL))).toBe(false);
    expect(await asked(pusher)).toEqual([200, 403, 200, 422]);
    const refusal = (await pusher.post("/api/push/accept", { address: ADDRESS, credential: null })).json().detail;
    expect(refusal).toContain("`credentials`");
    expect(refusal).toContain("Or `hub.admin`. You can propose the address with `push`.");
    expect((await reader.post("/api/push", { of: "x" })).json().detail).toContain("You need `push` here");

    // Who proposed it is said to those who may accept it.
    expect(await stateOf(keeper)).toMatchObject({ can: false, canAccept: true, remote: null, proposed: { address: other, by: "pusher" }, tokens: [], refused: { code: "no-remote" } });
    expect(await stateOf(keeper)).not.toHaveProperty("programs");
    expect(await stateOf(pusher)).toMatchObject({ can: true, canAccept: false, proposed: { address: other } });
    expect(await stateOf(pusher)).not.toHaveProperty("tokens");
    for (const who of [keeper, chief]) {
      expect(await asked(who)).toEqual([403, 200, 403, 403]);
      expect(acceptedRemote(common(dir))).toMatchObject({ address: ADDRESS });
    }
    await ok(push(pusher));
    expect(head(there)).toBe(head(dir));
    git(dir, "commit", "-q", "--allow-empty", "-m", "second");
    const seen = await stateOf(reader);
    expect(seen).toEqual({
      can: false,
      canAccept: false,
      refused: null,
      branch: "main",
      repository: { name: "shop", own: true },
      hasRemote: true,
      remote: null,
      known: { commits: 1, other: 0 },
      lastPush: { at: expect.any(String) },
    });
  });

  it("a saved token goes with an address of its host only, by its name; nobody else hears of it", async () => {
    const dir = shopRepo();
    people(dir, { pusher: ["open", "push"] });
    const c = local(dir);
    const [admin, pusher] = [await c.as("admin"), await c.as("pusher")];
    const secret = "violet-anchor-81-of-the-hub";
    for (const [name, provider] of [
      ["gh", "github"],
      ["llm", "anthropic"],
    ])
      expect((await admin.post("/api/credentials", { name, provider, value: secret })).status).toBeLessThan(300);
    expect((await stateOf(admin)).tokens).toEqual([{ name: "gh", host: "github.com", locked: false }]);
    const accept = (address: string, credential: string | null) => admin.post("/api/push/accept", { address, credential });
    for (const [address, credential] of [
      ["https://github.com.example.org/x.git", "gh"],
      ["https://github.com:8443/x.git", "gh"],
      ["git@github.com:x.git", "gh"],
      ["https://github.com/x.git", "llm"],
    ] as const)
      expect((await accept(address, credential)).status, `${address} ${credential}`).toBe(422);
    expect(acceptedRemote(common(dir))).toBeNull();
    const state = await ok(accept("https://github.com/team/x.git", "gh"));
    expect(state).toMatchObject({ remote: { address: "https://github.com/team/x.git", accepted: true, credential: "gh" }, refused: null });
    expect(JSON.stringify([state, await stateOf(pusher)])).not.toContain(secret);
    expect(await stateOf(pusher)).toMatchObject({ remote: { credential: "gh" } });
  });

  it("a remote with a sign-in in its address: no answer says it, to nobody, and no line of the log", async () => {
    const dir = shopRepo();
    people(dir, { pusher: ["open", "push"], reader: ["open"] });
    git(dir, "remote", "add", "origin", "https://robin:hunter2@git.example.org/x.git");
    const said = (["error", "log", "warn"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const c = local(dir);
    const all: string[] = [];
    for (const name of ["admin", "pusher", "reader"]) {
      const who = await c.as(name);
      for (const r of [await who.get("/api/push"), await who.post("/api/push/look"), await who.post("/api/push", { of: "x" }), await who.get("/api/history"), await who.get("/api/state")])
        all.push(r.text);
    }
    expect(all.join("\n")).toContain("holds a sign-in, or is not a plain https or ssh address");
    expect(JSON.stringify([all, said.flatMap((s) => s.mock.calls)])).not.toMatch(/hunter2|robin/);
  });
});

describe("a hub whose projects share a repository", () => {
  const appOf = (hub: string): Client => new Client("", {}, createHubApp(hub, { localAdmin: true }).app).from(HERE);

  /** "till" and "bank" with the hub in one repository, or the two projects in one below it. */
  async function sharedHub(withHub: boolean): Promise<{ hub: string; repo: string; there: string; address: string }> {
    const ssh = standInSsh();
    const hub = path.join(tmpDir(), "hub");
    initHub(hub, { name: "Hub" });
    const c = appOf(hub);
    const at = withHub ? "" : "both/";
    for (const id of ["till", "bank"]) await ok(c.post("/api/hub/projects", { id, name: `The ${id}`, path: `${at}${id}` }));
    const repo = path.join(hub, at);
    initRepo(repo);
    put(repo, ".gitignore", ".dp/\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "first");
    const address = "git@example.org:both.git";
    await acceptHere(path.join(repo, "till"), address);
    return { hub, repo, there: bareRepo(ssh.root, "both.git"), address };
  }
  /** "boss" holds everything; "tina" is an architect in till, and what `bank` says in bank ("none": it is not open to her). */
  async function signedIn(hub: string, bank: string): Promise<{ boss: (p: string) => Client; tina: (p: string) => Client }> {
    writeTestUsers(hub, [
      { name: "boss", role: "architect" },
      { name: "tina", role: "viewer" },
    ]);
    setRole(usersPath(hub), "tina", "architect", "till");
    setRole(usersPath(hub), "tina", bank, "bank");
    const c = appOf(hub);
    const [boss, tina] = [await c.as("boss"), await c.as("tina")];
    return { boss: (p) => boss.header("X-DP-Project", p), tina: (p) => tina.header("X-DP-Project", p) };
  }

  it("pushing one pushes them all, so it takes `push` in all of them; the reason names those that this person may open", async () => {
    const { hub, repo, there } = await sharedHub(false);
    const { boss, tina } = await signedIn(hub, "viewer");
    const till = await stateOf(tina("till"));
    expect(till).toMatchObject({ can: true, repository: { name: "both", own: false, projects: ["till", "bank"] }, refused: { code: "several" } });
    expect(till.refused?.reason).toBe(
      "A push sends everything in this repository, and it holds more than this project: you also need the permission `push` in The bank. Someone who has that can push, or anybody with `dp push` on the computer that runs dp.",
    );
    expect(await look(tina("till"))).toMatchObject({ ok: false, code: "several" });
    expect(code(await tina("till").post("/api/push", { of: "x" }))).toEqual([403, "several"]);
    expect((await stateOf(tina("bank"))).refused, "she may not push there at all").toBeNull();
    // The catalog and the hub have folders outside of this repository, so they do not matter here.
    await ok(push(boss("bank")));
    expect(head(there)).toBe(head(repo));
    setRole(usersPath(hub), "tina", "architect", "bank");
    expect((await stateOf(tina("till"))).refused).toBeNull();
  });

  it("the project itself is not named among the others that a person needs `push` in", async () => {
    const { hub } = await sharedHub(false);
    const { boss, tina } = await signedIn(hub, "viewer");
    setRole(usersPath(hub), "tina", "viewer", "till");
    setHubPermissions(usersPath(hub), "tina", ["credentials"]);
    expect((await stateOf(tina("till"))).refused?.reason).toContain("you also need the permission `push` in The bank.");
    setRole(usersPath(hub), "tina", "architect", "bank");
    expect(await stateOf(tina("till"))).toMatchObject({ can: false, canAccept: true, refused: null });
    expect((await stateOf(boss("till"))).refused).toBeNull();
  });

  it("an address proposed in one project waits in all of them, and is settled in all", async () => {
    const { hub, repo } = await sharedHub(false);
    const { boss, tina } = await signedIn(hub, "none");
    const [other, third] = ["git@example.org:other.git", "git@example.org:third.git"];
    await ok(boss("bank").put("/api/push/remote", { address: other }));
    const seen = await tina("till").get("/api/push");
    expect(seen.json().proposed).toMatchObject({ address: other, by: "boss" });
    expect(seen.text, "where it was proposed is not said").not.toContain("bank");
    await ok(tina("till").put("/api/push/remote", { address: third }));
    expect((await stateOf(boss("bank"))).proposed).toMatchObject({ address: third, by: "tina" });
    await ok(boss("till").post("/api/push/accept", { address: third, credential: null }));
    for (const id of ["till", "bank"]) {
      expect(await stateOf(boss(id)), id).not.toHaveProperty("proposed");
      expect(fs.readFileSync(path.join(repo, id, PUSH_FILE_REL), "utf-8"), id).not.toContain("proposed");
    }
  });

  it("a project that this person may not open is not named, and is counted", async () => {
    const { hub } = await sharedHub(false);
    const { tina } = await signedIn(hub, "none");
    const r = await tina("till").get("/api/push");
    expect(r.json()).toMatchObject({ repository: { projects: ["till"] }, refused: { code: "several", reason: expect.stringContaining("you also need the permission `push` in another project.") } });
    expect(r.text).not.toContain("bank");
    expect((await tina("till").post("/api/push/look")).text).not.toContain("bank");
    expect((await tina("bank").get("/api/push")).status).toBe(403);
  });

  it("the hub's own folder in it takes `hub.admin` too", async () => {
    const { hub, repo, there } = await sharedHub(true);
    const { boss, tina } = await signedIn(hub, "architect");
    setRole(usersPath(hub), "tina", "architect", "catalog");
    expect((await stateOf(tina("till"))).refused).toEqual({ code: "several", reason: expect.stringContaining("you also need the permission `hub.admin` for the hub itself.") });
    const all = (await stateOf(boss("till"))).repository;
    expect(all).toEqual({ name: "hub", own: false, projects: ["till", "bank", "catalog"] });
    await ok(push(boss("till")));
    expect(head(there)).toBe(head(repo));
    setRole(usersPath(hub), "tina", "viewer", "catalog");
    expect((await stateOf(tina("till"))).refused?.reason).toContain("the permission `push` in Shared catalog, and `hub.admin` for the hub itself.");
    setRole(usersPath(hub), "tina", "viewer", "bank");
    expect((await stateOf(tina("till"))).refused?.reason).toContain("the permission `push` in The bank and Shared catalog, and `hub.admin` for the hub itself.");
  });

  it("the other projects' models are no other work, also those of a project that this person may not open", async () => {
    const { hub, repo } = await sharedHub(false);
    const { boss, tina } = await signedIn(hub, "viewer");
    await ok(push(boss("till")));
    for (const [file, title] of [
      ["till/architecture/a.txt", "till"],
      ["bank/architecture/a.txt", "bank"],
      ["bank/code.txt", "code"],
    ] as const) {
      put(repo, file, "x\n");
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", title);
    }
    expect((await stateOf(boss("till"))).known).toEqual({ commits: 3, other: 1 });
    const seen = await look(boss("till"));
    expect(seen.ok && seen.list.map((c) => [c.subject, c.other])).toEqual([
      ["code", true],
      ["bank", false],
      ["till", false],
    ]);
    setRole(usersPath(hub), "tina", "none", "bank");
    expect((await stateOf(tina("till"))).known).toEqual({ commits: 3, other: 1 });
    // One OK for the address: the repository is the same from each of its projects.
    expect((await stateOf(boss("bank"))).remote).toMatchObject({ accepted: true });
  });

  it("removing a project forgets the address that was accepted for its repository", async () => {
    standInSsh();
    const hub = path.join(tmpDir(), "hub");
    initHub(hub, { name: "Hub" });
    const c = appOf(hub);
    await ok(c.post("/api/hub/projects", { id: "till", name: "Till" }));
    const till = path.join(hub, "till");
    if (!fs.existsSync(path.join(till, ".git"))) initRepo(till);
    const at = common(till);
    git(till, "add", "-A");
    git(till, "commit", "-q", "-m", "first");
    await acceptHere(till, ADDRESS);
    expect(acceptedRemote(at)).not.toBeNull();
    const preview = await ok(c.get("/api/hub/projects/till/removal"));
    expect(preview.history).toMatchObject({ commits: 1, notPushed: 1, goes: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await ok(c.req("DELETE", "/api/hub/projects/till", { deleteFiles: true, paths: preview.paths, historyState: preview.history.state }));
    expect(acceptedRemote(at)).toBeNull();
  });
});
