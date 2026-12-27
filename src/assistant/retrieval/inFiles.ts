/**
 * What `find` finds in files (Wave 14b): pieces of the code and the docs, and the attached files, by the words of the search. No LLM.
 *
 * A search that a page asked for writes nothing and stops at `FIND_BUDGET_MS`: what it made stays in memory, so the next one goes on from
 * there. `dp find` goes to the end and stores the index, or each call would make it again.
 *
 * Attached files are searched beside the code, never as a part of it: the text files by their masked contents, the others (and one whose
 * name says that it holds secrets) by their name. A file on someone's computer is not opened. The caller gives only those that something
 * the person sees refers to.
 */

import { versionRefs, type RefSources } from "../../core/attachmentRefs.js";
import type { ModelSource } from "../../core/project.js";
import type { AttachmentStore } from "../../core/attachments.js";
import { pathsOf } from "../../core/codeSearch.js";
import { cleanRel, readFiles, type CodeGate, type CodeSource } from "../../core/codeFiles.js";
import { ATTACHMENT_TYPE_INFO, type AttachmentType, type FindFile, type FindFiles } from "../../shared/types.js";
import { withRealpathMemo } from "../../core/util.js";
import { plainText } from "../packAttachments.js";
import { deniedName, redactText } from "../redact.js";
import { isMarkdown } from "./files.js";
import { queryWords, type QueryWord } from "./query.js";
import { bringUpToDate, FIND_BUDGET_MS, INDEX_BYTES_MAX, INDEX_FILES_MAX, pieceIn, rank, tidy, using, type Piece, type Ranked, type SearchDoc, type UpToDate, type WorkOptions } from "./search.js";
import { storeOf, type Entry, type IndexPlace, type WordStore } from "./store.js";

/** How many pieces of files, and how many attached files, one search shows. */
const PIECES_SHOWN = 10;
const PER_FILE = 2;
const ATTACHED_SHOWN = 5;
/** Attached files looked at, and the text of them read, at most. */
const ATTACHED_MAX = 500;
const ATTACHED_BYTES = 4 * 1024 * 1024;
const ATTACHED_FILE_BYTES = 256 * 1024;
/** A shown line is at most this long. */
const LINE_SHOWN = 200;

/** A stored file that something the person sees refers to. */
export interface AttachedFile {
  hash: string;
  name: string;
  type: AttachmentType;
  size: number;
  /** Its bytes, or null when they cannot be read. */
  read: () => Buffer | null;
}

export interface FileSearch {
  place: IndexPlace;
  /** The code of the version as the person sees it. */
  source: CodeSource;
  /** Made anew for each use: the rules can change while a search works. Its `problem` says why no file may be opened. */
  gate: () => CodeGate | { problem: string };
  /** Or why it cannot be said which files those are. */
  attached: readonly AttachedFile[] | { problem: string };
  /** Store the index: only for the code folder itself, by someone who sees the whole project. */
  save?: boolean;
  /** Null: go to the end (default `FIND_BUDGET_MS`). */
  budgetMs?: number | null;
  now?: () => number;
  signal?: AbortSignal | undefined;
}

export const NO_FILES: FindFiles = { files: [], cut: null };

/**
 * The stored files that `version`, a comment or a reference note refers to, each once, under the first name a reference gives it. One that
 * is not in the store is left out. `shows`: whether the person sees something that refers to it.
 */
export function attachedFilesOf(version: ModelSource, sources: RefSources, store: Pick<AttachmentStore, "info" | "read">, shows: (hash: string) => boolean = () => true): AttachedFile[] {
  const names = new Map<string, string | undefined>();
  for (const r of versionRefs(version, sources)) if (!names.get(r.hash) && shows(r.hash)) names.set(r.hash, r.name);
  return [...names].flatMap(([hash, name]) => {
    const info = store.info(hash);
    if (!info) return [];
    const read = (): Buffer | null => {
      try {
        return store.read(hash)?.bytes ?? null;
      } catch {
        return null; // changed outside dp: the Files list says so
      }
    };
    return [{ hash, name: name ?? `${hash.slice(0, 8)}.${info.ext}`, type: info.type, size: info.size, read }];
  });
}

const count = (n: number): string => n.toLocaleString("en-US");

/** What a cut search says; null when it went through everything. */
function cutText(r: UpToDate, budgetMs: number | null): string | null {
  if (!r.cuts.size) return null;
  const head = `Searched ${count(r.searched)} of ${r.counted ? "" : "at least "}${count(r.total)} files`;
  if (r.cuts.has("time")) return `${head} in ${(budgetMs ?? 0) / 1000} seconds. Search again to go on from there.`;
  return `${head}: ${r.cuts.has("files") ? `a search reads at most ${count(INDEX_FILES_MAX)} files` : `a search reads at most ${INDEX_BYTES_MAX / (1024 * 1024)} MB of text`}, code first.`;
}

export async function findInFiles(query: string, s: FileSearch): Promise<FindFiles> {
  const words = queryWords(query);
  if (!words.length) return NO_FILES;
  const store = storeOf(s.place);
  const budgetMs = s.budgetMs === undefined ? FIND_BUDGET_MS : s.budgetMs;
  const o: WorkOptions = { budgetMs, ...(s.now ? { now: s.now } : {}), signal: s.signal };
  const found = await using(store, async (): Promise<FindFiles> => {
    const inCode = await codePieces(store, words, s, o);
    if ("problem" in s.attached) return { ...inCode, problem: [inCode.problem, s.attached.problem].filter((t) => t).join(" ") };
    return { ...inCode, files: [...inCode.files, ...(await attachedPieces(store, words, s.attached))] };
  });
  return found ?? NO_FILES;
}

