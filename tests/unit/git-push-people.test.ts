/** Who pushes, and with which saved token (Wave 17c): roles from before `push` existed, a person who uses a token they may not see, a token that is removed, saved again or locked, a draft on screen, and a hub whose list of projects changes. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CredentialStore, fixedKey } from "../../src/core/credentials.js";
import { acceptedRemote } from "../../src/core/gitRemote.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { createHubApp, initHub } from "../../src/server/hub.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import { git, head, initRepo, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { acceptHere, bareRepo, gitServer, standInSsh, TOKEN, type GitServer, type GitServerOptions } from "./gitServerFixture.js";
import { Client, client, ok, tmpDir, writeTestUsers, type Res } from "./helpers.js";

ownGitWorld();

const ADDRESS = "git@example.org:shop.git";
const keys = fixedKey("a key for a test");
const look = (c: Client) => ok(c.post("/api/push/look"));
const push = async (c: Client): Promise<Res> => {
  const seen = await look(c);
  return c.post("/api/push", { of: seen.ok ? seen.of : "none" });
};

/** Roles as a project of dp 0.11.0 has them, which knew neither `commit` nor `push`, with one more. */
const OLD: Readonly<Record<string, ProjectPermission[]>> = {
  architect: [
    "open",
    "comment",
    "comment.moderate",
    "attach",
    "edit",
    "decision.propose",
    "draft.create",
    "draft.edit",
    "draft.edit.any",
    "draft.discard",
    "draft.discard.any",
    "draft.apply",
    "code",
    "import",
    "import.final",
    "bmo.run",
    "testing",
    "checklist",
    "reference",
    "people.manage",
  ],
  engineer: ["open", "comment", "draft.create"],
};

describe("roles", () => {
  it("of the presets only the architect may push; engineers, viewers and people who are not signed in may not", async () => {
    const ssh = standInSsh();
    const [dir] = [shopRepo(), bareRepo(ssh.root)];
    await acceptHere(dir, ADDRESS);
    const c = client(dir, { users: true });
    for (const [name, can] of [
      ["architect", true],
      ["engineer", false],
      ["viewer", false],
    ] as const) {
      const who = await c.as(name);
      expect((await ok(who.get("/api/push"))).can, name).toBe(can);
      expect((await who.post("/api/push", { of: "x" })).status, name).toBe(can ? 409 : 403);
    }
    for (const r of [await c.get("/api/push"), await c.post("/api/push/look"), await c.post("/api/push", { of: "x" })]) {
      expect(r.status).toBe(401);
      expect(r.text).not.toContain("example.org");
    }
  });

  it("saved before `push` existed: nobody gets it by an update of dp, until a person adds it to a role", async () => {
    const ssh = standInSsh();
    const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
    await acceptHere(dir, ADDRESS);
    const roles = presetRoles().flatMap((r) => (OLD[r.id] ? [{ ...r, permissions: OLD[r.id] }] : []));
    saveRoles(dir, roles, null);
    writeTestUsers(dir, [{ name: "ann", role: "architect" }]);
    const ann = await client(dir, { localAdmin: true }).from("127.0.0.1").as("ann");
    // She may accept, by a permission of the server; and she may not push.
    expect(await ok(ann.get("/api/push"))).toMatchObject({ can: false, canAccept: true, remote: { address: ADDRESS } });
    const no = await ann.post("/api/push", { of: "x" });
    expect([no.status, no.json().detail]).toEqual([403, expect.stringContaining("`push`")]);
    expect(ssh.calls()).toEqual([]);
    await ok(ann.put("/api/roles", { roles: roles.map((r) => (r.id === "architect" ? { ...r, permissions: [...(r.permissions ?? []), "push"] } : r)) }));
    expect((await ok(push(ann))).ok).toBe(true);
    expect(head(bare)).toBe(head(dir));
  });
});

