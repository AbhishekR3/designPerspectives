/** Backup and restore of credentials (SEC-07): the key, the sealed values and .dp/bmo.json in one passphrase-protected file, written only outside projects, hubs and git folders. */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { canRun, checkSettingsText, readSettings, readSettingsText, writeSettings, writeSettingsText } from "../../src/assistant/settings.js";
import { confirmationFor, readBackup, restoreBackup, restorePlan, RestoreNeedsConfirm, writeBackup, type BackupPayload } from "../../src/core/credentialBackup.js";
import { CredentialStore, fixedKey, KEY_FILE, keySource, type KeySource } from "../../src/core/credentials.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { copyDemoHub } from "../../src/server/hub.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

const PASS = "correct horse battery staple";
const V1 = "sk-ant-api03-FIRSTVALUE0123456789abcdefghij";
const V2 = "sk-openai-SECONDVALUE0123456789klmnopqrst";
const mode = (p: string) => fs.statSync(p).mode & 0o777;
const BMO = { enabled: true, backend: "direct", provider: "anthropic", credential: "claude", model: "claude-sonnet-5-5" };

/** A project folder with its own key folder. */
function machine(keys?: KeySource) {
  const root = tmpDir();
  const keyDir = path.join(tmpDir(), "dp");
  const ks = keys ?? keySource({ env: null, dir: keyDir });
  return { root, keyDir, keyFile: path.join(keyDir, KEY_FILE), keys: ks, store: new CredentialStore(root, { keys: ks }) };
}
type Machine = ReturnType<typeof machine>;

/** A machine with two credentials and BMO settings that use one of them. */
function source(keys?: KeySource): Machine {
  const m = machine(keys);
  m.store.add({ name: "claude", provider: "anthropic", scopes: ["models"], note: "for BMO", value: V1 });
  m.store.add({ name: "gpt", provider: "openai", value: V2 });
  writeSettings(m.root, BMO);
  return m;
}
const outFile = () => path.join(tmpDir(), "backups", "creds.dpbackup");
const backup = (m: Machine, to = outFile(), pass = PASS) => (writeBackup(m.store, to, pass, readSettingsText(m.root)), to);
const restore = (m: Machine, payload: BackupPayload, confirm?: string[]) =>
  restoreBackup(m.store, payload, { confirm, currentBmoText: readSettingsText(m.root), checkBmo: checkSettingsText, writeBmo: (t) => writeSettingsText(m.root, t) });

/** Every file under `dirs` with its content and mode, to see that nothing changed. */
function snapshot(...dirs: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    if (!fs.existsSync(d)) return void (out[d] = "(missing)");
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[p] = `${(fs.statSync(p).mode & 0o777).toString(8)}:${fs.readFileSync(p).toString("base64")}`;
    }
    out[d + "/"] = (fs.statSync(d).mode & 0o777).toString(8);
  };
  dirs.forEach(walk);
  return out;
}

