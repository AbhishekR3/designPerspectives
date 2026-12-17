/**
 * Integration credentials (SEC-06, SEC-07): tokens dp itself uses to reach other services (an LLM
 * provider, a git host). Never part of the model and never in git:
 *
 *   <hub or project>/.dp/credentials.json    mode 0600, in a hidden folder the code routes never open
 *                                            (SEC-02), and `.dp/` is added to .gitignore
 *
 * A value is write-only: the API lists names, providers, scopes and dates, never the value nor any part
 * of it (there is no hint); only code in the server reads it (`get`, `peek`).
 *
 * Values are always sealed: AES-256-GCM with a key derived by scrypt from the secret key and a fresh salt
 * per value; the credential's name and provider are bound in as associated data, so a sealed value cannot
 * be moved to another entry. The secret key comes, in this order, from:
 *
 *   1. the environment variable DP_SECRET_KEY;
 *   2. dp's own key file, `credentials.key` in `$XDG_CONFIG_HOME/dp/` (an absolute XDG_CONFIG_HOME) or
 *      `~/.config/dp/`: 32 random bytes (base64), mode 0600 in a folder of mode 0700, owned by the account
 *      that runs dp, never in a project or hub folder. dp makes it the first time it seals a value.
 *
 * If neither can be used, saving is refused with the reason (`KeyProblem`); nothing is ever written as
 * plain text. A file from an older dp that still holds a plain value is sealed by `sealPlain` (and by any
 * write), and an old `last4` field is dropped. A value sealed with another key shows as "locked".
 * A read-only store (a read-only server) never writes anything: no key file, no sealing, no "last used"
 * or "last tested" stamp, and every change is refused.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicWrite, createExclusive, isObj } from "./util.js";
import { ModelError } from "./modelEdits.js";
import { ensureGitignored } from "./users.js";
import { CREDENTIAL_PROVIDERS, LEGACY_CREDENTIAL_PROVIDERS, type CredentialInfo, type CredentialList, type CredentialProvider, type CredentialTestResult } from "../shared/types.js";

export const CREDENTIALS_FILE = path.join(".dp", "credentials.json");
export const KEY_FILE = "credentials.key";
export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const MAX_VALUE = 8192;
export const MAX_ENTRIES = 200;
const KEY_BYTES = 32;
const READ_ONLY = "This server is read-only: credentials cannot be changed here.";

// ------------------------------------------------------------------ sealing

/** A sealed value. `kdf`: the scrypt cost, when not Node's default (the backup bundle sets it). */
export interface Sealed {
  alg: "aes-256-gcm";
  salt: string;
  iv: string;
  tag: string;
  data: string;
  kdf?: { N: number; r: number; p: number };
}

const b64 = (b: Buffer) => b.toString("base64");
const aad = (name: string, provider: string) => `${name}\0${provider}`;

/** The scrypt options for a `kdf` (null: out of bounds, never run). Memory is capped at 128 MiB and the
 *  cost bounded, so a crafted file cannot make dp spend minutes or gigabytes opening it. */
function scryptOptions(kdf: Sealed["kdf"]): crypto.ScryptOptions | null {
  if (kdf === undefined) return {};
  const { N, r, p } = kdf;
  const int = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max;
  if (!int(N, 2 ** 20) || (N & (N - 1)) !== 0 || N < 2 || !int(r, 32) || !int(p, 4)) return null;
  return { N, r, p, maxmem: 128 * 1024 * 1024 };
}

/** Seal `value` with a key derived from `secret`, binding `aadText` in as associated data. */
export function sealText(secret: string, aadText: string, value: string, kdf?: Sealed["kdf"]): Sealed {
  const opts = scryptOptions(kdf);
  if (!opts) throw new Error("Bad scrypt cost.");
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(secret, salt, 32, opts);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aadText, "utf-8"));
  const data = Buffer.concat([c.update(value, "utf-8"), c.final()]);
  return { alg: "aes-256-gcm", salt: b64(salt), iv: b64(iv), tag: b64(c.getAuthTag()), data: b64(data), ...(kdf ? { kdf: { N: kdf.N, r: kdf.r, p: kdf.p } } : {}) };
}

