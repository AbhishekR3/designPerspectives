/**
 * What was accepted on this computer, kept next to dp's key file (`keyDir()`), outside every project, so that nothing a clone, a
 * copy or a zip brings can count as accepted: BMO's commands (assistant/commandAccept.ts, COD-08), the lists a project adds
 * (acceptedHere.ts, SEC-02, SEC-03), the programs a repository names (gitPrograms.ts, DRF-07), committing when a draft is applied
 * (commitSetting.ts, DRF-07), the code folders of a hub's projects (codeFolderRecord.ts, HUB-04) and what a coding agent may ask a project
 * for (mcpAccept.ts, PRO-12). One file for each.
 *
 *   {"version": 1, "accepted": {"<real path of a folder>": {"hash": "<sha256>", "at": "<ISO time>"}}}
 *
 * (What stands for a folder is the record's own in codeFolderRecord.ts and mcpAccept.ts.)
 *
 * Mode 0600 in a 0700 folder, written atomically and never through a link. A record that cannot be used (a link, not a plain
 * file, readable by other accounts, another owner, damaged) accepts nothing and is never written over: reading it throws.
 */

import fs from "node:fs";
import path from "node:path";
import { keyDir } from "./credentials.js";
import { ModelError } from "./modelEdits.js";
import { atomicWrite, isObj } from "./util.js";

/** One such record. */
export interface AcceptRecord {
  /** Its file name in the key folder. */
  file: string;
  /** What a person does again after a damaged record was removed, as in "accept the commands again". */
  again: string;
  /** Messages give its path. False: only its name, for messages that a browser on another computer can show. */
  showPath: boolean;
  /** Its entries may say `elsewhere`. */
  elsewhere?: boolean;
}

export interface AcceptedEntry {
  hash: string;
  at: string;
  /** The OK also holds for what is asked for from another computer (gitPrograms.ts). */
  elsewhere?: true;
}

export type AcceptedEntries = Record<string, AcceptedEntry>;

const HASH_RE = /^[0-9a-f]{64}$/;

/** The record's path (`dir`: the key folder, default `keyDir()` read from the environment now). */
export const recordFile = (record: AcceptRecord, dir: string = keyDir()): string => path.join(path.resolve(dir), record.file);

/** The key of a folder in a record: its real path (the folder must exist). */
export const folderKey = (folder: string): string => fs.realpathSync(path.resolve(folder));

const codeOf = (e: unknown): string | undefined => (e as NodeJS.ErrnoException).code;

/** An entry of a record as it was read (null: it is not one, and the record is damaged), and as it is written. */
export interface EntryForm<T> {
  read(value: unknown): T | null;
  write(entry: T): unknown;
}

const formOf = (record: AcceptRecord): EntryForm<AcceptedEntry> => {
  const known = record.elsewhere ? ["hash", "at", "elsewhere"] : ["hash", "at"];
  return {
    read: (e) => {
      if (!isObj(e) || Object.keys(e).some((k) => !known.includes(k))) return null;
      if (typeof e.hash !== "string" || !HASH_RE.test(e.hash) || typeof e.at !== "string" || (e.elsewhere !== undefined && e.elsewhere !== true)) return null;
      return { hash: e.hash, at: e.at, ...(e.elsewhere ? { elsewhere: true } : {}) };
    },
    write: (e) => ({ hash: e.hash, at: e.at, ...(e.elsewhere ? { elsewhere: true } : {}) }),
  };
};

/** The entries, strictly: a ModelError when the record cannot be used; none when there is no record. */
export const readAccepted = (record: AcceptRecord, file: string): AcceptedEntries => readEntries(record, file, formOf(record));

/** Write the record: folders in sorted order, each entry's keys in one order. */
export const writeAccepted = (record: AcceptRecord, file: string, entries: AcceptedEntries): void => writeEntries(record, file, formOf(record), entries);

/** `readAccepted` for a record with entries of its own form. */
export function readEntries<T>(record: AcceptRecord, file: string, form: EntryForm<T>): Record<string, T> {
  const name = record.showPath ? file : `${record.file} (next to dP's key file)`;
  let st: fs.Stats;
  try {
    st = fs.lstatSync(file);
  } catch (e) {
    if (codeOf(e) === "ENOENT") return {};
    throw new ModelError(`dP cannot read ${name}: ${codeOf(e) ?? "error"}.`);
  }
  if (st.isSymbolicLink()) throw new ModelError(`${name} is a symbolic link; dP only uses a plain file it made.`);
  if (!st.isFile()) throw new ModelError(`${name} is not a plain file.`);
  if (st.mode & 0o077) throw new ModelError(`${name} can be read or written by other accounts; dP will not use it. Run \`chmod 600${record.showPath ? ` ${file}\`` : "` on it"}.`);
  const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
  if (typeof uid === "number" && st.uid !== uid) throw new ModelError(`${name} belongs to another account; dP will not use it.`);
  if (st.size > 4 * 1024 * 1024) throw new ModelError(`${name} is damaged.`);
  let doc: unknown;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    throw new ModelError(`${name} is damaged (not JSON).`);
  }
  const damaged = () => new ModelError(`${name} is damaged; remove it and ${record.again}.`);
  if (!isObj(doc) || doc.version !== 1 || !isObj(doc.accepted) || Object.keys(doc).some((k) => k !== "version" && k !== "accepted")) throw damaged();
  const accepted: Record<string, T> = {};
  for (const [folder, e] of Object.entries(doc.accepted)) {
    const entry = path.isAbsolute(folder) ? form.read(e) : null;
    if (entry === null) throw damaged();
    accepted[folder] = entry;
  }
  return accepted;
}

/** `writeAccepted` for a record with entries of its own form. */
export function writeEntries<T>(record: AcceptRecord, file: string, form: EntryForm<T>, entries: Record<string, T>): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700); // this one folder only, never its parents
  readEntries(record, file, form); // a record that cannot be used (a link included) is never written over
  const accepted: Record<string, unknown> = {};
  for (const [folder, e] of Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : 1))) accepted[folder] = form.write(e);
  atomicWrite(file, JSON.stringify({ version: 1, accepted }, null, 2) + "\n", 0o600);
}