describe("a backup restores a fresh machine", () => {
  it("brings back the key file (byte for byte, 0600 in 0700), the values and .dp/bmo.json, and BMO can run", () => {
    const a = source();
    const to = backup(a);
    const b = machine();
    expect(fs.existsSync(b.keyFile)).toBe(false);
    const answer = restore(b, readBackup(to, PASS));
    expect(answer.keyInstalled).toBe(true);
    expect(answer.plan).toMatchObject({ add: ["claude", "gpt"], replace: [], skipped: [], bmoSettings: "add" });
    expect(fs.readFileSync(b.keyFile).equals(fs.readFileSync(a.keyFile))).toBe(true);
    expect(mode(b.keyFile)).toBe(0o600);
    expect(mode(b.keyDir)).toBe(0o700);
    const again = new CredentialStore(b.root, { keys: keySource({ env: null, dir: b.keyDir }) });
    expect(again.get("claude")).toBe(V1);
    expect(again.get("gpt")).toBe(V2);
    expect(again.list().credentials[0]).toMatchObject({ name: "claude", provider: "anthropic", scopes: ["models"], note: "for BMO", locked: false });
    expect(fs.readFileSync(path.join(b.root, ".dp", "bmo.json"), "utf-8")).toBe(fs.readFileSync(path.join(a.root, ".dp", "bmo.json"), "utf-8"));
    expect(canRun(readSettings(b.root), again)).toEqual({ ok: true });
    expect(mode(path.join(b.root, ".dp", "credentials.json"))).toBe(0o600);
    // The sealed values were kept as sealed: the same ciphertext as in the source.
    const sealed = (m: Machine) => JSON.parse(fs.readFileSync(path.join(m.root, ".dp", "credentials.json"), "utf-8")).credentials.map((c: { value: { data: string } }) => c.value.data);
    expect(sealed(b)).toEqual(sealed(a));
  });

  it("into a store with another key: the values are sealed again under that key, and what was there still opens", () => {
    const a = source();
    const to = backup(a);
    const b = machine();
    b.store.add({ name: "mine", provider: "github", value: "ghp_myownvalue000000" });
    const keyBefore = fs.readFileSync(b.keyFile);
    const answer = restore(b, readBackup(to, PASS));
    expect(answer.keyInstalled).toBe(false);
    expect(fs.readFileSync(b.keyFile).equals(keyBefore)).toBe(true);
    expect(fs.readFileSync(b.keyFile).equals(fs.readFileSync(a.keyFile))).toBe(false);
    expect(b.store.get("claude")).toBe(V1);
    expect(b.store.get("gpt")).toBe(V2);
    expect(b.store.get("mine")).toBe("ghp_myownvalue000000"); // an existing value is never re-keyed
    expect(b.store.list().credentials.every((c) => !c.locked)).toBe(true);
  });

  it("a backup made under DP_SECRET_KEY restores onto a machine with a key file: sealed again under this machine's key", () => {
    const a = source(fixedKey("the environment secret"));
    const to = backup(a);
    const b = machine();
    const answer = restore(b, readBackup(to, PASS));
    expect(answer.keyInstalled).toBe(false);
    expect(b.store.get("claude")).toBe(V1);
    expect(b.store.get("gpt")).toBe(V2);
    expect(fs.readFileSync(b.keyFile, "utf-8")).not.toContain("the environment secret");
    expect(canRun(readSettings(b.root), b.store)).toEqual({ ok: true });
  });

  it("a backup made from a key file restores onto a machine that uses DP_SECRET_KEY: no key file is made", () => {
    const a = source();
    const to = backup(a);
    const b = machine(fixedKey("the other secret"));
    const answer = restore(b, readBackup(to, PASS));
    expect(answer.keyInstalled).toBe(false);
    expect(fs.existsSync(b.keyFile)).toBe(false);
    expect(b.store.get("claude")).toBe(V1);
  });

  it("an empty store with no key yet is backed up without one, and restores nothing but the BMO settings", () => {
    const a = machine();
    writeSettings(a.root, BMO);
    const to = backup(a);
    expect(fs.existsSync(a.keyFile)).toBe(false);
    const b = machine();
    const answer = restore(b, readBackup(to, PASS));
    expect(answer.plan).toMatchObject({ add: [], replace: [], bmoSettings: "add" });
    expect(fs.existsSync(b.keyFile)).toBe(false);
  });
});

