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
 * The single file of an earlier dp (`<folder>.json`, e.g. `architecture/comments.json`) is split once into record
 * files (a record whose file is already there is skipped, so a second run does nothing new) and then renamed
 * `<folder>.json.migrated`; if a write fails half-way nothing is renamed, and the next read tries again. An old file
 * that cannot be read is left as it is, and every write is refused until a person fixes or removes it. A read-only
 * store (a `--read-only` server, or code that only reads) reads the old file as it is and never splits or renames it.
 *
 * Files changed on disk (by `git checkout`, a merge, another process) are picked up on the next read: each read
 * lists the folder and compares each file's modification time and size, and re-reads only the files that changed.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { UnreadableFile } from "../shared/types.js";
import { ModelError } from "./modelEdits.js";
import { atomicWrite, isObj, stableJson, type Obj } from "./util.js";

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
  readOnly?: boolean;
}

interface Entry<T> {
  stamp: string;
  size: number;
  /** The ID from the file name, when it is one dp gives. */
  id: string | null;
  record: T | null;
  problem: string | null;
}

const CONFLICT = /^(<{7}|={7}|>{7})( |$)/m;

function statOf(file: string): fs.BigIntStats | null {
  try {
    return fs.statSync(file, { bigint: true });
  } catch {
    return null;
  }
}
const stampOf = (s: fs.BigIntStats | null): string => (s ? `${s.mtimeNs}:${s.size}` : "-");

export class RecordFiles<T> {
  /** The folder as a message names it: `architecture/comments`. */
  readonly shown: string;
  private readonly idRe: RegExp;
  private readonly legacy: string;
  private readonly legacyShown: string;
  private readonly readOnly: boolean;
  private entries = new Map<string, Entry<T>>();
  private legacyStamp = "";
  private legacyRecords: T[] = [];
  private legacyProblem: UnreadableFile | null = null;
  /** Why every write is refused (the old single file could not be read or split), or null. */
  private blocked: string | null = null;

  constructor(private readonly o: RecordFilesOptions<T>) {
    this.shown = `${path.basename(path.dirname(o.dir))}/${path.basename(o.dir)}`;
    this.idRe = new RegExp(`^${o.prefix}-[0-9a-f]{10}$`);
    this.legacy = `${o.dir}.json`;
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

  /** Bring the records up to date with the disk (cheap when nothing changed). */
  load(): void {
    const ls = stampOf(statOf(this.legacy));
    if (ls !== this.legacyStamp) this.legacyStamp = this.readLegacy() ? stampOf(statOf(this.legacy)) : "";
    this.scan();
  }

  /** Read (and, unless read-only, split) the single file of an earlier dp. False: try again on the next read. */
  private readLegacy(): boolean {
    this.legacyRecords = [];
    this.legacyProblem = null;
    this.blocked = null;
    let text: string;
    try {
      text = fs.readFileSync(this.legacy, "utf-8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") this.refuseLegacy("it could not be opened");
      return true;
    }
    const list = this.legacyList(text);
    if (!list) return true;
    const seen = new Set<string>();
    const records: T[] = [];
    for (let raw of list) {
      // An ID that is not one dp gives (written by hand) gets one made from it, the same each time.
      if (isObj(raw) && typeof raw.id === "string" && raw.id && !this.isId(raw.id)) raw = { ...raw, id: `${this.o.prefix}-${crypto.createHash("sha256").update(raw.id).digest("hex").slice(0, 10)}` };
      const r = this.o.parse(raw);
      if (r && !seen.has(this.o.idOf(r))) {
        seen.add(this.o.idOf(r));
        records.push(r);
      }
    }
    if (this.readOnly) {
      this.legacyRecords = records;
      return true;
    }
    try {
      for (const r of records) {
        const file = this.fileOf(this.o.idOf(r));
        if (!fs.existsSync(file)) atomicWrite(file, stableJson(this.o.data(r)));
      }
      fs.renameSync(this.legacy, `${this.legacy}.migrated`);
      return true;
    } catch (e) {
      // The error code only: the message would carry an absolute path into the API's answer.
      const why = `a file could not be written or renamed (${(e as NodeJS.ErrnoException).code ?? "error"})`;
      this.legacyProblem = { file: this.legacyShown, reason: `it could not be split into one file per ${this.o.unit}: ${why}` };
      this.blocked = `${this.legacyShown} (from an earlier dp) could not be split into one file per ${this.o.unit} (${why}), so dp will not write any ${this.o.noun} until it can.`;
      return false;
    }
  }

  /** The list in the old single file, or null (and every write refused) when it cannot be read. */
  private legacyList(text: string): unknown[] | null {
    if (CONFLICT.test(text)) return this.refuseLegacy("it has git conflict markers");
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return this.refuseLegacy("it is not valid JSON");
    }
    const list = isObj(data) ? data[this.o.legacyKey] : undefined;
    return Array.isArray(list) ? list : this.refuseLegacy(`it has no "${this.o.legacyKey}" list`);
  }

