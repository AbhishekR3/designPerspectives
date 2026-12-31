/**
 * The attachment store (Wave 16a): images and files attached to the model, kept beside it in `architecture/attachments/`.
 *
 * Files are content-addressed: each is stored once as `<sha256 of its bytes>.<ext>`, whoever attaches it and wherever. Who
 * attached a file, where and under which name is kept by the references to it (model data, a decision, a comment), not
 * here, so drafts, undo, diff and merge carry the references while every version shares the one store. Drafts never copy
 * this folder (drafts.ts copies the workspace, the sidecar and the decisions only).
 *
 * - Paths are built only from a checked hash (64 lower-case hex digits) and an extension from the fixed type table
 *   (ATTACHMENT_TYPE_INFO), never from a person's file name, and each path is checked to be inside the folder.
 * - The type comes from the bytes alone (`detectType`, `attachmentType`); the type a client claims is never used, and the
 *   file name's extension must agree with the type found. Refused: SVG, web pages and XML, scripts, programs, shortcuts,
 *   archives, macro-enabled and older Office files, and every type not on the list. A file named .txt, .md, .csv or .json
 *   must be UTF-8 text with no NUL byte that does not start like markup; a .json must parse.
 * - An upload streams into `tmp-<random>.part` in the folder (no leading dot: dp never writes hidden names, SEC-02),
 *   hashing and counting as it goes, and stops at MAX_FILE_BYTES + 1 byte. The part file is then read back, checked and
 *   renamed into place in one synchronous step with the project cap check, so a half-written upload never appears and two
 *   uploads at once cannot both pass the cap. On any refusal or error the part file is deleted. Part files left behind by
 *   a crash are deleted when a writable store starts (only those older than STALE_PART_MS, so another dp writing to the
 *   same folder is not disturbed).
 * - Caps: MAX_FILE_BYTES per file, MAX_PROJECT_BYTES for the folder (the usage says "near the cap" from WARN_FRACTION on),
 *   and UPLOADS_PER_MINUTE per person (`UploadLimiter`, counted in memory; the upload route counts).
 * - Reading checks again: `read` hashes the bytes and works out their type once more, so a file changed outside dp (a hand
 *   edit, a merge, a repository from someone else) is never served as something it is not. Links are never followed: the
 *   folder must be a real folder, only regular files count, and files are opened with O_NOFOLLOW.
 * - A name in the folder that dp does not give (a file put there by hand, a part file) is not an attachment: it is never
 *   listed, counted or served.
 * - A read-only store (a --read-only server) never writes: no upload, no removal, no cleaning of part files.
 * - `copyFrom` takes files over from another project's store (a project started as a copy, hub.ts), read and written by
 *   the same rules: what `read` refuses is not copied, and the project cap holds.
 * - A file is uploaded first and referred to later, when the person saves what it goes in (a comment when it is posted, a
 *   note or a sticky note when it is saved, a decision on Save). So a file nothing refers to counts as unused (`unused`,
 *   `removeExcept`: what "Remove unused files" removes and dp check lists) only once it is older than UNUSED_GRACE_MS.
 *   Its age is its file's modification time by the store's clock: set when it is stored, and set again by each upload of
 *   the same bytes, so a file uploaded again for something new gets its full grace again. A file that git writes (a
 *   clone, a checkout, a pull) has the time it was written, so it counts as unused a day after that at the earliest:
 *   later than it could, never sooner.
 *
 * The store does not know which files are referenced: the caller refuses to remove a file something refers to.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_PROJECT_MAX_BYTES,
  ATTACHMENT_TYPE_INFO,
  ATTACHMENT_TYPES,
  ATTACHMENT_WARN_FRACTION,
  type AttachmentFile,
  type AttachmentType,
  type AttachmentUsage,
} from "../shared/types.js";
import { nameExtension } from "../shared/attachmentNames.js";
import { ModelError } from "./modelEdits.js";
import { attachmentNameProblem } from "./util.js";

export { ATTACHMENT_TYPE_INFO, ATTACHMENT_TYPES };

/** The folder of stored files in `architecture/`. */
export const ATTACHMENTS_DIR = "attachments";
/** Largest file: 10 MB (exactly 10 MB is accepted). */
export const MAX_FILE_BYTES = ATTACHMENT_MAX_BYTES;
/** Largest total of the stored files of one project: 500 MB. */
export const MAX_PROJECT_BYTES = ATTACHMENT_PROJECT_MAX_BYTES;
/** The share of MAX_PROJECT_BYTES from which the usage says the project is near its cap. */
export const WARN_FRACTION = ATTACHMENT_WARN_FRACTION;
/** Uploads one person may make in any 60 seconds. */
export const UPLOADS_PER_MINUTE = 20;
/** A part file older than this was left by an upload that never finished (a crash, a stopped server). */
export const STALE_PART_MS = 60 * 60 * 1000;
/** A stored file nothing refers to is "unused" only once it is older than this (see the header): one day. */
export const UNUSED_GRACE_MS = 24 * 60 * 60 * 1000;