describe("the bundle", () => {
  it("is a 0600 file that holds no name, value, provider, scope, note, setting or key in clear", () => {
    const a = source();
    const to = backup(a);
    expect(mode(to)).toBe(0o600);
    const text = fs.readFileSync(to, "utf-8");
    const secret = fs.readFileSync(a.keyFile, "utf-8").trim();
    const doc = JSON.parse(text);
    expect(Object.keys(doc).sort()).toEqual(["created", "format", "sealed", "version"]);
    // The sealed fields are base64 only, so nothing can be in clear there; a short word such as "gpt" turns up in random
    // base64 by chance (about one run in a hundred), so short words are looked for outside the sealed fields.
    for (const k of ["salt", "iv", "tag", "data"]) expect(doc.sealed[k], k).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    const clear = JSON.stringify({ ...doc, sealed: { ...doc.sealed, salt: "", iv: "", tag: "", data: "" } });
    for (const part of [V1, V2, V1.slice(-6), "claude", "gpt", "anthropic", "openai", "models", "for BMO", "claude-sonnet", "backend", secret, secret.slice(0, 20), PASS]) {
      expect(part.length >= 8 ? text : clear, part).not.toContain(part);
    }
  });

  it("writes missing parent folders; two backups of one store are different files", () => {
    const a = source();
    const one = backup(a);
    const two = backup(a);
    expect(fs.readFileSync(one, "utf-8")).not.toBe(fs.readFileSync(two, "utf-8"));
  });

  it("a backup of a store with a plain value from an older dp holds it sealed", () => {
    const m = machine();
    fs.mkdirSync(path.join(m.root, ".dp"));
    fs.writeFileSync(
      path.join(m.root, ".dp", "credentials.json"),
      JSON.stringify({ version: 1, credentials: [{ name: "old", provider: "anthropic", scopes: [], note: "", created: "x", updated: "x", lastUsed: null, value: V1, last4: "ghij" }] }),
    );
    const to = backup(m);
    expect(fs.readFileSync(to, "utf-8")).not.toContain(V1);
    expect(readBackup(to, PASS).credentials.credentials[0]!.value).toMatchObject({ alg: "aes-256-gcm" });
    expect(fs.readFileSync(path.join(m.root, ".dp", "credentials.json"), "utf-8")).not.toContain(V1);
  });
});

describe("a failed restore writes nothing", () => {
  it("a wrong passphrase", () => {
    const to = backup(source());
    const b = machine();
    const before = snapshot(b.root, b.keyDir);
    expect(() => readBackup(to, "not the right passphrase")).toThrow(ModelError);
    expect(() => readBackup(to, "")).toThrow(ModelError);
    expect(snapshot(b.root, b.keyDir)).toEqual(before);
  });

  it("a tampered bundle (one byte of the data), a changed header and a foreign file", () => {
    const to = backup(source());
    const doc = JSON.parse(fs.readFileSync(to, "utf-8"));
    const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);
    const cases: Record<string, (d: any) => void> = {
      data: (d) => (d.sealed.data = flip(d.sealed.data)),
      tag: (d) => (d.sealed.tag = flip(d.sealed.tag)),
      salt: (d) => (d.sealed.salt = flip(d.sealed.salt)),
      version: (d) => (d.version = 2),
      format: (d) => (d.format = "other"),
    };
    const b = machine();
    const before = snapshot(b.root, b.keyDir);
    for (const [what, change] of Object.entries(cases)) {
      const copy = structuredClone(doc);
      change(copy);
      const f = path.join(tmpDir(), "x.dpbackup");
      fs.writeFileSync(f, JSON.stringify(copy));
      expect(() => readBackup(f, PASS), what).toThrow(/Wrong passphrase, or this file is not a dp credentials backup/);
    }
    const junk = path.join(tmpDir(), "junk");
    fs.writeFileSync(junk, "not json");
    expect(() => readBackup(junk, PASS)).toThrow(ModelError);
    expect(() => readBackup(path.join(tmpDir(), "missing"), PASS)).toThrow(/no file/i);
    expect(snapshot(b.root, b.keyDir)).toEqual(before);
  });

  it("a wrong passphrase over the API answers 422 without changing the target", async () => {
    const to = backup(source());
    const dir = demoDir();
    const keyDir = path.join(tmpDir(), "dp");
    const c = client(dir, { keys: keySource({ env: null, dir: keyDir }) });
    const before = snapshot(dir, keyDir);
    const r = await c.post("/api/credentials/restore", { from: to, passphrase: "wrong passphrase here" });
    expect(r.status).toBe(422);
    expect(snapshot(dir, keyDir)).toEqual(before);
  });
});