/** The value sealed in `s`, or null (another secret, other associated data, a changed or malformed entry). */
export function openText(secret: string | null, aadText: string, s: unknown): string | null {
  if (!secret || !isSealed(s)) return null;
  const opts = scryptOptions(s.kdf);
  if (!opts) return null;
  try {
    const key = crypto.scryptSync(secret, Buffer.from(s.salt, "base64"), 32, opts);
    const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(s.iv, "base64"));
    d.setAAD(Buffer.from(aadText, "utf-8"));
    d.setAuthTag(Buffer.from(s.tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(s.data, "base64")), d.final()]).toString("utf-8");
  } catch {
    return null; // another key, or the entry was changed
  }
}

/** The shape of a sealed value (not whether it opens). */
export function isSealed(v: unknown): v is Sealed {
  if (!isObj(v) || v.alg !== "aes-256-gcm") return false;
  if (!["salt", "iv", "tag", "data"].every((k) => typeof v[k] === "string")) return false;
  if (v.kdf === undefined) return true;
  return isObj(v.kdf) && ["N", "r", "p"].every((k) => typeof (v.kdf as Record<string, unknown>)[k] === "number");
}

// ------------------------------------------------------------------ the key

/** The secret key that seals values, and where it came from. Never put in a message, a log or an answer. */
export interface Key {
  secret: string;
  from: "environment" | "file";
}

/** Where the secret key comes from: DP_SECRET_KEY ("environment") or dp's own key file ("file"). */
export interface KeySource {
  readonly kind: "environment" | "file";
  /** The key file's path (kind "file"), for CLI messages only; never in an API answer. */
  readonly path: string | null;
  /** The key, or null when there is no key file yet. Never creates anything. Throws `KeyProblem` when a
   *  key file exists but cannot be used (wider permissions, another owner, a link, damaged). */
  current(): Key | null;
  /** The key to seal with: the current one, or a new key file made now (kind "file"). Throws `KeyProblem`
   *  with the reason when there is none and none can be made. */
  forSealing(): Key;
  /** Restore only: puts `material` (a key file's text) in place when the kind is "file" and there is no key
   *  file yet; false otherwise (nothing written). */
  install(material: string): boolean;
}

/** The key cannot be used or made; the message says why (never the key). */
export class KeyProblem extends ModelError {
  constructor(message: string) {
    super(message);
    this.name = "KeyProblem";
  }
}

/** The folder of dp's key file: `$XDG_CONFIG_HOME/dp` when XDG_CONFIG_HOME is an absolute path, else `~/.config/dp`. */
export function keyDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const xdg = env.XDG_CONFIG_HOME;
  return xdg && path.isAbsolute(xdg) ? path.join(xdg, "dp") : path.join(home, ".config", "dp");
}

/** A key file's text is the base64 of exactly 32 bytes. */
const validKeyText = (t: string) => /^[A-Za-z0-9+/]+={0,2}$/.test(t) && Buffer.from(t, "base64").length === KEY_BYTES && Buffer.from(t, "base64").toString("base64") === t;

/** The key source dp uses: DP_SECRET_KEY when set (`env`, default from the environment; "" counts as
 *  unset), else the key file in `dir` (default `keyDir()`), which must belong to `uid` (default this account). */
export function keySource(o: { env?: string | null; dir?: string; uid?: number } = {}): KeySource {
  const env = (o.env === undefined ? process.env.DP_SECRET_KEY : o.env) || null;
  if (env) return fixedKey(env);
  const dir = path.resolve(o.dir ?? keyDir());
  const file = path.join(dir, KEY_FILE);
  const uid = o.uid ?? (typeof process.getuid === "function" ? process.getuid() : undefined);

  const current = (): Key | null => {
    let fd: number;
    try {
      fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return null;
      if (code === "ELOOP") throw new KeyProblem(`dp's key file ${file} is a symbolic link; dp only uses a plain file it made.`);
      throw new KeyProblem(`dp cannot read its key file ${file}: ${code ?? "error"}.`);
    }
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile()) throw new KeyProblem(`dp's key file ${file} is not a plain file.`);
      if (st.mode & 0o077) throw new KeyProblem(`dp's key file ${file} can be read by other accounts; dp will not use it. Run \`chmod 600 ${file}\`.`);
      if (typeof uid === "number" && st.uid !== uid) throw new KeyProblem(`dp's key file ${file} belongs to another account; dp will not use it.`);
      if (st.size > 1024) throw new KeyProblem(`dp's key file ${file} is damaged.`);
      const text = fs.readFileSync(fd, "utf-8").replace(/\r?\n$/, "");
      if (!validKeyText(text)) throw new KeyProblem(`dp's key file ${file} is damaged.`);
      return { secret: text, from: "file" };
    } finally {
      fs.closeSync(fd);
    }
  };

  const makeDir = () => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700); // this one folder only, never its parents
  };

  /** Write `text` as the key file if there is none; false when one is already there. */
  const create = (text: string): boolean => {
    const problem = (e: unknown) => new KeyProblem(`dp cannot create its key file in ${dir}: ${(e as NodeJS.ErrnoException).code ?? "error"}. Set DP_SECRET_KEY or make that folder writable.`);
    try {
      makeDir();
    } catch (e) {
      throw problem(e);
    }
    try {
      createExclusive(file, text + "\n", 0o600);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw problem(e);
    }
  };

  return {
    kind: "file",
    path: file,
    current,
    forSealing(): Key {
      const have = current();
      if (have) return have;
      const text = crypto.randomBytes(KEY_BYTES).toString("base64");
      if (create(text)) return { secret: text, from: "file" };
      const raced = current(); // another dp made it first: use theirs
      if (raced) return raced;
      throw new KeyProblem(`dp cannot create its key file in ${dir}. Set DP_SECRET_KEY or make that folder writable.`);
    },
    install(material: string): boolean {
      const text = material.replace(/\r?\n$/, "");
      if (!validKeyText(text)) throw new KeyProblem("The key in this backup is damaged.");
      if (current()) return false;
      return create(text);
    },
  };
}

