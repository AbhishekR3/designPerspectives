/** The secret key of integration credentials (SEC-07): dp's key file made on the first save, its modes, DP_SECRET_KEY first, and the key files dp refuses. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CredentialStore, fixedKey, KEY_FILE, keyDir, keySource } from "../../src/core/credentials.js";
import { tmpDir } from "./helpers.js";

const VALUE = "sk-ant-api03-PLANTEDKEY0123456789abcdefghijkl";
const mode = (p: string) => fs.statSync(p).mode & 0o777;
const isRoot = typeof process.getuid === "function" && process.getuid() === 0;

/** A fresh key folder and a store over a fresh project folder that uses it. */
function setup() {
  const keys = path.join(tmpDir(), "config", "dp");
  const root = tmpDir();
  const store = new CredentialStore(root, { keys: keySource({ env: null, dir: keys }) });
  return { keys, keyFile: path.join(keys, KEY_FILE), root, store, credFile: path.join(root, ".dp", "credentials.json") };
}
const add = (s: CredentialStore, name = "claude") => s.add({ name, provider: "anthropic", value: VALUE });

describe("the key file", () => {
  it("never reads the real home folder: the key folder of the tests is under the temporary folder", () => {
    expect(process.env.DP_SECRET_KEY).toBeUndefined();
    expect(path.relative(fs.realpathSync(os.tmpdir()), fs.realpathSync(path.dirname(keyDir())))).not.toMatch(/^\.\./);
    expect(keyDir().startsWith(os.homedir() + path.sep + ".config")).toBe(false);
  });

  it("is made on the first save only: not by a new store, a list or a get", () => {
    const { keyFile, store, root } = setup();
    expect(fs.existsSync(keyFile)).toBe(false);
    expect(store.list()).toMatchObject({ credentials: [], key: { source: "none", problem: null } });
    expect(store.get("nothing")).toBeNull();
    expect(store.peek("nothing")).toBeNull();
    new CredentialStore(root, { keys: store.keys }).list();
    expect(fs.existsSync(keyFile)).toBe(false);
    add(store);
    expect(fs.existsSync(keyFile)).toBe(true);
    expect(store.list().key).toEqual({ source: "file", problem: null });
  });

  it("holds 32 random bytes as base64, in a 0600 file inside a 0700 folder", () => {
    const { keyFile, keys, store } = setup();
    add(store);
    expect(mode(keyFile)).toBe(0o600);
    expect(mode(keys)).toBe(0o700);
    const text = fs.readFileSync(keyFile, "utf-8");
    expect(text).toMatch(/^[A-Za-z0-9+/]+={0,2}\n$/);
    expect(Buffer.from(text.trim(), "base64")).toHaveLength(32);
  });

  it("is a different key in each folder", () => {
    const a = setup();
    const b = setup();
    add(a.store);
    add(b.store);
    expect(fs.readFileSync(a.keyFile, "utf-8")).not.toBe(fs.readFileSync(b.keyFile, "utf-8"));
  });

  it("is read again by a second store (and never changed): the value opens", () => {
    const { keyFile, keys, store, root } = setup();
    add(store);
    const before = fs.readFileSync(keyFile);
    const again = new CredentialStore(root, { keys: keySource({ env: null, dir: keys }) });
    expect(again.get("claude")).toBe(VALUE);
    expect(again.list().credentials[0]!.locked).toBe(false);
    add(again, "second");
    expect(fs.readFileSync(keyFile).equals(before)).toBe(true);
  });

  it("makes a missing nested folder", () => {
    const base = tmpDir();
    const dir = path.join(base, "a", "b", "dp");
    const s = new CredentialStore(tmpDir(), { keys: keySource({ env: null, dir }) });
    add(s);
    expect(mode(path.join(dir, KEY_FILE))).toBe(0o600);
    expect(mode(dir)).toBe(0o700);
  });

  it("is made once when two key sources race on the same empty folder", () => {
    const dir = path.join(tmpDir(), "dp");
    const one = keySource({ env: null, dir });
    const two = keySource({ env: null, dir });
    const a = one.forSealing();
    const b = two.forSealing();
    expect(a.secret).toBe(b.secret);
    expect(one.current()?.secret).toBe(a.secret);
  });

  it("is ignored in a relative XDG_CONFIG_HOME: keyDir falls back to ~/.config/dp", () => {
    const home = tmpDir();
    expect(keyDir({ XDG_CONFIG_HOME: "relative/dir" }, home)).toBe(path.join(home, ".config", "dp"));
    expect(keyDir({ XDG_CONFIG_HOME: "" }, home)).toBe(path.join(home, ".config", "dp"));
    expect(keyDir({}, home)).toBe(path.join(home, ".config", "dp"));
    expect(keyDir({ XDG_CONFIG_HOME: "/somewhere/else" }, home)).toBe(path.join("/somewhere/else", "dp"));
  });
});