describe("BMO settings in a backup are checked before anything is written", () => {
  /** A backup whose bmo.json text is not valid (made without the check, as an older dp or a hand edit could). */
  function badBundle() {
    const m = source();
    fs.writeFileSync(path.join(m.root, ".dp", "bmo.json"), JSON.stringify({ enabled: true, provider: "nope" }));
    const to = outFile();
    writeBackup(m.store, to, PASS, readSettingsText(m.root));
    return to;
  }

  it("restore stops before writing the credentials or the key", () => {
    const to = badBundle();
    const b = machine();
    const before = snapshot(b.root, b.keyDir);
    expect(() => restore(b, readBackup(to, PASS))).toThrow(/BMO settings in this backup are not valid/);
    expect(snapshot(b.root, b.keyDir)).toEqual(before);
  });

  it("the route answers 422, not 500, and changes nothing", async () => {
    const to = badBundle();
    const dir = demoDir();
    const keyDir = path.join(tmpDir(), "dp");
    const c = client(dir, { keys: keySource({ env: null, dir: keyDir }) });
    const before = snapshot(dir, keyDir);
    const r = await c.post("/api/credentials/restore", { from: to, passphrase: PASS });
    expect(r.status).toBe(422);
    expect(snapshot(dir, keyDir)).toEqual(before);
  });

  it("restoring twice reports the settings as the same the second time (the bytes are kept)", () => {
    const a = source();
    const to = backup(a);
    const b = machine();
    const payload = readBackup(to, PASS);
    restore(b, payload);
    expect(readSettingsText(b.root)).toBe(payload.bmo);
    expect(restorePlan(b.store, payload, readSettingsText(b.root)).bmoSettings).toBe("same");
  });

  it("a backup of an invalid .dp/bmo.json is refused, naming the file, and writes nothing", async () => {
    const m = source();
    fs.writeFileSync(path.join(m.root, ".dp", "bmo.json"), "{ not json");
    const to = outFile();
    expect(() => writeBackup(m.store, to, PASS, readSettingsText(m.root), checkSettingsText)).toThrow(/\.dp\/bmo\.json/);
    expect(fs.existsSync(to)).toBe(false);
    const dir = demoDir();
    fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), "{ not json");
    const c = client(dir, { keys: machine().keys });
    expect((await c.post("/api/credentials/backup", { to: outFile(), passphrase: PASS })).status).toBe(422);
  });

  it("a FIFO as the backup file is refused at once", () => {
    const p = path.join(tmpDir(), "pipe");
    try {
      execFileSync("mkfifo", [p]);
    } catch {
      return; // no mkfifo here
    }
    expect(() => readBackup(p, PASS)).toThrow(/not a regular file/);
  });
});