/** Where a project keeps its stored files. */
export const attachmentsPath = (root: string): string => path.join(root, "architecture", ATTACHMENTS_DIR);

const HASH_RE = /^[0-9a-f]{64}$/;
/** A stored file's name: its hash and the extension of its type. */
const STORED_RE = /^([0-9a-f]{64})\.([a-z]{3,4})$/;
/** The name of an upload's part file. */
const PART_RE = /^tmp-[0-9a-f]{16}\.part$/;

/** A sha256 as the store names files by: 64 lower-case hex digits. */
export const isAttachmentHash = (v: unknown): v is string => typeof v === "string" && HASH_RE.test(v);

const TYPE_BY_EXT: ReadonlyMap<string, AttachmentType> = new Map(ATTACHMENT_TYPES.map((t) => [ATTACHMENT_TYPE_INFO[t].ext, t]));

/** What the name of a stored file says it is; null for a name dp does not give. */
export function storedFileName(name: string): { hash: string; ext: string; type: AttachmentType } | null {
  const [, hash, ext] = STORED_RE.exec(name) ?? [];
  const type = ext === undefined ? undefined : TYPE_BY_EXT.get(ext);
  return hash !== undefined && ext !== undefined && type ? { hash, ext, type } : null;
}

const OFFICE_TYPES: readonly AttachmentType[] = ["docx", "xlsx", "pptx"];
const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));

/** A refused attachment, or a store that cannot be used. The message is shown as it is; `status` is the HTTP answer (422,
 *  or 413 for a file or a total that is too large). */
export class AttachmentError extends ModelError {
  constructor(
    message: string,
    readonly status: 413 | 422 = 422,
  ) {
    super(message);
    this.name = "AttachmentError";
  }
}

// ---------------------------------------------------------------- the reasons, in words

export const TOO_LARGE = `The file is larger than ${mb(MAX_FILE_BYTES)} MB.`;
export const OVER_CAP = `This project's attachments would pass ${mb(MAX_PROJECT_BYTES)} MB. Remove files that nothing uses first (dp check lists them).`;
/** The refusal of a copy of a project whose attached files do not fit (`copyFrom`). */
export const COPY_OVER_CAP = `The files attached in the model to copy would pass ${mb(MAX_PROJECT_BYTES)} MB, the most a project's attachments may take, so the project was not copied.`;
export const SVG_REFUSED = "SVG files cannot be attached: a saved SVG can run script when opened.";
const WEB_PAGE_REFUSED = "Web pages and XML files cannot be attached: a saved page can run script when opened.";
const MARKUP_REFUSED = 'The file starts with "<", like a web page, SVG or XML file, so it cannot be attached as text: a browser can run script in those.';
const MACROS_REFUSED = "Office files with macros cannot be attached: macros are programs. Save the file without macros (as .docx, .xlsx or .pptx).";
const OLD_OFFICE_REFUSED =
  "Older Office files (.doc, .xls, .ppt) and password-protected Office files cannot be attached: dP cannot check them for macros. Save the file as .docx, .xlsx or .pptx, without a password.";
const ARCHIVE_REFUSED = "Archives (such as .zip) cannot be attached: dP cannot look inside them. Attach the files themselves.";
const PROGRAM_REFUSED = "Programs, installers and shortcuts cannot be attached.";
const SCRIPT_REFUSED = "Scripts cannot be attached: they are programs. To share a script's text, save it as a .txt file.";
const ZIP_UNREADABLE = "dP cannot read this Office file: its zip directory is damaged, split into parts, or uses zip64. Save it again from Word, Excel or PowerPoint.";
const MIXED_OFFICE = "The file holds the parts of more than one kind of Office file, so dP cannot tell what it is.";
const KINDS = "dP attaches PNG, JPEG, GIF and WebP images, PDF files, Word, Excel and PowerPoint files (.docx, .xlsx, .pptx), and text files (.txt, .md, .csv, .json).";
const READ_ONLY = "This server is read-only: nothing can be attached or removed.";

/** File name extensions refused with a reason of their own (any other extension not on the list gets KINDS). */
const REFUSED_NAMES: readonly (readonly [readonly string[], string])[] = [
  [["svg", "svgz"], SVG_REFUSED],
  [["html", "htm", "xhtml", "xht", "shtml", "mht", "mhtml", "xml", "xsl", "xslt", "hta"], WEB_PAGE_REFUSED],
  [["docm", "dotm", "xlsm", "xltm", "xlsb", "xlam", "pptm", "potm", "ppsm", "ppam", "sldm"], MACROS_REFUSED],
  [["doc", "dot", "xls", "xlt", "ppt", "pot", "pps"], OLD_OFFICE_REFUSED],
  [["zip", "gz", "tgz", "tar", "7z", "rar", "bz2", "xz", "zst", "lz", "lzma", "cab", "iso"], ARCHIVE_REFUSED],
  [["exe", "dll", "msi", "msix", "com", "scr", "cpl", "app", "dmg", "pkg", "mpkg", "deb", "rpm", "apk", "ipa", "jar", "so", "dylib", "bin", "run", "appimage"], PROGRAM_REFUSED],
  [["lnk", "url", "webloc", "inetloc", "fileloc", "desktop", "terminal", "workflow", "scf"], PROGRAM_REFUSED],
  [
    [
      "sh",
      "bash",
      "zsh",
      "fish",
      "csh",
      "ksh",
      "command",
      "tool",
      "py",
      "pyw",
      "js",
      "mjs",
      "cjs",
      "rb",
      "pl",
      "php",
      "ps1",
      "psm1",
      "bat",
      "cmd",
      "vbs",
      "vbe",
      "wsf",
      "wsh",
      "jse",
      "applescript",
      "scpt",
    ],
    SCRIPT_REFUSED,
  ],
];

