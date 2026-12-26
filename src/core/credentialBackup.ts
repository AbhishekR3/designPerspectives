/**
 * Credentials backup and restore (SEC-07): one file, protected by a passphrase, that holds the secret key
 * (dp's key file, or the value of DP_SECRET_KEY when that is in use), the credentials file with its values
 * still sealed under that key, and the `.dp/bmo.json` of the hub or project, so a restore gives a working BMO.
 *
 *   { "format": "dp-credentials-backup", "version": 1, "created": ISO, "sealed": Sealed }
 *
 * `sealed` is the payload `{ key, credentials, bmo }` as JSON, sealed with `sealText` under the passphrase
 * (scrypt N 2^16, r 8, p 1), so no name, value or setting is in clear. A backup is written only outside every
 * project, hub and git working tree (so it is never committed by accident) and never over an existing file.
 * A restore adds what is missing and replaces what differs only after a confirmation that lists it; values
 * in the backup that do not open with its key are listed and skipped. There is no rekey. The host of a git token goes with
 * it and stays sealed in; a backup from a dp that knew none is read as before (an older dp does not read one that has a host).
 *
 * This module reads and writes no BMO settings itself: the caller passes their text and a writer.
 */

import fs from "node:fs";
import path from "node:path";
import { ModelError } from "./modelEdits.js";
import { ARCH_DIR } from "./project.js";
import { inGitWorkTree } from "./users.js";
import { createExclusive, isObj, realLoose } from "./util.js";
import {
  isSealed,
  knownProvider,
  MAX_ENTRIES,
  NAME_RE,
  openEntry,
  openText,
  sealEntry,
  sealText,
  tokenHost,
  type CredentialsDoc,
  type CredentialStore,
  type Key,
  type Sealed,
  type StoredCredential,
} from "./credentials.js";
import { BACKUP_PASSPHRASE_MAX, BACKUP_PASSPHRASE_MIN, type CredentialBackupAnswer, type CredentialRestoreAnswer, type CredentialRestorePlan } from "../shared/types.js";

const FORMAT = "dp-credentials-backup";
const VERSION = 1;
const AAD = `${FORMAT}\u0000${VERSION}`;
const KDF = { N: 2 ** 16, r: 8, p: 1 };
const MAX_FILE = 16 * 1024 * 1024;
/** The hub file's name (the server's `HUB_FILE`; core does not import the server). */
const HUB_FILE = "hub.json";
/** The word in a restore confirmation that stands for replacing the BMO settings. */
export const BMO_CONFIRM = "bmo-settings";
const BAD_BACKUP = "Wrong passphrase, or this file is not a dp credentials backup.";
const RESULTS = ["works", "refused", "unreachable", "locked"];

/** What a backup holds once opened. `key` is null only for a backup of an empty store made before any key existed. */
export interface BackupPayload {
  key: Key | null;
  credentials: CredentialsDoc;
  bmo: string | null;
}

/** A restore would replace saved values (or the BMO settings) and was not confirmed with exactly that list.
 *  `plan` says what would happen; confirm with `confirmationFor(plan)`. */
export class RestoreNeedsConfirm extends ModelError {
  constructor(readonly plan: CredentialRestorePlan) {
    super(`Restoring replaces ${[...plan.replace.map((n) => `"${n}"`), ...(plan.bmoSettings === "replace" ? ["the BMO settings"] : [])].join(", ")}. Confirm to go on.`);
    this.name = "RestoreNeedsConfirm";
  }
}

/** The confirmation a restore needs for `plan`: the names it replaces, plus "bmo-settings" when it replaces them (sorted). */
export function confirmationFor(plan: CredentialRestorePlan): string[] {
  return [...plan.replace, ...(plan.bmoSettings === "replace" ? [BMO_CONFIRM] : [])].sort();
}

function checkPassphrase(p: string): void {
  if (typeof p !== "string" || p.length < BACKUP_PASSPHRASE_MIN) throw new ModelError(`A backup passphrase needs at least ${BACKUP_PASSPHRASE_MIN} characters.`);
  if (p.length > BACKUP_PASSPHRASE_MAX) throw new ModelError(`A backup passphrase has at most ${BACKUP_PASSPHRASE_MAX} characters.`);
}

const exists = (p: string) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

/** The absolute path a backup may be written to, resolved. Refused: a relative path, an existing file, and a
 *  place inside a project, a hub or a git working tree (any folder above holds `hub.json`,
 *  `architecture/workspace.json` or `.git`, or git says so). */