describe("where a backup may be written", () => {
  const git = (cwd: string) => expect(spawnSync("git", ["init", "-q"], { cwd }).status).toBe(0);

  /** Every place a backup must be refused: the folder itself, a folder that does not exist yet inside it, a link into it. */
  function refusedUnder(inside: string, what: string) {
    const m = source();
    const link = path.join(tmpDir(), "link");
    fs.symlinkSync(inside, link);
    const targets = [path.join(inside, "creds.dpbackup"), path.join(inside, "new", "deeper", "creds.dpbackup"), path.join(link, "creds.dpbackup"), path.join(link, "not-yet", "creds.dpbackup")];
    for (const t of targets) {
      expect(() => writeBackup(m.store, t, PASS, null), `${what}: ${t}`).toThrow(/never committed|inside a project/);
      expect(fs.existsSync(t)).toBe(false);
    }
    expect(fs.existsSync(path.join(inside, "new"))).toBe(false);
    expect(fs.existsSync(path.join(inside, "not-yet"))).toBe(false);
  }

  it("not inside a project", () => refusedUnder(demoDir(), "project"));
  it("not inside a hub", () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    refusedUnder(hub, "hub");
  });
  it("not inside a project folder below one (a sub folder of the project)", () => {
    const d = demoDir();
    fs.mkdirSync(path.join(d, "sub"));
    refusedUnder(path.join(d, "sub"), "sub folder of a project");
  });
  it("not inside a git working tree", () => {
    const d = tmpDir();
    git(d);
    refusedUnder(d, "git");
    const sub = path.join(d, "a", "b");
    fs.mkdirSync(sub, { recursive: true });
    refusedUnder(sub, "git sub folder");
  });
  it("not inside a project's .dp folder", () => {
    const d = demoDir();
    fs.mkdirSync(path.join(d, ".dp"), { recursive: true });
    refusedUnder(path.join(d, ".dp"), "project .dp");
  });

  it("not a relative path, not the root, not an existing file, not a link to an existing file", () => {
    const m = source();
    for (const t of ["creds.dpbackup", "./creds.dpbackup", "../creds.dpbackup", "", "/"]) expect(() => writeBackup(m.store, t, PASS, null), t).toThrow(/absolute path/);
    const existing = path.join(tmpDir(), "have.dpbackup");
    fs.writeFileSync(existing, "mine");
    expect(() => writeBackup(m.store, existing, PASS, null)).toThrow(/already exists/);
    const link = path.join(tmpDir(), "link.dpbackup");
    fs.symlinkSync(existing, link);
    expect(() => writeBackup(m.store, link, PASS, null)).toThrow(/already exists/);
    expect(fs.readFileSync(existing, "utf-8")).toBe("mine");
  });

  it("a folder outside any project is fine, even a deep new one", () => {
    const m = source();
    const t = path.join(tmpDir(), "a", "b", "c", "creds.dpbackup");
    expect(writeBackup(m.store, t, PASS, null)).toMatchObject({ path: fs.realpathSync(path.dirname(t)) + "/creds.dpbackup", credentials: 2, bmoSettings: false });
  });

  it("a read-only store cannot be backed up", () => {
    const m = source();
    const ro = new CredentialStore(m.root, { keys: m.keys, readOnly: true });
    expect(() => writeBackup(ro, outFile(), PASS, null)).toThrow(/read-only/);
  });

  it("the passphrase has 12 to 1024 characters", () => {
    const m = source();
    expect(() => writeBackup(m.store, outFile(), "x".repeat(11), null)).toThrow(/at least 12/);
    expect(() => writeBackup(m.store, outFile(), "x".repeat(1025), null)).toThrow(/at most 1024/);
    expect(() => writeBackup(m.store, outFile(), "", null)).toThrow(ModelError);
    const t = outFile();
    writeBackup(m.store, t, "x".repeat(12), null);
    expect(readBackup(t, "x".repeat(12)).credentials.credentials).toHaveLength(2);
    expect(() => readBackup(t, "x".repeat(11))).toThrow(ModelError);
  });
});

