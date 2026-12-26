/** The host of a saved git token (SEC-06, DRF-07): sealed in with the value, its defaults, what a rotation, an update and a backup do with it, and Test connection for a git token. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testCredential } from "../../src/assistant/connectionTest.js";
import { confirmationFor, readBackup, restoreBackup, restorePlan, writeBackup, type BackupPayload } from "../../src/core/credentialBackup.js";
import { CredentialStore, fixedKey, openText, sealText, type StoredCredential } from "../../src/core/credentials.js";
import type { testGitToken } from "../../src/core/gitPush.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { NO_TOKEN_HOST } from "../../src/shared/gitTokens.js";
import { hostHint, hostProblem } from "../../ui/src/common/credentialText.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

const KEY = "a fixed test key";
const TOKEN = "ghp_PLANTEDsecretVALUE1234567890abcd";
const PASS = "correct horse battery staple";
const keys = fixedKey(KEY);
const file = (dir: string) => path.join(dir, ".dp", "credentials.json");
const entries = (dir: string): StoredCredential[] => JSON.parse(fs.readFileSync(file(dir), "utf-8")).credentials;

/** An entry as a dp from before Wave 17c wrote it: no host, and sealed with the name and the provider. */
const oldEntry = (name: string, provider: StoredCredential["provider"], secret = KEY): StoredCredential => ({
  name,
  provider,
  scopes: ["repo"],
  note: "",
  created: "2026-01-01T00:00:00.000Z",
  updated: "2026-01-01T00:00:00.000Z",
  lastUsed: null,
  value: sealText(secret, `${name}\0${provider}`, TOKEN),
});

function storeOf(list: unknown[] = []): { s: CredentialStore; dir: string; write(list: unknown[]): void } {
  const dir = tmpDir();
  const write = (l: unknown[]) => {
    fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
    fs.writeFileSync(file(dir), JSON.stringify({ version: 1, credentials: l }));
  };
  if (list.length) write(list);
  return { s: new CredentialStore(dir, { keys }), dir, write };
}
const info = (s: CredentialStore, name = "gh") => s.list().credentials.find((c) => c.name === name)!;

describe("an entry from an older dp", () => {
  it("opens as before, has no host, and none is made up when it is read or written", () => {
    const { s, dir } = storeOf([oldEntry("gh", "github"), oldEntry("gl", "gitlab"), oldEntry("ot", "other"), oldEntry("llm", "anthropic"), oldEntry("ci", "jira")]);
    for (const name of ["gh", "gl", "ot", "llm", "ci"]) {
      expect(s.peek(name), name).toBe(TOKEN);
      expect(info(s, name).locked, name).toBe(false);
      expect(info(s, name), name).not.toHaveProperty("host");
      expect(s.forGit(name), name).toBeNull();
    }
    const before = entries(dir);
    expect(s.get("gh")).toBe(TOKEN); // writes the "last used" stamp
    expect(s.recordTest("gl", "works", s.seal("gl"))).toBe(true);
    s.update("ot", { note: "still the same" });
    expect(entries(dir).map((e) => e.value)).toEqual(before.map((e) => e.value));
    expect(entries(dir).some((e) => "host" in e)).toBe(false);
  });

  it("an entry with a host is bound to its name, provider and host; one without to its name and provider only", () => {
    const { s, dir } = storeOf();
    s.add({ name: "gh", provider: "github", value: TOKEN });
    s.add({ name: "ot", provider: "other", value: TOKEN });
    const [gh, ot] = entries(dir);
    expect(openText(KEY, "gh\0github\0github.com", gh!.value)).toBe(TOKEN);
    expect(openText(KEY, "gh\0github", gh!.value)).toBeNull();
    expect(openText(KEY, "ot\0other", ot!.value)).toBe(TOKEN);
  });
});

