/** Test connection for a saved git token against a real git server over https (SEC-06, DRF-07): the route in a hub and in a single project, and `dp credentials test`; the token goes only to the accepted address that names it. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CredentialStore, fixedKey } from "../../src/core/credentials.js";
import { acceptRemote } from "../../src/core/gitRemote.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { initRepo, ownGitWorld, shopRepo } from "./commitFixture.js";
import { bareRepo, gitServer } from "./gitServerFixture.js";
import { Client, client, tmpDir } from "./helpers.js";

ownGitWorld();

const KEY = "a fixed test key";
const TOKEN = "glpat-PLANTEDsecretVALUE1234567890";
const keys = fixedKey(KEY);
const CHOOSE = 'Choose "deploy" for a project\'s remote first: dp sends a stored token only to the address it was chosen for.';

const accept = async (root: string, address: string, credential: string | null, store: CredentialStore) =>
  expect(await acceptRemote(root, { address, credential, hostOf: (name) => store.forGit(name)?.host ?? null, terminal: true, who: "a test" })).toBeNull();

describe("Test connection for a git token, against a server", () => {
  it("in a hub: the first project whose accepted address names the token is asked, with this token alone", async () => {
    const server = await gitServer({ user: "oauth2", password: TOKEN });
    bareRepo(server.root, "payments.git");
    bareRepo(server.root, "other.git");
    const dir = tmpDir();
    copyDemoHub(dir);
    for (const p of ["onboarding", "payments"]) initRepo(path.join(dir, p));
    const store = new CredentialStore(dir, { keys });
    store.add({ name: "deploy", provider: "gitlab", host: server.host, value: TOKEN });
    const c = new Client("", {}, createHubApp(dir, { keys }).app);
    const test = () => c.post("/api/credentials/deploy/test");

    const none = await test();
    expect([none.status, none.json().detail]).toEqual([422, CHOOSE]);
    // An accepted address that names no token, or another one, is not asked with this one.
    await accept(path.join(dir, "onboarding"), `${server.url}/other.git`, null, store);
    expect((await test()).status).toBe(422);
    expect(server.requests).toEqual([]);

    await accept(path.join(dir, "payments"), `${server.url}/payments.git`, "deploy", store);
    const works = await test();
    expect(works.json()).toMatchObject({ name: "deploy", result: "works", saved: true });
    expect(server.requests.every((r) => r.line.includes("/payments.git/"))).toBe(true);
    expect(server.requests.some((r) => r.signIn === `oauth2:${TOKEN}`)).toBe(true);
    expect(store.list().credentials[0]).toMatchObject({ lastTested: { result: "works" }, lastUsed: null });

    // The server takes another token now.
    server.options.password = "something-else";
    const refused = await test();
    expect(refused.json()).toMatchObject({ result: "refused", saved: true });
    expect(store.list().credentials[0]!.lastTested!.result).toBe("refused");
    expect(works.text + refused.text + none.text).not.toContain(TOKEN);
    // Rotated for another host: the address was accepted for the token as it was.
    store.rotate("deploy", TOKEN, "git.example.org");
    const asked = server.requests.length;
    expect((await test()).json().detail).toBe(CHOOSE);
    expect(server.requests).toHaveLength(asked);
  });

  it("in a single project: a server that lets anyone read says nothing about the token, and one that is gone cannot be reached", async () => {
    const server = await gitServer({ asks: "to-push", user: "git", password: TOKEN });
    bareRepo(server.root);
    const dir = shopRepo();
    const store = new CredentialStore(dir, { keys });
    store.add({ name: "deploy", provider: "other", host: server.host, value: TOKEN });
    await accept(dir, `${server.url}/shop.git`, "deploy", store);
    const c = client(dir, { keys });
    expect((await c.post("/api/credentials/deploy/test")).json()).toMatchObject({
      result: "works",
      reason: "The server answered without asking dp for the token: anyone may read there, or this computer has a sign-in of its own for it. So this does not say whether the token works.",
      saved: false,
    });
    expect(server.requests.length).toBeGreaterThan(0);
    expect(server.requests.every((r) => r.signIn === null)).toBe(true);
    expect(store.list().credentials[0]!.lastTested).toBeNull();
    await server.close();
    const gone = await c.post("/api/credentials/deploy/test");
    expect(gone.json()).toMatchObject({ result: "unreachable" });
    expect(gone.text).not.toContain(TOKEN);
  });

  it("dp credentials test, in a hub's folder: works, refused, and a hub file that cannot be read", async () => {
    const server = await gitServer({ user: "x-access-token", password: TOKEN });
    bareRepo(server.root);
    const dir = tmpDir();
    copyDemoHub(dir);
    initRepo(path.join(dir, "payments"));
    const store = new CredentialStore(dir, { keys });
    store.add({ name: "deploy", provider: "github", host: server.host, value: TOKEN });
    const dp = () =>
      new Promise<{ status: number | null; out: string }>((resolve) => {
        const child = spawn(path.resolve("node_modules", ".bin", "tsx"), ["src/cli.ts", "credentials", "test", "deploy", dir], { env: { ...process.env, DP_SECRET_KEY: KEY } });
        let out = "";
        for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (out += d));
        child.on("close", (status) => resolve({ status, out }));
      });
    expect(await dp()).toEqual({ status: 1, out: `${CHOOSE}\n` });
    await accept(path.join(dir, "payments"), `${server.url}/shop.git`, "deploy", store);
    const works = await dp();
    expect([works.status, works.out.startsWith("deploy: works. ")]).toEqual([0, true]);
    server.options.password = "something-else";
    const refused = await dp();
    expect([refused.status, refused.out.startsWith("deploy: refused. ")]).toEqual([1, true]);
    fs.writeFileSync(path.join(dir, "hub.json"), "{ not json");
    const broken = await dp();
    expect(broken.status).toBe(1);
    expect(broken.out).toMatch(/hub\.json is not valid JSON/);
    expect(broken.out).not.toContain("    at ");
    expect(works.out + refused.out + broken.out).not.toContain(TOKEN);
  });
});