it("a draft on screen changes nothing: main's repository is shown and pushed, and what the draft holds is not", async () => {
  const ssh = standInSsh();
  const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
  await acceptHere(dir, ADDRESS);
  const c = client(dir, { localAdmin: true }).from("127.0.0.1");
  const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
  const draft = c.at(`draft:${id}`);
  await ok(draft.post("/api/elements", { kind: "softwareSystem", name: "Not yet" }));
  expect(await ok(draft.get("/api/push"))).toEqual(await ok(c.get("/api/push")));
  expect(await look(draft)).toEqual(await look(c));
  await ok(draft.put("/api/push/remote", { address: "git@example.org:other.git" }));
  expect(await ok(c.get("/api/push"))).toMatchObject({ proposed: { address: "git@example.org:other.git" }, remote: { address: ADDRESS, accepted: true } });
  expect(await ok(draft.post("/api/push/accept", { address: ADDRESS, credential: null })), "accepting one ends every proposal").not.toHaveProperty("proposed");
  expect((await ok(push(draft))).ok).toBe(true);
  expect(head(bare)).toBe(head(dir));
  expect(git(bare, "grep", "-c", "-i", "shop", "main", "--", "README.md")).toContain("1");
  expect(git(bare, "ls-tree", "-r", "--name-only", "main")).not.toContain("drafts/");
});