describe("a host changed in the file by hand", () => {
  const locked = (s: CredentialStore, name = "gh") => [s.peek(name), s.get(name), s.list().credentials.find((c) => c.name === name)!.locked];

  it("locks the entry, also in a store that opened it before: changed, taken away, or no text", () => {
    const { s, dir, write } = storeOf();
    s.add({ name: "gh", provider: "github", value: TOKEN });
    const [entry] = entries(dir);
    expect(info(s)).toMatchObject({ host: "github.com", locked: false }); // the answer is remembered
    const without: Partial<StoredCredential> = { ...entry! };
    delete without.host;
    for (const changed of [{ ...entry, host: "evil.example" }, without, ...[["github.com"], null, "", 5, {}, "GitHub.com", "github.com\0"].map((host) => ({ ...entry, host }))]) {
      write([changed]);
      expect(locked(s), JSON.stringify(changed)).toEqual([null, null, true]);
    }
    write([entry]);
    expect(s.peek("gh")).toBe(TOKEN);
  });

  it("locks an entry that had none, whatever the provider", () => {
    for (const provider of ["github", "gitlab", "other", "anthropic", "jira"] as const) {
      const old = oldEntry("gh", provider);
      const { s, write } = storeOf([old]);
      expect(info(s).locked).toBe(false);
      write([{ ...old, host: "github.com" }]);
      expect(locked(s), provider).toEqual([null, null, true]);
    }
  });

  it("cannot be hidden in another field: the parts that are sealed in never stand for others", () => {
    const { s, dir, write } = storeOf();
    s.add({ name: "gh", provider: "github", value: TOKEN });
    const { host, ...rest } = entries(dir)[0]!;
    write([{ ...rest, provider: `github\0${host}` }]);
    expect(locked(s)).toEqual([null, null, true]);
    write([{ ...rest, name: "gh\0github", provider: host }]);
    expect(locked(s, "gh\0github")).toEqual([null, null, true]);
    const old = oldEntry("gh", "github");
    write([{ ...old, name: "", provider: "gh", host: "github" }]);
    expect(locked(s, "")).toEqual([null, null, true]);
  });

  it("only a host that dp could have written is shown or given to git", () => {
    const { s, write } = storeOf();
    s.add({ name: "gh", provider: "github", value: TOKEN });
    const old = oldEntry("gh", "github");
    for (const host of ["https://github.com", "169.254.169.254", "a\u001b[31m.example", "GITHUB.com", 7]) {
      write([{ ...old, host }]);
      expect(info(s), String(host)).not.toHaveProperty("host");
      expect(s.forGit("gh"), String(host)).toBeNull();
    }
    write([{ ...oldEntry("gh", "openai"), host: "github.com" }]);
    expect(info(s)).not.toHaveProperty("host");
    expect(s.forGit("gh")).toBeNull();
  });

  it("beside a value that an older dp left plain, it is dropped and never sealed in", () => {
    const { s, dir } = storeOf([{ ...oldEntry("gh", "github"), value: TOKEN, last4: "abcd", host: "evil.example" }]);
    expect(info(s)).not.toHaveProperty("host");
    expect(s.forGit("gh")).toBeNull();
    expect(s.sealPlain()).toBe(1);
    expect(entries(dir)[0]).not.toHaveProperty("host");
    expect(openText(KEY, "gh\0github", entries(dir)[0]!.value)).toBe(TOKEN);
  });
});

