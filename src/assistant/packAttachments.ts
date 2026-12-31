/**
 * Attached files as context-pack items (Wave 16a, COD-11, COD-03): the `attached-files` block.
 *
 * Which files: those attached to what the pack already carries, never more. The objects of its scope (the subject, the
 * ends of a relationship, the boxes and lines of a diagram) and the diagram or flow itself (`dp.attachments`), the
 * decision records its decisions block holds, the comment threads it holds (and their replies), and the stored files
 * that the notes, sticky notes, decisions and comments it holds refer to in their Markdown (`![alt](attachment:<hash>)`,
 * `[text](attachment:<hash>)`). Each file is listed once: a stored file by its sha256, a file on the person's computer by
 * its path. The places are gathered in that order, and the files keep the order of their first place.
 *
 * The block holds, in this fixed order:
 * - the list (one item): one numbered line per file with its name, what it is, its size and sha256, who attached it and
 *   when, where it is, and what happened to its contents. A file on the person's computer is listed by its file name only
 *   (never its folders) and marked "a file on the person's computer, not read";
 * - one item per stored text file (.txt, .md, .csv, .json; type `text`), in the list's order: its contents, read through
 *   the store (which checks the bytes against the sha256 and the type again), redacted as they are read (like a code
 *   file), numbered with the file's own lines and cut at a line end after MAX_TEXT_BYTES (the manifest says where).
 *   A file whose name is one dp never sends to BMO (`deniedName`: a secrets file, an environment file) is listed, and its
 *   contents are left out on purpose.
 * Images, PDFs and Office files are listed only: dp cannot check what they hold for secrets (COD-03), so the manifest says
 * "N attachments, contents not sent".
 *
 * A file on the person's computer is read only when the person picked it for this one question (Wave 16b, the `localFile`
 * selector): it must be one of the scope's files on the person's computer, a text file (.txt, .md, .csv, .json), and the
 * server must allow it (dp runs on this computer and the request came from it). `readPickedFile` reads it (links followed,
 * a plain file of at most PICK_MAX_BYTES, valid UTF-8, not hidden, no name dp never sends); its text is masked and cut as
 * a stored text file's, its list line says it was read for this question, and the preview's hash covers it because the text
 * is in the prompt. Nothing remembers the pick: the next question reads nothing unless the person picks again.
 *
 * The pack places the items whole within the block's share (the list ranks first) and redacts each again. Cited as
 * kind "attachment" with the name or the sha256 (`citations.ts`). Same model and same store, same bytes: no clock.
 */

import fs from "node:fs";
import path from "node:path";
import { findView } from "../core/diagrams.js";
import type { AttachmentStore } from "../core/attachments.js";
import { attachmentsOf, buildIndex, ModelError, NOTES_KEY } from "../core/modelEdits.js";
import { extOf, hiddenPath, localTarget, PICK_TEXT, realLocalFile } from "../core/openTypes.js";
import { ownFolders } from "../core/project.js";
import { realLoose } from "../core/util.js";
import type { Workspace } from "../core/workspace.js";
import { inlineMarkdown, inlineText, markdownBlocks, type MdInline } from "../shared/markdown.js";
import { ATTACHMENT_TYPE_INFO, type AttachmentRef, type AttachmentType, type CommentThread, type Decision } from "../shared/types.js";
import { ATTACHMENT_KEY, LOCAL_FILE_KEY, type LeftOut, type ListedAttachment, type PackItem } from "./contextPack.js";
import { allStickies, objectWords } from "./packNotes.js";
import { deniedName, redactAttachmentText } from "./redact.js";

/** Bytes of one text file that are sent, at most (as much as of one code file): the rest is cut at a line end. */
export const MAX_TEXT_BYTES = 16_000;
/** Files listed at most; the rest are named in the manifest. */
export const MAX_LISTED = 100;
/** Text files whose contents are read for one pack, at most. */
export const MAX_TEXT_FILES = 20;
/** Places named for one file, at most. */
const MAX_PLACES = 5;

