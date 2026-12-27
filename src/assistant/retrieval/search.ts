/**
 * Search over the files of a version by the words of a question (Wave 14b, COD-19): BM25, no LLM, no outbound call.
 *
 *   bringUpToDate(store, source, gate, ...)   lists nothing itself: goes through the paths it is given, asks the gate about each, reads the
 *                                             allowed ones and looks their text up in the store, making what is missing
 *   rank(store, docs, words, ...)             the pieces in order
 *   pieceIn(ranked, text, ...)                one of them as the file has it now (`readPieces` in inFiles.ts reads it again through the gate)
 *
 * **What a person may see is asked at every search**, never stored: the paths come from the version as they see it, the gate judges each,
 * and every figure of the ranking (how many pieces there are, how many have a word, how long they are on average) is counted over what
 * passed. So a file that is hidden or closed neither appears nor moves another one, and no number tells of it.
 *
 * **The index only says which lines.** What is shown or sent is read again from the file, masked, and cut again when it changed.
 *
 * **Order**: the score, then the path, then the place in the file. The same files and the same question give the same bytes.
 *
 * **Work.** Making the index of a large folder takes seconds, so it is done in slices that let the server answer others, one search at a
 * time for the whole process. With a budget (a GET) it stops in time and says how far it came, and the next search goes on from there;
 * without one it goes to the end, so that a prompt never depends on how fast the computer was.
 */

import { cleanRel, readFiles, type CodeGate, type CodeSource } from "../../core/codeFiles.js";
import { CodeWords } from "../../core/nameWords.js";
import { withRealpathMemo } from "../../core/util.js";
import { K1 } from "../../core/wordIndex.js";
import { chunksOf } from "./chunks.js";
import { inReadingOrder, type FileClass } from "./files.js";
import type { QueryWord } from "./query.js";
import { SearchStopped, trimMemory, type Entry, type WordStore } from "./store.js";

/** At most this much of a folder is searched, in reading order (files.ts). */
export const INDEX_FILES_MAX = 10_000;
export const INDEX_BYTES_MAX = 64 * 1024 * 1024;
/** How long a search that a page asked for may work on the index, and how long it may count what is left after that. */
export const FIND_BUDGET_MS = 2_000;
const COUNT_MS = 200;
/** Files judged and read in one go, and how long the server may be held by one slice of work. */
const BATCH_FILES = 256;
const BATCH_BYTES = 4 * 1024 * 1024;
const SLICE_MS = 15;

/** Something that is searched: a file of the code folder, or an attached file. */
export interface SearchDoc {
  /** What ties are broken by, and what the pieces are named by: a path, or `attached:<hash>`. */
  id: string;
  /** What it is called, whose words count for each of its pieces: the path, or the file's name. */
  name: string;
  cls: FileClass;
  entry: Entry;
  /** The key of its text in the store. */
  key: string;
}

export type IndexCut = "files" | "bytes" | "time";

export interface UpToDate {
  docs: SearchDoc[];
  /** How many files were searched, and how many could be; `counted` false: at least that many. */
  searched: number;
  total: number;
  counted: boolean;
  cuts: ReadonlySet<IndexCut>;
}

export interface WorkOptions {
  /** Milliseconds, or null: as long as it takes. */
  budgetMs: number | null;
  now?: () => number;
  /** The one who asked is gone. */
  signal?: AbortSignal | undefined;
}

// ------------------------------------------------------------------ one at a time

let working = false;
const waiting: (() => void)[] = [];

/** The turn to make index entries, or null when it did not come within `ms`. */
function turn(ms: number | null): Promise<(() => void) | null> {
  const done = (): void => {
    const next = waiting.shift();
    if (next) next();
    else working = false;
  };
  if (!working) {
    working = true;
    return Promise.resolve(done);
  }
  return new Promise((resolve) => {
    const mine = (): void => {
      clearTimeout(timer);
      resolve(done);
    };
    const late = (): void => {
      waiting.splice(waiting.indexOf(mine), 1);
      resolve(null);
    };
    waiting.push(mine);
    const timer = ms === null ? undefined : setTimeout(late, Math.max(0, ms));
  });
}

