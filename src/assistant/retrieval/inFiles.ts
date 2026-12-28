/**
 * What `find` finds in files (Wave 14b): pieces of the code and the docs, and the attached files, by the words of the search. No LLM.
 *
 * A search that a page asked for writes nothing and spends at most `FIND_BUDGET_MS` on making entries: what it made stays in memory, so the
 * next one goes on from there. `dp find` goes to the end and stores the index, or each call would make it again.
 *
 * Attached files are searched beside the code, never as a part of it: the text files by their masked contents, the others (and one whose
 * name says that it holds secrets) by their name. A file on someone's computer is not opened. The caller gives only those that something
 * the person sees refers to.
 */

import { versionRefs, type RefSources } from "../../core/attachmentRefs.js";
import type { ModelSource } from "../../core/project.js";
import type { AttachmentStore } from "../../core/attachments.js";
import { pathsOf } from "../../core/codeSearch.js";
import { IDENTIFIER_MAX } from "../../core/nameWords.js";
import { cleanRel, FILES_MAX, readFiles, type CodeGate, type CodeSource } from "../../core/codeFiles.js";
import { ATTACHMENT_TYPE_INFO, type AttachmentType, type FindFile, type FindFiles } from "../../shared/types.js";
import { withRealpathMemo } from "../../core/util.js";
import { plainText } from "../packAttachments.js";
import { deniedName, redactText } from "../redact.js";
import { isMarkdown } from "./files.js";
import { hasTooLongWord, queryWords, type QueryWord } from "./query.js";
import {
  bringUpToDate,
  BUSY,
  FIND_BUDGET_MS,
  INDEX_BYTES_MAX,
  INDEX_FILES_MAX,
  PIECES_MAX,
  pieceIn,
  rank,
  saidOf,
  using,
  type Piece,
  type IndexCut,
  type Ranked,
  type SearchDoc,
  type UpToDate,
  type Work,
  type WorkOptions,
} from "./search.js";
import { SEARCH_MAX_BYTES, storeOf, type Entry, type IndexPlace, type WordStore } from "./store.js";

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

const MB = 1024 * 1024;

/** What a cut search says; null when it went through everything. */
export function cutText(r: Pick<UpToDate, "searched" | "total" | "counted" | "cuts">, budgetMs: number | null): string | null {
  const { cuts } = r;
  if (!cuts.size) return null;
  const head = `Searched ${count(r.searched)} of ${r.counted ? "" : "at least "}${count(r.total)} files`;
  if (cuts.has("time")) return `${head} in ${(budgetMs ?? 0) / 1000} seconds. Search again to go on from there.`;
  if (cuts.has("room")) return `${head}: other searches are using the memory for it. Search again in a moment.`;
  if (cuts.has("files")) return `${head}: a search reads at most ${count(INDEX_FILES_MAX)} files, code first.`;
  if (cuts.has("bytes")) return `${head}: a search reads at most ${INDEX_BYTES_MAX / MB} MB of text, code first.`;
  if (cuts.has("words")) return `${head}: a search keeps the words of at most ${SEARCH_MAX_BYTES / MB} MB in memory, code first.`;
  if (cuts.has("pieces")) return `${head}: a search compares at most ${count(PIECES_MAX)} pieces of files, code first.`;
  return `${head}: the code folder holds more than ${count(FILES_MAX)} files, and only the first are listed.`;
}

/** What is said of the attached files that are too many, or too long together, for a search. */
function leftText({ left, byName }: Pick<Attached, "left" | "byName">): string[] {
  const which = (n: number): string => (n === 1 ? "1 attached file was" : `${count(n)} attached files were`);
  return [
    ...(left ? [`${which(left)} left out: a search looks at ${count(ATTACHED_MAX)} attached files at most.`] : []),
    ...(byName ? [`${which(byName)} searched by name only: a search reads ${ATTACHED_BYTES / MB} MB of their text at most.`] : []),
  ];
}

export async function findInFiles(query: string, s: FileSearch): Promise<FindFiles> {
  const words = queryWords(query);
  if (!words.length) {
    const said = /[\p{L}\p{N}]/u.test(query);
    const why = hasTooLongWord(query) ? `a word of this search is longer than ${IDENTIFIER_MAX} characters.` : "no word of this search tells one file from another.";
    return { files: [], cut: null, ...(said ? { problem: `The files were not searched: ${why}` } : {}) };
  }
  const store = storeOf(s.place);
  const budgetMs = s.budgetMs === undefined ? FIND_BUDGET_MS : s.budgetMs;
  const o: WorkOptions = { budgetMs, ...(s.now ? { now: s.now } : {}), signal: s.signal };
  const found = await using(store, o, async (work): Promise<FindFiles> => {
    // The attached files are few and small, so they come first: behind a large code folder they would wait for several searches.
    const attached = "problem" in s.attached ? NONE_ATTACHED : await attachedPieces(work, words, s.attached);
    const { now, ...code } = await codePieces(work, words, s, o);
    const all = { searched: now.searched + attached.searched, total: now.total + attached.total, counted: now.counted, cuts: new Set([...attached.cuts, ...now.cuts]) };
    const cut = [cutText(all, budgetMs), ...leftText(attached)].filter((t) => t).join(" ") || null;
    const problem = [code.problem, "problem" in s.attached ? s.attached.problem : ""].filter((t) => t).join(" ");
    return { files: [...code.files, ...attached.files], cut, ...(problem ? { problem } : {}) };
  });
  if (found === BUSY) return { files: [], cut: "The files were not searched: other searches are still at work. Search again in a moment." };
  return found ?? NO_FILES;
}

