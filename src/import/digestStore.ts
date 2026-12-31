/**
 * The files of the digests (COD-13, Wave 22). What they say is in digestFacts.ts, and digests.ts decides when one is written.
 *
 *   architecture/import/digests/<id>.json         the record of a part; committed
 *   architecture/import/digests/<id>.md           the same as text for people; dp reads only its last line
 *   architecture/import/digests/MAP.md            the whole system
 *   architecture/import/digests/<id>.summary.md   an accepted summary; never written or removed here
 *   .dp/digests/built.json                        which records this computer built, sealed with its key
 *
 * **A repository can bring all of the first four**, so nothing in them is trusted. The name of a file is made from the ID that is asked for and
 * never from what a file says; each folder on the way has to be a plain folder, and a file a plain file, also for reading; a record must be the
 * one of the part that is asked for; and only a record whose bytes are in the sealed list counts as built here.
 */

import fs from "node:fs";
import path from "node:path";
import { isSealed, keyForWriting, readKey, readPlain, sealed, StoreProblem, codeOf, type KeyWords } from "../assistant/localKey.js";
import { keyDir } from "../core/credentials.js";
import { ModelError } from "../core/modelEdits.js";
import { FolderProblem, privateFolder } from "../core/privateFolder.js";
import { atomicWrite, isObj, realLoose } from "../core/util.js";
import { cannotWrite, folderRefused, RECORD_NOT_WRITTEN, recordFolder, type RecordProblem } from "../shared/digestWords.js";
import { MAP_FILE, MAP_STEM, markOf, markWithin, parseRecord, RECORD_MAX_BYTES, recordHash, stemOf, type DigestRecord } from "./digestFacts.js";
import { openImportFolder } from "./plainFolder.js";

const FOLDER = "digests";
/** No text dp writes here is larger. */
const TEXT_MAX_BYTES = 1_000_000;
/** The most names of the folder that are looked at. */
const NAMES_MAX = 50_000;
/** The most parts that are gone, of one look or build: the first by name. */
const LEFTOVERS_MAX = 5_000;

/** A folder on the way is a link or a file. */
export class DigestFolder extends ModelError {}

/** The folder of the digests, or null when there is none (and `make` is false). `DigestFolder` when it, or `import/`, is no plain folder. */
export const openDigestFolder = (root: string, make: boolean): string | null => openImportFolder(root, [FOLDER], make, (folder) => new DigestFolder(folderRefused(folder)));

// ------------------------------------------------------------------ records

/** A record as it is on the disk, with the hash of its bytes; or why there is none that dp can read. `none`: no file. */
export type RecordRead = { record: DigestRecord; hash: string; bytes: number } | { problem: RecordProblem; bytes: number } | "none";

/** What one file here holds; "shut" when it cannot be opened. */
function readHere(file: string, max: number): ReturnType<typeof readPlain> | "shut" {
  try {
    return readPlain(file, max);
  } catch {
    return "shut";
  }
}

/** The record in `<stem>.json`, whoever it is of. */
function readStem(dir: string, stem: string): RecordRead {
  const got = readHere(path.join(dir, `${stem}.json`), RECORD_MAX_BYTES);
  if (got === null) return "none";
  if (got === "shut") return { problem: "shut", bytes: 0 };
  if (!Buffer.isBuffer(got)) return { problem: got === "too large" ? "large" : "link", bytes: 0 };
  const record = parseRecord(got.toString("utf-8"));
  return "problem" in record ? { ...record, bytes: got.length } : { record, hash: recordHash(got), bytes: got.length };
}

/** The record of the part `id`. */
export function readRecord(dir: string, id: string): RecordRead {
  const got = readStem(dir, stemOf(id));
  return got !== "none" && "record" in got && got.record.id !== id ? { problem: "other", bytes: got.bytes } : got;
}

const FILE_ENDING = { record: ".json", text: ".md" } as const;
/** The path of a file of a part. */
export const digestFile = (dir: string, id: string, what: keyof typeof FILE_ENDING): string => path.join(dir, `${stemOf(id)}${FILE_ENDING[what]}`);
export const mapFile = (dir: string): string => path.join(dir, MAP_FILE);

/** The text of a file here, or null: there is none, or none that dp could have written. */
export function readText(file: string): string | null {
  const got = readHere(file, TEXT_MAX_BYTES);
  return Buffer.isBuffer(got) ? got.toString("utf-8") : null;
}

/**
 * What stands in the place of a text that a build writes. `own`: what dp wrote there. `changed`: a text of dp's that somebody changed (above its last
 * line, of the map nobody can tell), or that git put together from two, with the marks of a conflict in it. `other`: a file that dp did not write.
 */
export function textInPlace(file: string, what: string): "missing" | "link" | "own" | "changed" | "other" {
  const got = readHere(file, TEXT_MAX_BYTES);
  if (got === null) return "missing";
  if (got === "link") return "link";
  const text = Buffer.isBuffer(got) ? got.toString("utf-8") : "";
  const mark = markOf(text);
  if (mark?.what !== what) return markWithin(text, what) ? "changed" : "other";
  return mark.holds || what === MAP_STEM ? "own" : "changed";
}

/** Writes a file when it does not hold just this, and says whether it did. A link in its place gives way to the file. */
export function writeIfNew(file: string, text: string): boolean {
  const have = readHere(file, RECORD_MAX_BYTES);
  if (Buffer.isBuffer(have) && have.equals(Buffer.from(text, "utf-8"))) return false;
  try {
    atomicWrite(file, text);
  } catch (e) {
    throw new ModelError(cannotWrite(codeOf(e)));
  }
  return true;
}

