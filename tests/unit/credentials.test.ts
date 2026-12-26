/** Integration credentials (SEC-06, SEC-07): write-only sealed values, sealing of an older plain file, the `credentials` permission, hub storage and `dp credentials`. */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CredentialStore, fixedKey, KEY_FILE, keySource, type KeySource } from "../../src/core/credentials.js";
import { createApp } from "../../src/server/app.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, tmpDir, writeTestUsers } from "./helpers.js";

const SECRET = "ghp_PLANTEDsecretVALUE1234567890abcd";
const LAST4 = SECRET.slice(-4);
const OLD = "sk-ant-api03-OLDPLAINVALUE0123456789wxyz";
const file = (dir: string) => path.join(dir, ".dp", "credentials.json");
const doc = (dir: string) => JSON.parse(fs.readFileSync(file(dir), "utf-8"));
const mode = (p: string) => fs.statSync(p).mode & 0o777;

/** A key source with its own fresh folder, so a test sees exactly the key files it makes. */
function freshKeys(): { keys: KeySource; dir: string; keyFile: string } {
  const dir = path.join(tmpDir(), "dp");
  return { keys: keySource({ env: null, dir }), dir, keyFile: path.join(dir, KEY_FILE) };
}

/** A credentials file from an older dp: plain values and `last4` hints. */
function writeOldFile(root: string, extra: Record<string, unknown>[] = []): string {
  const entry = (name: string, provider: string, value: string, more: Record<string, unknown> = {}) => ({
    name,
    provider,
    scopes: [],
    note: "",
    created: "2026-01-01T00:00:00.000Z",
    updated: "2026-01-01T00:00:00.000Z",
    lastUsed: null,
    value,
    last4: value.slice(-4),
    ...more,
  });
  fs.mkdirSync(path.join(root, ".dp"), { recursive: true });
  const text = JSON.stringify({ version: 1, credentials: [entry("claude", "anthropic", OLD), entry("tracker", "jira", "jira-OLDVALUE-9876abcd"), ...extra] }, null, 2) + "\n";
  fs.writeFileSync(file(root), text, { mode: 0o644 });
  return text;
}

const logs: string[] = [];
beforeEach(() => {
  logs.length = 0;
  for (const m of ["log", "error", "warn", "info"] as const) {
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
  }
});
afterEach(() => vi.restoreAllMocks());