describe("a hub's saved token", () => {
  /** The project "till", whose accepted https address names the hub's token "gh"; "pat" may push there, and nothing else. */
  async function tillWithToken(
    options: GitServerOptions = {},
  ): Promise<{ hub: string; till: string; bare: string; server: GitServer; store: CredentialStore; as: (name: string, keyed?: typeof keys) => Promise<Client> }> {
    const server = await gitServer({ user: "git", password: TOKEN, ...options });
    const bare = bareRepo(server.root);
    const hub = path.join(tmpDir(), "hub");
    initHub(hub, { name: "Hub" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const appOf = (keyed = keys): Client => new Client("", {}, createHubApp(hub, { localAdmin: true, keys: keyed }).app).from("127.0.0.1");
    await ok(appOf().post("/api/hub/projects", { id: "till", name: "Till", ownHistory: true }));
    const till = path.join(hub, "till");
    git(till, "add", "-A");
    git(till, "commit", "-q", "-m", "first");
    const store = new CredentialStore(hub, { keys });
    store.add({ name: "gh", provider: "other", host: server.host, value: TOKEN });
    await acceptHere(till, `${server.url}/shop.git`, "gh");
    const roles: RoleDef[] = [...presetRoles(), { id: "pushes", name: "Pushes", permissions: ["open", "push"], defaultLens: "architect", cannotSee: [] }];
    saveRoles(till, roles, null);
    writeTestUsers(hub, [
      { name: "boss", role: "architect" },
      { name: "pat", role: "viewer" },
    ]);
    setRole(usersPath(hub), "pat", "pushes", "till", [{ id: "till", roles }]);
    const as = async (name: string, keyed = keys): Promise<Client> => (await appOf(keyed).as(name)).header("X-DP-Project", "till");
    return { hub, till, bare, server, store, as };
  }
  const lastUsed = (store: CredentialStore): string | null | undefined => store.list().credentials.find((c) => c.name === "gh")?.lastUsed;

  it("is used for a person who may only push; the answer names it, and nothing says what it is", async () => {
    const { till, bare, server, store, as } = await tillWithToken({ asks: "to-push" });
    const pat = await as("pat");
    expect((await pat.get("/api/credentials")).status).toBe(403);
    const seen = await look(pat);
    expect(seen).toMatchObject({ ok: true, commits: 1 });
    expect(lastUsed(store), "the look did without it").toBeNull();
    const done = await pat.post("/api/push", { of: seen.of });
    expect(done.json()).toMatchObject({ ok: true, push: { address: `${server.url}/shop.git`, token: "gh", sha: head(till) } });
    expect(head(bare)).toBe(head(till));
    expect(lastUsed(store)).not.toBeNull();
    const state = await pat.get("/api/push");
    expect(state.json()).toMatchObject({ canAccept: false, remote: { credential: "gh" }, known: { commits: 0 } });
    expect(state.json()).not.toHaveProperty("tokens");
    expect(JSON.stringify([seen, done.text, state.text])).not.toContain(TOKEN);
  });

  it("removed, saved again for another host, or sealed with another key: said by its name, and the server never sees it", async () => {
    const { hub, bare, server, store, as } = await tillWithToken();
    const pat = await as("pat");
    const why = async (c: Client): Promise<[string, string]> => {
      const { code, reason } = await look(c);
      return [code, reason.replace("The remote asks for a sign-in, and git has none for it on the computer that runs dp. ", "")];
    };
    const GONE = 'The saved token "gh" is not there any more, or is for another host now.';
    expect(await why(await as("pat", fixedKey("another key")))).toEqual(["locked", 'The saved token "gh" cannot be opened: it is sealed with another key.']);
    const file = path.join(hub, ".dp", "credentials.json");
    const before = fs.readFileSync(file, "utf-8");
    // The host is sealed in: one that is changed in the file does not get the token.
    fs.writeFileSync(file, before.replace(server.host, "git.example.org"));
    expect(await why(pat)).toEqual(["refused", GONE]);
    fs.writeFileSync(file, before);
    const boss = await as("boss");
    await ok(boss.delete("/api/credentials/gh"));
    expect(await why(pat)).toEqual(["refused", GONE]);
    store.add({ name: "gh", provider: "other", host: "git.example.org", value: TOKEN });
    expect(await why(pat)).toEqual(["refused", GONE]);
    expect(server.requests.map((r) => r.signIn).filter(Boolean)).toEqual([]);
    expect(git(bare, "for-each-ref")).toBe("");
    store.rotate("gh", TOKEN, server.host);
    expect((await ok(push(pat))).push).toMatchObject({ token: "gh" });
  });
});

describe("a hub whose projects share a repository", () => {
  it("a project that leaves the hub is not asked about any more, its files are other work then, and the address stays accepted for the ones that are left", async () => {
    const ssh = standInSsh();
    const bare = bareRepo(ssh.root);
    const hub = path.join(tmpDir(), "hub");
    initHub(hub, { name: "Hub" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const app = new Client("", {}, createHubApp(hub, { localAdmin: true }).app).from("127.0.0.1");
    for (const id of ["till", "bank", "desk"]) await ok(app.post("/api/hub/projects", { id, name: id, path: `both/${id}` }));
    const repo = path.join(hub, "both");
    initRepo(repo);
    put(repo, ".gitignore", ".dp/\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "first");
    await acceptHere(path.join(repo, "till"), ADDRESS);
    writeTestUsers(hub, [
      { name: "boss", role: "architect" },
      { name: "tina", role: "viewer" },
    ]);
    setRole(usersPath(hub), "tina", "architect", "till");
    const [boss, tina] = [await app.as("boss"), (await app.as("tina")).header("X-DP-Project", "till")];
    expect((await ok(push(boss.header("X-DP-Project", "desk")))).ok).toBe(true);
    for (const id of ["bank", "desk"]) {
      put(repo, `${id}/architecture/note.txt`, "x\n");
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", id);
    }
    const state = () => ok(tina.get("/api/push"));
    expect(await state()).toMatchObject({ known: { commits: 2, other: 0 }, refused: { code: "several", reason: expect.stringContaining("`push` in bank and desk") } });
    await ok(boss.req("DELETE", "/api/hub/projects/bank", { deleteFiles: false }));
    expect(await state()).toMatchObject({ known: { commits: 2, other: 1 }, refused: { reason: expect.stringContaining("`push` in desk.") }, repository: { projects: ["till", "desk"] } });
    // This one goes with its files. The repository holds the others too, so it stays, and what was accepted for it.
    const { paths } = await ok(boss.get("/api/hub/projects/desk/removal"));
    await ok(boss.req("DELETE", "/api/hub/projects/desk", { deleteFiles: true, paths }));
    expect(fs.existsSync(path.join(repo, "desk"))).toBe(false);
    expect(acceptedRemote(fs.realpathSync(path.join(repo, ".git")))).toMatchObject({ address: ADDRESS });
    expect(await state()).toMatchObject({ known: { commits: 2, other: 2 }, refused: null, remote: { accepted: true } });
    expect((await ok(push(tina))).ok).toBe(true);
    expect(head(bare)).toBe(head(repo));
  });
});