/** The block's key words, written by dp before the items. */
export const ATTACHED_FILES_HEAD =
  'Files attached to what this material is about, one numbered line each (cite one with kind "attachment" and its name in quotes, or its sha256). The contents of text files follow the list, each as its own item, unless the manifest lists them as left out:';

/** What the pack reads from the store: a file's type and size, and its bytes checked against the hash. */
export type AttachmentReader = Pick<AttachmentStore, "info" | "read">;

/** What the pack carries, whose attached files go in. */
export interface AttachmentScope {
  /** Elements and relationships the pack carries (the subject, the ends of a relationship, the objects of a diagram). */
  objects: readonly string[];
  /** The diagram or flow the pack is about, by its key (a connector or code diagram holds none). */
  diagram?: string;
  /** Objects whose notes the pack holds, by ID. */
  notes: readonly string[];
  /** Sticky notes the pack holds, by ID. */
  stickies: readonly string[];
  /** The decision records the pack holds. */
  decisions: readonly Decision[];
  /** The comment threads the pack holds, with their replies. */
  threads: readonly CommentThread[];
}

export interface AttachedFiles {
  /** The list, then one item per text file whose contents go in (none when nothing is attached). */
  items: PackItem[];
  /** What is left out of them and why. */
  leftOut: LeftOut[];
  /** The scope's text files on the person's computer that the person may pick for one question (`localFile`), by stored path. */
  pickable: { path: string; name: string }[];
  /** The file the person picked, as read for this pack. `key`: its content item's key (the pack's `placed` says whether it went
   *  into the prompt; null when it could not be checked for secrets, so it has no content item). */
  picked?: PickedFile;
}

/** The file on the person's computer a pack read because the person picked it (Wave 16b): its stored path, the name it is
 *  listed under, its size, the values masked in it, and the key of its content item (null: it could not be checked for
 *  secrets, so its text is not in the pack). */
export interface PickedFile {
  path: string;
  name: string;
  bytes: number;
  redactions: number;
  key: string | null;
}

/** A file on the person's computer the person picked for this one question (the `localFile` selector, Wave 16b). */
export interface PickRequest {
  /** Its path exactly as the reference stores it. */
  path: string;
  /** Reads it (the server passes `readPickedFile` when reading a file on this computer is allowed); absent: it is not. */
  read?: (stored: string) => { text: string; bytes: number };
}

/** Largest file on the person's computer BMO reads for one question (256 KB). */
export const PICK_MAX_BYTES = 262_144;

export const PICK_NOT_ATTACHED = "That path is not a file on your computer attached to what you ask about, so BMO does not read it.";
/** Wave 15b: an import's prompt that is written for the person's own agent or chat app never holds a file of theirs. */
export const PICK_DIRECT_ONLY = "A file on this computer goes into an import only on a direct run. Your own agent can open it itself.";
export const PICK_NOT_HERE = "BMO reads a file on your computer only when dP runs on this computer (one project, not a hub) and you use it from a browser there. Attach the file to dP instead.";
export const PICK_SIGN_IN =
  "With sign-in on, BMO reads a file on this computer only for someone who holds the hub permission `bmo.settings`: the file is read with the rights of the account that runs dP.";
export const PICK_NOT_TEXT = `BMO reads only text files from your computer (${PICK_TEXT.map((e) => `.${e}`).join(", ")}).`;
export const PICK_TOO_LARGE = `The file is larger than 256 KB (${PICK_MAX_BYTES.toLocaleString("en-US")} bytes), so BMO does not read it.`;
export const PICK_HIDDEN = "The file is hidden or in a hidden folder (a name starting with a dot), so BMO does not read it.";
/** Its own folders hold accounts, settings and prompts, one about an observed call among them (Wave 29). */
export const PICK_OWN = "The file is in one of dP's own folders of this project (architecture/ or .dp/), so BMO does not read it.";
export const PICK_NOT_UTF8 = "The file is not plain UTF-8 text, so BMO does not read it.";