describe("credentials", () => {
  it("values are write-only: no answer, list, file or console line has one or its last four characters; the file is private and ignored by git", async () => {
    const dir = demoDir();
    fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n");
    const { keys } = freshKeys();
    const c = client(dir, { keys });
    const bodies: string[] = [];
    const seen = async (p: ReturnType<Client["get"]>) => {
      const r = await p;
      bodies.push(r.text);
      return r;
    };
    await ok(c.post("/api/credentials", { name: "github-token", provider: "github", scopes: ["repo", "read:org"], note: "PR links", value: SECRET }));
    const list = await ok(c.get("/api/credentials"));
    expect(list).toMatchObject({ file: ".dp/credentials.json", key: { source: "file", problem: null } });
    expect(list).not.toHaveProperty("encryptsNew");
    expect(list.credentials).toHaveLength(1);
    expect(list.credentials[0]).toMatchObject({ name: "github-token", provider: "github", scopes: ["repo", "read:org"], locked: false, legacy: false, lastTested: null });
    for (const k of ["hint", "last4", "encrypted", "value"]) expect(list.credentials[0], k).not.toHaveProperty(k);
    for (const url of ["/api/credentials", "/api/state", "/api/hub", "/api/home", "/api/bmo"]) await seen(c.get(url));
    expect(fs.statSync(file(dir)).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(path.join(dir, ".gitignore"), "utf-8")).toContain(".dp/");
    // The code routes never open .dp/ (SEC-02).
    expect((await c.get("/api/code/file", { path: ".dp/credentials.json" })).status).not.toBe(200);

    const NEW = "ghp_NEWvalue000000000000wxyz";
    await ok(c.put("/api/credentials/github-token", { value: NEW }));
    await seen(c.get("/api/credentials"));
    await ok(c.patch("/api/credentials/github-token", { scopes: "repo", note: "" }));
    const after = await ok(c.get("/api/credentials"));
    expect(after.credentials[0].scopes).toEqual(["repo"]);
    for (const bad of [
      { name: "bad name", value: "x" },
      { name: "x", value: " " },
      { name: "github-token", value: "y" },
      { name: "y", provider: "nope", value: "v" },
    ]) {
      const r = await c.post("/api/credentials", bad);
      expect(r.status, JSON.stringify(bad)).toBe(422);
      bodies.push(r.text);
    }
    const everything = [...bodies, fs.readFileSync(file(dir), "utf-8"), ...logs].join("\n");
    for (const part of [SECRET, NEW, LAST4, "wxyz", SECRET.slice(0, 12)]) expect(everything, part).not.toContain(part);
    expect(doc(dir).credentials[0].value).toMatchObject({ alg: "aes-256-gcm" });
    await ok(c.delete("/api/credentials/github-token"));
    expect((await ok(c.get("/api/credentials"))).credentials).toEqual([]);
  });

  it("are bound to their name; another key shows them locked; a provider change re-seals", () => {
    const dir = tmpDir();
    const s = new CredentialStore(dir, { keys: fixedKey("correct horse battery") });
    s.add({ name: "otel", provider: "other", value: SECRET });
    const raw = fs.readFileSync(file(dir), "utf-8");
    expect(raw).not.toContain(SECRET);
    expect(doc(dir).credentials[0].value.alg).toBe("aes-256-gcm");
    expect(s.get("otel")).toBe(SECRET);
    expect(s.list().credentials[0]).toMatchObject({ locked: false });
    expect(doc(dir).credentials[0].lastUsed).toBeTruthy();

    const other = new CredentialStore(dir, { keys: fixedKey("another key") });
    expect(other.list().credentials[0]!.locked).toBe(true);
    expect(other.get("otel")).toBeNull();
    expect(other.peek("otel")).toBeNull();
    // Moving the sealed value to another entry fails: the name is part of what was sealed.
    const d = doc(dir);
    d.credentials.push({ ...d.credentials[0], name: "copy" });
    fs.writeFileSync(file(dir), JSON.stringify(d));
    expect(s.get("copy")).toBeNull();
    expect(s.list().credentials.find((x) => x.name === "copy")!.locked).toBe(true);
    // The provider is bound in too: a provider change re-seals the value, and the value still opens.
    s.update("otel", { provider: "github" });
    expect(s.get("otel")).toBe(SECRET);
    expect(s.list().credentials.find((x) => x.name === "otel")).toMatchObject({ provider: "github", locked: false });
    // A locked value cannot change provider (it cannot be opened), but rotating it works.
    expect(() => other.update("otel", { provider: "other" })).toThrow(/locked/);
    other.rotate("otel", "fresh value");
    expect(other.get("otel")).toBe("fresh value");
  });

  it("an entry whose provider was edited by hand no longer opens", () => {
    const dir = tmpDir();
    const s = new CredentialStore(dir, { keys: fixedKey("k") });
    s.add({ name: "x", provider: "github", value: SECRET });
    const d = doc(dir);
    d.credentials[0].provider = "gitlab";
    fs.writeFileSync(file(dir), JSON.stringify(d));
    expect(s.get("x")).toBeNull();
    expect(s.list().credentials[0]!.locked).toBe(true);
  });

  it("a value is trimmed; an empty or over-long one is refused", () => {
    const s = new CredentialStore(tmpDir(), { keys: fixedKey("k") });
    s.add({ name: "a", provider: "other", value: `  ${SECRET}\n` });
    expect(s.get("a")).toBe(SECRET);
    expect(() => s.add({ name: "b", provider: "other", value: "   " })).toThrow(/value/);
    expect(() => s.add({ name: "c", provider: "other", value: "x".repeat(9000) })).toThrow(/too long/);
  });

  it("a credential named like a fixed route (backup, restore) can still be rotated and removed", async () => {
    const { keys } = freshKeys();
    const c = client(demoDir(), { keys });
    for (const name of ["backup", "restore"]) {
      await ok(c.post("/api/credentials", { name, provider: "other", value: "first-value-1234" }));
      await ok(c.put(`/api/credentials/${name}`, { value: "second-value-1234" }));
      await ok(c.patch(`/api/credentials/${name}`, { note: "kept" }));
      expect((await ok(c.get("/api/credentials"))).credentials.find((x: { name: string }) => x.name === name).note).toBe("kept");
      await ok(c.delete(`/api/credentials/${name}`));
    }
    expect((await ok(c.get("/api/credentials"))).credentials).toEqual([]);
  });
});