async function codePieces(store: WordStore, words: readonly QueryWord[], s: FileSearch, o: WorkOptions): Promise<FindFiles> {
  if (!s.source.hasRoot) return NO_FILES;
  const gate = s.gate();
  if ("problem" in gate) return { ...NO_FILES, problem: `The code was not searched: ${gate.problem}` };
  if (s.save) store.prepareToSave();
  const listed = withRealpathMemo(() => pathsOf(s.source, null));
  const now = await bringUpToDate(store, s.source, gate, listed.paths, o);
  if (s.save && !now.cuts.has("time")) store.save(new Set(now.docs.map((d) => d.key)), true);
  const ranked = rank(store, now.docs, words, { limit: PIECES_SHOWN, perFile: PER_FILE });
  // From here on nothing waits: what is shown is judged and read in one breath.
  const again = s.gate();
  const pieces = "problem" in again ? [] : readPieces(store, s.source, again, ranked, words);
  tidy(store, now.docs);
  return { files: pieces.map(({ doc, piece }) => fileOf(doc, piece)), cut: cutText(now, o.budgetMs) };
}

/** The pieces as the files hold them now: each file judged by the gate and read again. One that is closed or gone by now is left out. */
export function readPieces(store: WordStore, source: CodeSource, gate: CodeGate, ranked: readonly Ranked[], words: readonly QueryWord[]): { ranked: Ranked; doc: SearchDoc; piece: Piece }[] {
  return withRealpathMemo(() => {
    const paths = [...new Set(ranked.map((r) => r.doc.id))].filter((p) => cleanRel(p) === p && gate.allows(p));
    const texts = new Map<string, { masked: string; same: boolean }>();
    for (const [path, text] of readFiles(source, paths)) {
      const masked = text === null ? null : gate.mask(path, text);
      if (text !== null && masked !== null) texts.set(path, { masked, same: ranked.find((r) => r.doc.id === path)!.doc.key === store.keyOf(path, text) });
    }
    const seen = new Set<string>();
    return ranked.flatMap((r) => {
      const t = texts.get(r.doc.id);
      const piece = t ? pieceIn(r, t.masked, t.same, words) : null;
      const at = `${r.doc.id}:${piece?.first}`;
      if (!piece || !piece.words.length || seen.has(at)) return [];
      seen.add(at);
      return [{ ranked: r, doc: r.doc, piece }];
    });
  });
}

function shownLine(text: string): string {
  const t = text.trim();
  return t.length > LINE_SHOWN ? `${t.slice(0, LINE_SHOWN - 1).trimEnd()}…` : t;
}

const fileOf = (doc: SearchDoc, p: Piece): FindFile => ({
  kind: isMarkdown(doc.id) || doc.cls === "docs" ? "doc" : "code",
  path: doc.id,
  name: doc.id,
  from: p.first,
  to: p.last,
  title: p.title,
  line: p.line,
  text: shownLine(p.text),
  words: p.words,
});

// ------------------------------------------------------------------ attached files

/** One piece without words: a file that is found by its name alone. */
const NAME_ONLY: Entry = { first: Uint32Array.of(0), last: Uint32Array.of(0), length: Uint32Array.of(0), at: new Uint32Array(2), terms: new Uint32Array(), counts: new Uint16Array() };

const maskAttached = (text: string): string | null => {
  const r = redactText(text);
  return r.failed ? null : r.text;
};

async function attachedPieces(store: WordStore, words: readonly QueryWord[], files: readonly AttachedFile[]): Promise<FindFile[]> {
  const docs: SearchDoc[] = [];
  const byId = new Map<string, { file: AttachedFile; text: string | null }>();
  let bytes = 0;
  for (const file of [...files].sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0)).slice(0, ATTACHED_MAX)) {
    const id = `attached:${file.hash}`;
    const readable = file.type === "text" && !deniedName(file.name) && file.size <= ATTACHED_FILE_BYTES && bytes + file.size <= ATTACHED_BYTES;
    const raw = readable ? file.read() : null;
    const text = raw === null ? null : plainText(raw.toString("utf-8"));
    let entry = NAME_ONLY;
    let key = "";
    if (text !== null) {
      bytes += file.size;
      // Its text is cut and masked by its own type, whatever it is called.
      key = store.keyOf("attached.txt", text);
      const had = store.get(key, "attached.txt", text);
      if (!had) await new Promise((r) => setImmediate(r));
      store.check();
      const made = had ?? store.add(key, "attached.txt", text, maskAttached);
      if (made.first.length) entry = made;
    }
    byId.set(id, { file, text: entry === NAME_ONLY ? null : text });
    docs.push({ id, name: file.name, cls: "docs", entry, key });
  }
  return rank(store, docs, words, { limit: ATTACHED_SHOWN, perFile: 1 }).map((r) => {
    const { file, text } = byId.get(r.doc.id)!;
    const base = { kind: "attachment" as const, hash: file.hash, name: file.name };
    const masked = text === null ? null : maskAttached(text);
    const p = masked === null ? null : pieceIn({ ...r, doc: { ...r.doc, name: "attached.txt" } }, masked, true, words);
    const said = [...new Set(r.found.filter((q) => words[q]!.kind !== "pair").map((q) => words[q]!.said))];
    return p ? { ...base, from: p.first, to: p.last, title: "", line: p.line, text: shownLine(p.text), words: said } : { ...base, title: ATTACHMENT_TYPE_INFO[file.type].label, text: "", words: said };
  });
}