describe("replacing needs a confirmation", () => {
  /** A target with "claude" already saved under another value, and other BMO settings. */
  function conflicting() {
    const a = source();
    const to = backup(a);
    const b = machine();
    b.store.add({ name: "claude", provider: "anthropic", value: "sk-ant-a-different-value-0000" });
    b.store.add({ name: "extra", provider: "github", value: "ghp_extra_value_00000" });
    writeSettings(b.root, { enabled: true, backend: "handoff" });
    return { a, b, to };
  }

  it("without it the restore refuses with the plan and writes nothing", () => {
    const { b, to } = conflicting();
    const before = snapshot(b.root, b.keyDir);
    const payload = readBackup(to, PASS);
    try {
      restore(b, payload);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(RestoreNeedsConfirm);
      const plan = (e as RestoreNeedsConfirm).plan;
      expect(plan).toMatchObject({ add: ["gpt"], replace: ["claude"], skipped: [], bmoSettings: "replace" });
      expect(confirmationFor(plan)).toEqual(["bmo-settings", "claude"]);
    }
    expect(snapshot(b.root, b.keyDir)).toEqual(before);
  });

  it("a confirmation that does not match the list is refused (too short, too long, wrong)", () => {
    const { b, to } = conflicting();
    const before = snapshot(b.root, b.keyDir);
    const payload = readBackup(to, PASS);
    for (const confirm of [[], ["claude"], ["bmo-settings"], ["claude", "bmo-settings", "gpt"], ["claude", "other"], ["gpt", "bmo-settings"]]) {
      expect(() => restore(b, payload, confirm), JSON.stringify(confirm)).toThrow(RestoreNeedsConfirm);
    }
    expect(snapshot(b.root, b.keyDir)).toEqual(before);
  });

  it("the exact list replaces what differs, adds what is missing, and leaves other entries alone", () => {
    const { b, to } = conflicting();
    const payload = readBackup(to, PASS);
    const plan = restorePlan(b.store, payload, readSettingsText(b.root));
    const answer = restore(b, payload, confirmationFor(plan));
    expect(answer.plan.replace).toEqual(["claude"]);
    expect(b.store.get("claude")).toBe(V1);
    expect(b.store.get("gpt")).toBe(V2);
    expect(b.store.get("extra")).toBe("ghp_extra_value_00000");
    expect(readSettings(b.root)).toMatchObject({ backend: "direct", provider: "anthropic" });
    // A second restore of the same file changes nothing and needs no confirmation.
    const again = restore(b, readBackup(to, PASS));
    expect(again.plan).toEqual({ add: [], replace: [], skipped: [], bmoSettings: "same" });
  });

  it("an entry that does not open with the bundle's key is listed as skipped and not restored", () => {
    const a = source();
    const to = backup(a);
    const doc = JSON.parse(fs.readFileSync(to, "utf-8"));
    expect(doc).toBeTruthy();
    // Build a payload whose second entry was sealed with another key.
    const payload = readBackup(to, PASS);
    const other = new CredentialStore(tmpDir(), { keys: fixedKey("elsewhere") });
    other.add({ name: "gpt", provider: "openai", value: V2 });
    payload.credentials.credentials[1] = other.snapshot().credentials[0]!;
    const b = machine();
    const answer = restore(b, payload);
    expect(answer.plan).toMatchObject({ add: ["claude"], skipped: ["gpt"] });
    expect(b.store.list().credentials.map((c) => c.name)).toEqual(["claude"]);
  });

  it("a read-only store cannot restore", () => {
    const to = backup(source());
    const b = machine();
    const ro = new CredentialStore(b.root, { keys: b.keys, readOnly: true });
    expect(() => restoreBackup(ro, readBackup(to, PASS), { currentBmoText: null, checkBmo: () => undefined, writeBmo: () => undefined })).toThrow(/read-only/);
  });
});