describe("an older plain file", () => {
  it("is sealed on the first writable open of a project server, and `last4` is gone", async () => {
    const dir = demoDir();
    const before = writeOldFile(dir);
    const { keys, keyFile } = freshKeys();
    expect(fs.existsSync(keyFile)).toBe(false);
    const c = client(dir, { keys });
    const raw = fs.readFileSync(file(dir), "utf-8");
    expect(raw).not.toBe(before);
    for (const plain of [OLD, "jira-OLDVALUE-9876abcd", "wxyz", "abcd"]) expect(raw, plain).not.toContain(plain);
    expect(raw).not.toContain("last4");
    expect(mode(file(dir))).toBe(0o600);
    expect(mode(keyFile)).toBe(0o600);
    const list = await ok(c.get("/api/credentials"));
    expect(list.credentials.map((x: { name: string; locked: boolean }) => [x.name, x.locked])).toEqual([
      ["claude", false],
      ["tracker", false],
    ]);
    expect(new CredentialStore(dir, { keys }).get("claude")).toBe(OLD);
    expect(logs.join("\n")).not.toContain(OLD);
  });

  it("is sealed on the first writable open of a hub", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeOldFile(dir);
    const { keys, keyFile } = freshKeys();
    createHubApp(dir, { keys });
    expect(fs.readFileSync(file(dir), "utf-8")).not.toContain(OLD);
    expect(fs.readFileSync(file(dir), "utf-8")).not.toContain("last4");
    expect(fs.existsSync(keyFile)).toBe(true);
    expect(new CredentialStore(dir, { keys }).get("claude")).toBe(OLD);
  });

  it("is sealed by `dp credentials list`, which prints no value and no hint", () => {
    const dir = tmpDir();
    writeOldFile(dir);
    const xdg = tmpDir();
    const r = dp({ xdg }, undefined, "list", dir);
    expect(r.status, r.stderr).toBe(0);
    const out = r.stdout + r.stderr;
    expect(out).toContain("claude");
    for (const part of [OLD, "wxyz", "abcd", "last4"]) expect(out, part).not.toContain(part);
    expect(fs.readFileSync(file(dir), "utf-8")).not.toContain(OLD);
    expect(fs.readFileSync(file(dir), "utf-8")).not.toContain("last4");
    expect(mode(path.join(xdg, "dp", KEY_FILE))).toBe(0o600);
  });

  it("with a read-only server stays byte-identical, makes no key file and stamps no `lastUsed` when BMO reads a value", () => {
    const dir = demoDir();
    const before = writeOldFile(dir);
    const { keys, dir: keyFolder } = freshKeys();
    createApp(dir, { readOnly: true, keys });
    expect(fs.readFileSync(file(dir), "utf-8")).toBe(before);
    expect(fs.existsSync(keyFolder)).toBe(false);
    const store = new CredentialStore(dir, { keys, readOnly: true });
    expect(store.get("claude")).toBe(OLD); // a plain value is still readable; nothing is written
    expect(store.list().credentials.map((c) => c.locked)).toEqual([false, false]);
    expect(store.sealPlain()).toBe(0);
    expect(store.recordTest("claude", "works", store.seal("claude"))).toBe(false);
    expect(() => store.add({ name: "n", provider: "other", value: "v" })).toThrow(/read-only/);
    expect(() => store.rotate("claude", "v")).toThrow(/read-only/);
    expect(() => store.remove("claude")).toThrow(/read-only/);
    expect(fs.readFileSync(file(dir), "utf-8")).toBe(before);
    expect(fs.existsSync(keyFolder)).toBe(false);
  });

  it("with a read-only hub stays byte-identical", () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const before = writeOldFile(dir);
    const { keys, dir: keyFolder } = freshKeys();
    createHubApp(dir, { readOnly: true, keys });
    expect(fs.readFileSync(file(dir), "utf-8")).toBe(before);
    expect(fs.existsSync(keyFolder)).toBe(false);
  });

  it("a sealed file that still has `last4` loses it on the next write", () => {
    const dir = tmpDir();
    const s = new CredentialStore(dir, { keys: fixedKey("k") });
    s.add({ name: "a", provider: "github", value: SECRET });
    const d = doc(dir);
    d.credentials[0].last4 = LAST4;
    fs.writeFileSync(file(dir), JSON.stringify(d));
    expect(s.list().credentials[0]).not.toHaveProperty("last4");
    s.update("a", { note: "x" });
    expect(fs.readFileSync(file(dir), "utf-8")).not.toContain("last4");
    expect(s.get("a")).toBe(SECRET);
  });

  it("with no key that can be made is left as it is and the server starts, naming the reason", () => {
    const dir = demoDir();
    const before = writeOldFile(dir);
    const broken: KeySource = {
      ...fixedKey("x"),
      kind: "file",
      path: "/nowhere/credentials.key",
      current: () => null,
      forSealing: () =>
        (() => {
          throw Object.assign(new Error("dp cannot create its key file in /nowhere."), { name: "KeyProblem" });
        })(),
    };
    // Any error thrown by sealing at the start is caught and logged; the plain file is not rewritten.
    expect(() => createApp(dir, { keys: broken })).not.toThrow();
    expect(fs.readFileSync(file(dir), "utf-8")).toBe(before);
  });

  it("legacy providers: add refused (422), list, rotate and remove work, a move to an offered provider re-seals", async () => {
    const dir = demoDir();
    writeOldFile(dir);
    const { keys } = freshKeys();
    const c = client(dir, { keys });
    const list = (await ok(c.get("/api/credentials"))).credentials;
    expect(list.find((x: { name: string }) => x.name === "tracker")).toMatchObject({ provider: "jira", legacy: true, locked: false });
    expect(list.find((x: { name: string }) => x.name === "claude")).toMatchObject({ provider: "anthropic", legacy: false });
    for (const p of ["jira", "sonarqube", "issue-tracker", "observability", "llm", "ci"]) {
      const r = await c.post("/api/credentials", { name: `new-${p}`, provider: p, value: "some-value-1234" });
      expect(r.status, p).toBe(422);
      expect(r.text).not.toContain("some-value");
    }
    expect((await c.patch("/api/credentials/claude", { provider: "jira" })).status).toBe(422);
    expect((await c.patch("/api/credentials/tracker", { provider: "sonarqube" })).status).toBe(422);
    await ok(c.put("/api/credentials/tracker", { value: "rotated-value-5678" }));
    await ok(c.patch("/api/credentials/tracker", { note: "still here" })); // a legacy provider may be kept
    expect(new CredentialStore(dir, { keys }).get("tracker")).toBe("rotated-value-5678");
    await ok(c.patch("/api/credentials/tracker", { provider: "other" }));
    expect((await ok(c.get("/api/credentials"))).credentials.find((x: { name: string }) => x.name === "tracker")).toMatchObject({ provider: "other", legacy: false, locked: false });
    expect(new CredentialStore(dir, { keys }).get("tracker")).toBe("rotated-value-5678");
    await ok(c.delete("/api/credentials/claude"));
  });

  it("a legacy credential can be removed", async () => {
    const dir = demoDir();
    writeOldFile(dir);
    const c = client(dir, { keys: freshKeys().keys });
    await ok(c.delete("/api/credentials/tracker"));
    expect((await ok(c.get("/api/credentials"))).credentials.map((x: { name: string }) => x.name)).toEqual(["claude"]);
  });
});

