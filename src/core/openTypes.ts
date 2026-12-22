/**
 * Which files dp asks the operating system to open (Wave 16b, SEC-03), and the types a person who manages the project
 * adds on this machine. No server imports: the open routes (server/openLocal.ts, routes/attachments.ts, routes/code.ts)
 * and BMO's pick of a file on this computer (assistant/packAttachments.ts) use it.
 *
 * Three lists, all of lower-case extensions without the dot:
 * - OPEN_BUILT_IN: the documents and images a file on this computer opens as, in its default app;
 * - NEVER_OPEN: what dp never opens, whatever a list says (built in, cannot be added or overridden): programs and
 *   installers, scripts, shortcuts and settings that start something, web pages and markup that can run script,
 *   macro-enabled Office files, archives and disk images, certificates;
 * - SOURCE_TEXT: the code files "Open in your editor" offers (compiled-language source and data files; never a script or
 *   markup).
 * The extension is the last part of a file's name after its last dot. Both the path as stored and the real file (links
 * followed) are checked: neither may be on the never list, and the real file must be on the open list. What the file holds
 * is checked too (`contentProblem`): a program, or a document that starts as a script, is never opened whatever its name,
 * because an opener may choose the app by the content (Linux's xdg-open does where it detects no desktop).
 *
 * Added types are kept on this machine, outside git, so that a repository from someone else can never widen what opens
 * here:
 *
 *   <project>/.dp/open-types.json                {"added": ["drawio", ...]}
 *   <key folder>/open-types-accepted.json        the sha256 of the open-types file dp saved here, per project folder
 *
 * The added types count only while the file's bytes match that record; otherwise they are ignored and the answer says so
 * (`NOT_SET_HERE`). Saving the list through dp writes the file and records it. Both files, and why there are two:
 * acceptedHere.ts.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cannotUse, listText, readListFile, recordedHash, saveHere, sha256, type HereList } from "./acceptedHere.js";
import { ModelError } from "./modelEdits.js";
import { isHidden, localPathProblem } from "./util.js";
import type { OpenTypes } from "../shared/types.js";

// ------------------------------------------------------------------ the lists

import { OPEN_BUILT_IN, NEVER_GROUPS, NEVER_OPEN, OPEN_TYPE_RE, SOURCE_TEXT, PICK_TEXT, extOf, neverReason } from "../shared/openLists.js";

export { OPEN_BUILT_IN, NEVER_GROUPS, NEVER_OPEN, SOURCE_TEXT, PICK_TEXT, extOf, neverReason };

// ------------------------------------------------------------------ resolving a stored path

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

export const NO_FILE = "There is no file at that path on this computer.";
export const A_FOLDER = "That path is a folder, not a file, so dp will not open it.";
export const AN_APP = "That path is an application (.app), not a document, so dp will not open it.";
export const NOT_PLAIN = "That path is not a plain file (a device, a pipe or a socket), so dp will not open it.";
export const RUNNABLE = "The file can be run as a program, so dp will not open it.";
export const ODD_PATH = "The file's real path holds a character dp does not pass to the program that opens files (a control character, $ or `), so dp will not open it.";

/** The absolute path a stored local path names: `~/` is this account's home folder. Text checks first (util.ts). */
export function localTarget(stored: string, home: string = os.homedir()): string {
  const why = localPathProblem(stored, "the file");
  if (why) throw new ModelError(why);
  if (stored.startsWith("~/")) {
    if (!home || !path.isAbsolute(home)) throw new ModelError("dp cannot tell this account's home folder, so it cannot find a path that starts with ~/.");
    return path.join(home, stored.slice(2));
  }
  return path.resolve(stored);
}

/** The real file a stored local path names (every link followed) and its details; ModelError when it is missing or no
 *  plain file (a folder, an .app bundle, a device). */
export function realLocalFile(stored: string, home?: string): { real: string; stat: fs.Stats } {
  const abs = localTarget(stored, home);
  let real: string;
  try {
    real = fs.realpathSync.native(abs);
  } catch {
    throw new ModelError(NO_FILE);
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(real);
  } catch {
    throw new ModelError(NO_FILE);
  }
  if (stat.isDirectory()) throw new ModelError(extOf(real) === "app" || extOf(abs) === "app" ? AN_APP : A_FOLDER);
  if (!stat.isFile()) throw new ModelError(NOT_PLAIN);
  return { real, stat };
}