export function checkBackupPath(p: string): string {
  if (typeof p !== "string" || !p || !path.isAbsolute(p)) throw new ModelError("Give the backup file as an absolute path.");
  const resolved = path.resolve(p);
  if (resolved === path.parse(resolved).root) throw new ModelError("Give the backup file as an absolute path.");
  let nearest = path.dirname(resolved);
  while (!exists(nearest)) {
    const up = path.dirname(nearest);
    if (up === nearest) break;
    nearest = up;
  }
  nearest = realLoose(nearest);
  const refuse = (dir: string) =>
    new ModelError(`A backup cannot be written inside a project, a hub or a git working tree, so it is never committed by accident: ${dir}. Choose a folder outside them.`);
  for (let dir = nearest; ; dir = path.dirname(dir)) {
    if (exists(path.join(dir, HUB_FILE)) || exists(path.join(dir, ARCH_DIR, "workspace.json")) || exists(path.join(dir, ".git"))) throw refuse(dir);
    if (path.dirname(dir) === dir) break;
  }
  if (fs.statSync(nearest, { throwIfNoEntry: false })?.isDirectory() && inGitWorkTree(nearest)) throw refuse(nearest);
  const target = realLoose(resolved);
  if (exists(resolved) || exists(target)) throw new ModelError(`${target} already exists; a backup never writes over a file. Choose a new name.`);
  return target;
}

/** Write a backup of `store` (its key, its sealed values) and `bmoText` (the `.dp/bmo.json` text, or null) to
 *  `to`, sealed with `passphrase`. Plain values left by an older dp are sealed first. A store with credentials
 *  needs a key (one is made if there is none yet, as a first save would); an empty store with no key yet is
 *  backed up without one. Refused on a read-only store. */
export function writeBackup(store: CredentialStore, to: string, passphrase: string, bmoText: string | null, checkBmo?: (text: string) => void): CredentialBackupAnswer {
  if (store.readOnly) throw new ModelError("This server is read-only: credentials cannot be backed up here.");
  checkPassphrase(passphrase);
  if (bmoText !== null && checkBmo) {
    try {
      checkBmo(bmoText);
    } catch (e) {
      if (e instanceof ModelError) throw new ModelError(`The file .dp/bmo.json is not valid, so it cannot be backed up. Fix or remove it first. ${e.message}`);
      throw e;
    }
  }
  const target = checkBackupPath(to);
  store.sealPlain();
  const credentials = store.snapshot();
  if (credentials.credentials.some((s) => typeof s.value === "string")) throw new ModelError("Some credentials are not sealed yet; try again.");
  // Reading a backup is strict and all or nothing: one entry that somebody changed in the file would make the whole of it useless, and that would show only when it is needed.
  const odd = credentials.credentials.find((s) => !parseEntry(s));
  if (odd) throw new ModelError(`The entry "${odd.name}" in .dp/credentials.json is not as dp writes it, so a backup of it could not be restored. Remove it and add it again.`);
  const key = credentials.credentials.length ? store.keys.forSealing() : store.keys.current();
  const payload: BackupPayload = { key: key ? { from: key.from, secret: key.secret } : null, credentials, bmo: bmoText };
  const sealed = sealText(passphrase, AAD, JSON.stringify(payload), KDF);
  const doc = { format: FORMAT, version: VERSION, created: new Date().toISOString(), sealed };
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  try {
    createExclusive(target, JSON.stringify(doc, null, 2) + "\n", 0o600);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new ModelError(`${target} already exists; a backup never writes over a file. Choose a new name.`);
    throw new ModelError(`dp cannot write the backup to ${target}: ${(e as NodeJS.ErrnoException).code ?? "error"}.`);
  }
  return { path: target, credentials: credentials.credentials.length, bmoSettings: bmoText !== null };
}

/** Open the backup in `file` with `passphrase`. Any failure (wrong passphrase, another file, a damaged or
 *  changed backup) is the same `ModelError`, so the answer says nothing about the content. */