const refusedName = (ext: string): string => REFUSED_NAMES.find(([exts]) => exts.includes(ext))?.[1] ?? `dP cannot attach ${ext.length <= 12 ? `.${ext} files` : "files of this kind"}. ${KINDS}`;

// ---------------------------------------------------------------- file names

/**
 * The file name of an upload, trimmed. Refused, never cut down or changed, so the name shown is the name sent: an empty
 * name, one longer than ATTACHMENT_NAME_MAX characters, one with a control or text-direction character, and a path (a
 * "/" or "\"). The name is only ever shown: no path on disk is built from it. The rule is `attachmentNameProblem`
 * (util.ts), which the references to a file (modelEdits.ts) check too.
 */
export function cleanAttachmentName(v: unknown): string {
  const name = typeof v === "string" ? v.trim() : "";
  const why = attachmentNameProblem(name);
  if (why) throw new AttachmentError(why);
  return name;
}

/** The extension of a file name, in lower case ("" when it has none): shared/attachmentNames.ts, which the page uses too. */
export const extensionOf = nameExtension;

/** The type a file name's extension stands for; AttachmentError (with the reason) when that extension is refused or not on the
 *  list. The bytes must agree with it (`attachmentType`). */
export function typeOfFileName(name: string): AttachmentType {
  const ext = extensionOf(name);
  if (!ext) throw new AttachmentError(`The file name "${name}" has no extension (such as .png or .pdf), so dP cannot tell what the file should be.`);
  const type = ATTACHMENT_TYPES.find((t) => ATTACHMENT_TYPE_INFO[t].names.includes(ext));
  if (!type) throw new AttachmentError(refusedName(ext));
  return type;
}

// ---------------------------------------------------------------- what the bytes are

const startsWith = (b: Uint8Array, sig: readonly number[] | string, at = 0): boolean => {
  const s = typeof sig === "string" ? [...sig].map((ch) => ch.charCodeAt(0)) : sig;
  if (b.length < at + s.length) return false;
  return s.every((v, i) => b[at + i] === v);
};

/** Archives and programs, by signatures no text file can start with (each holds a byte that is not valid UTF-8 there, or a
 *  control character no text starts with). A program in a file named .txt is refused by the text check anyway. */
const ARCHIVE_SIGNATURES: readonly (readonly number[])[] = [
  [0x1f, 0x8b], // gzip
  [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], // 7z
  [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07], // rar
  [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00], // xz
  [0x28, 0xb5, 0x2f, 0xfd], // zstd
  [0x50, 0x4b, 0x05, 0x06], // an empty zip
  [0x50, 0x4b, 0x07, 0x08], // a spanned zip
];
const PROGRAM_SIGNATURES: readonly (readonly number[])[] = [
  [0x7f, 0x45, 0x4c, 0x46], // ELF
  [0xfe, 0xed, 0xfa, 0xce], // Mach-O
  [0xfe, 0xed, 0xfa, 0xcf],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xcf, 0xfa, 0xed, 0xfe],
  [0xca, 0xfe, 0xba, 0xbe], // a universal Mach-O, or a Java class
];
/** An OLE compound file: an older Office file, or a password-protected new one. */
const COMPOUND_FILE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** What the bytes show when they are refused; `plainZip`: a zip that is not an Office file (named .docx, it is a mismatch). */
type Refused = { refused: string; plainZip?: true };

/**
 * What a file's bytes are, from the bytes alone (never a name): an attachment type, the reason they are refused, or null
 * when no signature matched (the file may be text: `attachmentType` decides from the name). `bytes` is the whole file,
 * because a zip's directory sits at its end.
 */
export function detectType(bytes: Uint8Array): { type: AttachmentType } | Refused | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { type: "png" };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { type: "jpeg" };
  if (startsWith(bytes, "GIF87a") || startsWith(bytes, "GIF89a")) return { type: "gif" };
  if (startsWith(bytes, "RIFF") && startsWith(bytes, "WEBP", 8)) return { type: "webp" };
  if (startsWith(bytes, "%PDF-")) return { type: "pdf" };
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return officeType(bytes);
  if (startsWith(bytes, COMPOUND_FILE)) return { refused: OLD_OFFICE_REFUSED };
  if (ARCHIVE_SIGNATURES.some((s) => startsWith(bytes, s))) return { refused: ARCHIVE_REFUSED };
  if (PROGRAM_SIGNATURES.some((s) => startsWith(bytes, s))) return { refused: PROGRAM_REFUSED };
  return null;
}