// ------------------------------------------------------------------ files of parts that are gone

/** The files of a part that is not in the model. */
export interface Leftover {
  /** The ID its record has, else the name of its files. */
  id: string;
  stem: string;
  endings: ReadonlySet<string>;
  /** Names of files that dp wrote: they can go. */
  own: string[];
  /** Names of files that stay: an accepted summary, a text that somebody changed, a record that dp cannot read. */
  kept: string[];
  summary: boolean;
}

const LEFTOVER = /^(_?[a-z0-9][a-z0-9-]{0,80})(\.summary\.md|\.md|\.json)$/;

/** The files here whose names are of no part in `ids`: for each name without its ending the endings there are. In the order of the names, at most `LEFTOVERS_MAX`. */
export function strayNames(dir: string, ids: Iterable<string>): [stem: string, endings: ReadonlySet<string>][] {
  const stems = new Set([...ids].map(stemOf));
  const found = new Map<string, Set<string>>();
  for (const name of fs.readdirSync(dir).slice(0, NAMES_MAX)) {
    const [, stem, ending] = LEFTOVER.exec(name) ?? [];
    // On a disk that ignores letter case "map.md" is the map.
    if (stem === undefined || stem === MAP_STEM || stems.has(stem)) continue;
    found.set(stem, (found.get(stem) ?? new Set()).add(ending!));
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, LEFTOVERS_MAX);
}

/**
 * What one of those names is, or null; `bytes`: how much was read for it. A record is dp's when dp can read it and its own ID gives the file's name, a
 * text when its last line says so and nobody changed it since. The two go together or stay together: a text that somebody changed holds a person's
 * words, and one of them alone would no longer say what the other is. A file that neither speaks for is not mentioned: dp does not know it.
 */
export function leftoverOf(dir: string, stem: string, endings: ReadonlySet<string>): { left: Leftover | null; bytes: number } {
  const read = endings.has(".json") ? readStem(dir, stem) : "none";
  const record = read !== "none" && "record" in read && stemOf(read.record.id) === stem ? read.record : null;
  const text = endings.has(".md") ? readText(path.join(dir, `${stem}.md`)) : null;
  const mark = text === null ? null : markOf(text);
  const mine = mark?.what === stem || (text !== null && markWithin(text, stem));
  const plain = (record || !endings.has(".json")) && (!endings.has(".md") || (mark?.what === stem && mark.holds));
  const both = record || mine ? [".json", ".md"].filter((e) => endings.has(e)).map((e) => stem + e) : [];
  const summary = endings.has(".summary.md");
  const own = plain ? both : [];
  const kept = [...(plain ? [] : both), ...(summary ? [`${stem}.summary.md`] : [])];
  const bytes = (read === "none" ? 0 : read.bytes) + (text?.length ?? 0);
  return { left: own.length || kept.length ? { id: record?.id ?? stem, stem, endings, own, kept, summary } : null, bytes };
}

/** Removes files that `leftoverOf` called dp's. */
export function removeFiles(dir: string, names: readonly string[]): void {
  for (const name of names) if (LEFTOVER.test(name)) fs.rmSync(path.join(dir, name), { force: true });
}

// ------------------------------------------------------------------ what was built here

const LEVELS = [".dp", FOLDER];
const BUILT_FILE = "built.json";
const BUILT_MAX_BYTES = 4_000_000;
const KEY_WORDS: KeyWords = { not: "dP keeps no record of the digests it built", gone: "the digests are then to be built again" };
/** The project is a part of it: the record of a project that was copied says nothing of what was built from the code of the copy. */
const purpose = (root: string): string => ["dp-digests", "1", realLoose(root)].join("\u0000");

/** The IDs of the records that were built on this computer, each with the hash of its bytes. Empty without a list that holds; never throws. */
export function readBuilt(root: string): ReadonlyMap<string, string> {
  try {
    const key = readKey(keyDir(), KEY_WORDS);
    const dir = key && privateFolder(root, LEVELS, LEVELS.length - 1, false);
    const bytes = dir && readPlain(path.join(dir, BUILT_FILE), BUILT_MAX_BYTES);
    if (!key || !Buffer.isBuffer(bytes) || !isSealed(key, purpose(root), bytes)) return new Map();
    const data: unknown = JSON.parse(bytes.toString("utf-8"));
    if (!isObj(data) || !Array.isArray(data.records)) return new Map();
    return new Map(data.records.filter((r): r is [string, string] => Array.isArray(r) && r.length === 2 && r.every((x) => typeof x === "string")));
  } catch {
    return new Map();
  }
}

/** Keeps the list. Null, or why it could not be kept: the digests are there then, and do not count as built here. */
export function writeBuilt(root: string, built: ReadonlyMap<string, string>): string | null {
  try {
    const key = keyForWriting(keyDir(), KEY_WORDS);
    const dir = privateFolder(root, LEVELS, LEVELS.length - 1, true)!;
    const records = [...built].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const bytes = sealed(key, purpose(root), JSON.stringify({ records }));
    const file = path.join(dir, BUILT_FILE);
    const have = readPlain(file, BUILT_MAX_BYTES);
    if (!Buffer.isBuffer(have) || !have.equals(bytes)) atomicWrite(file, bytes, 0o600);
    return null;
  } catch (e) {
    return e instanceof StoreProblem ? e.message : e instanceof FolderProblem ? recordFolder(e.rel, e.code) : RECORD_NOT_WRITTEN;
  }
}
