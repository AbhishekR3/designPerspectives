/**
 * One JSON file per record in a folder beside the model: the comment threads (`architecture/comments/<id>.json`,
 * REC-01) and the checklist items (`architecture/checklist/<id>.json`, REC-05). A change writes or deletes only the
 * file of the one record it changes, so two people who add records on different branches do not conflict in git.
 *
 * File names come only from IDs dp made (`<prefix>-` and 10 hex digits): a path is built from an ID only after it
 * is checked. A file that cannot be read (bad JSON, git conflict markers, the wrong shape, an ID that is not its
 * name, a name dp does not give) is listed by `problems()`; every other record keeps working, and a change to that
 * record is refused with a message naming the file, so dp never writes over what it could not read.
 *
 * The single file of an earlier dp (`<folder>.json`, e.g. `architecture/comments.json`):
 * - While the folder has no record files, reads show the old file's records and change nothing on disk. The first
 *   write splits it into record files and renames it `<folder>.json.migrated` (`.migrated-2`, `-3`, … when that
 *   name is taken), then makes the change. If the split fails, the files it wrote are removed, nothing is renamed,
 *   the write is refused, and reads keep showing the old records.
 * - Beside a folder that already has record files (split before; the old file came back from another branch or an
 *   older dp) it is never split again: it is ignored and listed by `problems()`, and writes to the folder go on.
 * - When it cannot be read and the folder has no record files, it is listed and every write is refused until a
 *   person fixes or removes it.
 * A read-only store (a `--read-only` server, or code that only reads) never splits or renames it.
 *
 * Files changed on disk (by `git checkout`, a merge, another process) are picked up on the next read: each read
 * lists the folder and compares each file's modification time and size, and re-reads only the files that changed.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { UnreadableFile } from "../shared/types.js";
import { ModelError } from "./modelEdits.js";
import { atomicWrite, isObj, readPlainFile, stableJson, type Obj } from "./util.js";

export interface RecordFilesOptions<T> {
  /** The folder, e.g. `<project>/architecture/comments`. */
  dir: string;
  /** The ID prefix dp gives: `c` for threads, `k` for checklist items. */
  prefix: string;
  /** The list's key in the single file of an earlier dp: `threads`, `items`. */
  legacyKey: string;
  /** What the records are, for messages: "comments", "checklist items". */
  noun: string;
  /** One record, for messages: "thread", "item". */
  unit: string;
  /** One record from a file's JSON; null when it is not a valid one. */
  parse: (v: unknown) => T | null;
  /** The record as it is written (keys in a fixed order). */
  data: (t: T) => Obj;
  idOf: (t: T) => string;
  /** When the record was made (an ISO time), for `freshIds`. */
  atOf: (t: T) => string;
  readOnly?: boolean;
}

/** A record as `RecordFiles.putBack` brings it back after it was deleted: its file's bytes and modification time (ms; null: not known). */
export interface RecordCopy {
  id: string;
  data: Buffer;
  modifiedAt: number | null;
}

interface Entry<T> {
  stamp: string;
  /** The file's modification time in ms. */
  mtimeMs: number;
  size: number;
  /** The ID from the file name, when it is one dp gives. */
  id: string | null;
  record: T | null;
  problem: string | null;
}

/** The single file of an earlier dp, as the last read found it. */
type Legacy<T> =
  | { kind: "none" }
  /** Read, the folder has no record files: its records are shown, and the first write splits it. */
  | { kind: "pending"; records: T[] }
  /** Cannot be read, the folder has no record files: every write is refused. */
  | { kind: "unreadable"; reason: string }
  /** Beside a folder that has record files: ignored (listed by `problems()`). */
  | { kind: "ignored" };

const CONFLICT = /^(<{7}|={7}|>{7})( |$)/m;

type ReadRules<T> = Pick<RecordFilesOptions<T>, "prefix" | "legacyKey" | "unit" | "parse" | "idOf">;

/** The record in a file's text, or why it cannot be read: the one rule set for the disk and for files read at a git commit. */
function parseRecordText<T>(o: ReadRules<T>, text: string, id: string): T | string {
  if (CONFLICT.test(text)) return "it has git conflict markers";
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return "it is not valid JSON";
  }
  const r = o.parse(data);
  if (!r) return `it is not a valid ${o.unit}`;
  return o.idOf(r) === id ? r : "the id in it is not its file name";
}