/**
 * The type of a file named `name` (as `cleanAttachmentName` gives it) with the contents `bytes` (the whole file), or an
 * AttachmentError with the reason it cannot be attached. The name's extension must agree with the type the bytes show.
 */
export function attachmentType(bytes: Uint8Array, name: string): AttachmentType {
  const byName = typeOfFileName(name);
  const ext = extensionOf(name);
  if (bytes.length === 0) throw new AttachmentError("The file is empty.");
  if (bytes.length > MAX_FILE_BYTES) throw new AttachmentError(TOO_LARGE, 413);
  const found = detectType(bytes);
  if (found && "refused" in found) {
    if (found.plainZip && OFFICE_TYPES.includes(byName)) throw new AttachmentError(`The file's name ends in .${ext}, but its contents are not ${ATTACHMENT_TYPE_INFO[byName].label}.`);
    throw new AttachmentError(found.refused);
  }
  if (found) {
    if (found.type !== byName) throw new AttachmentError(`The file's contents are ${ATTACHMENT_TYPE_INFO[found.type].label}, but its name ends in .${ext}.`);
    return found.type;
  }
  if (byName !== "text") throw new AttachmentError(`The file's name ends in .${ext}, but its contents are not ${ATTACHMENT_TYPE_INFO[byName].label}.`);
  const why = textProblem(bytes, ext);
  if (why) throw new AttachmentError(why);
  return "text";
}

/** Why `bytes` cannot be attached as text (a file named .txt, .md, .csv or .json), or null. */
function textProblem(bytes: Uint8Array, ext: string): string | null {
  if (bytes.includes(0)) return "The file holds NUL bytes, so it is not a text file.";
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); // a byte order mark at the start is dropped
  } catch {
    return `The file is not UTF-8 text, so it cannot be attached as .${ext}.`;
  }
  // The whitespace a browser skips when it guesses whether a file is a page (the MIME sniffing standard).
  const head = text.slice(0, 1024).replace(/^[\t\n\f\r ]+/, "");
  if (head.startsWith("<")) {
    const low = head.toLowerCase();
    if (low.startsWith("<svg") || (low.startsWith("<?xml") && low.includes("<svg"))) return SVG_REFUSED;
    if (low.startsWith("<!doctype html") || low.startsWith("<html")) return WEB_PAGE_REFUSED;
    return MARKUP_REFUSED;
  }
  if (ext === "json") {
    try {
      JSON.parse(text);
    } catch {
      return "The file's name ends in .json, but its contents are not valid JSON.";
    }
  }
  return null;
}

// ---------------------------------------------------------------- Office files (a zip with a known main part)

interface ZipEntry {
  /** The name as stored, read byte for byte (the names dp looks for are ASCII). */
  name: string;
  flags: number;
  method: number;
  compressedSize: number;
  offset: number;
}

const u16 = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number): number => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const latin1 = (b: Uint8Array): string => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1");

/**
 * The entries of a zip from its central directory (and where that directory starts), or null when it cannot be read as
 * one plain zip: no end record whose comment runs exactly to the end of the file, zip64 (its records, or a field at its
 * "see zip64" value), a split archive, a directory that is not right before the end record, an entry that runs past it,
 * or a name listed twice (compared without case, as Office compares part names).
 */
