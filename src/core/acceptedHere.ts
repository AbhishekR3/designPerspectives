/**
 * Lists kept in a project's `.dp/` folder that count on this computer only: the added open types (openTypes.ts, SEC-03) and
 * the added dot paths (dotPathList.ts, SEC-02). They are outside git, so a repository from someone else can never widen what
 * dp opens or reads here.
 *
 *   <project>/.dp/<file>           {"added": [...]}   mode 0600, `.dp/` made 0700 when missing
 *   <key folder>/<record>          next to dp's key file, outside every project, with the hash for each project folder
 *                                  (acceptRecord.ts)
 *
 * A `.dp/` folder can still arrive in a clone, a copy or a zip, so dp records a sha256 for each list it wrote itself, per
 * project folder (its real path, so a copy elsewhere needs its own save). A list counts only while it matches that record. A
 * record that cannot be used accepts nothing and is never written over.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { folderKey, readAccepted, recordFile, writeAccepted, type AcceptRecord } from "./acceptRecord.js";
import { ModelError } from "./modelEdits.js";
import { atomicWrite, isObj } from "./util.js";

/** One such list. */
export interface HereList {
  /** The list's file name in `.dp/`. */
  file: string;
  /** The record's file name in the key folder. */
  record: string;
  /** What is saved again after a damaged record is removed, as in "save the added open types again". */
  what: string;
  /** Messages give the record's path. False: only its name, for messages a browser on another computer can show. */
  showPath: boolean;
}

/** Largest list file dp reads (it writes far less). */
const MAX_FILE_BYTES = 64 * 1024;

export const sha256 = (data: string | Buffer): string => crypto.createHash("sha256").update(data).digest("hex");

/** The list's file as messages name it. */
const relOf = (list: HereList): string => `.dp/${list.file}`;
const listPath = (projectRoot: string, list: HereList): string => path.join(path.resolve(projectRoot), ".dp", list.file);
const recordOf = (list: HereList): AcceptRecord => ({ file: list.record, again: `save ${list.what} again`, showPath: list.showPath });
/** The record's path (`dir`: the key folder, default `keyDir()` read from the environment now). */
const recordPath = (list: HereList, dir?: string): string => recordFile(recordOf(list), dir);

/** The files a list's answer depends on: it holds while neither changes. */
export const filesOfList = (projectRoot: string, list: HereList): string[] => [listPath(projectRoot, list), recordPath(list)];

const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === "ENOENT";

// ------------------------------------------------------------------ the list's file

/** Says that the list's file is not used, and why. */
export const cannotUse = (list: HereList, why: string): string => `${relOf(list)} cannot be used (${why}), so dp ignores it. Save the list here to replace it.`;

/** The list's file: its entries as they are written (the caller checks each) and its bytes; null when there is no file; `problem` when it cannot be used. */
export function readListFile(projectRoot: string, list: HereList): { added: unknown[]; bytes: Buffer } | { problem: string } | null {
  const file = listPath(projectRoot, list);
  const unusable = (why: string) => ({ problem: cannotUse(list, why) });
  let st: fs.Stats;
  try {
    st = fs.lstatSync(file);
  } catch (e) {
    return isMissing(e) ? null : unusable("it cannot be read");
  }
  if (!st.isFile()) return unusable("it is not a plain file: a link or a folder");
  if (st.size > MAX_FILE_BYTES) return unusable("it is too large");
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    return unusable("it cannot be read");
  }
  let doc: unknown;
  try {
    doc = JSON.parse(bytes.toString("utf-8"));
  } catch {
    return unusable("it is not valid JSON");
  }
  if (!isObj(doc) || !Array.isArray(doc.added) || Object.keys(doc).some((k) => k !== "added")) return unusable('it must be {"added": [...]}');
  return { added: doc.added, bytes };
}

/** The list's file as dp writes it: `{"added": [...]}`, sorted, 2-space JSON. */
export const listText = (added: readonly string[]): string => JSON.stringify({ added: [...added].sort() }, null, 2) + "\n";

/** Write the list's file, mode 0600; `.dp/` is made (0700) when missing; never through a link. */
function writeListFile(projectRoot: string, list: HereList, text: string): void {
  const dir = path.join(path.resolve(projectRoot), ".dp");
  let st: fs.Stats | null = null;
  try {
    st = fs.lstatSync(dir);
  } catch (e) {
    if (!isMissing(e)) throw e;
  }
  if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new ModelError(".dp must be a plain folder (not a link or a file).");
  if (!st) fs.mkdirSync(dir, { mode: 0o700 });
  const file = listPath(projectRoot, list);
  try {
    const f = fs.lstatSync(file);
    if (f.isSymbolicLink() || !f.isFile()) throw new ModelError(`${relOf(list)} is a link or a folder; dp does not write through it.`);
  } catch (e) {
    if (!isMissing(e)) throw e;
  }
  atomicWrite(file, text, 0o600);
}

// ------------------------------------------------------------------ the record

/** The hash this computer recorded when dp saved the project's list here, or undefined. ModelError when the record cannot be used. */
export function recordedHash(projectRoot: string, list: HereList, dir?: string): string | undefined {
  return readAccepted(recordOf(list), recordPath(list, dir))[folderKey(projectRoot)]?.hash;
}

/**
 * Save a list on this computer: write its file, then record `hash` for the project's real path. A record that cannot be used
 * refuses the save before anything is written.
 */
export function saveHere(projectRoot: string, list: HereList, text: string, hash: string, dir?: string, now: () => Date = () => new Date()): void {
  const file = recordPath(list, dir);
  const accepted = readAccepted(recordOf(list), file);
  writeListFile(projectRoot, list, text);
  accepted[folderKey(projectRoot)] = { hash, at: now().toISOString() };
  writeAccepted(recordOf(list), file, accepted);
}