describe("who may manage credentials", () => {
  const routes: [string, string, unknown?][] = [
    ["GET", "/api/credentials"],
    ["POST", "/api/credentials", { name: "a", provider: "other", value: "bbbbbbbbbbbbbbbb" }],
    ["PUT", "/api/credentials/c1", { value: "x-value-123456" }],
    ["PATCH", "/api/credentials/c1", { note: "n" }],
    ["DELETE", "/api/credentials/c1"],
    ["POST", "/api/credentials/c1/test"],
    ["POST", "/api/credentials/backup", { to: "/tmp/never-written.dpbackup", passphrase: "a long enough passphrase" }],
    ["POST", "/api/credentials/restore", { from: "/tmp/never-there.dpbackup", passphrase: "a long enough passphrase" }],
  ];
  const stub = (async () => {
    throw new Error("a request that is refused must not reach the provider");
  }) as never;

  async function refusedEverywhere(c: Client, who: string) {
    for (const [method, url, body] of routes) {
      const r = await c.req(method, url, body);
      expect(r.status, `${who} ${method} ${url}`).toBe(403);
    }
  }

  it("a single project: an engineer and a viewer are refused every credentials route; an architect is not", async () => {
    const dir = demoDir();
    const { keys } = freshKeys();
    const c = client(dir, { users: true, keys, fetch: stub });
    const arch = await c.as("architect");
    await ok(arch.post("/api/credentials", { name: "c1", provider: "other", value: "bbbbbbbbbbbbbbbb" }));
    await refusedEverywhere(await c.as("engineer"), "engineer");
    await refusedEverywhere(await c.as("viewer"), "viewer");
    expect((await ok(arch.get("/api/credentials"))).credentials).toHaveLength(1);
    expect((await arch.post("/api/credentials/missing/test")).status).toBe(404);
  });

  it("a hub: an engineer and a viewer are refused every credentials route; an architect is not", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir);
    const { keys } = freshKeys();
    const c = new Client("", {}, createHubApp(dir, { keys, fetch: stub }).app);
    const arch = await c.as("architect");
    await ok(arch.post("/api/credentials", { name: "c1", provider: "other", value: SECRET }));
    expect(fs.existsSync(file(dir))).toBe(true);
    expect((await ok(arch.get("/api/credentials"))).credentials[0]).toMatchObject({ name: "c1", locked: false });
    await refusedEverywhere(await c.as("engineer"), "engineer");
    await refusedEverywhere(await c.as("viewer"), "viewer");
    expect(logs.join("\n")).not.toContain(SECRET);
  });

  it("HubInfo.credentials: manage for an architect, null for an engineer and a viewer, check on a read-only server with sign-in", async () => {
    const dir = demoDir();
    const c = client(dir, { users: true, keys: freshKeys().keys });
    expect((await ok((await c.as("architect")).get("/api/hub"))).credentials).toBe("manage");
    expect((await ok((await c.as("engineer")).get("/api/hub"))).credentials).toBeNull();
    expect((await ok((await c.as("viewer")).get("/api/hub"))).credentials).toBeNull();
    // Sign-in off: everyone is an architect.
    expect((await ok(client(demoDir(), { keys: freshKeys().keys }).get("/api/hub"))).credentials).toBe("manage");
  });

  it("HubInfo.credentials is check for an architect on a read-only server with sign-in, null for a viewer; list works, changes are refused", async () => {
    const ro = client(demoDir(), { users: true, readOnly: true, keys: freshKeys().keys });
    const arch = await ro.as("architect");
    expect((await ok(arch.get("/api/hub"))).credentials).toBe("check");
    expect((await ok((await ro.as("viewer")).get("/api/hub"))).credentials).toBeNull();
    expect((await ok(arch.get("/api/credentials"))).credentials).toEqual([]);
    expect((await arch.post("/api/credentials", { name: "a", provider: "other", value: "bbbbbbbbbbbbbbbb" })).status).toBe(403);
  });

  it("HubInfo.credentials in a hub follows the same rule", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir);
    const c = new Client("", {}, createHubApp(dir, { keys: freshKeys().keys }).app);
    expect((await ok((await c.as("architect")).get("/api/hub"))).credentials).toBe("manage");
    expect((await ok((await c.as("viewer")).get("/api/hub"))).credentials).toBeNull();
  });

  it("a read-only server refuses changes", async () => {
    const c = client(demoDir(), { readOnly: true, keys: freshKeys().keys });
    expect((await c.post("/api/credentials", { name: "b", value: "c" })).status).toBe(403);
  });
});