const breathe = (): Promise<void> => new Promise((r) => setImmediate(r));

/**
 * The entries of the files at `paths` that the gate allows, made where they are missing. `paths` are of the version as the person sees it.
 * The caller holds the store (`using`).
 */
export async function bringUpToDate(store: WordStore, source: CodeSource, gate: CodeGate, paths: readonly string[], o: WorkOptions): Promise<UpToDate> {
  const now = o.now ?? (() => performance.now());
  const start = now();
  const left = (): number => (o.budgetMs === null ? Infinity : o.budgetMs - (now() - start));
  const files = inReadingOrder(paths);
  const allowed = (rel: string): boolean => cleanRel(rel) === rel && gate.allows(rel);
  const docs: SearchDoc[] = [];
  const cuts = new Set<IndexCut>();
  let at = 0;
  let total = 0;
  let searched = 0;
  let bytes = 0;
  /** Gated, not read yet: a batch ends early when its texts are many bytes. */
  let queue: { path: string; cls: FileClass }[] = [];
  let done: (() => void) | null = null;
  let sliceEnd = now() + SLICE_MS;
  store.load();
  try {
    while ((queue.length || at < files.length) && !cuts.size) {
      const texts = withRealpathMemo(() => {
        // The gate again for what waits: it is asked in the same breath as the file is read.
        queue = queue.filter((f) => allowed(f.path));
        while (at < files.length && queue.length < BATCH_FILES && total < INDEX_FILES_MAX) {
          const f = files[at++]!;
          if (!allowed(f.path)) continue;
          total++;
          queue.push(f);
        }
        const got: { path: string; cls: FileClass; text: string | null }[] = [];
        const room = INDEX_BYTES_MAX - bytes;
        for (const [path, text] of readFiles(
          source,
          queue.map((f) => f.path),
          Math.min(BATCH_BYTES, room),
        )) {
          got.push({ path, cls: queue[got.length]!.cls, text });
          if (text !== null) bytes += Buffer.byteLength(text, "utf-8");
        }
        if (!got.length && queue.length) cuts.add("bytes");
        return got;
      });
      queue = queue.slice(texts.length);
      if (!texts.length && total >= INDEX_FILES_MAX && at < files.length) cuts.add("files");
      for (const f of texts) {
        store.check();
        if (o.signal?.aborted) throw new SearchStopped("The one who asked is gone.");
        if (f.text === null) {
          searched++;
          continue;
        }
        const key = store.keyOf(f.path, f.text);
        let entry = store.get(key, f.path, f.text);
        if (!entry && !cuts.has("time")) {
          done ??= await turn(o.budgetMs === null ? null : left());
          store.check();
          // Someone else may have made it while this search waited.
          entry = store.get(key, f.path, f.text) ?? (done && left() > 0 ? store.add(key, f.path, f.text, (t) => gate.mask(f.path, t)) : null);
        }
        if (entry) {
          searched++;
          docs.push({ id: f.path, name: f.path, cls: f.cls, entry, key });
        }
        if (!entry || left() <= 0) cuts.add("time");
        if (now() > sliceEnd) {
          await breathe();
          sliceEnd = now() + SLICE_MS;
        }
      }
    }
  } finally {
    done?.();
    store.rest();
  }
  // The time was up with the last file: nothing is left out.
  if (!queue.length && at >= files.length && searched === total) cuts.delete("time");
  // What a cut left out is counted, as far as that is quick: "of at least" says that it was not.
  let counted = true;
  if (cuts.size) {
    const end = now() + COUNT_MS;
    withRealpathMemo(() => {
      while (at < files.length && (counted = now() < end)) if (allowed(files[at++]!.path)) total++;
    });
  }
  return { docs, searched, total, counted, cuts };
}