describe("DP_SECRET_KEY", () => {
  it("wins over a key file and makes no key file", () => {
    const { keyFile, keys, store: fileStore, root } = setup();
    add(fileStore, "from-file");
    const fileKey = fs.readFileSync(keyFile);
    const s = new CredentialStore(root, { keys: keySource({ env: "the environment secret", dir: keys }) });
    expect(s.list().key).toEqual({ source: "environment", problem: null });
    add(s, "from-env");
    expect(s.get("from-env")).toBe(VALUE);
    // The value sealed with the file's key does not open with the environment's key, and the file is untouched.
    expect(s.list().credentials.find((c) => c.name === "from-file")!.locked).toBe(true);
    expect(fs.readFileSync(keyFile).equals(fileKey)).toBe(true);
  });

  it("makes no key file when no file existed", () => {
    const dir = path.join(tmpDir(), "dp");
    const s = new CredentialStore(tmpDir(), { keys: keySource({ env: "secret", dir }) });
    add(s);
    expect(fs.existsSync(dir)).toBe(false);
    expect(s.get("claude")).toBe(VALUE);
  });

  it("an empty value counts as unset", () => {
    expect(keySource({ env: "", dir: path.join(tmpDir(), "dp") }).kind).toBe("file");
  });

  it("is what keySource reads from the environment by default", () => {
    process.env.DP_SECRET_KEY = "from the environment";
    try {
      expect(keySource().kind).toBe("environment");
    } finally {
      delete process.env.DP_SECRET_KEY;
    }
  });
});