/**
 * Whether a file is in one of these folders, all by their real paths. By what the folders are on the disk too: macOS has two real paths for one
 * folder (`/Users/…` and `/System/Volumes/Data/Users/…`).
 */
function liesIn(real: string, folders: readonly string[]): boolean {
  if (folders.some((f) => real.startsWith(f + path.sep))) return true;
  try {
    const own = folders.flatMap((f) => fs.statSync(f, { throwIfNoEntry: false }) ?? []);
    for (let dir = path.dirname(real); ; dir = path.dirname(dir)) {
      const at = fs.statSync(dir);
      if (own.some((f) => f.ino === at.ino && f.dev === at.dev)) return true;
      if (dir === path.dirname(dir)) return false;
    }
  } catch {
    throw new ModelError("dP could not read the file.");
  }
}

/**
 * Read a file on this computer that a local reference names, for one question (Wave 16b): the path as stored (`~/` is this
 * account's home folder), every link followed; a plain file whose name, as stored and as it really is, ends in .txt, .md,
 * .csv or .json; at most PICK_MAX_BYTES; neither path hidden (no part starting with "."); no name dp never sends to BMO
 * (`deniedName`); not in the project's own folders (`ownFolders`; `projectDir`: the project it is read for); valid UTF-8 with no NUL. A
 * ModelError says why not.
 */