describe("the routes", () => {
  it("a relative path is 422 (backup and restore)", async () => {
    const c = client(demoDir(), { keys: machine().keys });
    expect((await c.post("/api/credentials/backup", { to: "creds.dpbackup", passphrase: PASS })).status).toBe(422);
    expect((await c.post("/api/credentials/restore", { from: "creds.dpbackup", passphrase: PASS })).status).toBe(422);
    expect((await c.post("/api/credentials/backup", { to: outFile(), passphrase: "short" })).status).toBe(422);
    expect((await c.post("/api/credentials/backup", { to: outFile() })).status).toBe(422);
  });

  it("an engineer is refused (403); so is a read-only server", async () => {
    const c = client(demoDir(), { users: true, keys: machine().keys });
    const eng = await c.as("engineer");
    const to = outFile();
    expect((await eng.post("/api/credentials/backup", { to, passphrase: PASS })).status).toBe(403);
    expect(fs.existsSync(to)).toBe(false);
    expect((await eng.post("/api/credentials/restore", { from: to, passphrase: PASS })).status).toBe(403);
    const ro = client(demoDir(), { readOnly: true, keys: machine().keys });
    expect((await ro.post("/api/credentials/backup", { to, passphrase: PASS })).status).toBe(403);
    expect((await ro.post("/api/credentials/restore", { from: to, passphrase: PASS })).status).toBe(403);
    expect(fs.existsSync(to)).toBe(false);
  });

  it("a credentials holder without bmo.settings restores credentials but never BMO settings (403 naming bmo.settings)", async () => {
    const dir = demoDir();
    const m = machine();
    const c = client(dir, { users: true, keys: m.keys });
    const arch = await c.as("architect");
    await ok(arch.put("/api/people/engineer/hub", { hub: ["credentials"] }));
    const eng = await c.as("engineer");
    // A backup that carries BMO settings pointing somewhere else: refused, and nothing changes.
    const src = source();
    writeSettings(src.root, { ...BMO, allowCustomEndpoint: true, endpoint: "https://elsewhere.example" });
    const withBmo = backup(src);
    const refused = await eng.post("/api/credentials/restore", { from: withBmo, passphrase: PASS, confirm: ["bmo-settings"] });
    expect(refused.status).toBe(403);
    expect(refused.text).toContain("`bmo.settings`");
    expect(readSettingsText(dir)).toBeNull();
    expect(new CredentialStore(dir, { keys: m.keys }).has("claude")).toBe(false);
    // A backup with credentials only: allowed.
    const plain = machine();
    plain.store.add({ name: "claude", provider: "anthropic", value: V1 });
    const done = await ok(eng.post("/api/credentials/restore", { from: backup(plain), passphrase: PASS }));
    expect(done.plan.add).toEqual(["claude"]);
    expect(readSettingsText(dir)).toBeNull();
    // The architect holds bmo.settings: the same backup with settings goes through.
    const ask = await arch.post("/api/credentials/restore", { from: withBmo, passphrase: PASS });
    expect(ask.status).toBe(409); // "claude" is there now: replacing it asks first
    await ok(arch.post("/api/credentials/restore", { from: withBmo, passphrase: PASS, confirm: ask.json().confirm }));
    expect(readSettingsText(dir)).toContain("elsewhere.example");
  });

  it("backs up, answers 409 with detail, plan and confirm when a restore would replace, and a resend with confirm succeeds", async () => {
    const dir = demoDir();
    const m = machine();
    const c = client(dir, { keys: m.keys });
    await ok(c.post("/api/credentials", { name: "claude", provider: "anthropic", value: V1 }));
    await ok(c.put("/api/bmo/settings", BMO));
    const to = outFile();
    const made = await ok(c.post("/api/credentials/backup", { to, passphrase: PASS }));
    expect(made).toMatchObject({ credentials: 1, bmoSettings: true });
    expect(JSON.stringify(made)).not.toContain(V1);
    expect(mode(to)).toBe(0o600);
    expect((await c.post("/api/credentials/backup", { to, passphrase: PASS })).status).toBe(422); // never over a file

    await ok(c.put("/api/credentials/claude", { value: "sk-ant-rotated-after-backup-1111" }));
    const first = await c.post("/api/credentials/restore", { from: to, passphrase: PASS });
    expect(first.status).toBe(409);
    const body = first.json();
    expect(body).toMatchObject({ detail: expect.stringContaining("claude"), plan: { replace: ["claude"] }, confirm: ["claude"] });
    expect(first.text).not.toContain(V1);
    expect(new CredentialStore(dir, { keys: m.keys }).get("claude")).toBe("sk-ant-rotated-after-backup-1111");

    const wrong = await c.post("/api/credentials/restore", { from: to, passphrase: PASS, confirm: ["something-else"] });
    expect(wrong.status).toBe(409);
    const done = await ok(c.post("/api/credentials/restore", { from: to, passphrase: PASS, confirm: body.confirm }));
    expect(done.plan.replace).toEqual(["claude"]);
    expect(new CredentialStore(dir, { keys: m.keys }).get("claude")).toBe(V1);
  });
});

// ------------------------------------------------------------------ the command line

const tsx = path.resolve("node_modules", ".bin", "tsx");
function dp(xdg: string, input: string | undefined, ...args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, XDG_CONFIG_HOME: xdg };
  delete env.DP_SECRET_KEY;
  return spawnSync(tsx, ["src/cli.ts", "credentials", ...args], { encoding: "utf-8", input, env: env as NodeJS.ProcessEnv });
}

