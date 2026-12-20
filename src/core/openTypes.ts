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
 *   <project>/.dp/open-types.json                {"added": ["drawio", ...]}   mode 0600, `.dp/` made 0700 when missing
 *   <key folder>/open-types-accepted.json        next to dp's key file (`keyDir()`), outside every project; mode 0600 in
 *                                                a 0700 folder, written atomically, never through a link
 *     {"version": 1, "accepted": {"<real path of the project folder>": {"hash": "<sha256 of open-types.json>", "at": "<ISO time>"}}}
 *
 * A `.dp/` folder can still arrive in a clone, a copy or a zip, so dp records the sha256 of the open-types file it wrote
 * itself, per project folder (its real path, so a copy elsewhere needs its own save). The added types count only while
 * the file's bytes match that record; otherwise they are ignored and the answer says so (`NOT_SET_HERE`). Saving the
 * list through dp writes the file and records it. A record file that cannot be used (a link, not a plain file, readable
 * by other accounts, another owner, damaged) accepts nothing and is never written over (the precedent: BMO's accepted
 * commands, assistant/commandAccept.ts).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { keyDir } from "./credentials.js";
import { ModelError } from "./modelEdits.js";
import { atomicWrite, isHidden, isObj, localPathProblem } from "./util.js";
import type { OpenTypes } from "../shared/types.js";

// ------------------------------------------------------------------ the lists

/** What a file on this computer may open as, built in (the owner's list, SEC-03). */
export const OPEN_BUILT_IN: readonly string[] = ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "txt", "md", "rtf", "png", "jpg", "jpeg", "gif", "webp"];

/**
 * What dp never opens, by group: the reason a group is there is the sentence a refusal gives. The list cannot be changed
 * by a project or a person: it is the line between "a document opens in its app" and "something runs".
 */
const NEVER_GROUPS: readonly { why: string; exts: string }[] = [
  {
    // Opening one starts it, installs it, or loads it into a program or the system.
    why: "programs, installers, packages, libraries and plug-ins start or install a program",
    exts: `app exe com msi msix msixbundle msp mst appx appxbundle application appref-ms gadget pif scr cpl msc
      dmg pkg mpkg xip deb rpm apk aab xapk ipa appimage snap flatpak flatpakref flatpakrepo run bin elf out
      jar war ear jnlp class dex xap xbap air swf dll so dylib sys drv ocx ko o efi
      prefpane kext dext systemextension bundle plugin framework appex xpc osax qlgenerator mdimporter saver wdgt component
      xpi crx vsix oxt nupkg whl egg gem safariextz alfredworkflow popclipext mailbundle
      mobileconfig mobileprovision provisionprofile reg inf ins isp ovpn tblk appinstaller diagcab ppkg wsb service caction
      plasmoid ipsw`,
  },
  {
    // A script is a program in text: the app a system opens it with may well run it (a terminal, a script launcher).
    why: "scripts are programs: the app that opens one may run it",
    exts: `sh bash zsh fish csh tcsh ksh ash dash command tool py pyc pyo pyw pyz pyzw rb rbw pl pm cgi php phar phtml
      js mjs cjs jse jsx jsxbin vbs vbe vb wsf wsh wsc ws sct ps1 ps1xml ps2 psc1 psd1 psm1 pssc cdxml bat cmd btm
      applescript scpt scptd osa lua tcl tk exp awk sed ps eps msh msh1 msh2 mshxml msh1xml msh2xml ps2xml ahk au3`,
  },
  {
    // A shortcut or a settings file opens or runs something else (an app, a command, a web address).
    why: "shortcuts and settings files open or run something else",
    exts: `desktop directory lnk url website webloc inetloc fileloc afploc ftploc mailloc newsloc vncloc atloc smbloc
      terminal workflow wflow action shortcut scf library-ms searchconnector-ms settingcontent-ms glk xnk rdp ica vnc
      theme themepack deskthemepack`,
  },
  {
    // Web pages and markup that a browser or viewer shows can run script (SVG and XML included).
    why: "web pages and markup can run script when they are shown",
    exts: "html htm xhtml xht shtml shtm mht mhtml maff hta htc svg svgz xml xsl xslt webarchive chm hlp jsp asp aspx",
  },
  {
    // Office files that carry macros, add-ins, databases with code, and the query and link files that fetch data or run
    // commands when a spreadsheet opens them: opening one can run that code.
    why: "macro-enabled Office files, add-ins and query files can run macros or commands",
    exts: `xlsm xltm xlam xlsb xla xll xlm docm dotm pptm potm ppsm ppam ppa sldm vsdm vssm vstm
      mdb accdb accde mde ade adp mda mam maq mar mas mat mav maw one onepkg pub vsto wll iqy slk dqy oqy rqy odc`,
  },
  {
    // An archive or a disk image unpacks or mounts other files, which may be programs.
    why: "archives and disk images unpack or mount other files, which may be programs",
    exts: "zip rar 7z tar gz tgz bz2 tbz tbz2 xz txz zst lz lzma cab arj lzh z cpio xar sit sitx ace wim iso img vhd vhdx vmdk qcow2 ova toast sparseimage sparsebundle cdr",
  },
  {
    // Opening a certificate or a keychain adds it to the system's store of trusted keys.
    why: "certificates and keychains are added to the system's trusted keys when they are opened",
    exts: "cer crt der pem p7b p7c p7r p12 pfx spc crl keychain keychain-db",
  },
];