// ------------------------------------------------------------------ the command line

const tsx = path.resolve("node_modules", ".bin", "tsx");
/** Run `dp credentials ...` with its own key folder (never the real home folder). */
function dp(o: { xdg: string; env?: Record<string, string> }, input: string | undefined, ...args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, XDG_CONFIG_HOME: o.xdg, ...o.env };
  if (!o.env?.DP_SECRET_KEY) delete env.DP_SECRET_KEY;
  return spawnSync(tsx, ["src/cli.ts", "credentials", ...args], { encoding: "utf-8", input, env: env as NodeJS.ProcessEnv });
}

describe("dp credentials", () => {
  it("add / list / rotate / remove, the value from standard input, no value or hint ever printed", () => {
    const dir = tmpDir();
    const xdg = tmpDir();
    const run = (input: string | undefined, ...args: string[]) => dp({ xdg }, input, ...args);
    const add = run(`${SECRET}\n`, "add", "gh", dir, "--provider", "github", "--scopes", "repo");
    expect(add.status, add.stderr).toBe(0);
    expect(mode(path.join(xdg, "dp", KEY_FILE))).toBe(0o600);
    const l = run(undefined, "list", dir);
    expect(l.status, l.stderr).toBe(0);
    expect(l.stdout).toContain("gh");
    expect(l.stdout).toContain("github");
    for (const out of [add.stdout + add.stderr, l.stdout + l.stderr]) {
      expect(out).not.toContain(SECRET);
      expect(out).not.toContain(LAST4);
      expect(out).not.toContain("••••");
    }
    expect(fs.readFileSync(file(dir), "utf-8")).not.toContain(SECRET);
    expect(run("x", "add", "gh", dir).status).toBe(1); // a duplicate
    expect(run("a-new-value-0000\n", "rotate", "gh", dir).status).toBe(0);
    expect(new CredentialStore(dir, { keys: keySource({ env: null, dir: path.join(xdg, "dp") }) }).get("gh")).toBe("a-new-value-0000");
    expect(run(undefined, "remove", "gh", dir).status).toBe(0);
    expect(run(undefined, "list", dir).stdout).toContain("No credentials");
  });

  it("add refuses a legacy provider, and a provider that does not exist", () => {
    const dir = tmpDir();
    const xdg = tmpDir();
    for (const p of ["jira", "nope"]) {
      const r = dp({ xdg }, "value-0123456789\n", "add", "x", dir, "--provider", p);
      expect(r.status, p).toBe(1);
      expect(r.stderr).not.toContain("value-0123456789");
    }
    expect(fs.existsSync(file(dir))).toBe(false);
  });

  it("DP_SECRET_KEY wins and makes no key file", () => {
    const dir = tmpDir();
    const xdg = tmpDir();
    const r = dp({ xdg, env: { DP_SECRET_KEY: "from the environment" } }, `${SECRET}\n`, "add", "gh", dir, "--provider", "github");
    expect(r.status, r.stderr).toBe(0);
    expect(fs.existsSync(path.join(xdg, "dp"))).toBe(false);
    expect(new CredentialStore(dir, { keys: fixedKey("from the environment") }).get("gh")).toBe(SECRET);
  });

  it("a key file with the wrong mode: list names it, shows the values locked and exits 0; add exits 1", () => {
    const dir = tmpDir();
    const xdg = tmpDir();
    expect(dp({ xdg }, `${SECRET}\n`, "add", "gh", dir, "--provider", "github").status).toBe(0);
    const keyFile = path.join(xdg, "dp", KEY_FILE);
    fs.chmodSync(keyFile, 0o644);
    const l = dp({ xdg }, undefined, "list", dir);
    expect(l.stdout).toContain("locked");
    expect(l.stderr).toContain(keyFile);
    const a = dp({ xdg }, "another-value-1234\n", "add", "two", dir, "--provider", "other");
    expect(a.status).toBe(1);
    expect(a.stderr).toContain(keyFile);
    expect(JSON.parse(fs.readFileSync(file(dir), "utf-8")).credentials).toHaveLength(1);
  });
});