/** The records in the old single file's text, or why it cannot be read. */
function parseLegacyText<T>(o: ReadRules<T>, text: string): { records: T[] | null; reason: string } {
  if (CONFLICT.test(text)) return { records: null, reason: "it has git conflict markers" };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { records: null, reason: "it is not valid JSON" };
  }
  const list = isObj(data) ? data[o.legacyKey] : undefined;
  if (!Array.isArray(list)) return { records: null, reason: `it has no "${o.legacyKey}" list` };
  const seen = new Set<string>();
  const records: T[] = [];
  for (let raw of list) {
    // An ID that is not one dp gives (written by hand) gets one made from it, the same each time.
    if (isObj(raw) && typeof raw.id === "string" && raw.id && !isRecordId(o.prefix, raw.id))
      raw = { ...raw, id: `${o.prefix}-${crypto.createHash("sha256").update(raw.id).digest("hex").slice(0, 10)}` };
    const r = o.parse(raw);
    if (r && !seen.has(o.idOf(r))) {
      seen.add(o.idOf(r));
      records.push(r);
    }
  }
  return { records, reason: "" };
}

const idPattern = (prefix: string): RegExp => new RegExp(`^${prefix}-[0-9a-f]{10}$`);
const isRecordId = (prefix: string, id: string): boolean => idPattern(prefix).test(id);

const ignoredLegacyReason = (dir: string, unit: string): string => {
  const base = path.basename(dir);
  return `${base}.json from an earlier dp is beside ${base}/ and is ignored; copy any ${unit}s you need by hand, then delete it.`;
};

/**
 * Record files held in memory (read at a git commit, for example), read with the same rules as the folder on disk:
 * only names dp gives, no git conflict markers, JSON, the shape, an id that is the file name. The old single file
 * is used only when there are no record files; beside record files it is listed as ignored.
 */
export function readRecordData<T>(o: ReadRules<T> & Pick<RecordFilesOptions<T>, "dir">, files: { name: string; data: Buffer }[], legacy: Buffer | null): { records: T[]; problems: UnreadableFile[] } {
  const shown = `${path.basename(path.dirname(o.dir))}/${path.basename(o.dir)}`;
  const records: T[] = [];
  const problems: UnreadableFile[] = [];
  let recordFiles = 0;
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (f.name.startsWith(".")) continue;
    const base = f.name.endsWith(".json") ? f.name.slice(0, -5) : "";
    if (!isRecordId(o.prefix, base)) {
      problems.push({ file: `${shown}/${f.name}`, reason: `the name is not one dp gives (${o.prefix}- and 10 hex digits, then .json)` });
      continue;
    }
    recordFiles++;
    const r = parseRecordText(o, f.data.toString("utf-8"), base);
    if (typeof r === "string") problems.push({ file: `${shown}/${f.name}`, reason: r });
    else records.push(r);
  }
  if (legacy) {
    const legacyShown = `${shown}.json`;
    if (recordFiles > 0) problems.unshift({ file: legacyShown, reason: ignoredLegacyReason(o.dir, o.unit) });
    else {
      const l = parseLegacyText(o, legacy.toString("utf-8"));
      if (l.records) for (const r of l.records) records.push(r);
      else problems.unshift({ file: legacyShown, reason: l.reason });
    }
  }
  return { records, problems };
}