/** The words of a list written as one text (space-separated, over several lines). */
const words = (s: string): string[] => s.trim().split(/\s+/);

const NEVER_WHY = new Map<string, string>(NEVER_GROUPS.flatMap((g) => words(g.exts).map((e) => [e, g.why] as const)));

/** Every extension dp never opens, sorted. */
export const NEVER_OPEN: readonly string[] = [...NEVER_WHY.keys()].sort();

/**
 * The code files "Open in your editor" offers (item 14): compiled-language source and data files, which a text editor
 * shows as text. No script (a terminal or launcher could run one) and no markup (a browser could run its script).
 */
export const SOURCE_TEXT: readonly string[] = words(`ts tsx mts cts java go rs c h cc cpp cxx hh hpp hxx mm cs fs swift kt scala dart zig
  sql css scss sass less md markdown rst txt log diff patch
  json jsonc json5 yaml yml toml ini cfg conf properties csv tsv proto graphql gql thrift avsc tf hcl prisma`);

/** The text files BMO reads from this computer when the person picks one for one run (Wave 16b, item 10). */
export const PICK_TEXT: readonly string[] = ["txt", "md", "csv", "json"];

/** The extension of the last part of a path: after its last dot, lower case ("" for "Makefile", ".env" or "x."). */
export function extOf(p: string): string {
  const base = p.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/** Why files with extension `ext` are never opened (a sentence), or null. */
export function neverReason(ext: string): string | null {
  const why = NEVER_WHY.get(ext.toLowerCase());
  return why ? `dp never opens .${ext.toLowerCase()} files: ${why}.` : null;
}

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
export const OPEN_TYPES_ACCEPTED_FILE = "open-types-accepted.json";
/** Most added types a project keeps. */
export const MAX_ADDED_TYPES = 50;
const EXT_RE = /^[a-z0-9]{1,16}$/;
/** Largest open-types file dp reads (it writes far less). */
const MAX_FILE_BYTES = 64 * 1024;

/** What the answer says when the added types in the file were not set on this computer. */
export const NOT_SET_HERE = `The added open types in ${OPEN_TYPES_REL} were not set on this computer, so dp ignores them. Save the list here to use them.`;

const openTypesPath = (projectRoot: string): string => path.join(path.resolve(projectRoot), ".dp", OPEN_TYPES_FILE);
const sha256 = (data: string | Buffer): string => crypto.createHash("sha256").update(data).digest("hex");

/** Why `ext` cannot be added (a sentence), or null. `ext` is as given: it must already be lower case. */
function addedProblem(ext: string): string | null {
  if (!EXT_RE.test(ext)) return `"${ext}" is not a file extension: use 1 to 16 lower-case letters and digits, without the dot.`;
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

/** The open-types file as dp writes it: `{"added": [...]}`, sorted, 2-space JSON. */
export const openTypesText = (added: readonly string[]): string => JSON.stringify({ added: [...added].sort() }, null, 2) + "\n";

/** The project's open-types file: its added types (built-in ones left out) and the sha256 of its bytes; `hash` null when there
 *  is no file; `problem` when it cannot be used (then nothing is added). */
function readAddedFile(projectRoot: string): { added: string[]; hash: string | null; problem: string | null } {
  const file = openTypesPath(projectRoot);
  const unusable = (why: string) => ({ added: [], hash: null, problem: `${OPEN_TYPES_REL} cannot be used (${why}), so dp ignores it. Save the list here to replace it.` });
  let st: fs.Stats;
  try {
    st = fs.lstatSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { added: [], hash: null, problem: null };
    return unusable("it cannot be read");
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
  const added = new Set<string>();
  for (const x of doc.added) {
    if (typeof x !== "string") return unusable("an entry is not text");
    const why = addedProblem(x);
    if (why) return unusable(why.replace(/\.$/, ""));
    if (!OPEN_BUILT_IN.includes(x)) added.add(x);
  }
  if (added.size > MAX_ADDED_TYPES) return unusable(`it lists more than ${MAX_ADDED_TYPES} types`);
  return { added: [...added].sort(), hash: sha256(bytes), problem: null };
}

interface Accepted {
  hash: string;
  at: string;
}
interface AcceptedDoc {
  version: 1;
  accepted: Record<string, Accepted>;
}

const HASH_RE = /^[0-9a-f]{64}$/;

/** The record's path (`dir`: the key folder, default `keyDir()` read from the environment now). */
export const openTypesAcceptedFile = (dir: string = keyDir()): string => path.join(path.resolve(dir), OPEN_TYPES_ACCEPTED_FILE);

/** The key of a project in the record: the real path of its folder (the folder must exist). */
const projectKey = (projectRoot: string): string => fs.realpathSync(path.resolve(projectRoot));

/** The record, strictly: ModelError when it cannot be used; an empty record when there is none. */
function readAccepted(file: string): AcceptedDoc {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, accepted: {} };
    throw new ModelError(`dp cannot read ${file}: ${(e as NodeJS.ErrnoException).code ?? "error"}.`);
  }
  if (st.isSymbolicLink()) throw new ModelError(`${file} is a symbolic link; dp only uses a plain file it made.`);
  if (!st.isFile()) throw new ModelError(`${file} is not a plain file.`);
  if (st.mode & 0o077) throw new ModelError(`${file} can be read or written by other accounts; dp will not use it. Run \`chmod 600 ${file}\`.`);
  const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
  if (typeof uid === "number" && st.uid !== uid) throw new ModelError(`${file} belongs to another account; dp will not use it.`);
  if (st.size > 4 * 1024 * 1024) throw new ModelError(`${file} is damaged.`);
  let doc: unknown;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    throw new ModelError(`${file} is damaged (not JSON).`);
  }
  const damaged = () => new ModelError(`${file} is damaged; remove it and save the added open types again.`);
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
function writeAccepted(file: string, doc: AcceptedDoc): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700); // this one folder only, never its parents
  readAccepted(file); // a record that cannot be used (a link included) is never written over
  const accepted: Record<string, Accepted> = {};
  for (const root of Object.keys(doc.accepted).sort()) accepted[root] = { hash: doc.accepted[root]!.hash, at: doc.accepted[root]!.at };
  atomicWrite(file, JSON.stringify({ version: 1, accepted }, null, 2) + "\n", 0o600);
}