export function readBackup(file: string, passphrase: string): BackupPayload {
  if (typeof passphrase !== "string" || !passphrase || passphrase.length > BACKUP_PASSPHRASE_MAX) throw new ModelError(BAD_BACKUP);
  let text: string;
  try {
    if (!fs.statSync(file).isFile()) throw new ModelError(`${file} is not a regular file.`);
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size > MAX_FILE) throw new ModelError(BAD_BACKUP);
      text = fs.readFileSync(fd, "utf-8");
    } finally {
      fs.closeSync(fd);
    }
  } catch (e) {
    if (e instanceof ModelError) throw e;
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new ModelError(`There is no file ${file}.`);
    throw new ModelError(`dp cannot read ${file}: ${code ?? "error"}.`);
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new ModelError(BAD_BACKUP);
  }
  if (!isObj(doc) || doc.format !== FORMAT || doc.version !== VERSION || !isSealed(doc.sealed)) throw new ModelError(BAD_BACKUP);
  const opened = openText(passphrase, AAD, doc.sealed);
  if (opened === null) throw new ModelError(BAD_BACKUP);
  let payload: unknown;
  try {
    payload = JSON.parse(opened);
  } catch {
    throw new ModelError(BAD_BACKUP);
  }
  const checked = parsePayload(payload);
  if (!checked) throw new ModelError(BAD_BACKUP);
  return checked;
}

const isStr = (v: unknown): v is string => typeof v === "string";
const KEY_TEXT = /^[A-Za-z0-9+/]+={0,2}$/;

/** A strict check of an opened payload; null when anything is off. */
function parsePayload(v: unknown): BackupPayload | null {
  if (!isObj(v) || !onlyKeys(v, ["key", "credentials", "bmo"])) return null;
  let key: Key | null = null;
  if (v.key !== null) {
    if (!isObj(v.key) || !onlyKeys(v.key, ["from", "secret"]) || (v.key.from !== "environment" && v.key.from !== "file") || !isStr(v.key.secret) || !v.key.secret) return null;
    if (v.key.from === "file" && (!KEY_TEXT.test(v.key.secret) || Buffer.from(v.key.secret, "base64").length !== 32)) return null;
    key = { from: v.key.from, secret: v.key.secret };
  }
  if (v.bmo !== null && !isStr(v.bmo)) return null;
  const doc = v.credentials;
  if (!isObj(doc) || doc.version !== 1 || !Array.isArray(doc.credentials) || doc.credentials.length > MAX_ENTRIES) return null;
  const names = new Set<string>();
  const list: StoredCredential[] = [];
  for (const e of doc.credentials as unknown[]) {
    const s = parseEntry(e);
    if (!s || names.has(s.name)) return null;
    names.add(s.name);
    list.push(s);
  }
  if (list.length && !key) return null;
  return { key, credentials: { version: 1, credentials: list }, bmo: v.bmo as string | null };
}

function parseEntry(e: unknown): StoredCredential | null {
  if (!isObj(e) || !onlyKeys(e, ["name", "provider", "host", "scopes", "note", "created", "updated", "lastUsed", "lastTested", "value"])) return null;
  if (!isStr(e.name) || !NAME_RE.test(e.name) || !knownProvider(e.provider)) return null;
  if (!Array.isArray(e.scopes) || !e.scopes.every(isStr) || !isStr(e.note) || !isStr(e.created) || !isStr(e.updated)) return null;
  if (e.lastUsed !== null && !isStr(e.lastUsed)) return null;
  if (!isSealed(e.value)) return null;
  if (e.host !== undefined && (!isStr(e.host) || tokenHost({ provider: e.provider, host: e.host }) === undefined)) return null;
  const out: StoredCredential = {
    name: e.name,
    provider: e.provider,
    ...(e.host !== undefined ? { host: e.host } : {}),
    scopes: e.scopes as string[],
    note: e.note,
    created: e.created,
    updated: e.updated,
    lastUsed: e.lastUsed as string | null,
    value: sealedCopy(e.value),
  };
  if (e.lastTested !== undefined) {
    const t = e.lastTested;
    if (!isObj(t) || !isStr(t.at) || !RESULTS.includes(t.result as string)) return null;
    out.lastTested = { at: t.at, result: t.result as NonNullable<StoredCredential["lastTested"]>["result"] };
  }
  return out;
}

const onlyKeys = (o: Record<string, unknown>, allowed: string[]) => Object.keys(o).every((k) => allowed.includes(k));
const sealedCopy = (s: Sealed): Sealed => ({ alg: s.alg, salt: s.salt, iv: s.iv, tag: s.tag, data: s.data, ...(s.kdf ? { kdf: { N: s.kdf.N, r: s.kdf.r, p: s.kdf.p } } : {}) });

/** The bundle's entries with their plain values (null: does not open with the bundle's key). In memory only. */
function openedEntries(payload: BackupPayload): { entry: StoredCredential; plain: string | null }[] {
  return payload.credentials.credentials.map((entry) => ({ entry, plain: openEntry(payload.key?.secret ?? null, entry) }));
}