describe("the locked check is remembered", () => {
  afterEach(() => vi.restoreAllMocks());

  it("list() twice opens each value once; a rotated value is checked again", () => {
    const { keys } = freshKeys();
    const store = new CredentialStore(tmpDir(), { keys });
    for (const n of ["a", "b", "c"]) store.add({ name: n, provider: "anthropic", value: OLD + n });
    const spy = vi.spyOn(crypto, "scryptSync");
    store.list();
    store.list();
    expect(spy).toHaveBeenCalledTimes(3);
    store.rotate("b", "sk-ant-api03-NEWVALUE0123456789abcdefghijk");
    spy.mockClear();
    expect(store.list().credentials.every((c) => !c.locked)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("has() opens nothing", () => {
    const { keys } = freshKeys();
    const store = new CredentialStore(tmpDir(), { keys });
    store.add({ name: "a", provider: "anthropic", value: OLD });
    const spy = vi.spyOn(crypto, "scryptSync");
    expect([store.has("a"), store.has("zz")]).toEqual([true, false]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("a provider change with a key file dp refuses says why, not 'locked'", () => {
    const { keys, dir, keyFile } = freshKeys();
    const root = tmpDir();
    const store = new CredentialStore(root, { keys });
    store.add({ name: "a", provider: "anthropic", value: OLD });
    fs.chmodSync(keyFile, 0o644);
    const again = new CredentialStore(root, { keys: keySource({ env: null, dir }) });
    expect(() => again.update("a", { provider: "openai" })).toThrow(keyFile);
    expect(() => again.update("a", { provider: "openai" })).not.toThrow(/is locked/);
  });
});