/** Write the project's open-types file, mode 0600; `.dp/` is made (0700) when missing; never through a link. */
function writeOpenTypesFile(projectRoot: string, text: string): void {
  const dir = path.join(path.resolve(projectRoot), ".dp");
  let st: fs.Stats | null = null;
  try {
    st = fs.lstatSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new ModelError(".dp must be a plain folder (not a link or a file).");
  if (!st) fs.mkdirSync(dir, { mode: 0o700 });
  const file = openTypesPath(projectRoot);
  try {
    const f = fs.lstatSync(file);
    if (f.isSymbolicLink() || !f.isFile()) throw new ModelError(`${OPEN_TYPES_REL} is a link or a folder; dp does not write through it.`);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  atomicWrite(file, text, 0o600);
}

/**
 * The open types of a project on this machine (GET /api/attachments/open-types): the built-in and never lists, the added
 * types the project's file lists, and whether they count here (`accepted`: no file, or a file whose bytes this machine
 * recorded when dp saved it). `problem`: why they do not count, or why the file or the record cannot be used.
 */
export function openTypesState(projectRoot: string, dir?: string): OpenTypes {
  const base = { builtIn: [...OPEN_BUILT_IN], never: [...NEVER_OPEN] };
  const f = readAddedFile(projectRoot);
  if (f.problem) return { ...base, added: [], accepted: false, problem: f.problem };
  if (f.hash === null) return { ...base, added: [], accepted: true, problem: null };
  let recorded: string | undefined;
  try {
    recorded = readAccepted(openTypesAcceptedFile(dir)).accepted[projectKey(projectRoot)]?.hash;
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
export function saveOpenTypes(projectRoot: string, added: readonly string[], dir?: string, now: () => Date = () => new Date()): OpenTypes {
  const file = openTypesAcceptedFile(dir);
  const doc = readAccepted(file);
  const text = openTypesText(added);
  writeOpenTypesFile(projectRoot, text);
  doc.accepted[projectKey(projectRoot)] = { hash: sha256(text), at: now().toISOString() };
  writeAccepted(file, doc);
  return openTypesState(projectRoot, dir);
}