const NOTHING: UpToDate = { docs: [], searched: 0, total: 0, counted: true, cuts: new Set() };

async function codePieces(work: Work, words: readonly QueryWord[], s: FileSearch, o: WorkOptions): Promise<{ files: FindFile[]; now: UpToDate; problem?: string }> {
  const { store } = work;
  if (!s.source.hasRoot) return { files: [], now: NOTHING, ...(s.source.off === undefined ? {} : { problem: `The code was not searched: ${s.source.off}` }) };
  const gate = s.gate();
  if ("problem" in gate) return { files: [], now: NOTHING, problem: `The code was not searched: ${gate.problem}` };
  if (s.save) store.prepareToSave();
  const listed = withRealpathMemo(() => pathsOf(s.source, null));
  const now = await bringUpToDate(store, s.source, gate, listed.paths, { ...o, more: listed.cut }, work);
  if (s.save && !now.cuts.has("time") && !now.cuts.has("room")) store.save(new Set(now.docs.map((d) => d.key)));
  const ranked = rank(store, now.docs, words, { limit: PIECES_SHOWN, perFile: PER_FILE });
  // From here on nothing waits: what is shown is judged and read in one breath.
  const again = s.gate();
  const pieces = "problem" in again ? [] : readPieces(store, s.source, again, ranked, words);
  return { files: pieces.map(({ doc, piece }) => fileOf(doc, piece)), now };
}

/** The pieces as the files hold them now: each file judged by the gate and read again. One that is closed or gone by now is left out. */
export function readPieces(store: WordStore, source: CodeSource, gate: CodeGate, ranked: readonly Ranked[], words: readonly QueryWord[]): { ranked: Ranked; doc: SearchDoc; piece: Piece }[] {
  return withRealpathMemo(() => {
    const paths = [...new Set(ranked.map((r) => r.doc.id))].filter((p) => cleanRel(p) === p && gate.allows(p));
    const texts = new Map<string, { masked: string; same: boolean }>();
    for (const [path, text] of readFiles(source, paths)) {
      const masked = text === null ? null : gate.mask(path, text);
      if (text !== null && masked !== null) texts.set(path, { masked, same: store.isOf(ranked.find((r) => r.doc.id === path)!.doc.key, path, text) });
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

/** What an attached text is called for the index: its own name says nothing of how to cut it. */
const TEXT_NAME = "attached.txt";
/** One piece without words: a file that is found by its name alone. */
const NAME_ONLY: Entry = { first: Uint32Array.of(0), last: Uint32Array.of(0), length: Uint32Array.of(0), at: new Uint32Array(2), terms: new Uint32Array(), counts: new Uint16Array() };

const maskAttached = (text: string): string | null => {
  const r = redactText(text);
  return r.failed ? null : r.text;
};

interface Attached extends Pick<UpToDate, "searched" | "total" | "cuts"> {
  files: FindFile[];
  /** Behind the limit for how many are looked at, and behind the one for their text. Neither are in `total`. */
  left: number;
  byName: number;
}
const NONE_ATTACHED: Attached = { files: [], searched: 0, total: 0, cuts: new Set(), left: 0, byName: 0 };

async function attachedPieces(work: Work, words: readonly QueryWord[], files: readonly AttachedFile[]): Promise<Attached> {
  const { store } = work;
  const docs: SearchDoc[] = [];
  const byId = new Map<string, { file: AttachedFile; text: string | null }>();
  const cuts = new Set<IndexCut>();
  let bytes = 0;
  let searched = 0;
  const looked = [...files].sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0)).slice(0, ATTACHED_MAX);
  const left = files.length - looked.length;
  let byName = 0;
  for (const file of looked) {
    const id = `attached:${file.hash}`;
    // Until its text is read it is found by its name.
    let entry = NAME_ONLY;
    let text: string | null = null;
    let key = "";
    let missed = false;
    if (file.type === "text" && !deniedName(file.name) && file.size <= ATTACHED_FILE_BYTES) {
      const raw = bytes + file.size <= ATTACHED_BYTES ? file.read() : undefined;
      if (raw === undefined) {
        byName++;
        missed = true;
      } else if (raw !== null) {
        bytes += file.size;
        const read = plainText(raw.toString("utf-8"));
        // Its text is cut and masked by its own type, whatever it is called.
        key = store.keyOf(TEXT_NAME, read);
        const made = await work.entry(key, TEXT_NAME, read, maskAttached);
        const cut = typeof made === "string" ? made : work.fits(made);
        if (cut) cuts.add(cut);
        else if (typeof made !== "string" && made.first.length) [entry, text] = [made, read];
        await work.breathe();
        missed = !!cut;
      }
    }
    if (!missed) searched++;
    byId.set(id, { file, text });
    docs.push({ id, name: file.name, cls: "docs", entry, key });
  }
  const found = rank(store, docs, words, { limit: ATTACHED_SHOWN, perFile: 1 }).map((r): FindFile => {
    const { file, text } = byId.get(r.doc.id)!;
    const base = { kind: "attachment" as const, hash: file.hash, name: file.name };
    const masked = text === null ? null : maskAttached(text);
    const p = masked === null ? null : pieceIn({ ...r, doc: { ...r.doc, name: TEXT_NAME } }, masked, true, words);
    const said = saidOf(r.found, words);
    return p ? { ...base, from: p.first, to: p.last, title: "", line: p.line, text: shownLine(p.text), words: said } : { ...base, title: ATTACHMENT_TYPE_INFO[file.type].label, text: "", words: said };
  });
  return { files: found, searched, total: looked.length - byName, cuts, left, byName };
}