/** A key source that always gives `secret` (kind "environment"): for tests and DP_SECRET_KEY. */
export function fixedKey(secret: string): KeySource {
  return {
    kind: "environment",
    path: null,
    current: () => ({ secret, from: "environment" }),
    forSealing: () => ({ secret, from: "environment" }),
    install: () => false,
  };
}

// ------------------------------------------------------------------ the store

/** One saved credential as the file holds it. `value` is sealed (a plain string only in a file from an
 *  older dp, sealed on the next write); `last4` is an older dp's hint, dropped on the next write. */
export interface StoredCredential {
  name: string;
  provider: CredentialProvider;
  scopes: string[];
  note: string;
  created: string;
  updated: string;
  lastUsed: string | null;
  lastTested?: { at: string; result: CredentialTestResult };
  value: string | Sealed;
  last4?: string;
}

/** The credentials file. */
export interface CredentialsDoc {
  version: 1;
  credentials: StoredCredential[];
}

const isLegacy = (p: string) => (LEGACY_CREDENTIAL_PROVIDERS as readonly string[]).includes(p);
const isOffered = (p: string) => (CREDENTIAL_PROVIDERS as readonly string[]).includes(p);
/** A provider a saved credential may carry (offered or legacy). */
export const knownProvider = (p: unknown): p is CredentialProvider => typeof p === "string" && (isOffered(p) || isLegacy(p));
/** The associated data a credential's value is sealed with. */
export const credentialAad = (name: string, provider: string) => aad(name, provider);

export class CredentialStore {
  readonly file: string;
  readonly readOnly: boolean;
  readonly keys: KeySource;
  private readonly now: () => Date;

  /** `root`: the hub or project folder. `keys`: where the secret key comes from (default `keySource()`).
   *  `readOnly`: never write anything (a read-only server). */
  constructor(
    readonly root: string,
    opts: { keys?: KeySource; readOnly?: boolean; now?: () => Date } = {},
  ) {
    this.file = path.join(path.resolve(root), CREDENTIALS_FILE);
    this.keys = opts.keys ?? keySource();
    this.readOnly = !!opts.readOnly;
    this.now = opts.now ?? (() => new Date());
  }