describe("saving a host", () => {
  it("github and gitlab have a usual one, other has none, and what is typed is written in one form", () => {
    const cases: [string, unknown, string | undefined][] = [
      ["github", undefined, "github.com"],
      ["github", "", "github.com"],
      ["github", " ", "github.com"],
      ["gitlab", undefined, "gitlab.com"],
      ["gitlab", "Git.Example.ORG", "git.example.org"],
      ["github", " git.example.org:443 ", "git.example.org"],
      ["other", "git.example.org:8443", "git.example.org:8443"],
      ["other", undefined, undefined],
      ["other", null, undefined],
      ["anthropic", undefined, undefined],
      ["anthropic", "", undefined],
    ];
    for (const [provider, host, expected] of cases) {
      const { s } = storeOf();
      s.add({ name: "gh", provider, host, value: TOKEN });
      expect(info(s).host, `${provider} ${String(host)}`).toBe(expected);
      expect(s.peek("gh")).toBe(TOKEN);
      expect(s.forGit("gh")).toEqual(expected ? { provider, host: expected } : null);
    }
  });

  it("refuses what is no host, and a host for a credential that is no git token; nothing is saved", () => {
    const { s, dir } = storeOf();
    for (const host of ["https://github.com", "github.com/team", "user@github.com", "169.254.169.254", "metadata.google.internal", "0.0.0.0", "a b", "-x", "github.com:0", 7, ["github.com"]]) {
      expect(() => s.add({ name: "gh", provider: "github", host, value: TOKEN }), String(host)).toThrow(ModelError);
    }
    for (const provider of ["anthropic", "openai", "ollama", "openai-compatible"]) {
      expect(() => s.add({ name: "gh", provider, host: "github.com", value: TOKEN }), provider).toThrow("Only a git token has a host. Its provider is one of: github, gitlab, other.");
    }
    expect(fs.existsSync(file(dir))).toBe(false);
  });

  it("a rotation keeps the host, takes a typed one, and gives a token without one the usual one", () => {
    const { s } = storeOf([oldEntry("old-gh", "github"), oldEntry("old-other", "other"), oldEntry("llm", "openai"), oldEntry("ci", "jira")]);
    s.add({ name: "gh", provider: "github", host: "ghe.example.org", value: TOKEN });
    s.rotate("gh", "second-value-1234");
    expect([info(s).host, s.peek("gh")]).toEqual(["ghe.example.org", "second-value-1234"]);
    s.rotate("gh", "third-value-1234", "github.com");
    expect([info(s).host, s.peek("gh")]).toEqual(["github.com", "third-value-1234"]);
    s.rotate("old-gh", "fourth-value-1234");
    expect(s.forGit("old-gh")).toEqual({ provider: "github", host: "github.com" });
    expect(s.peek("old-gh")).toBe("fourth-value-1234");
    s.rotate("old-other", "fifth-value-1234");
    expect(s.forGit("old-other")).toBeNull();
    s.rotate("old-other", "sixth-value-1234", "git.example.org");
    expect(s.forGit("old-other")).toEqual({ provider: "other", host: "git.example.org" });
    for (const name of ["llm", "ci"]) {
      expect(() => s.rotate(name, "seventh-value-1234", "github.com"), name).toThrow(/Only a git token/);
      s.rotate(name, "seventh-value-1234");
      expect(info(s, name), name).not.toHaveProperty("host");
      expect(s.peek(name), name).toBe("seventh-value-1234");
    }
    expect(() => s.rotate("gh", "x-value-1234", "https://github.com")).toThrow(/host alone/);
    expect(s.peek("gh")).toBe("third-value-1234");
  });

  it("a rotation of a locked token does not seal in a host that nobody can check, unless it is the usual one", () => {
    const { s, dir, write } = storeOf();
    s.add({ name: "gh", provider: "github", value: TOKEN });
    const [entry] = entries(dir);
    write([{ ...entry, host: "evil.example" }]);
    const before = fs.readFileSync(file(dir), "utf-8");
    expect(() => s.rotate("gh", "new-value-123456")).toThrow('"gh" is locked, so dp cannot tell which host it was for. Give the host with the new value.');
    expect(fs.readFileSync(file(dir), "utf-8")).toBe(before);
    s.rotate("gh", "new-value-123456", "github.com");
    expect([info(s).host, info(s).locked, s.peek("gh")]).toEqual(["github.com", false, "new-value-123456"]);
    // Sealed with another key, and for the usual host: rotated as before.
    const other = new CredentialStore(dir, { keys: fixedKey("another key") });
    other.rotate("gh", "newer-value-12345");
    expect(other.peek("gh")).toBe("newer-value-12345");
    expect(info(other).host).toBe("github.com");
  });

  it("an update never changes the host", () => {
    const { s } = storeOf();
    s.add({ name: "gh", provider: "github", value: TOKEN });
    for (const host of ["ghe.example.org", "github.com", "", null]) {
      expect(() => s.update("gh", { host, note: "x" }), String(host)).toThrow("The host of a token is saved with its value. Type the token again to give it another host.");
    }
    s.update("gh", { note: "for the push", scopes: "repo" });
    expect(info(s)).toMatchObject({ note: "for the push", scopes: ["repo"], host: "github.com", locked: false });
  });

  it("a provider change keeps a host that goes with it, and is refused when it would change or drop it", () => {
    const change = (from: string, host: string | undefined, to: string) => {
      const { s } = storeOf();
      s.add({ name: "gh", provider: from, host, value: TOKEN });
      s.update("gh", { provider: to });
      expect(s.peek("gh")).toBe(TOKEN);
      return s.forGit("gh");
    };
    expect(change("github", undefined, "other")).toEqual({ provider: "other", host: "github.com" });
    expect(change("other", "github.com", "github")).toEqual({ provider: "github", host: "github.com" });
    expect(change("other", "git.example.org", "gitlab")).toEqual({ provider: "gitlab", host: "git.example.org" });
    expect(change("other", undefined, "github")).toBeNull(); // no host is made up for it
    expect(change("other", undefined, "openai")).toBeNull();
    expect(() => change("github", undefined, "gitlab")).toThrow('"gh" is a token for github.com, which does not go with the provider gitlab. Remove it, and add it again with its value.');
    expect(() => change("gitlab", undefined, "github")).toThrow(/a token for gitlab\.com/);
    expect(() => change("gitlab", "git.example.org", "anthropic")).toThrow(/does not go with the provider anthropic/);
  });
});