function statOf(file: string): fs.BigIntStats | null {
  try {
    return fs.statSync(file, { bigint: true });
  } catch {
    return null;
  }
}
const stampOf = (s: fs.BigIntStats | null): string => (s ? `${s.mtimeNs}:${s.size}` : "-");
/** Anything at `file`, a broken symlink included. */
function taken(file: string): boolean {
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

export class RecordFiles<T> {
  /** The folder as a message names it: `architecture/comments`. */
  readonly shown: string;
  private readonly idRe: RegExp;
  private readonly legacyFile: string;
  private readonly legacyShown: string;
  private readonly readOnly: boolean;
  private entries = new Map<string, Entry<T>>();
  /** How many files in the folder have a name dp gives (read or not). */
  private recordFiles = 0;
  private legacy: Legacy<T> = { kind: "none" };
  /** The old file's last parse, by its stamp (re-read only when it changes). */
  private legacyCache: { stamp: string; mtimeMs: number; records: T[] | null; reason: string; ids?: Set<string> } | null = null;

  constructor(private readonly o: RecordFilesOptions<T>) {
    this.shown = `${path.basename(path.dirname(o.dir))}/${path.basename(o.dir)}`;
    this.idRe = idPattern(o.prefix);
    this.legacyFile = `${o.dir}.json`;
    this.legacyShown = `${this.shown}.json`;
    this.readOnly = !!o.readOnly;
  }

  isId(id: string): boolean {
    return this.idRe.test(id);
  }

  private fileOf(id: string): string {
    if (!this.isId(id)) throw new Error(`Not a ${this.o.unit} ID: ${JSON.stringify(id)}`);
    return path.join(this.o.dir, `${id}.json`);
  }

  /** Bring the records up to date with the disk (cheap when nothing changed). Never writes. */
  load(): void {
    this.scan();
    this.legacy = this.legacyState();
  }

  /**
   * Bring the one record `id` up to date with the disk, without a look at the others: for work on many records one after another, where
   * a `load()` for each would look at every file each time. What else changed on disk is found by the next `load()`.
   */
  loadOne(id: string): void {
    // While no record files are known, whether the old single file is split depends on what is in the folder now.
    if (this.recordFiles === 0 || !this.isId(id)) return this.load();
    const name = `${id}.json`;
    const s = statOf(path.join(this.o.dir, name));
    const old = this.entries.get(name);
    if (!s) {
      if (this.entries.delete(name)) this.recordFiles--;
    } else if (old?.stamp !== stampOf(s)) {
      if (!old) this.recordFiles++;
      this.entries.set(name, this.readEntry(name, s, stampOf(s)));
    }
    this.legacy = this.legacyState();
  }

  private legacyState(): Legacy<T> {
    const s = statOf(this.legacyFile);
    if (!s) {
      this.legacyCache = null;
      return { kind: "none" };
    }
    if (this.recordFiles > 0) return { kind: "ignored" };
    const stamp = stampOf(s);
    if (this.legacyCache?.stamp !== stamp) this.legacyCache = { stamp, mtimeMs: Number(s.mtimeNs / 1_000_000n), ...this.readLegacy() };
    const { records, reason } = this.legacyCache;
    return records ? { kind: "pending", records } : { kind: "unreadable", reason };
  }

  /** The records of the old single file, or why it cannot be read. */
  private readLegacy(): { records: T[] | null; reason: string } {
    let text: string;
    try {
      text = fs.readFileSync(this.legacyFile, "utf-8");
    } catch {
      return { records: null, reason: "it could not be opened" };
    }
    return parseLegacyText(this.o, text);
  }

  /**
   * Split the old single file into record files and rename it, before the first write (only while `pending`).
   * Records of the old file made at the same time keep their IDs, so after the split they are listed in the order
   * the store sorts them (time, then its own keys, then ID), not always the order the old file listed them: a
   * known limit of the old format, which gave such records random IDs.
   */
  private split(): void {
    if (this.legacy.kind !== "pending") return;
    const written: string[] = [];
    try {
      for (const r of this.legacy.records) {
        const file = this.fileOf(this.o.idOf(r));
        if (taken(file)) continue; // made since the last read (another process): never written over
        atomicWrite(file, stableJson(this.o.data(r)));
        written.push(file);
      }
      let n = 1;
      const to = () => `${this.legacyFile}.migrated${n > 1 ? `-${n}` : ""}`;
      while (taken(to())) n++;
      fs.renameSync(this.legacyFile, to());
    } catch (e) {
      // Undo, so the folder still has no record files and the old file stays the one that is read.
      for (const file of written) fs.rmSync(file, { force: true });
      // The error code only: the message would carry an absolute path into the API's answer.
      const code = (e as NodeJS.ErrnoException).code ?? "error";
      throw new ModelError(
        `${this.legacyShown} (from an earlier dp) could not be split into one file per ${this.o.unit}: a file could not be written or renamed (${code}). Nothing was changed; dp tries again on the next change.`,
      );
    }
    this.legacyCache = null;
    this.legacy = { kind: "none" };
    this.scan();
  }

  private scan(): void {
    let names: string[];
    try {
      names = fs.readdirSync(this.o.dir).filter((n) => !n.startsWith("."));
    } catch {
      names = [];
    }
    const next = new Map<string, Entry<T>>();
    let recordFiles = 0;
    for (const name of names) {
      const s = statOf(path.join(this.o.dir, name));
      if (!s) continue; // gone since the listing
      const stamp = stampOf(s);
      const old = this.entries.get(name);
      const e = old && old.stamp === stamp ? old : this.readEntry(name, s, stamp);
      next.set(name, e);
      if (e.id) recordFiles++;
    }
    this.entries = next;
    this.recordFiles = recordFiles;
  }

  private readEntry(name: string, s: fs.BigIntStats, stamp: string): Entry<T> {
    const base = name.endsWith(".json") ? name.slice(0, -5) : "";
    const id = this.isId(base) ? base : null;
    const e: Entry<T> = { stamp, mtimeMs: Number(s.mtimeNs / 1_000_000n), size: Number(s.size), id, record: null, problem: null };
    if (!id) e.problem = `the name is not one dp gives (${this.o.prefix}- and 10 hex digits, then .json)`;
    else if (!s.isFile()) e.problem = "it is not a file";
    else {
      const r = this.readRecord(path.join(this.o.dir, name), id);
      if (typeof r === "string") e.problem = r;
      else e.record = r;
    }
    return e;
  }

  /** The record in `file`, or why it cannot be read. */
  private readRecord(file: string, id: string): T | string {
    let text: string;
    try {
      text = fs.readFileSync(file, "utf-8");
    } catch {
      return "it could not be opened";
    }
    return parseRecordText(this.o, text, id);
  }

  /** The records that could be read (not in any order): the folder's, or the old single file's until it is split. */
  records(): T[] {
    const out: T[] = [];
    for (const e of this.entries.values()) if (e.record) out.push(e.record);
    // One at a time: a spread of an old file's many records would pass each as an argument, past what a call can take.
    if (this.legacy.kind === "pending") for (const r of this.legacy.records) out.push(r);
    return out;
  }

  /** Record `id` as the last `load()` found it, or undefined (also when its file could not be read). */
  find(id: string): T | undefined {
    if (!this.isId(id)) return undefined;
    const e = this.entries.get(`${id}.json`);
    if (e) return e.record ?? undefined;
    return this.legacy.kind === "pending" ? this.legacy.records.find((r) => this.o.idOf(r) === id) : undefined;
  }

  /** When record `id`'s file was last changed (ms), as the last `load()` found it; an unsplit old single file's time for its records; null when unknown. */
  modifiedAt(id: string): number | null {
    if (!this.isId(id)) return null;
    const e = this.entries.get(`${id}.json`);
    if (e) return e.record ? e.mtimeMs : null;
    if (this.legacy.kind === "pending" && this.legacyCache) {
      // The IDs of the old file's records, made once per read of it (a look per record would be quadratic).
      const c = this.legacyCache;
      c.ids ??= new Set(this.legacy.records.map((r) => this.o.idOf(r)));
      if (c.ids.has(id)) return c.mtimeMs;
    }
    return null;
  }

  /** The files that could not be read, by name, and an old single file that is not read. */
  problems(): UnreadableFile[] {
    const out: UnreadableFile[] = [];
    if (this.legacy.kind === "unreadable") out.push({ file: this.legacyShown, reason: this.legacy.reason });
    if (this.legacy.kind === "ignored") {
      out.push({ file: this.legacyShown, reason: ignoredLegacyReason(this.o.dir, this.o.unit) });
    }
    for (const [name, e] of [...this.entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) if (e.problem) out.push({ file: `${this.shown}/${name}`, reason: e.problem });
    return out;
  }

  /** How many records there are, those that could not be read included (the caps count them). */
  count(): number {
    return this.recordFiles + (this.legacy.kind === "pending" ? this.legacy.records.length : 0);
  }

  /** Bytes of all the files in the folder. */
  totalBytes(): number {
    let n = 0;
    for (const e of this.entries.values()) n += e.size;
    return n;
  }

  sizeOnDisk(id: string): number {
    return this.entries.get(`${id}.json`)?.size ?? 0;
  }

  /** Bytes of the record as `put` writes it. */
  sizeOf(r: T): number {
    return Buffer.byteLength(stableJson(this.o.data(r)), "utf-8");
  }

  /**
   * Refuse any write on a read-only store or while an old single file that cannot be read blocks them, and a write
   * to record `id` when its file could not be read. Uses what the last `load()` found.
   */
  refuse(id?: string): void {
    if (this.readOnly) throw new ModelError(`This server is read-only: the ${this.o.noun} cannot be changed.`);
    if (this.legacy.kind === "unreadable") {
      throw new ModelError(`${this.legacyShown} (from an earlier dp) could not be read (${this.legacy.reason}), so dp will not write any ${this.o.noun} until it is fixed or removed.`);
    }
    if (id !== undefined && this.isId(id) && this.entries.get(`${id}.json`)?.problem) {
      throw new ModelError(`${this.shown}/${id}.json could not be read, so dp will not write over it. Fix or remove the file.`);
    }
  }

  /** Write one record's file (splitting an old single file first). */
  put(r: T): void {
    const id = this.o.idOf(r);
    this.refuse(id);
    this.split();
    const file = this.fileOf(id);
    atomicWrite(file, stableJson(this.o.data(r)));
    const s = statOf(file);
    const name = `${id}.json`;
    if (s) {
      if (!this.entries.get(name)?.id) this.recordFiles++;
      this.entries.set(name, { stamp: stampOf(s), mtimeMs: Number(s.mtimeNs / 1_000_000n), size: Number(s.size), id, record: r, problem: null });
    }
  }

  /**
   * Write the files of several new records, all or none (splitting an old single file first): when one cannot be written, those
   * written so far are deleted again and the write is refused.
   */
  putAll(records: readonly T[]): void {
    const written: string[] = [];
    try {
      for (const r of records) {
        this.put(r);
        written.push(this.o.idOf(r));
      }
    } catch (e) {
      const left = written.filter((id) => {
        try {
          this.delete(id);
          return false;
        } catch {
          return true;
        }
      });
      // Refused, or the old file could not be split: said by the store already, before anything was written.
      if (e instanceof ModelError) throw e;
      // The error code only: the message would carry an absolute path into the API's answer.
      const code = (e as NodeJS.ErrnoException).code ?? "error";
      throw new ModelError(
        `The ${this.o.noun} could not be added to ${this.shown}/: a file could not be written (${code}). ${left.length ? `${left.length} of the files written before it could not be removed again.` : "Nothing was added."}`,
      );
    }
  }

  /** Delete one record's file (splitting an old single file first). */
  delete(id: string): void {
    this.refuse(id);
    this.split();
    fs.rmSync(this.fileOf(id), { force: true });
    if (this.entries.delete(`${id}.json`)) this.recordFiles--;
  }

  /** Record `id` as `putBack` takes it: its file's bytes and time (of a record in an old single file: the bytes and the time its own file would have). Undefined when there is none. */
  copyOf(id: string): RecordCopy | undefined {
    const r = this.find(id);
    if (!r) return undefined;
    const own = this.entries.has(`${id}.json`) ? readPlainFile(this.fileOf(id)) : null;
    return { id, data: own ?? Buffer.from(stableJson(this.o.data(r)), "utf-8"), modifiedAt: this.modifiedAt(id) };
  }

  /**
   * Bring back a record that was deleted, from its copy: the same bytes, and the same time, because it is not new (notices.ts reads
   * the time as its arrival). False when something is at its name again: that stays as it is. An old single file is split first.
   */
  putBack({ id, data, modifiedAt }: RecordCopy): boolean {
    this.refuse();
    const file = this.fileOf(id);
    if (this.find(id) || taken(file)) return false;
    this.split();
    atomicWrite(file, data);
    if (modifiedAt !== null) {
      // Half a millisecond on: a time given in seconds is rounded, and must not come out as the millisecond before.
      const at = (modifiedAt + 0.5) / 1000;
      try {
        fs.utimesSync(file, at, at);
      } catch {
        /* it then reads as new */
      }
    }
    this.loadOne(id);
    return true;
  }

  /**
   * `n` new IDs, in sorted order, none in use, for records made at time `at`: each sorts after the IDs of the
   * records already made at that time (best effort), so records made at the same moment keep the order they were
   * made in when listed by time and then by ID.
   */
  freshIds(n: number, at: string): string[] {
    const when = Date.parse(at);
    const same = this.records()
      .filter((r) => Date.parse(this.o.atOf(r)) === when)
      .map(this.o.idOf)
      .sort();
    const after = same.at(-1);
    const used = new Set(this.records().map(this.o.idOf));
    const out = new Set<string>();
    const free = (id: string) => !this.entries.has(`${id}.json`) && !used.has(id) && !out.has(id);
    const top = 0xffffffffffn;
    // After `after`: a small random step up from it each time (a fully random ID would rarely sort after it).
    let next = after !== undefined && this.isId(after) ? BigInt(`0x${after.slice(this.o.prefix.length + 1)}`) : null;
    while (out.size < n) {
      if (next !== null) {
        next += 1n + BigInt(crypto.randomBytes(2).readUInt16BE());
        if (next > top) next = null; // no room left above it: random IDs, the order of these few is best effort
      }
      const id = `${this.o.prefix}-${next !== null ? next.toString(16).padStart(10, "0") : crypto.randomBytes(5).toString("hex")}`;
      if (free(id)) out.add(id);
    }
    return [...out].sort();
  }
}