/** Holds the store while `work` uses entries of it. Null: the search was stopped. */
export async function using<T>(store: WordStore, work: () => Promise<T>): Promise<T | null> {
  store.users++;
  try {
    return await work();
  } catch (e) {
    if (e instanceof SearchStopped) return null;
    throw e;
  } finally {
    store.users--;
  }
}

/** After a search: memory is kept within its limit. */
export const tidy = (store: WordStore, docs: readonly SearchDoc[]): void => trimMemory(store, new Set(docs.map((d) => d.key)));

// ------------------------------------------------------------------ ranking

/** A word in the path or the name of a file counts for each of its pieces as if it stood there this many times. */
const NAME_COUNT = 2;
/** BM25's b, how much a long piece is held back: less than for whole texts (wordIndex.ts), since a piece is never long (chunks.ts). */
export const PIECE_B = 0.4;
/** Tests and samples say the words of the code they are about, so they count less, unless the question asks for tests. */
const LATE_WEIGHT = 0.5;
const ASKS_FOR_LATE: ReadonlySet<string> = new Set(["test", "spec", "fixture", "example", "sample", "demo", "mock"]);
/** Two words side by side that code has as one name say more than each alone, but less than a name a person typed. */
const PAIR_WEIGHT = 0.5;

export interface Ranked {
  doc: SearchDoc;
  /** Which piece of it. */
  chunk: number;
  score: number;
  /** The words of the question it has (or its path has), as positions in the query. */
  found: number[];
}

export interface RankOptions {
  /** Only these classes compete. */
  classes?: ReadonlySet<FileClass>;
  /** At most this many pieces of one file. */
  perFile?: number;
  /** Which pieces count at all, by the words they have. */
  enough?: (found: readonly number[]) => boolean;
  limit: number;
}

const names = new CodeWords();

/** The pieces that have a word of the question, best first. */
export function rank(store: WordStore, all: readonly SearchDoc[], query: readonly QueryWord[], o: RankOptions): Ranked[] {
  const docs = o.classes ? all.filter((d) => o.classes!.has(d.cls)) : all;
  if (!query.length || !docs.length) return [];
  const lateWeight = query.some((q) => q.forms.some((f) => ASKS_FOR_LATE.has(f))) ? 1 : LATE_WEIGHT;
  /** For each word of the table the word of the question it is, from 1. */
  const wanted = new Uint8Array(store.words.length);
  /** The same by its text, for the words of a path. */
  const byText = new Map<string, number>();
  for (const [q, w] of query.entries())
    for (const form of w.forms) {
      if (!byText.has(form)) byText.set(form, q + 1);
      const id = store.idOf(form);
      if (id !== undefined && !wanted[id]) wanted[id] = q + 1;
    }
  interface Hit {
    doc: SearchDoc;
    chunk: number;
    counts: number[];
  }
  const hits: Hit[] = [];
  const having = query.map(() => 0);
  let pieces = 0;
  let length = 0;
  for (const doc of docs) {
    const e = doc.entry;
    const inName = query.map(() => 0);
    names.each(doc.name, (w) => {
      const q = byText.get(w);
      if (q) inName[q - 1] = NAME_COUNT;
    });
    const named = inName.some(Boolean);
    pieces += e.first.length;
    for (let c = 0; c < e.first.length; c++) {
      length += e.length[c]!;
      let counts: number[] | null = named ? [...inName] : null;
      for (let i = e.at[c]!, end = e.at[c + 1]!; i < end; i++) {
        const q = wanted[e.terms[i]!]!;
        if (q) (counts ??= query.map(() => 0))[q - 1]! += e.counts[i]!;
      }
      if (!counts) continue;
      for (const [q, n] of counts.entries()) if (n) having[q]!++;
      hits.push({ doc, chunk: c, counts });
    }
  }
  const average = length / Math.max(1, pieces);
  const weight = query.map((w, q) => Math.log(1 + (pieces - having[q]! + 0.5) / (having[q]! + 0.5)) * (w.kind === "pair" ? PAIR_WEIGHT : 1));
  const ranked = hits.flatMap(({ doc, chunk, counts }): Ranked[] => {
    const found = counts.flatMap((n, q) => (n ? [q] : []));
    if (o.enough && !o.enough(found)) return [];
    const norm = average ? 1 - PIECE_B + (PIECE_B * doc.entry.length[chunk]!) / average : 1;
    let score = 0;
    for (const q of found) score += (weight[q]! * counts[q]! * (K1 + 1)) / (counts[q]! + K1 * norm);
    return [{ doc, chunk, found, score: Math.round(score * (doc.cls === "late" ? lateWeight : 1) * 1e6) / 1e6 }];
  });
  ranked.sort((a, b) => b.score - a.score || (a.doc.id < b.doc.id ? -1 : a.doc.id > b.doc.id ? 1 : a.chunk - b.chunk));
  if (o.perFile === undefined) return ranked.slice(0, o.limit);
  const seen = new Map<string, number>();
  const out: Ranked[] = [];
  for (const r of ranked) {
    if (out.length >= o.limit) break;
    const n = seen.get(r.doc.id) ?? 0;
    if (n >= o.perFile) continue;
    seen.set(r.doc.id, n + 1);
    out.push(r);
  }
  return out;
}