describe("a key that cannot be made", () => {
  it.skipIf(isRoot)("refuses a save in a read-only folder with the reason, and writes no credentials file and no plain text", () => {
    const base = tmpDir();
    const ro = path.join(base, "readonly");
    fs.mkdirSync(ro);
    fs.chmodSync(ro, 0o500);
    const root = tmpDir();
    try {
      const s = new CredentialStore(root, { keys: keySource({ env: null, dir: path.join(ro, "dp") }) });
      let message = "";
      try {
        add(s);
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toContain(path.join(ro, "dp"));
      expect(message).not.toContain(VALUE);
      expect(fs.existsSync(path.join(root, ".dp", "credentials.json"))).toBe(false);
      expect(fs.existsSync(path.join(root, ".dp"))).toBe(false);
    } finally {
      fs.chmodSync(ro, 0o700);
    }
  });

  it.skipIf(isRoot)("never leaves a plain value behind when sealing an old plain file is refused", () => {
    const base = tmpDir();
    const ro = path.join(base, "readonly");
    fs.mkdirSync(ro);
    fs.chmodSync(ro, 0o500);
    const root = tmpDir();
    fs.mkdirSync(path.join(root, ".dp"));
    const file = path.join(root, ".dp", "credentials.json");
    const old = JSON.stringify({
      version: 1,
      credentials: [{ name: "old", provider: "anthropic", scopes: [], note: "", created: "2026-01-01T00:00:00Z", updated: "2026-01-01T00:00:00Z", lastUsed: null, value: VALUE, last4: "ijkl" }],
    });
    fs.writeFileSync(file, old);
    try {
      const s = new CredentialStore(root, { keys: keySource({ env: null, dir: path.join(ro, "dp") }) });
      expect(() => s.sealPlain()).toThrow(/dp/);
      expect(fs.readFileSync(file, "utf-8")).toBe(old); // untouched; the refusal names the reason
    } finally {
      fs.chmodSync(ro, 0o700);
    }
  });
});

describe("a key file dp refuses", () => {
  const snap = (f: string) => {
    const st = fs.lstatSync(f);
    return st.isSymbolicLink() ? fs.readlinkSync(f) : st.isDirectory() ? "directory" : fs.readFileSync(f);
  };
  /** Seals one value with a good key, then damages the key file with `damage`; the values must show locked, the file stay as it is. */
  function refused(damage: (keyFile: string, keys: string) => void, uid?: number) {
    const { keyFile, keys, root, store, credFile } = setup();
    add(store);
    const credBefore = fs.readFileSync(credFile);
    damage(keyFile, keys);
    const keyBefore = snap(keyFile);
    const s = new CredentialStore(root, { keys: keySource({ env: null, dir: keys, ...(uid !== undefined ? { uid } : {}) }) });
    const list = s.list();
    expect(list.key.source).toBe("file");
    expect(list.key.problem).toContain(keyFile);
    expect(list.key.problem).not.toMatch(/[A-Za-z0-9+/]{43}=/); // never the key
    expect(list.credentials[0]).toMatchObject({ name: "claude", locked: true });
    expect(s.get("claude")).toBeNull();
    expect(() => add(s, "another")).toThrow(keyFile);
    expect(() => s.keys.forSealing()).toThrow(keyFile);
    expect(fs.readFileSync(credFile).equals(credBefore)).toBe(true);
    const keyAfter = snap(keyFile);
    expect(keyAfter).toEqual(keyBefore);
  }

  it("with group or other permission bits (0644)", () => refused((f) => fs.chmodSync(f, 0o644)));
  it("with group permission bits only (0640)", () => refused((f) => fs.chmodSync(f, 0o640)));
  it("owned by another account", () => refused(() => undefined, (process.getuid?.() ?? 1000) + 1));
  it("that is a symbolic link", () =>
    refused((f, keys) => {
      const real = path.join(keys, "real.key");
      fs.renameSync(f, real);
      fs.symlinkSync(real, f);
    }));
  it("whose content is damaged", () =>
    refused((f) => {
      fs.writeFileSync(f, "not a key at all\n", { mode: 0o600 });
    }));
  it("whose content is not 32 bytes", () =>
    refused((f) => {
      fs.writeFileSync(f, Buffer.from("short").toString("base64") + "\n", { mode: 0o600 });
    }));
  it("that is larger than 1 KB", () =>
    refused((f) => {
      fs.writeFileSync(f, fs.readFileSync(f, "utf-8").trim() + "A".repeat(2000) + "\n", { mode: 0o600 });
    }));
  it("that is not a plain file", () =>
    refused((f) => {
      fs.rmSync(f);
      fs.mkdirSync(f, { mode: 0o700 });
    }));

  it("is never overwritten by a save, a restore install or a second seal", () => {
    const { keyFile, keys } = setup();
    fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
    fs.writeFileSync(keyFile, "junk\n", { mode: 0o600 });
    const src = keySource({ env: null, dir: keys });
    expect(() => src.forSealing()).toThrow();
    expect(() => src.install(Buffer.alloc(32, 7).toString("base64"))).toThrow();
    expect(fs.readFileSync(keyFile, "utf-8")).toBe("junk\n");
  });

  it("install puts a key in place only when there is none", () => {
    const { keyFile, keys } = setup();
    const material = Buffer.alloc(32, 9).toString("base64");
    const src = keySource({ env: null, dir: keys });
    expect(src.install(material + "\n")).toBe(true);
    expect(mode(keyFile)).toBe(0o600);
    expect(src.install(Buffer.alloc(32, 1).toString("base64"))).toBe(false);
    expect(src.current()?.secret).toBe(material);
    expect(fixedKey("x").install("anything")).toBe(false);
  });
});

describe("createExclusive on a disk without hard links", () => {
  it("falls back to O_EXCL: the file is made with mode 0600 and an existing file is still EEXIST", async () => {
    const util = await import("../../src/core/util.js");
    const dir = tmpDir();
    const spy = vi.spyOn(fs, "linkSync").mockImplementation(() => {
      throw Object.assign(new Error("not permitted"), { code: "EPERM" });
    });
    try {
      const f = path.join(dir, "made");
      util.createExclusive(f, "text\n");
      expect(fs.readFileSync(f, "utf-8")).toBe("text\n");
      expect(mode(f)).toBe(0o600);
      expect(() => util.createExclusive(f, "other")).toThrow(expect.objectContaining({ code: "EEXIST" }));
      expect(fs.readFileSync(f, "utf-8")).toBe("text\n");
      expect(fs.readdirSync(dir)).toEqual(["made"]); // no temporary file left
    } finally {
      spy.mockRestore();
    }
  });
});