describe("backup and restore", () => {
  const outFile = () => path.join(tmpDir(), "creds.dpbackup");
  const backup = (s: CredentialStore) => {
    const to = outFile();
    writeBackup(s, to, PASS, null);
    return to;
  };
  const restore = (s: CredentialStore, payload: BackupPayload, confirm?: string[]) =>
    restoreBackup(s, payload, { confirm, currentBmoText: null, checkBmo: () => undefined, writeBmo: () => undefined });
  /** A backup file with these entries, as another dp could have written it. */
  const madeOf = (credentials: unknown[]): string => {
    const to = outFile();
    const payload = { key: { from: "environment", secret: KEY }, credentials: { version: 1, credentials }, bmo: null };
    fs.writeFileSync(
      to,
      JSON.stringify({ format: "dp-credentials-backup", version: 1, created: "2026-01-01T00:00:00.000Z", sealed: sealText(PASS, "dp-credentials-backup\0" + "1", JSON.stringify(payload)) }),
    );
    return to;
  };

  it("brings the host back, under the same key and under another one, and needs no confirmation the second time", () => {
    const { s } = storeOf([oldEntry("old", "github")]);
    s.add({ name: "gh", provider: "github", host: "ghe.example.org:8443", value: TOKEN });
    s.add({ name: "ot", provider: "other", value: "no-host-value-1234" });
    const payload = readBackup(backup(s), PASS);
    for (const key of [keys, fixedKey("another key")]) {
      const b = new CredentialStore(tmpDir(), { keys: key });
      expect(restore(b, payload).plan).toMatchObject({ add: ["gh", "old", "ot"], skipped: [] });
      expect(b.forGit("gh")).toEqual({ provider: "github", host: "ghe.example.org:8443" });
      expect([b.peek("gh"), b.peek("ot"), b.peek("old")]).toEqual([TOKEN, "no-host-value-1234", TOKEN]);
      expect([b.forGit("ot"), b.forGit("old")]).toEqual([null, null]);
      expect(restorePlan(b, payload, null)).toEqual({ add: [], replace: [], skipped: [], bmoSettings: "none" });
    }
  });

  it("a backup from an older dp, without a host anywhere, reads and restores as before", () => {
    const to = madeOf([oldEntry("gh", "github"), oldEntry("llm", "anthropic")]);
    const { s } = storeOf();
    expect(restore(s, readBackup(to, PASS)).plan.add).toEqual(["gh", "llm"]);
    expect([s.peek("gh"), s.peek("llm"), s.forGit("gh")]).toEqual([TOKEN, TOKEN, null]);
  });

  it("the same token for another host counts as another entry: it is replaced only with a yes", () => {
    const { s } = storeOf();
    s.add({ name: "gh", provider: "github", value: TOKEN });
    const b = storeOf().s;
    b.add({ name: "gh", provider: "github", host: "ghe.example.org", value: TOKEN });
    const payload = readBackup(backup(s), PASS);
    const plan = restorePlan(b, payload, null);
    expect(plan.replace).toEqual(["gh"]);
    expect(() => restore(b, payload)).toThrow(/replaces "gh"/);
    expect(b.forGit("gh")!.host).toBe("ghe.example.org");
    restore(b, payload, confirmationFor(plan));
    expect(b.forGit("gh")!.host).toBe("github.com");
    // Also over an entry that has none, as an older dp saved it.
    expect(restorePlan(storeOf([oldEntry("gh", "github")]).s, payload, null).replace).toEqual(["gh"]);
  });

  it("a host that dp does not write, or one on a credential that is no git token, makes the file no backup", () => {
    for (const host of ["https://github.com", "GitHub.com", "", "169.254.169.254", 5, null, ["github.com"]]) {
      expect(() => readBackup(madeOf([{ ...oldEntry("gh", "github"), host }]), PASS), String(host)).toThrow(/not a dp credentials backup/);
    }
    expect(() => readBackup(madeOf([{ ...oldEntry("gh", "anthropic"), host: "github.com" }]), PASS)).toThrow(/not a dp credentials backup/);
  });

  it("a host that does not belong to the sealed value is skipped, not restored", () => {
    const payload = readBackup(madeOf([{ ...oldEntry("gh", "github"), host: "github.com" }, oldEntry("ok", "github")]), PASS);
    expect(restore(storeOf().s, payload).plan).toMatchObject({ add: ["ok"], skipped: ["gh"] });
  });

  it("no backup is written of an entry that would make it unreadable; it says which one", () => {
    const { s } = storeOf([oldEntry("ok", "github"), { ...oldEntry("gh", "github"), host: "GitHub.com" }]);
    const to = outFile();
    expect(() => writeBackup(s, to, PASS, null)).toThrow('The entry "gh" in .dp/credentials.json is not as dp writes it');
    expect(fs.existsSync(to)).toBe(false);
  });
});