function zipEntries(b: Uint8Array): { entries: ZipEntry[]; cdOffset: number } | null {
  const n = b.length;
  let end = -1;
  for (let i = n - 22; i >= Math.max(0, n - 22 - 0xffff); i--) {
    if (u32(b, i) === 0x06054b50 && i + 22 + u16(b, i + 20) === n) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  if (end >= 20 && u32(b, end - 20) === 0x07064b50) return null; // a zip64 locator
  const [disk, cdDisk, here, total, cdSize, cdOffset] = [u16(b, end + 4), u16(b, end + 6), u16(b, end + 8), u16(b, end + 10), u32(b, end + 12), u32(b, end + 16)];
  if (disk !== 0 || cdDisk !== 0 || here !== total || total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return null;
  if (cdOffset + cdSize !== end) return null;
  const entries: ZipEntry[] = [];
  const seen = new Set<string>();
  let p = cdOffset;
  for (let k = 0; k < total; k++) {
    if (p + 46 > end || u32(b, p) !== 0x02014b50) return null;
    const [flags, method, compressedSize, size, nameLen, extraLen, commentLen, diskStart, offset] = [
      u16(b, p + 8),
      u16(b, p + 10),
      u32(b, p + 20),
      u32(b, p + 24),
      u16(b, p + 28),
      u16(b, p + 30),
      u16(b, p + 32),
      u16(b, p + 34),
      u32(b, p + 42),
    ];
    if (compressedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff || diskStart !== 0) return null;
    const next = p + 46 + nameLen + extraLen + commentLen;
    if (next > end) return null;
    const name = latin1(b.subarray(p + 46, p + 46 + nameLen));
    const key = name.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    entries.push({ name, flags, method, compressedSize, offset });
    p = next;
  }
  return p === end ? { entries, cdOffset } : null;
}

/** Largest `[Content_Types].xml` dp unpacks (a real one is a few kilobytes). */
const CONTENT_TYPES_MAX = 1024 * 1024;

/** The bytes of one entry (stored or deflated, not encrypted, unpacked to at most CONTENT_TYPES_MAX), or null. */
function entryBytes(b: Uint8Array, e: ZipEntry, cdOffset: number): Uint8Array | null {
  const o = e.offset;
  if (o + 30 > cdOffset || u32(b, o) !== 0x04034b50 || e.flags & 1) return null;
  const start = o + 30 + u16(b, o + 26) + u16(b, o + 28);
  const stop = start + e.compressedSize;
  if (stop > cdOffset) return null;
  const raw = b.subarray(start, stop);
  if (e.method === 0) return raw.length <= CONTENT_TYPES_MAX ? raw : null;
  if (e.method !== 8) return null;
  try {
    return zlib.inflateRawSync(raw, { maxOutputLength: CONTENT_TYPES_MAX });
  } catch {
    return null;
  }
}

/** Text of an XML part: UTF-16 when it starts with that byte order mark, else UTF-8. */
function xmlText(b: Uint8Array): string {
  if (startsWith(b, [0xff, 0xfe])) return new TextDecoder("utf-16le").decode(b);
  if (startsWith(b, [0xfe, 0xff])) return new TextDecoder("utf-16be").decode(b);
  return new TextDecoder("utf-8").decode(b);
}

const MAIN_PARTS: readonly (readonly [string, AttachmentType])[] = [
  ["word/document.xml", "docx"],
  ["xl/workbook.xml", "xlsx"],
  ["ppt/presentation.xml", "pptx"],
];

/** A zip as an Office file: docx, xlsx or pptx by its main part, next to `[Content_Types].xml`. Refused: a zip dp cannot
 *  read, macros (a `vbaProject.bin` part, or a macro-enabled content type), and a zip that is not an Office file. */
function officeType(b: Uint8Array): { type: AttachmentType } | Refused {
  const zip = zipEntries(b);
  if (!zip) return { refused: ZIP_UNREADABLE };
  const names = zip.entries.map((e) => e.name.toLowerCase());
  if (names.some((x) => x.endsWith("vbaproject.bin"))) return { refused: MACROS_REFUSED };
  const contentTypes = zip.entries.find((e) => e.name.toLowerCase() === "[content_types].xml");
  const kinds = MAIN_PARTS.filter(([part]) => names.includes(part)).map(([, t]) => t);
  if (!contentTypes || kinds.length === 0) return { refused: ARCHIVE_REFUSED, plainZip: true };
  if (kinds.length > 1) return { refused: MIXED_OFFICE };
  const xml = entryBytes(b, contentTypes, zip.cdOffset);
  if (!xml) return { refused: ZIP_UNREADABLE };
  const text = xmlText(xml).toLowerCase();
  if (text.includes("macroenabled") || text.includes("vbaproject")) return { refused: MACROS_REFUSED };
  return { type: kinds[0]! };
}

// ---------------------------------------------------------------- the rate of uploads

/** At most `max` uploads per key in any `windowMs` (default: UPLOADS_PER_MINUTE a minute), counted in memory. */
export class UploadLimiter {
  private readonly times = new Map<string, number[]>();
  private readonly max: number;
  private readonly windowMs: number;
  private readonly now: () => number;

  constructor(opts: { max?: number; windowMs?: number; now?: () => number } = {}) {
    this.max = opts.max ?? UPLOADS_PER_MINUTE;
    this.windowMs = opts.windowMs ?? 60_000;
    this.now = opts.now ?? Date.now;
  }

  /** Count one upload by `key`: 0 when it may go on, else the milliseconds until it may (and nothing is counted). */
  take(key: string): number {
    const now = this.now();
    const recent = (this.times.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.times.set(key, recent);
      return Math.max(1, this.windowMs - (now - recent[0]!));
    }
    recent.push(now);
    this.times.set(key, recent);
    // Keys are people (or one for a server without sign-in); forget those with nothing in the window once there are many.
    if (this.times.size > 1000) for (const [k, v] of this.times) if (v.every((t) => now - t >= this.windowMs)) this.times.delete(k);
    return 0;
  }
}

// ---------------------------------------------------------------- the store

/** A stored file: its hash, type, size in bytes and the extension of its file. */
export interface AttachmentInfo extends AttachmentFile {
  ext: string;
}

/** What `put` stored. `existed`: the same bytes were stored already, and nothing new was written. */
export interface PutResult {
  hash: string;
  /** The name sent, trimmed. */
  name: string;
  type: AttachmentType;
  size: number;
  existed: boolean;
}

/** An upload's body: a web stream (a request body), any async or plain iterable of byte chunks, or the bytes themselves. */
export type UploadBody = ReadableStream<Uint8Array> | AsyncIterable<Uint8Array> | Iterable<Uint8Array> | Uint8Array;

interface Listing {
  stamp: string;
  /** One file per hash (the first by name when a hash has several files, which only a hand can make). */
  byHash: Map<string, AttachmentInfo>;
  /** Bytes of every file with a name dp gives. */
  total: number;
}

const EMPTY: Listing = { stamp: "", byHash: new Map(), total: 0 };

/** True from WARN_FRACTION of MAX_PROJECT_BYTES on. */
export const nearCap = (bytes: number): boolean => bytes >= WARN_FRACTION * MAX_PROJECT_BYTES;

const sha256 = (b: Uint8Array): string => crypto.createHash("sha256").update(b).digest("hex");

const isWebStream = (body: UploadBody): body is ReadableStream<Uint8Array> => typeof (body as ReadableStream<Uint8Array>).getReader === "function";

/** The chunks of an upload's body. A request body that fails part way (the sender hung up) is an AttachmentError, not a
 *  fault of the server. */
async function* chunksOf(body: UploadBody): AsyncGenerator<Uint8Array> {
  if (body instanceof Uint8Array) yield body;
  else if (isWebStream(body)) {
    const reader = body.getReader();
    const next = () =>
      reader.read().catch((): never => {
        throw new AttachmentError("The upload stopped before the whole file arrived.");
      });
    let done = false;
    try {
      for (let r = await next(); !r.done; r = await next()) yield r.value;
      done = true;
    } finally {
      // Stopped early (too large, an error): stop the sender too.
      if (!done) await reader.cancel().catch(() => undefined);
    }
  } else for await (const chunk of body) yield chunk;
}

async function writeAll(fh: fs.promises.FileHandle, chunk: Uint8Array): Promise<void> {
  for (let at = 0; at < chunk.byteLength;) {
    const { bytesWritten } = await fh.write(chunk, at, chunk.byteLength - at);
    if (bytesWritten <= 0) throw new Error("The upload could not be written to disk.");
    at += bytesWritten;
  }
}

/** The bytes of a regular file, opened without following a link; null when there is none (or a link, a folder, or a file
 *  larger than `max`). */
function readRegular(file: string, max: number): Buffer | null {
  let fd: number;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch {
    return null;
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > max) return null;
    const bytes = fs.readFileSync(fd);
    return bytes.length > max ? null : bytes;
  } finally {
    fs.closeSync(fd);
  }
}

export class AttachmentStore {
  /** The folder (absolute). */
  readonly dir: string;
  readonly readOnly: boolean;
  /** Uploads per person (the upload route counts each upload here before it reads the body). */
  readonly uploads: UploadLimiter;
  private readonly now: () => number;
  private listing: Listing | null = null;

  /** `dir`: the folder (`attachmentsPath`). `readOnly`: never write. `now`: the clock in milliseconds (tests). */
  constructor(dir: string, opts: { readOnly?: boolean; now?: () => number } = {}) {
    this.dir = path.resolve(dir);
    this.readOnly = !!opts.readOnly;
    this.now = opts.now ?? Date.now;
    this.uploads = new UploadLimiter({ now: this.now });
    if (!this.readOnly) this.removeStaleParts();
  }

  /** The folder as a message names it. */
  private get shown(): string {
    return `architecture/${ATTACHMENTS_DIR}`;
  }

  /** "missing", "ok" (a real folder), or "unusable" (a link or a file: nothing is read or written through it). */
  private folder(): "missing" | "ok" | "unusable" {
    try {
      return fs.lstatSync(this.dir).isDirectory() ? "ok" : "unusable";
    } catch {
      return "missing";
    }
  }

  /** The path of the stored file of `hash` and `type`, checked to be inside the folder. */
  private fileFor(hash: string, type: AttachmentType): string {
    if (!isAttachmentHash(hash)) throw new Error(`Not an attachment hash: ${JSON.stringify(hash)}`);
    const file = path.resolve(this.dir, `${hash}.${ATTACHMENT_TYPE_INFO[type].ext}`);
    if (path.dirname(file) !== this.dir) throw new Error("An attachment path left its folder.");
    return file;
  }

  /** Whether dp can tell which files are stored: a real folder it can list, or none yet. A link, a file by that name or a folder it may not list looks empty. */
  readable(): boolean {
    const folder = this.folder();
    if (folder !== "ok") return folder === "missing";
    try {
      fs.accessSync(this.dir, fs.constants.R_OK | fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }

  /** The stored files as the folder holds them now (read again only when the folder changed). */
  private files(): Listing {
    if (this.folder() !== "ok") return EMPTY;
    let stamp: string;
    let names: string[];
    try {
      const s = fs.lstatSync(this.dir, { bigint: true });
      stamp = `${s.mtimeNs}:${s.ctimeNs}:${s.ino}`;
      if (this.listing?.stamp === stamp) return this.listing;
      names = fs.readdirSync(this.dir).sort();
    } catch {
      return EMPTY;
    }
    const byHash = new Map<string, AttachmentInfo>();
    let total = 0;
    for (const name of names) {
      const says = storedFileName(name);
      if (!says) continue;
      let size: number;
      try {
        const s = fs.lstatSync(path.join(this.dir, name));
        if (!s.isFile()) continue;
        size = s.size;
      } catch {
        continue;
      }
      total += size;
      if (!byHash.has(says.hash)) byHash.set(says.hash, { ...says, size });
    }
    this.listing = { stamp, byHash, total };
    return this.listing;
  }

  /** True when the store holds a file with this hash. */
  has(hash: string): boolean {
    return isAttachmentHash(hash) && this.files().byHash.has(hash);
  }

  /** The stored file of `hash`, from its name and size (its bytes are not read), or null. */
  info(hash: string): AttachmentInfo | null {
    if (!isAttachmentHash(hash)) return null;
    const i = this.files().byHash.get(hash);
    return i ? { ...i } : null;
  }

  /** The absolute path of the stored file of `hash` (always inside the folder), or null when it is not stored. */
  path(hash: string): string | null {
    const i = this.info(hash);
    return i ? this.fileFor(i.hash, i.type) : null;
  }

  /** Every stored file, by hash. */
  list(): AttachmentInfo[] {
    return [...this.files().byHash.values()].map((i) => ({ ...i }));
  }

  /** Bytes of the stored files together. */
  totalBytes(): number {
    return this.files().total;
  }

  /** What the store holds, as GET /api/attachments answers (the route adds the unused files, `unused`, and those missing). */
  usage(): Omit<AttachmentUsage, "unused" | "missing"> {
    const totalBytes = this.totalBytes();
    return { files: this.list().map(({ hash, type, size }) => ({ hash, type, size })), totalBytes, capBytes: MAX_PROJECT_BYTES, nearCap: nearCap(totalBytes) };
  }

  /**
   * The bytes of the stored file of `hash`, checked again: its sha256 must be its name and its type the one its name says.
   * Null when it is not stored. AttachmentError when the file no longer matches its name (changed outside dp), so it is
   * never served as something it is not.
   */
  read(hash: string): { info: AttachmentInfo; bytes: Buffer } | null {
    const info = this.info(hash);
    if (!info) return null;
    const bytes = readRegular(this.fileFor(info.hash, info.type), MAX_FILE_BYTES);
    const changed = () => new AttachmentError(`The stored file ${info.hash}.${info.ext} does not match its name: it was changed outside dP. Remove it, then attach the file again.`);
    if (!bytes) {
      this.listing = null;
      if (!this.has(hash)) return null; // removed since it was listed
      throw changed(); // a link, or larger than a file can be
    }
    let type: AttachmentType | null = null;
    try {
      type = attachmentType(bytes, `file.${info.ext}`);
    } catch {
      /* not what its name says */
    }
    if (type !== info.type || sha256(bytes) !== hash) throw changed();
    return { info: { ...info, size: bytes.length }, bytes };
  }

  /** True when `file` is a regular file whose bytes hash to `hash`. */
  private holds(file: string, hash: string): boolean {
    const bytes = readRegular(file, MAX_FILE_BYTES);
    return !!bytes && sha256(bytes) === hash;
  }

  private writable(): void {
    if (this.readOnly) throw new AttachmentError(READ_ONLY);
    if (this.folder() === "unusable") throw new AttachmentError(`${this.shown} is not a folder (it may be a link), so dP does not write files there.`);
  }

  /**
   * Store an upload named `name`: streamed to a part file and refused at MAX_FILE_BYTES + 1 byte, then checked (the type
   * from the bytes, which the name must agree with), then the project cap, then renamed to `<hash>.<ext>`. The same bytes
   * stored already: nothing new is written (`existed`). Either way the file's time is now, by the store's clock, which
   * starts its grace (UNUSED_GRACE_MS) again. A refusal is an AttachmentError; the part file never stays.
   */
  async put(body: UploadBody, name: string): Promise<PutResult> {
    this.writable();
    const clean = cleanAttachmentName(name);
    typeOfFileName(clean); // a name refused by its extension: nothing is read or written
    const part = this.newPart();
    const fh = await fs.promises.open(part, "wx", 0o644);
    let kept = false;
    try {
      const hasher = crypto.createHash("sha256");
      let size = 0;
      try {
        for await (const chunk of chunksOf(body)) {
          if (!(chunk instanceof Uint8Array)) throw new TypeError("An upload's chunks must be bytes.");
          size += chunk.byteLength;
          if (size > MAX_FILE_BYTES) throw new AttachmentError(TOO_LARGE, 413);
          hasher.update(chunk);
          await writeAll(fh, chunk);
        }
        await fh.sync();
      } finally {
        await fh.close();
      }
      // From here to the rename nothing is awaited: the checks, the cap and the rename are one step.
      const bytes = readRegular(part, MAX_FILE_BYTES);
      if (!bytes || bytes.length !== size) throw new Error("The upload's part file changed while it was written.");
      const type = attachmentType(bytes, clean);
      const hash = hasher.digest("hex");
      kept = this.keep(part, { hash, type, size }, OVER_CAP);
      return { hash, name: clean, type, size, existed: !kept };
    } finally {
      if (!kept) fs.rmSync(part, { force: true });
    }
  }

  /** The path of a new part file, in the folder (made when it is not there). */
  private newPart(): string {
    fs.mkdirSync(this.dir, { recursive: true });
    return path.join(this.dir, `tmp-${crypto.randomBytes(8).toString("hex")}.part`);
  }

  /** The last step of storing a file, whose checked bytes are in `part`: the project cap (refused with `overCap`), then the
   *  rename to its name. False when the same bytes were stored already: the caller deletes `part`. */
  private keep(part: string, { hash, type, size }: AttachmentFile, overCap: string): boolean {
    const file = this.fileFor(hash, type);
    if (this.holds(file, hash)) {
      this.stamp(file);
      return false;
    }
    // A file of that name whose bytes do not match (changed outside dp) is replaced by the right bytes.
    let replaced = 0;
    try {
      const s = fs.lstatSync(file);
      if (s.isFile()) replaced = s.size;
    } catch {
      /* not there: the usual case */
    }
    this.listing = null;
    if (this.files().total - replaced + size > MAX_PROJECT_BYTES) throw new AttachmentError(overCap, 413);
    this.stamp(part);
    fs.renameSync(part, file);
    this.listing = null;
    return true;
  }

  /**
   * Store copies of the files `hashes` of another project's store. A file that `from` does not hold or that `read` refuses
   * there (changed outside dp, a link) is left out: it cannot be opened in that project either, and dp check says so in
   * both. Nothing is awaited, so the copy of a project (hub.ts `addProject`) stays one step. An AttachmentError when the
   * files would pass the project cap, or when this folder cannot be written; the files stored before it stay, for the
   * caller to remove.
   */
  copyFrom(from: AttachmentStore, hashes: Iterable<string>): void {
    for (const hash of new Set(hashes)) {
      let file: ReturnType<AttachmentStore["read"]>;
      try {
        file = from.read(hash);
      } catch {
        continue; // not the file its name says, or not readable
      }
      if (!file) continue;
      this.writable();
      const part = this.newPart();
      try {
        fs.writeFileSync(part, file.bytes, { flag: "wx", mode: 0o644, flush: true });
        this.keep(part, file.info, COPY_OVER_CAP);
      } finally {
        fs.rmSync(part, { force: true }); // gone already when it was kept
      }
    }
  }

  /** Remove the stored file of `hash` (each file of that hash). False when there was none. The caller checks that nothing
   *  refers to it. */
  remove(hash: string): boolean {
    this.writable();
    if (!isAttachmentHash(hash)) return false;
    let removed = false;
    for (const t of ATTACHMENT_TYPES) {
      const file = this.fileFor(hash, t);
      try {
        if (!fs.lstatSync(file).isFile()) continue;
      } catch {
        continue;
      }
      fs.rmSync(file, { force: true });
      removed = true;
    }
    this.listing = null;
    return removed;
  }

  /** Set the time of `file` (the part file of a new upload, or the stored file the same bytes are in) to now by the store's
   *  clock, without following a link. A file whose time cannot be set (another user's) keeps the time it has. */
  private stamp(file: string): void {
    const now = new Date(this.now());
    try {
      fs.lutimesSync(file, now, now);
    } catch {
      /* best effort: the grace then counts from the time the file has */
    }
  }

  /** True while the stored file of `hash` is younger than UNUSED_GRACE_MS (by its file's time and the store's clock): it
   *  may have been uploaded for something not saved yet. A time ahead of the clock counts as young. */
  inGrace(hash: string): boolean {
    const file = this.path(hash);
    if (!file) return false;
    let mtime: number;
    try {
      const s = fs.lstatSync(file);
      if (!s.isFile()) return false;
      mtime = s.mtimeMs;
    } catch {
      return false;
    }
    return this.now() - mtime < UNUSED_GRACE_MS;
  }

  /** The stored files that are unused: not in `keep` (what something refers to) and past their grace; hashes in order. */
  unused(keep: ReadonlySet<string>): string[] {
    return this.list()
      .map((i) => i.hash)
      .filter((h) => !keep.has(h) && !this.inGrace(h));
  }

  /** Remove every unused stored file (`unused`): not in `keep` and past its grace. The hashes removed, in order. */
  removeExcept(keep: ReadonlySet<string>): string[] {
    this.writable();
    return this.unused(keep).filter((h) => this.remove(h));
  }

  /** Delete the part files of uploads that never finished (older than STALE_PART_MS). */
  private removeStaleParts(): void {
    if (this.folder() !== "ok") return;
    let names: string[];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return;
    }
    const now = this.now();
    for (const name of names) {
      if (!PART_RE.test(name)) continue;
      const file = path.join(this.dir, name);
      try {
        const s = fs.lstatSync(file);
        if (s.isFile() && now - s.mtimeMs > STALE_PART_MS) fs.rmSync(file, { force: true });
      } catch {
        /* gone already */
      }
    }
  }
}