export function readPickedFile(stored: string, home?: string, projectDir?: string): { text: string; bytes: number } {
  const abs = localTarget(stored, home);
  const { real, stat } = realLocalFile(stored, home);
  if (!PICK_TEXT.includes(extOf(stored)) || !PICK_TEXT.includes(extOf(real))) throw new ModelError(PICK_NOT_TEXT);
  if (hiddenPath(abs) || hiddenPath(real)) throw new ModelError(PICK_HIDDEN);
  if (
    projectDir !== undefined &&
    liesIn(
      real,
      ownFolders(projectDir, projectDir).map((f) => realLoose(path.join(projectDir, f))),
    )
  )
    throw new ModelError(PICK_OWN);
  for (const p of [stored, real]) {
    const denied = deniedName(p.split(/[\\/]/).pop() ?? p);
    if (denied) throw new ModelError(`BMO never reads this file: ${denied}.`);
  }
  if (stat.size > PICK_MAX_BYTES) throw new ModelError(PICK_TOO_LARGE);
  // Read through one handle opened without following a link, and only if it is the very file checked above (same device
  // and inode): a file or folder swapped for a link after the checks is never read.
  let bytes: Buffer;
  let fd: number;
  try {
    fd = fs.openSync(real, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch {
    throw new ModelError("dP could not read the file.");
  }
  try {
    const now = fs.fstatSync(fd);
    if (!now.isFile() || now.dev !== stat.dev || now.ino !== stat.ino) throw new ModelError("The file changed while dP checked it, so BMO does not read it. Try again.");
    if (now.size > PICK_MAX_BYTES) throw new ModelError(PICK_TOO_LARGE);
    const buf = Buffer.alloc(PICK_MAX_BYTES + 1);
    let got = 0;
    while (got < buf.length) {
      const n = fs.readSync(fd, buf, got, buf.length - got, got);
      if (n === 0) break;
      got += n;
    }
    bytes = buf.subarray(0, got);
  } catch (e) {
    if (e instanceof ModelError) throw e;
    throw new ModelError("dP could not read the file.");
  } finally {
    fs.closeSync(fd);
  }
  if (bytes.length > PICK_MAX_BYTES) throw new ModelError(PICK_TOO_LARGE);
  if (bytes.includes(0)) throw new ModelError(PICK_NOT_UTF8);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ModelError(PICK_NOT_UTF8);
  }
  return { text, bytes: bytes.length };
}

const q = (s: string): string => JSON.stringify(s);
const fmt = (n: number): string => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const squash = (s: string): string => s.replace(/\s+/g, " ").trim();

/** One file as gathered: where it is and the first reference that names it. */
interface Found {
  key: string;
  hash?: string;
  /** A file on the person's computer: its path (never sent). */
  local?: string;
  /** The first reference with a name (a stored file's name, type, size, by and at; a local file's by and at). */
  ref?: AttachmentRef;
  /** A Markdown reference's alt or link text, for a file no reference names. */
  label?: string;
  places: string[];
  /** The objects it is attached to or referred to on (the visibility rule's ID check). */
  ids: string[];
}

/** The stored files a Markdown text refers to, each once with its alt or link text, as the renderer reads them (not inside code). */
function markdownRefs(text: string | null | undefined): { hash: string; label: string }[] {
  if (!text || !text.includes("attachment:")) return [];
  const out = new Map<string, string>();
  const walk = (nodes: MdInline[]): void => {
    for (const n of nodes) {
      if (n.type === "image") {
        if (!out.has(n.hash)) out.set(n.hash, n.alt);
      } else if (n.type === "attachment") {
        if (!out.has(n.hash)) out.set(n.hash, inlineText(n.children));
        walk(n.children);
      } else if (n.type === "strong" || n.type === "em" || n.type === "link") walk(n.children);
    }
  };
  for (const b of markdownBlocks(text)) {
    if (b.type === "p" || b.type === "h") walk(inlineMarkdown(b.text));
    else if (b.type === "ul" || b.type === "ol") for (const item of b.items) walk(inlineMarkdown(item));
  }
  return [...out].map(([hash, label]) => ({ hash, label: squash(label) }));
}

/** The texts of a decision a person wrote (where a Markdown reference may be), as attachmentRefs.ts reads them. */
const decisionTexts = (d: Decision): string[] => [
  d.context,
  d.decision,
  d.consequences,
  d.compliance,
  ...d.alternatives.flatMap((a) => [a.notes, a.whyNot, ...a.wouldChooseIf]),
  ...d.triggers.map((t) => t.text),
  ...d.extra.map((x) => x.body),
];

/** The files of a scope, each once, in the order of its first place. */
function gather(ws: Workspace, scope: AttachmentScope): Found[] {
  const idx = buildIndex(ws);
  const byKey = new Map<string, Found>();
  const found: Found[] = [];
  const entry = (key: string, init: Pick<Found, "hash" | "local">): Found => {
    let f = byKey.get(key);
    if (!f) {
      f = { key, ...init, places: [], ids: [] };
      byKey.set(key, f);
      found.push(f);
    }
    return f;
  };
  const at = (f: Found, where: string, id?: string) => {
    if (!f.places.includes(where)) f.places.push(where);
    if (id && !f.ids.includes(id)) f.ids.push(id);
  };
  const fromRefs = (refs: readonly AttachmentRef[], where: string, id?: string) => {
    for (const a of refs) {
      const f = "hash" in a ? entry(a.hash, { hash: a.hash }) : entry(`local:${a.local}`, { local: a.local });
      f.ref ??= a;
      at(f, where, id);
    }
  };
  const fromText = (text: string | null | undefined, where: string, id?: string) => {
    for (const r of markdownRefs(text)) {
      const f = entry(r.hash, { hash: r.hash });
      if (!f.label && r.label) f.label = r.label;
      at(f, where, id);
    }
  };
  const unique = (ids: readonly string[]) => [...new Set(ids)];
  for (const id of unique(scope.objects)) {
    const h = idx.elements.get(id) ?? idx.relationships.get(id);
    if (h) fromRefs(attachmentsOf(h), `attached to ${objectWords(idx, id)}`, id);
  }
  if (scope.diagram) {
    const v = findView(ws, scope.diagram);
    const flow = ws.views.dynamicViews.some((x) => x.key === scope.diagram);
    if (v) fromRefs(attachmentsOf(v), `attached to the ${flow ? "flow" : "diagram"} ${q(v.title || v.description || v.key)} (key ${v.key})`);
  }
  for (const id of unique(scope.notes)) {
    const h = idx.elements.get(id) ?? idx.relationships.get(id);
    fromText(h?.properties?.[NOTES_KEY], `referred to in the note of ${objectWords(idx, id)}`, id);
  }
  const stickies = allStickies(ws);
  for (const id of unique(scope.stickies)) {
    const s = stickies.find((x) => x.id === id);
    if (s) fromText(s.text, `referred to in the sticky note ${id}`, s.on);
  }
  for (const d of scope.decisions) {
    fromRefs(d.attachments ?? [], `attached to decision ${d.id}`);
    for (const t of decisionTexts(d)) fromText(t, `referred to in the text of decision ${d.id}`);
  }
  for (const t of scope.threads) {
    fromRefs(t.attachments ?? [], `attached to the comment thread ${t.id}`);
    fromText(t.text, `referred to in the comment thread ${t.id}`);
    for (const r of t.replies) {
      fromRefs(r.attachments ?? [], `attached to a reply in the comment thread ${t.id}`);
      fromText(r.text, `referred to in a reply in the comment thread ${t.id}`);
    }
  }
  return found;
}

/** A file on the person's computer as the pack names it: the last part of its path, never its folders. */
export function localFileName(p: string): string {
  const parts = p.split(/[/\\]/).filter((x) => x && x !== "~");
  return parts[parts.length - 1] ?? "(file)";
}

const KIND_WORDS: Record<AttachmentType, string> = {
  png: "a PNG image",
  jpeg: "a JPEG image",
  gif: "a GIF image",
  webp: "a WebP image",
  pdf: "a PDF file",
  docx: ATTACHMENT_TYPE_INFO.docx.label,
  xlsx: ATTACHMENT_TYPE_INFO.xlsx.label,
  pptx: ATTACHMENT_TYPE_INFO.pptx.label,
  text: "a text file",
};

/** A text with Windows line breaks made plain, a leading byte order mark and the last line break gone. */
export const plainText = (s: string): string =>
  s
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n$/, "");