  private read(): StoredCredential[] {
    let text: string;
    try {
      text = fs.readFileSync(this.file, "utf-8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    let doc: unknown;
    try {
      doc = JSON.parse(text);
    } catch {
      throw new ModelError(`${this.file} is not a credentials file.`);
    }
    if (!isObj(doc) || !Array.isArray(doc.credentials)) throw new ModelError(`${this.file} is not a credentials file.`);
    return doc.credentials as StoredCredential[];
  }

  private writable(): void {
    if (this.readOnly) throw new ModelError(READ_ONLY);
  }

  /** Every plain value is sealed first and `last4` dropped, so no write can put a plain value on disk;
   *  a `KeyProblem` (no key can be made) stops the write before anything is written. */
  private write(list: StoredCredential[]): void {
    this.writable();
    let key: Key | null = null;
    const out = list.map((s): StoredCredential => {
      const rest = withoutLast4(s);
      if (typeof rest.value !== "string") return rest;
      key ??= this.keys.forSealing();
      return { ...rest, value: sealText(key.secret, aad(rest.name, rest.provider), rest.value) };
    });
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    atomicWrite(this.file, JSON.stringify({ version: 1, credentials: out } satisfies CredentialsDoc, null, 2) + "\n", 0o600);
    ensureGitignored(this.root);
  }

  /** The current key, or null (none yet, or a key file that cannot be used: `problem` says why). */
  private currentKey(): { key: Key | null; problem: string | null } {
    try {
      return { key: this.keys.current(), problem: null };
    } catch (e) {
      if (e instanceof KeyProblem) return { key: null, problem: e.message };
      throw e;
    }
  }

  private plainOf(s: StoredCredential, key: Key | null): string | null {
    return typeof s.value === "string" ? s.value : openText(key?.secret ?? null, aad(s.name, s.provider), s.value);
  }

  /** Whether a sealed value opens with `key`, remembered per value and key (the boolean only: scrypt is slow, and a list
   *  is asked for often). A new seal has a new tag and a new key a new hash, so a stale answer is never used. */
  private readonly opens = new Map<string, boolean>();
  private lockedWith(s: StoredCredential, key: Key | null): boolean {
    if (typeof s.value === "string") return false;
    const id = `${s.value.tag}|${s.value.salt}|${s.name}|${s.provider}|${key ? crypto.createHash("sha256").update(key.secret).digest("hex") : ""}`;
    let ok = this.opens.get(id);
    if (ok === undefined) {
      ok = openText(key?.secret ?? null, aad(s.name, s.provider), s.value) !== null;
      if (this.opens.size > 2000) this.opens.clear();
      this.opens.set(id, ok);
    }
    return !ok;
  }

  /** True when a credential of that name is saved (no value is opened). */
  has(name: string): boolean {
    return this.read().some((s) => s.name === name);
  }

  private info(s: StoredCredential, key: Key | null): CredentialInfo {
    return {
      name: s.name,
      provider: s.provider,
      scopes: s.scopes,
      note: s.note,
      created: s.created,
      updated: s.updated,
      lastUsed: s.lastUsed,
      lastTested: s.lastTested ?? null,
      locked: this.lockedWith(s, key),
      legacy: isLegacy(s.provider),
    };
  }

  list(): CredentialList {
    const { key, problem } = this.currentKey();
    const source = this.keys.kind === "environment" ? "environment" : key || problem ? "file" : "none";
    return { credentials: this.read().map((s) => this.info(s, key)), key: { source, problem }, file: CREDENTIALS_FILE.split(path.sep).join("/") };
  }

  /** Seal every plain value left by an older dp and drop old `last4` hints, in one write; the number sealed.
   *  Writes nothing when there is nothing to do, and never on a read-only store (0). Throws `KeyProblem`
   *  when no key can be made (the file is left as it was). */
  sealPlain(): number {
    if (this.readOnly) return 0;
    const list = this.read();
    const plain = list.filter((s) => typeof s.value === "string").length;
    if (!plain && !list.some((s) => "last4" in s)) return 0;
    this.write(list);
    return plain;
  }

  private stored(value: string, name: string, provider: string): Sealed {
    const v = value.trim();
    if (!v) throw new ModelError("A credential needs a value.");
    if (v.length > MAX_VALUE) throw new ModelError("That value is too long for a credential.");
    return sealText(this.keys.forSealing().secret, aad(name, provider), v);
  }

  add(input: unknown): void {
    this.writable();
    if (!isObj(input)) throw new ModelError("A credential must be a JSON object.");
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!NAME_RE.test(name)) throw new ModelError("A credential name uses letters, digits, '.', '_' and '-' (up to 64), e.g. github-token.");
    const list = this.read();
    if (list.some((s) => s.name === name)) throw new ModelError(`There is already a credential "${name}". Rotate it to change its value.`);
    if (list.length >= MAX_ENTRIES) throw new ModelError("There are too many credentials.");
    const provider = this.offeredProvider(input.provider);
    const at = this.now().toISOString();
    list.push({ name, provider, scopes: scopes(input.scopes), note: note(input.note), created: at, updated: at, lastUsed: null, value: this.stored(String(input.value ?? ""), name, provider) });
    this.write(list);
  }

  /** A new value for an existing credential (a legacy provider is kept). */
  rotate(name: string, value: unknown): void {
    this.writable();
    const list = this.read();
    const s = this.find(list, name);
    s.value = this.stored(typeof value === "string" ? value : "", s.name, s.provider);
    s.updated = this.now().toISOString();
    this.write(list);
  }

  /** Provider, scopes and note; a provider change re-seals the value (it is bound to the provider). A
   *  legacy provider may be kept or moved to an offered one, never to another legacy one. */
  update(name: string, patch: unknown): void {
    this.writable();
    if (!isObj(patch)) throw new ModelError("Send the fields to change as a JSON object.");
    const list = this.read();
    const s = this.find(list, name);
    if (patch.provider !== undefined && patch.provider !== s.provider) {
      const provider = this.offeredProvider(patch.provider);
      if (provider !== s.provider) {
        const plain = this.plainOf(s, this.keys.current()); // a key that cannot be used throws its own KeyProblem
        if (plain === null) throw new ModelError(`"${name}" is locked (sealed with another key); rotate its value instead.`);
        s.provider = provider;
        s.value = sealText(this.keys.forSealing().secret, aad(s.name, provider), plain);
      }
    }
    if (patch.scopes !== undefined) s.scopes = scopes(patch.scopes);
    if (patch.note !== undefined) s.note = note(patch.note);
    s.updated = this.now().toISOString();
    this.write(list);
  }

  remove(name: string): void {
    this.writable();
    const list = this.read();
    this.find(list, name);
    this.write(list.filter((s) => s.name !== name));
  }

  /** The value, for code in the server only (never sent to a client); marks it used (not on a read-only
   *  store, and skipped when the stamp cannot be written for want of a key). Null when missing or locked. */
  get(name: string): string | null {
    const list = this.read();
    const s = list.find((x) => x.name === name);
    if (!s) return null;
    const v = this.plainOf(s, this.currentKey().key);
    if (v !== null && !this.readOnly) {
      s.lastUsed = this.now().toISOString();
      try {
        this.write(list);
      } catch (e) {
        if (!(e instanceof KeyProblem)) throw e;
      }
    }
    return v;
  }

  /** The value without marking it used (the connection tester), for code in the server only. Null when
   *  missing or locked. */
  peek(name: string): string | null {
    const s = this.read().find((x) => x.name === name);
    return s ? this.plainOf(s, this.currentKey().key) : null;
  }

  /** Store a connection test's result as "last tested"; false when nothing was written (a read-only store,
   *  or a plain value from an older dp that cannot be sealed for want of a key). */
  recordTest(name: string, result: CredentialTestResult): boolean {
    if (this.readOnly) return false;
    const list = this.read();
    const s = this.find(list, name);
    s.lastTested = { at: this.now().toISOString(), result };
    try {
      this.write(list);
    } catch (e) {
      if (e instanceof KeyProblem) return false;
      throw e;
    }
    return true;
  }

  /** The file as it is (values stay sealed; plain ones from an older dp as they are, `last4` dropped): for the backup. */
  snapshot(): CredentialsDoc {
    return {
      version: 1,
      credentials: this.read().map(withoutLast4),
    };
  }

  /** Put `entries` in, replacing any of the same name, in one write (the restore). Entries are kept as given
   *  (their sealed values opaque); every other entry is untouched. */
  replaceEntries(entries: StoredCredential[]): void {
    this.writable();
    const list = this.read();
    for (const e of entries) {
      const i = list.findIndex((s) => s.name === e.name);
      if (i >= 0) list[i] = e;
      else list.push(e);
    }
    if (list.length > MAX_ENTRIES) throw new ModelError("There would be too many credentials.");
    this.write(list);
  }

  private find(list: StoredCredential[], name: string): StoredCredential {
    const s = list.find((x) => x.name === name);
    if (!s) throw new ModelError(`No credential "${name}".`);
    return s;
  }

  /** A provider for a new credential or a provider change: an offered one ("other" when none is given). */
  private offeredProvider(v: unknown): CredentialProvider {
    const p = typeof v === "string" && v ? v : "other";
    if (isOffered(p)) return p as CredentialProvider;
    const why = isLegacy(p) ? `"${p}" is no longer offered for new credentials. ` : "";
    throw new ModelError(`${why}Provider must be one of: ${CREDENTIAL_PROVIDERS.join(", ")}.`);
  }
}

function scopes(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : null;
  if (!list) throw new ModelError("Scopes must be a list.");
  return [...new Set(list.map((x) => String(x).trim()).filter(Boolean))].slice(0, 30);
}

function withoutLast4(s: StoredCredential): StoredCredential {
  const out = { ...s };
  delete out.last4;
  return out;
}

const note = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 500) : "");