export const CHANGED_WHILE_CHECKED = "The file changed while dp checked it, so dp did not open it. Try again.";

/** True if `abs` still leads to the very file that was checked (the same real path, device and inode, still a plain file):
 *  asked just before the opener starts, so a file swapped for another while dp checked it is not opened. */
export function stillSameFile(abs: string, real: string, stat: fs.Stats): boolean {
  try {
    const r = fs.realpathSync.native(abs);
    const s = fs.statSync(r);
    return r === real && s.isFile() && s.dev === stat.dev && s.ino === stat.ino;
  } catch {
    return false;
  }
}

/** Why a file must not be passed to the opener whatever its type, or null: an execute bit on Linux (where the opener
 *  may run an executable file), and characters in its real path that a shell script opener could misread. */
export function runnableProblem(real: string, stat: fs.Stats, platform: "darwin" | "linux"): string | null {
  if (CONTROL.test(real)) return ODD_PATH;
  if (platform === "linux") {
    if (stat.mode & 0o111) return RUNNABLE;
    // xdg-open is a shell script: a "$" or "`" in a file's name is never handed to it.
    if (/[$`]/.test(real)) return ODD_PATH;
  }
  return null;
}

// ------------------------------------------------------------------ what the file holds

/** How many bytes from the start of a file the content check reads. */
const HEAD_BYTES = 4096;

export const PROGRAM_INSIDE = "The file holds a program, whatever its name says, so dp will not open it.";
export const SCRIPT_INSIDE = "The file starts as a script or a shortcut (#! or [Desktop Entry]), whatever its name says, so dp will not open it.";

const startsWith = (b: Buffer, bytes: readonly number[], at = 0): boolean => b.length >= at + bytes.length && bytes.every((x, i) => b[at + i] === x);

/**
 * True if the bytes say "program", whatever the file's name says: the system's opener may choose an app by what a file
 * holds rather than by its name (Linux's xdg-open does where no desktop is detected), and a program disguised as a document
 * would then start. Checked: executables and libraries (ELF, Mach-O and universal binaries, Windows PE), Java classes and
 * Java or Android archives (a zip whose first entry is META-INF/, a .class, AndroidManifest.xml or classes.dex), Android
 * dex, Windows shortcuts, browser extensions, and Windows installer databases (an OLE file whose root is an installer).
 * `read(position, length)`: bytes of the file (fewer at its end).
 */
export function holdsProgram(head: Buffer, read: (position: number, length: number) => Buffer): boolean {
  if (startsWith(head, [0x7f, 0x45, 0x4c, 0x46])) return true; // ELF
  for (const m of [
    [0xfe, 0xed, 0xfa, 0xce],
    [0xfe, 0xed, 0xfa, 0xcf],
    [0xce, 0xfa, 0xed, 0xfe],
    [0xcf, 0xfa, 0xed, 0xfe],
    [0xca, 0xfe, 0xba, 0xbe], // a universal binary, or a Java class
    [0xca, 0xfe, 0xba, 0xbf],
    [0x64, 0x65, 0x78, 0x0a], // Android dex
    [0x43, 0x72, 0x32, 0x34], // a browser extension (Cr24)
    [0x4c, 0x00, 0x00, 0x00, 0x01, 0x14, 0x02, 0x00], // a Windows shortcut
  ])
    if (startsWith(head, m)) return true;
  // Windows PE: "MZ", and at the offset the DOS header names, "PE\0\0".
  if (startsWith(head, [0x4d, 0x5a]) && head.length >= 0x40) {
    const at = head.readUInt32LE(0x3c);
    if (at < 1 << 20 && read(at, 4).equals(Buffer.from([0x50, 0x45, 0, 0]))) return true;
  }
  // A zip whose first entry makes it a Java or an Android archive.
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04]) && head.length >= 30) {
    const len = head.readUInt16LE(26);
    const first = head.toString("latin1", 30, Math.min(head.length, 30 + len));
    if (/^meta-inf\//i.test(first) || /\.class$/i.test(first) || first === "AndroidManifest.xml" || first === "classes.dex") return true;
  }
  // An OLE file (as .doc, .xls and .ppt are) whose root storage is a Windows installer database, patch or transform
  // ({000C108x-0000-0000-C000-000000000046}).
  if (startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) && head.length >= 0x34) {
    const shift = head.readUInt16LE(0x1e);
    if (shift === 9 || shift === 12) {
      const clsid = read((head.readUInt32LE(0x30) + 1) * (1 << shift) + 0x50, 16);
      if (clsid.length === 16 && (clsid[0]! & 0xf0) === 0x80 && startsWith(clsid, [0x10, 0x0c, 0x00, 0x00, 0x00, 0x00, 0x00, 0xc0, 0, 0, 0, 0, 0, 0, 0x46], 1)) return true;
    }
  }
  return false;
}

/** True if a document's bytes start as a script (#!) or a desktop shortcut ([Desktop Entry]), after a UTF-8 byte order mark. */
export function startsAsScript(head: Buffer): boolean {
  const text = head.toString("latin1", startsWith(head, [0xef, 0xbb, 0xbf]) ? 3 : 0, Math.min(head.length, 64));
  return text.startsWith("#!") || /^\s*\[Desktop Entry\]/.test(text);
}

/**
 * Why the content of the real file at `real` rules it out, or null (see `holdsProgram`; for a document, `startsAsScript`
 * too: "Open in your editor" opens source files, many of which start with #!, in the text editor).
 */
export function contentProblem(real: string, kind: "document" | "source"): string | null {
  let fd: number;
  try {
    fd = fs.openSync(real, "r");
  } catch {
    return NO_FILE;
  }
  try {
    const read = (position: number, length: number): Buffer => {
      const b = Buffer.alloc(length);
      return b.subarray(0, fs.readSync(fd, b, 0, length, position));
    };
    const head = read(0, HEAD_BYTES);
    if (holdsProgram(head, read)) return PROGRAM_INSIDE;
    if (kind === "document" && startsAsScript(head)) return SCRIPT_INSIDE;
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

/** The types a file on this computer opens as here: the built-in list and the accepted added types. */
export const openableTypes = (added: readonly string[]): string[] => [...OPEN_BUILT_IN, ...added.filter((a) => !OPEN_BUILT_IN.includes(a))];

/**
 * Why the file a local reference names may not be opened in its default app, or null: neither the stored path's nor the
 * real file's extension is on the never list, the real file's is built in or added (and accepted here), `runnableProblem`,
 * and what the file holds (`contentProblem`: no program and no script, whatever the name says).
 */
export function openProblem(stored: string, real: string, stat: fs.Stats, o: { added: readonly string[]; platform: "darwin" | "linux" }): string | null {
  for (const p of [stored, real]) {
    const never = neverReason(extOf(p));
    if (never) return never;
  }
  const ext = extOf(real);
  const allowed = openableTypes(o.added);
  if (!allowed.includes(ext)) {
    const what = ext ? `.${ext} files` : "a file without an extension";
    return `dp opens only these types of file here: ${allowed.join(", ")}. It does not open ${what}; someone who manages this project can add a type on this computer.`;
  }
  return runnableProblem(real, stat, o.platform) ?? contentProblem(real, "document");
}

/** Why an original code file may not be opened in the text editor, or null: as `openProblem`, with SOURCE_TEXT for the list
 *  (no added types). `given`: the path as the request named it, relative to the code root. */
export function sourceOpenProblem(given: string, real: string, stat: fs.Stats, platform: "darwin" | "linux"): string | null {
  for (const p of [given, real]) {
    const never = neverReason(extOf(p));
    if (never) return never;
  }
  const ext = extOf(real);
  if (!SOURCE_TEXT.includes(ext)) return `"Open in your editor" opens only source and data files (${SOURCE_TEXT.join(", ")}). This one stays in dp's viewer.`;
  return runnableProblem(real, stat, platform) ?? contentProblem(real, "source");
}

/** True if any part of an absolute path starts with "." (a hidden file or folder). */
export const hiddenPath = (abs: string): boolean => isHidden(abs.replace(/^[\\/]+/, ""));

// ------------------------------------------------------------------ added types, kept on this machine

export const OPEN_TYPES_FILE = "open-types.json";
export const OPEN_TYPES_REL = `.dp/${OPEN_TYPES_FILE}`;
const LIST: HereList = { file: OPEN_TYPES_FILE, record: "open-types-accepted.json", what: "the added open types", showPath: true };
/** Most added types a project keeps. */
export const MAX_ADDED_TYPES = 50;

/** What the answer says when the added types in the file were not set on this computer. */
export const NOT_SET_HERE = `The added open types in ${OPEN_TYPES_REL} were not set on this computer, so dp ignores them. Save the list here to use them.`;

/** Why `ext` cannot be added (a sentence), or null. `ext` is as given: it must already be lower case. */
function addedProblem(ext: string): string | null {
  if (!OPEN_TYPE_RE.test(ext)) return `"${ext}" is not a file extension: use 1 to 16 lower-case letters and digits, without the dot.`;
  return neverReason(ext);
}

/**
 * The added types a request sends (PUT /api/attachments/open-types `added`): each trimmed, a leading "." dropped and lower
 * case; one on the never list or not an extension is refused with the reason; a built-in one and a repeat are dropped;
 * at most MAX_ADDED_TYPES. Sorted.
 */
export function parseAddedTypes(v: unknown): string[] {
  if (!Array.isArray(v)) throw new ModelError('"added" must be a list of file extensions, such as ["drawio", "vsdx"].');
  const out = new Set<string>();
  for (const x of v) {
    if (typeof x !== "string") throw new ModelError('Every entry of "added" must be a file extension (text).');
    const ext = x.trim().replace(/^\./, "").toLowerCase();
    const why = addedProblem(ext);
    if (why) throw new ModelError(why);
    if (!OPEN_BUILT_IN.includes(ext)) out.add(ext);
  }
  if (out.size > MAX_ADDED_TYPES) throw new ModelError(`A project can add at most ${MAX_ADDED_TYPES} types to open.`);
  return [...out].sort();
}

/** The open-types file as dp writes it. */
export const openTypesText = listText;

/** The project's open-types file: its added types (built-in ones left out) and the sha256 of its bytes; `hash` null when there
 *  is no file; `problem` when it cannot be used (then nothing is added). */
function readAddedFile(projectRoot: string): { added: string[]; hash: string | null; problem: string | null } {
  const file = readListFile(projectRoot, LIST);
  if (file === null) return { added: [], hash: null, problem: null };
  if ("problem" in file) return { added: [], hash: null, problem: file.problem };
  const unusable = (why: string) => ({ added: [], hash: null, problem: cannotUse(LIST, why) });
  const added = new Set<string>();
  for (const x of file.added) {
    if (typeof x !== "string") return unusable("an entry is not text");
    const why = addedProblem(x);
    if (why) return unusable(why.replace(/\.$/, ""));
    if (!OPEN_BUILT_IN.includes(x)) added.add(x);
  }
  if (added.size > MAX_ADDED_TYPES) return unusable(`it lists more than ${MAX_ADDED_TYPES} types`);
  return { added: [...added].sort(), hash: sha256(file.bytes), problem: null };
}

/**
 * The open types of a project on this machine (GET /api/attachments/open-types): the built-in and never lists, the added
 * types the project's file lists, and whether they count here (`accepted`: no file, or a file whose bytes this machine
 * recorded when dp saved it). `problem`: why they do not count, or why the file or the record cannot be used.
 */
/** The answer without what depends on the request (`canOpen`, `canSave`). */
export type OpenTypesList = Omit<OpenTypes, "canOpen" | "canSave">;

export function openTypesState(projectRoot: string, dir?: string): OpenTypesList {
  const base = { builtIn: [...OPEN_BUILT_IN], never: [...NEVER_OPEN] };
  const f = readAddedFile(projectRoot);
  if (f.problem) return { ...base, added: [], accepted: false, problem: f.problem };
  if (f.hash === null) return { ...base, added: [], accepted: true, problem: null };
  let recorded: string | undefined;
  try {
    recorded = recordedHash(projectRoot, LIST, dir);
  } catch (e) {
    return { ...base, added: f.added, accepted: false, problem: `dp ignores the added open types: ${(e as Error).message}` };
  }
  const accepted = recorded === f.hash;
  return { ...base, added: f.added, accepted, problem: accepted ? null : NOT_SET_HERE };
}

/** The added types that count on this machine (none unless accepted). */
export function acceptedAddedTypes(projectRoot: string, dir?: string): string[] {
  const s = openTypesState(projectRoot, dir);
  return s.accepted ? s.added : [];
}

/**
 * Save the project's added types (checked with `parseAddedTypes` by the caller) on this machine: write
 * `.dp/open-types.json`, then record its sha256 for the project's real path. A record that cannot be used refuses the save
 * before anything is written. Returns the state as `openTypesState` gives it.
 */
export function saveOpenTypes(projectRoot: string, added: readonly string[], dir?: string, now?: () => Date): OpenTypesList {
  const text = openTypesText(added);
  saveHere(projectRoot, LIST, text, sha256(text), dir, now);
  return openTypesState(projectRoot, dir);
}