/**
 * Whether a piece says enough to be sent without anyone having asked for that file: it has a name as the question typed it, or two
 * different words of the question that say something about code.
 */
export function enoughFor(query: readonly QueryWord[]): (found: readonly number[]) => boolean {
  return (found) => found.some((q) => query[q]!.kind === "whole") || found.filter((q) => query[q]!.kind === "word").length >= 2;
}

// ------------------------------------------------------------------ the pieces themselves

/** A piece as it is in the file now. */
export interface Piece {
  first: number;
  last: number;
  title: string;
  /** The line that has most words of the question, from 1, and its text, masked. */
  line: number;
  text: string;
  /** The words of the question that are in it or in the name of the file, as the question says them. */
  words: string[];
}

/**
 * The piece `r` of a text as it is now, masked. `same`: the text is the one the index knows. When it changed, the text is cut again, and the
 * piece with the most words of the question is the one.
 */
export function pieceIn(r: Ranked, masked: string, same: boolean, query: readonly QueryWord[]): Piece | null {
  const lines = masked.split("\n");
  const chunks = chunksOf(r.doc.name, masked);
  const byForm = new Map<string, number>();
  for (const [q, w] of query.entries()) for (const f of w.forms) if (!byForm.has(f)) byForm.set(f, q);
  const has = (text: string): Set<number> => {
    const out = new Set<number>();
    names.each(text, (w) => {
      const q = byForm.get(w);
      if (q !== undefined) out.add(q);
    });
    return out;
  };
  const chunk = same
    ? chunks.find((c) => c.first === r.doc.entry.first[r.chunk])
    : chunks
        .map((c) => ({ c, n: has(lines.slice(c.first - 1, c.last).join("\n")).size }))
        .reduce<{ c: (typeof chunks)[number]; n: number } | null>((best, x) => (x.n > (best?.n ?? 0) ? x : best), null)?.c;
  if (!chunk) return null;
  const all = has(r.doc.name);
  let best = { line: chunk.first, n: -1 };
  for (let l = chunk.first; l <= chunk.last; l++) {
    const text = lines[l - 1] ?? "";
    const words = has(text);
    for (const q of words) all.add(q);
    if (words.size > best.n && text.trim()) best = { line: l, n: words.size };
  }
  const words = [...all].filter((q) => query[q]!.kind !== "pair").sort((a, b) => a - b);
  return { first: chunk.first, last: chunk.last, title: chunk.title, line: best.line, text: lines[best.line - 1] ?? "", words: [...new Set(words.map((q) => query[q]!.said))] };
}
