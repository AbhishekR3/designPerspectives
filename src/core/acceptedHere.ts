/**
 * Lists kept in a project's `.dp/` folder that count on this computer only: the added open types (openTypes.ts, SEC-03) and
 * the added dot paths (dotPathList.ts, SEC-02). They are outside git, so a repository from someone else can never widen what
 * dp opens or reads here.
 *
 *   <project>/.dp/<file>           {"added": [...]}   mode 0600, `.dp/` made 0700 when missing
 *   <key folder>/<record>          next to dp's key file (`keyDir()`), outside every project; mode 0600 in a 0700 folder,
 *                                  written atomically, never through a link
 *     {"version": 1, "accepted": {"<real path of the project folder>": {"hash": "<sha256>", "at": "<ISO time>"}}}
 *
 * A `.dp/` folder can still arrive in a clone, a copy or a zip, so dp records a sha256 for each list it wrote itself, per
 * project folder (its real path, so a copy elsewhere needs its own save). A list counts only while it matches that record. A
 * record that cannot be used (a link, not a plain file, readable by other accounts, another owner, damaged) accepts nothing
 * and is never written over (the precedent: BMO's accepted commands, assistant/commandAccept.ts).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { keyDir } from "./credentials.js";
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
/** The record's path (`dir`: the key folder, default `keyDir()` read from the environment now). */
const recordPath = (list: HereList, dir: string = keyDir()): string => path.join(path.resolve(dir), list.record);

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

interface Accepted {
  hash: string;
  at: string;
}
interface AcceptedDoc {
  version: 1;
  accepted: Record<string, Accepted>;
}

const HASH_RE = /^[0-9a-f]{64}$/;

/** The key of a project in the record: the real path of its folder (the folder must exist). */
const projectKey = (projectRoot: string): string => fs.realpathSync(path.resolve(projectRoot));

/** The record, strictly: ModelError when it cannot be used; an empty record when there is none. */
function readAccepted(list: HereList, file: string): AcceptedDoc {
  const name = list.showPath ? file : `${list.record} (next to dp's key file)`;
  let st: fs.Stats;
  try {
    st = fs.lstatSync(file);
  } catch (e) {
    if (isMissing(e)) return { version: 1, accepted: {} };
    throw new ModelError(`dp cannot read ${name}: ${(e as NodeJS.ErrnoException).code ?? "error"}.`);
  }
  if (st.isSymbolicLink()) throw new ModelError(`${name} is a symbolic link; dp only uses a plain file it made.`);
  if (!st.isFile()) throw new ModelError(`${name} is not a plain file.`);
  if (st.mode & 0o077) throw new ModelError(`${name} can be read or written by other accounts; dp will not use it. Run \`chmod 600${list.showPath ? ` ${file}\`` : "` on it"}.`);
  const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
  if (typeof uid === "number" && st.uid !== uid) throw new ModelError(`${name} belongs to another account; dp will not use it.`);
  if (st.size > 4 * 1024 * 1024) throw new ModelError(`${name} is damaged.`);
  let doc: unknown;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    throw new ModelError(`${name} is damaged (not JSON).`);
  }
  const damaged = () => new ModelError(`${name} is damaged; remove it and save ${list.what} again.`);
  if (!isObj(doc) || doc.version !== 1 || !isObj(doc.accepted) || Object.keys(doc).some((k) => k !== "version" && k !== "accepted")) throw damaged();
  const accepted: Record<string, Accepted> = {};
  for (const [root, e] of Object.entries(doc.accepted)) {
    if (!path.isAbsolute(root) || !isObj(e) || Object.keys(e).some((k) => k !== "hash" && k !== "at")) throw damaged();
    if (typeof e.hash !== "string" || !HASH_RE.test(e.hash) || typeof e.at !== "string") throw damaged();
    accepted[root] = { hash: e.hash, at: e.at };
  }
  return { version: 1, accepted };
}

/** Write the record: projects in sorted order, `hash` before `at`; mode 0600 in a 0700 folder; never over a link. */
function writeAccepted(list: HereList, file: string, doc: AcceptedDoc): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700); // this one folder only, never its parents
  readAccepted(list, file); // a record that cannot be used (a link included) is never written over
  const accepted: Record<string, Accepted> = {};
  for (const root of Object.keys(doc.accepted).sort()) accepted[root] = { hash: doc.accepted[root]!.hash, at: doc.accepted[root]!.at };
  atomicWrite(file, JSON.stringify({ version: 1, accepted }, null, 2) + "\n", 0o600);
}

/** The hash this computer recorded when dp saved the project's list here, or undefined. ModelError when the record cannot be used. */
export function recordedHash(projectRoot: string, list: HereList, dir?: string): string | undefined {
  return readAccepted(list, recordPath(list, dir)).accepted[projectKey(projectRoot)]?.hash;
}

/**
 * Save a list on this computer: write its file, then record `hash` for the project's real path. A record that cannot be used
 * refuses the save before anything is written.
 */
export function saveHere(projectRoot: string, list: HereList, text: string, hash: string, dir?: string, now: () => Date = () => new Date()): void {
  const file = recordPath(list, dir);
  const doc = readAccepted(list, file);
  writeListFile(projectRoot, list, text);
  doc.accepted[projectKey(projectRoot)] = { hash, at: now().toISOString() };
  writeAccepted(list, file, doc);
}