  private refuseLegacy(reason: string): null {
    this.legacyProblem = { file: this.legacyShown, reason };
    this.blocked = `${this.legacyShown} (from an earlier dp) could not be read (${reason}), so dp will not write any ${this.o.noun} until it is fixed or removed.`;
    return null;
  }

  private scan(): void {
    let names: string[];
    try {
      names = fs.readdirSync(this.o.dir).filter((n) => !n.startsWith("."));
    } catch {
      names = [];
    }
    const next = new Map<string, Entry<T>>();
    for (const name of names) {
      const s = statOf(path.join(this.o.dir, name));
      if (!s) continue; // gone since the listing
      const stamp = stampOf(s);
      const old = this.entries.get(name);
      next.set(name, old && old.stamp === stamp ? old : this.readEntry(name, s, stamp));
    }
    this.entries = next;
  }

  private readEntry(name: string, s: fs.BigIntStats, stamp: string): Entry<T> {
    const base = name.endsWith(".json") ? name.slice(0, -5) : "";
    const id = this.isId(base) ? base : null;
    const e: Entry<T> = { stamp, size: Number(s.size), id, record: null, problem: null };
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
    if (CONFLICT.test(text)) return "it has git conflict markers";
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return "it is not valid JSON";
    }
    const r = this.o.parse(data);
    if (!r) return `it is not a valid ${this.o.unit}`;
    return this.o.idOf(r) === id ? r : "the id in it is not its file name";
  }

  /** The records that could be read (not in any order), plus, on a read-only store, those of the old single file. */
  records(): T[] {
    const out: T[] = [];
    for (const e of this.entries.values()) if (e.record) out.push(e.record);
    if (this.legacyRecords.length) {
      const have = new Set(out.map(this.o.idOf));
      for (const r of this.legacyRecords) if (!have.has(this.o.idOf(r)) && !this.entries.has(`${this.o.idOf(r)}.json`)) out.push(r);
    }
    return out;
  }

  /** The files that could not be read, by name. */
  problems(): UnreadableFile[] {
    const out: UnreadableFile[] = this.legacyProblem ? [this.legacyProblem] : [];
    for (const [name, e] of [...this.entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) if (e.problem) out.push({ file: `${this.shown}/${name}`, reason: e.problem });
    return out;
  }

  /** How many records there are, those that could not be read included (the caps count them). */
  count(): number {
    let n = this.legacyRecords.length;
    for (const e of this.entries.values()) if (e.id) n++;
    return n;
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

  /** Refuse any write while the old single file blocks them, and a write to record `id` when its file could not be read. */
  refuse(id?: string): void {
    if (this.readOnly) throw new ModelError(`This server is read-only: the ${this.o.noun} cannot be changed.`);
    if (this.blocked) throw new ModelError(this.blocked);
    if (id !== undefined && this.isId(id) && this.entries.get(`${id}.json`)?.problem) {
      throw new ModelError(`${this.shown}/${id}.json could not be read, so dp will not write over it. Fix or remove the file.`);
    }
  }

  /** Write one record's file (callers check `refuse` first). */
  put(r: T): void {
    const id = this.o.idOf(r);
    this.refuse(id);
    const file = this.fileOf(id);
    atomicWrite(file, stableJson(this.o.data(r)));
    const s = statOf(file);
    const name = `${id}.json`;
    if (s) this.entries.set(name, { stamp: stampOf(s), size: Number(s.size), id, record: r, problem: null });
  }

  /** Delete one record's file. */
  delete(id: string): void {
    this.refuse(id);
    fs.rmSync(this.fileOf(id), { force: true });
    this.entries.delete(`${id}.json`);
  }

  /**
   * `n` new IDs, in sorted order, none in use; each sorts after `after` when one is given (best effort), so records
   * made at the same moment keep the order they were made in when listed by time and then by ID.
   */
  freshIds(n: number, after?: string): string[] {
    const out = new Set<string>();
    const free = (id: string) => !this.entries.has(`${id}.json`) && !out.has(id);
    const top = 0xffffffffffn;
    // After `after`: a small random step up from it each time (a fully random ID would rarely sort after it).
    let at = after !== undefined && this.isId(after) ? BigInt(`0x${after.slice(this.o.prefix.length + 1)}`) : null;
    while (out.size < n) {
      if (at !== null) {
        at += 1n + BigInt(crypto.randomBytes(2).readUInt16BE());
        if (at > top) at = null; // no room left above it: random IDs, the order of these few is best effort
      }
      const id = `${this.o.prefix}-${at !== null ? at.toString(16).padStart(10, "0") : crypto.randomBytes(5).toString("hex")}`;
      if (free(id)) out.add(id);
    }
    return [...out].sort();
  }
}