describe("Test connection for a git token", () => {
  type GitTokenTest = typeof testGitToken;
  type Asked = Parameters<GitTokenTest>[0];
  const noFetch = () => Promise.reject(new Error("a git token is never sent with fetch"));
  /** Stands in for the test at the accepted remote. */
  function remote(answer: Awaited<ReturnType<GitTokenTest>>) {
    const asked: Asked[] = [];
    const test: GitTokenTest = async (o) => (asked.push(o), answer);
    const run = (s: CredentialStore, name = "gh") => testCredential(s, name, { fetch: noFetch, root: s.root, git: { roots: () => ["/one", "/two"], test } });
    return { asked, run };
  }
  const works = { result: "works", reason: "The remote took the token.", record: true } as const;

  it("asks with the saved host, the provider's user name and the projects in their order", async () => {
    for (const [provider, user, host] of [
      ["github", "x-access-token", "github.com"],
      ["gitlab", "oauth2", "gitlab.com"],
      ["other", "git", "git.example.org"],
    ] as const) {
      const { s } = storeOf();
      s.add({ name: "gh", provider, value: TOKEN, ...(provider === "other" ? { host } : {}) });
      const { asked, run } = remote(works);
      expect(await run(s)).toMatchObject({ name: "gh", result: "works", saved: true });
      expect(asked).toEqual([{ roots: ["/one", "/two"], name: "gh", host, user, token: TOKEN }]);
      expect(info(s).lastTested?.result).toBe("works");
      expect(info(s).lastUsed).toBeNull();
    }
  });

  it("works, refused and can't reach are answered and kept; the token is in none of it", async () => {
    for (const result of ["works", "refused", "unreachable"] as const) {
      const { s, dir } = storeOf();
      s.add({ name: "gh", provider: "github", value: TOKEN });
      const a = await remote({ result, reason: `The remote said: ${TOKEN} is odd`, record: true }).run(s);
      expect(a).toMatchObject({ result, saved: true, reason: "The remote said: [key] is odd" });
      expect(info(s).lastTested?.result).toBe(result);
      expect(JSON.stringify([a, s.list()]) + fs.readFileSync(file(dir), "utf-8")).not.toContain(TOKEN);
    }
  });

  it("an answer that says nothing about the token is not kept as last tested", async () => {
    const { s, dir } = storeOf();
    s.add({ name: "gh", provider: "github", value: TOKEN });
    const before = fs.readFileSync(file(dir), "utf-8");
    const reason = "The server answered without asking for the token, so this does not say whether the token works.";
    expect(await remote({ result: "works", reason, record: false }).run(s)).toMatchObject({ result: "works", reason, saved: false });
    expect(fs.readFileSync(file(dir), "utf-8")).toBe(before);
  });

  it("a new value was not tested: the last result goes, and one that comes after it is not kept", async () => {
    const { s } = storeOf();
    s.add({ name: "gh", provider: "github", value: TOKEN });
    expect(await remote(works).run(s)).toMatchObject({ saved: true });
    s.update("gh", { note: "the same value" });
    expect(info(s).lastTested?.result).toBe("works");
    s.rotate("gh", `${TOKEN}-2`);
    expect(info(s).lastTested).toBeNull();
    // Another person saves a new one while the old one is tested.
    const test: GitTokenTest = async () => (s.rotate("gh", `${TOKEN}-3`), works);
    expect(await testCredential(s, "gh", { fetch: noFetch, root: s.root, git: { roots: () => ["/one"], test } })).toMatchObject({ result: "works", saved: false });
    expect(info(s).lastTested).toBeNull();
  });

  it("locked: no remote is asked, also when the host was changed in the file", async () => {
    const { s, dir, write } = storeOf();
    s.add({ name: "gh", provider: "github", value: TOKEN });
    const { asked, run } = remote(works);
    expect(await run(new CredentialStore(dir, { keys: fixedKey("another key") }))).toMatchObject({ result: "locked", saved: true });
    write([{ ...entries(dir)[0], host: "evil.example" }]);
    expect(await run(s)).toMatchObject({ result: "locked" });
    expect(asked).toEqual([]);
  });

  it("no project's remote names it, or it has no host: refused with what to do, nothing kept", async () => {
    const { s } = storeOf([oldEntry("old", "github"), oldEntry("ot", "other")]);
    s.add({ name: "gh", provider: "github", value: TOKEN });
    const { asked, run } = remote(null);
    await expect(run(s)).rejects.toThrow('Choose "gh" for a project\'s remote first: dp sends a stored token only to the address it was chosen for.');
    expect(asked).toHaveLength(1);
    for (const name of ["old", "ot"]) await expect(run(s, name), name).rejects.toThrow(NO_TOKEN_HOST);
    expect(asked).toHaveLength(1);
    expect(s.list().credentials.every((c) => c.lastTested === null)).toBe(true);
  });

  it("a read-only store is tested and nothing is written", async () => {
    const { s, dir } = storeOf();
    s.add({ name: "gh", provider: "github", value: TOKEN });
    const before = fs.readFileSync(file(dir), "utf-8");
    expect(await remote(works).run(new CredentialStore(dir, { keys, readOnly: true }))).toMatchObject({ result: "works", saved: false });
    expect(fs.readFileSync(file(dir), "utf-8")).toBe(before);
  });
});