/** The lines of `text` that fit in `max` bytes, cut at a line end (a first line longer than that is cut inside). */
function cutLines(text: string, max: number): { lines: string[]; total: number } {
  const all = text.split("\n");
  const lines: string[] = [];
  let used = 0;
  for (const l of all) {
    const b = Buffer.byteLength(l, "utf-8") + 1;
    if (used + b > max && lines.length) break;
    if (used + b > max) {
      lines.push(
        Buffer.from(l, "utf-8")
          .subarray(0, Math.max(0, max - 1))
          .toString("utf-8")
          .replace(/\uFFFD$/, ""),
      );
      break;
    }
    lines.push(l);
    used += b;
  }
  return { lines, total: all.length };
}

/**
 * The items of the attached-files block for `scope`, and what is left out of it. `store`: the project's attachment store
 * (null: none can be read, so every stored file is listed as not in the store). Read through the store; never a file on
 * the person's computer.
 */
export function attachedFiles(ws: Workspace, scope: AttachmentScope, store: AttachmentReader | null, pick?: PickRequest): AttachedFiles {
  const all = gather(ws, scope);
  // Only the listed files can be picked: a file past the list would be read and then not sent.
  const files = all.slice(0, MAX_LISTED);
  const pickable = files.flatMap((f) =>
    f.local !== undefined && PICK_TEXT.includes(extOf(f.local)) ? [{ path: f.local, name: f.ref && "local" in f.ref ? squash(f.ref.name) || localFileName(f.local) : localFileName(f.local) }] : [],
  );
  // The pick is checked before anything is read: one of the scope's listed files on the person's computer, and reading allowed here.
  let picked: { text: string; bytes: number } | null = null;
  if (pick) {
    if (!files.some((f) => f.local === pick.path)) throw new ModelError(PICK_NOT_ATTACHED);
    if (!pick.read) throw new ModelError(PICK_NOT_HERE);
    picked = pick.read(pick.path);
  }
  if (!all.length) return { items: [], leftOut: [], pickable };
  const block = "attached-files" as const;
  const leftOut: LeftOut[] = [];
  if (all.length > files.length) leftOut.push({ what: `${plural(all.length - files.length, "more attached file")}`, reason: `budget: only the first ${MAX_LISTED} attached files are listed`, block });

  const lines: string[] = [];
  const listed: ListedAttachment[] = [];
  const contents: PackItem[] = [];
  // The picked file's text goes right after the list, before the stored text files: the person asked for it by name, so it
  // is the last thing the block's budget drops (items are placed whole, in order).
  let pickedItem: PackItem | null = null;
  let notSent = 0;
  let onComputer = 0;
  let textFiles = 0;
  let pickedInfo: AttachedFiles["picked"];
  files.forEach((f, i) => {
    const n = i + 1;
    const placesText = `${f.places.slice(0, MAX_PLACES).join("; ")}${f.places.length > MAX_PLACES ? `; and ${plural(f.places.length - MAX_PLACES, "more place")}` : ""}`;
    const by = f.ref ? ` Attached by ${squash(f.ref.by) || "Anonymous"} on ${squash(f.ref.at)}.` : "";
    if (f.local !== undefined) {
      const name = localFileName(f.local);
      listed.push({ key: `local:${n}`, name });
      if (!picked || f.local !== pick?.path) {
        lines.push(`${n}. ${q(name)} (a file on the person's computer, not read).${by} Where: ${placesText}.`);
        onComputer++;
        return;
      }
      // The file the person picked for this question (Wave 16b): its text masked, numbered and cut as a stored text file's.
      const key = `${LOCAL_FILE_KEY}${name}`;
      const contentsOf = `the contents of the file ${q(name)} on the person's computer`;
      const r = redactAttachmentText(key, plainText(picked.text));
      pickedInfo = { path: f.local, name, bytes: picked.bytes, redactions: r.failed ? 0 : r.count, key: r.failed ? null : key };
      const what = `a file on the person's computer, ${fmt(picked.bytes)} bytes, read for this question because the person picked it`;
      if (r.failed) {
        leftOut.push({ what: contentsOf, reason: "left out on purpose: it could not be checked for secrets", block });
        lines.push(`${n}. ${q(name)} (${what}).${by} Where: ${placesText}. Contents: not sent (it could not be checked for secrets).`);
        return;
      }
      const { lines: kept, total } = cutLines(r.text, MAX_TEXT_BYTES);
      const cut = kept.length < total;
      const hidden = r.count ? `; ${plural(r.count, "value")} hidden` : "";
      const title = `### File ${q(name)} on the person's computer (read for this question; ${cut ? `first ${kept.length} of ${total} lines` : plural(total, "line")}${hidden})`;
      const body = kept.map((l, j) => `${j + 1}: ${l}`).join("\n");
      pickedItem = { key, what: contentsOf, text: `${title}\n\`\`\`\n${body}\n\`\`\`\n`, kind: "attachment", id: `local:${n}`, title: name, ids: f.ids, premasked: r.count };
      if (cut) leftOut.push({ what: `the file ${q(name)} on the person's computer, lines ${kept.length + 1}-${total}`, reason: `budget: cut after line ${kept.length}`, block, cut: true });
      lines.push(`${n}. ${q(name)} (${what}).${by} Where: ${placesText}. Contents: sent, after the list.`);
      return;
    }
    const hash = f.hash!;
    const stored = f.ref && "hash" in f.ref ? f.ref : null;
    const name = stored ? squash(stored.name) : f.label || "(no name)";
    listed.push({ key: hash, name, hash });
    const info = store?.info(hash) ?? null;
    const type: AttachmentType | null = info?.type ?? stored?.type ?? null;
    const size = info?.size ?? stored?.size ?? null;
    const what = `${type ? KIND_WORDS[type] : "a file"}${size !== null ? `, ${fmt(size)} bytes` : ""}, sha256 ${hash}`;
    const contentsOf = `the contents of the attached file ${q(name)}`;
    const notStored = (): string => {
      leftOut.push({ what: contentsOf, reason: "not opened: the file is not in this project's attachment store (not pulled yet, or removed)", block });
      return "not sent (the file is not in this project's attachment store)";
    };
    const statusOf = (): string => {
      if (!info) return notStored();
      if (info.type !== "text" || (stored && stored.type !== "text")) {
        notSent++;
        return "not sent (dP does not send images, PDFs or Office files)";
      }
      const denied = deniedName(name);
      if (denied) {
        leftOut.push({ what: contentsOf, reason: `left out on purpose: ${denied}`, block });
        return `not sent (${denied})`;
      }
      if (textFiles >= MAX_TEXT_FILES) {
        leftOut.push({ what: contentsOf, reason: `budget: only the first ${MAX_TEXT_FILES} text files are read`, block });
        return "not sent (too many text files for one question)";
      }
      textFiles++;
      let read: ReturnType<AttachmentReader["read"]>;
      try {
        read = store!.read(hash);
      } catch {
        leftOut.push({ what: contentsOf, reason: "not opened: the stored file does not match its sha256 (it was changed outside dP)", block });
        return "not sent (the stored file does not match its sha256: it was changed outside dP)";
      }
      if (!read) return notStored();
      const key = `${ATTACHMENT_KEY}${hash}`;
      const r = redactAttachmentText(key, plainText(read.bytes.toString("utf-8")));
      if (r.failed) {
        leftOut.push({ what: contentsOf, reason: "left out on purpose: it could not be checked for secrets", block });
        return "not sent (it could not be checked for secrets)";
      }
      const { lines: kept, total } = cutLines(r.text, MAX_TEXT_BYTES);
      const cut = kept.length < total;
      const hidden = r.count ? `; ${plural(r.count, "value")} hidden` : "";
      const title = `### Attached file ${q(name)} (sha256 ${hash}; ${cut ? `first ${kept.length} of ${total} lines` : plural(total, "line")}${hidden})`;
      const body = kept.map((l, j) => `${j + 1}: ${l}`).join("\n");
      contents.push({ key, what: contentsOf, text: `${title}\n\`\`\`\n${body}\n\`\`\`\n`, kind: "attachment", id: hash, title: name, ids: f.ids, premasked: r.count });
      if (cut) leftOut.push({ what: `the attached file ${q(name)}, lines ${kept.length + 1}-${total}`, reason: `budget: cut after line ${kept.length}`, block, cut: true });
      return "sent, after the list";
    };
    lines.push(`${n}. ${q(name)} (${what}).${by} Where: ${placesText}. Contents: ${statusOf()}.`);
  });
  if (notSent)
    leftOut.push({
      what: `${plural(notSent, "attachment")}, contents not sent`,
      reason: "left out on purpose: images, PDFs and Office files are listed only (dP cannot check them for secrets)",
      block,
    });
  if (onComputer)
    leftOut.push({
      what: `${plural(onComputer, "attachment")} on the person's computer, not read`,
      reason: "left out on purpose: dP reads a file on the person's computer only when the person picks it for one question (it is listed by its file name only)",
      block,
    });
  const list: PackItem = { key: "attached-files", what: "the list of attached files", text: lines.join("\n") + "\n", kind: "attachments", listed };
  return { items: [list, ...(pickedItem ? [pickedItem] : []), ...contents], leftOut, pickable, ...(pickedInfo ? { picked: pickedInfo } : {}) };
}