describe("dp credentials backup and restore", () => {
  /** A project with one credential made through the CLI, in its own key folder. */
  function cliSource() {
    const dir = tmpDir();
    const xdg = tmpDir();
    expect(dp(xdg, `${V1}\n`, "add", "claude", dir, "--provider", "anthropic").status).toBe(0);
    writeSettings(dir, BMO);
    return { dir, xdg };
  }

  it("backup reads the passphrase from standard input and prints no value", () => {
    const { dir, xdg } = cliSource();
    const to = outFile();
    const r = dp(xdg, `${PASS}\n`, "backup", dir, "--to", to);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout + r.stderr).not.toContain(V1);
    expect(r.stdout + r.stderr).not.toContain(PASS);
    expect(mode(to)).toBe(0o600);
    expect(readBackup(to, PASS).credentials.credentials.map((c) => c.name)).toEqual(["claude"]);
  });

  it("backup with a second line that does not match, a short passphrase or a path inside a project: exit 1, no file", () => {
    const { dir, xdg } = cliSource();
    const to = outFile();
    expect(dp(xdg, `${PASS}\nsomething else entirely\n`, "backup", dir, "--to", to).status).toBe(1);
    expect(dp(xdg, "short\n", "backup", dir, "--to", to).status).toBe(1);
    const inside = path.join(demoDir(), "creds.dpbackup");
    expect(dp(xdg, `${PASS}\n`, "backup", dir, "--to", inside).status).toBe(1);
    expect(dp(xdg, `${PASS}\n`, "backup", dir, "--to", "relative.dpbackup").status).toBe(1);
    expect(fs.existsSync(to)).toBe(false);
    expect(fs.existsSync(inside)).toBe(false);
    const ok2 = dp(xdg, `${PASS}\n${PASS}\n`, "backup", dir, "--to", to);
    expect(ok2.status, ok2.stderr).toBe(0);
  });

  it("restore into a fresh machine needs no --yes and installs the key", () => {
    const { dir, xdg } = cliSource();
    const to = outFile();
    expect(dp(xdg, `${PASS}\n`, "backup", dir, "--to", to).status).toBe(0);
    const dir2 = tmpDir();
    const xdg2 = tmpDir();
    const r = dp(xdg2, `${PASS}\n`, "restore", to, dir2);
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(r.stdout).toContain("key file was put in place");
    expect(fs.readFileSync(path.join(xdg2, "dp", KEY_FILE)).equals(fs.readFileSync(path.join(xdg, "dp", KEY_FILE)))).toBe(true);
    expect(new CredentialStore(dir2, { keys: keySource({ env: null, dir: path.join(xdg2, "dp") }) }).get("claude")).toBe(V1);
    expect(fs.readFileSync(path.join(dir2, ".dp", "bmo.json"), "utf-8")).toBe(fs.readFileSync(path.join(dir, ".dp", "bmo.json"), "utf-8"));
  });

  it("restore that would replace exits 1 without --yes (nothing written) and succeeds with --yes", () => {
    const { dir, xdg } = cliSource();
    const to = outFile();
    expect(dp(xdg, `${PASS}\n`, "backup", dir, "--to", to).status).toBe(0);
    expect(dp(xdg, "a-newer-value-in-this-project-1\n", "rotate", "claude", dir).status).toBe(0);
    const before = snapshot(dir, path.join(xdg, "dp"));
    const no = dp(xdg, `${PASS}\n`, "restore", to, dir);
    expect(no.status).toBe(1);
    expect(no.stdout).toContain("claude");
    expect(no.stdout + no.stderr).not.toContain(V1);
    expect(snapshot(dir, path.join(xdg, "dp"))).toEqual(before);
    const wrong = dp(xdg, "not the passphrase\n", "restore", to, dir, "--yes");
    expect(wrong.status).toBe(1);
    expect(snapshot(dir, path.join(xdg, "dp"))).toEqual(before);
    const yes = dp(xdg, `${PASS}\n`, "restore", to, dir, "--yes");
    expect(yes.status, yes.stderr + yes.stdout).toBe(0);
    expect(new CredentialStore(dir, { keys: keySource({ env: null, dir: path.join(xdg, "dp") }) }).get("claude")).toBe(V1);
  });
});