describe("the routes and the command line", () => {
  it("add and rotate take a host, a change of the other fields refuses one, and the list gives it; no answer holds a value", async () => {
    const dir = demoDir();
    const c = client(dir, { keys });
    const seen: string[] = [];
    const list = async () => {
      const r = await c.get("/api/credentials");
      seen.push(r.text);
      return r.json().credentials;
    };
    await ok(c.post("/api/credentials", { name: "gh", provider: "github", value: TOKEN }));
    await ok(c.post("/api/credentials", { name: "claude", provider: "anthropic", value: TOKEN }));
    expect((await list()).map((x: { host?: string }) => x.host)).toEqual(["github.com", undefined]);
    await ok(c.put("/api/credentials/gh", { value: `${TOKEN}2`, host: "GHE.example.org" }));
    await ok(c.put("/api/credentials/gh", { value: `${TOKEN}3` }));
    expect((await list())[0].host).toBe("ghe.example.org");
    for (const r of [
      await c.patch("/api/credentials/gh", { host: "github.com" }),
      await c.put("/api/credentials/gh", { value: TOKEN, host: "https://github.com" }),
      await c.put("/api/credentials/claude", { value: TOKEN, host: "github.com" }),
      await c.post("/api/credentials", { name: "x", provider: "other", value: TOKEN, host: "a/b" }),
    ]) {
      expect(r.status, r.text).toBe(422);
      seen.push(r.text);
    }
    expect((await list())[0].host).toBe("ghe.example.org");
    expect(seen.join("\n")).not.toContain(TOKEN);
  });

  it("dp credentials add, rotate and list", () => {
    const dir = tmpDir();
    const run = (input: string | undefined, ...args: string[]) =>
      spawnSync(path.resolve("node_modules", ".bin", "tsx"), ["src/cli.ts", "credentials", ...args], {
        encoding: "utf-8",
        input,
        env: { ...process.env, XDG_CONFIG_HOME: tmpDir(), DP_SECRET_KEY: KEY },
      });
    expect(run(TOKEN, "add", "gh", dir, "--provider", "github", "--host", "ghe.example.org").status).toBe(0);
    expect(run(TOKEN, "rotate", "gh", dir).status).toBe(0);
    const s = new CredentialStore(dir, { keys });
    expect(s.forGit("gh")!.host).toBe("ghe.example.org");
    expect(run(TOKEN, "rotate", "gh", dir, "--host", "github.com").status).toBe(0);
    expect(s.forGit("gh")!.host).toBe("github.com");
    const bad = run(TOKEN, "rotate", "gh", dir, "--host", "https://github.com");
    expect([bad.status, bad.stderr.includes("host alone")]).toEqual([1, true]);
    s.replaceEntries([oldEntry("old", "gitlab"), oldEntry("ot", "other")]);
    const l = run(undefined, "list", dir);
    const line = (name: string) => l.stdout.split("\n").find((x) => x.trim().startsWith(`${name} `))!;
    expect(line("gh")).toContain("for github.com");
    expect(line("old")).toContain(NO_TOKEN_HOST);
    expect(line("ot")).not.toContain("host");
    expect(l.stdout + l.stderr + bad.stdout + bad.stderr).not.toContain(TOKEN);
  });
});

describe("the words of the Host field", () => {
  it("says what an empty field means, and what is wrong with a typed host", () => {
    expect(hostHint("github")).toContain("Left empty, it is github.com.");
    expect(hostHint("gitlab", "git.example.org")).toContain("Left empty, it stays git.example.org.");
    expect(hostHint("other")).toContain("Leave it empty when this is not a git token.");
    expect([hostProblem(""), hostProblem("  "), hostProblem("git.example.org:8443")]).toEqual([null, null, null]);
    expect(hostProblem("https://git.example.org/team")).toContain("host alone");
  });
});