/** Two entries are the same when their value, provider, host, scopes and note are. */
function sameEntry(a: StoredCredential, aPlain: string, b: StoredCredential, bPlain: string | null): boolean {
  return bPlain === aPlain && a.provider === b.provider && a.host === b.host && a.note === b.note && JSON.stringify(a.scopes) === JSON.stringify(b.scopes);
}

function currentPlain(store: CredentialStore): Map<string, { entry: StoredCredential; plain: string | null }> {
  let secret: string | null;
  try {
    secret = store.keys.current()?.secret ?? null;
  } catch {
    secret = null; // a key file that cannot be used: every saved value counts as different
  }
  const out = new Map<string, { entry: StoredCredential; plain: string | null }>();
  for (const entry of store.snapshot().credentials) {
    out.set(entry.name, { entry, plain: openEntry(secret, entry) });
  }
  return out;
}

/** What restoring `payload` into `store` would do, given the current BMO settings text (null: none). */
export function restorePlan(store: CredentialStore, payload: BackupPayload, currentBmoText: string | null): CredentialRestorePlan {
  return planWith(currentPlain(store), openedEntries(payload), payload, currentBmoText);
}

function planWith(
  have: Map<string, { entry: StoredCredential; plain: string | null }>,
  opened: { entry: StoredCredential; plain: string | null }[],
  payload: BackupPayload,
  currentBmoText: string | null,
): CredentialRestorePlan {
  const add: string[] = [];
  const replace: string[] = [];
  const skipped: string[] = [];
  for (const { entry, plain } of opened) {
    if (plain === null) skipped.push(entry.name);
    else if (!have.has(entry.name)) add.push(entry.name);
    else if (!sameEntry(entry, plain, have.get(entry.name)!.entry, have.get(entry.name)!.plain)) replace.push(entry.name);
  }
  const bmoSettings = payload.bmo === null ? "none" : currentBmoText === null ? "add" : currentBmoText === payload.bmo ? "same" : "replace";
  return { add: add.sort(), replace: replace.sort(), skipped: skipped.sort(), bmoSettings };
}

/** Restore `payload` into `store`: adds the missing credentials, replaces the differing ones (only when
 *  `confirm` is exactly `confirmationFor(plan)`, else `RestoreNeedsConfirm`), skips those that do not open,
 *  and writes the BMO settings through `writeBmo` when they are added or replaced. When this account has no
 *  key file yet and the backup's key came from a key file, that key is put in place and the values are kept
 *  as sealed; otherwise each value is opened with the backup's key in memory and sealed again under this
 *  store's key. Saved credentials not in the backup are left as they are. `checkBmo` runs before any write and throws when the bundle's settings are not valid. Refused on a read-only store. */
export function restoreBackup(
  store: CredentialStore,
  payload: BackupPayload,
  opts: { confirm?: string[]; currentBmoText: string | null; checkBmo: (text: string) => void; writeBmo: (text: string) => void },
): CredentialRestoreAnswer {
  if (store.readOnly) throw new ModelError("This server is read-only: credentials cannot be restored here.");
  const opened = openedEntries(payload);
  const plan = planWith(currentPlain(store), opened, payload, opts.currentBmoText);
  const writesBmo = payload.bmo !== null && (plan.bmoSettings === "add" || plan.bmoSettings === "replace");
  if (writesBmo) opts.checkBmo(payload.bmo!); // before anything is written, so a bad bundle changes nothing
  const needed = confirmationFor(plan);
  if (needed.length) {
    const given = [...(opts.confirm ?? [])].sort();
    if (given.length !== needed.length || given.some((n, i) => n !== needed[i])) throw new RestoreNeedsConfirm(plan);
  }
  const wanted = new Set([...plan.add, ...plan.replace]);
  let keyInstalled = false;
  if (wanted.size && payload.key) {
    let current: Key | null = store.keys.current(); // a key file that cannot be used stops the restore here
    if (!current && store.keys.kind === "file" && payload.key.from === "file" && store.keys.install(payload.key.secret)) {
      keyInstalled = true;
      current = store.keys.current();
    }
    const target = current ?? store.keys.forSealing();
    const keep = target.secret === payload.key.secret;
    const entries = opened.filter((o) => wanted.has(o.entry.name)).map(({ entry, plain }) => (keep ? entry : { ...entry, value: sealEntry(target.secret, entry, plain!) }));
    store.replaceEntries(entries);
  }
  if (writesBmo) opts.writeBmo(payload.bmo!);
  return { plan, keyInstalled };
}
