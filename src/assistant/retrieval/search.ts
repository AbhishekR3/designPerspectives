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
 * **Work.** Making the index of a large folder takes seconds, so it is done in slices that let the server answer others, by one search at a
 * time for the whole process, which gives its turn to the next after each batch, and only a few searches run at once. With a budget (a GET)
 * a search makes no more entries when that time is used up, looks for a moment longer at those that are there already, and says how far it
 * came; the next one goes on from there. Going through what is there takes nothing from the budget, or a slow disk would never get past it.
 * Without a budget it goes to the end, so that a prompt never depends on how fast the computer was.
 */

import { cleanRel, readFiles, type CodeGate, type CodeSource } from "../../core/codeFiles.js";
import { CodeWords } from "../../core/nameWords.js";
import { withRealpathMemo } from "../../core/util.js";
import { K1 } from "../../core/wordIndex.js";
import { chunksOf, cutLine } from "./chunks.js";
import { inReadingOrder, type FileClass } from "./files.js";
import type { QueryWord } from "./query.js";
import { makeRoom, SEARCH_MAX_BYTES, SearchStopped, trimMemory, type Entry, type WordStore } from "./store.js";

/** At most this much of a folder is searched, in reading order (files.ts), and with what its words take in memory at most `SEARCH_MAX_BYTES`. */
export const INDEX_FILES_MAX = 10_000;
export const INDEX_BYTES_MAX = 64 * 1024 * 1024;
/** Pieces one search compares: they are ranked in one go, so this is how long that may hold the server. Code of the size above has about half as many. */
export const PIECES_MAX = 150_000;
/** How long a search that a page asked for may make entries, how long any search that can make no more goes on, and then counts what is left. */
export const FIND_BUDGET_MS = 2_000;
export const GO_ON_MS = 1_000;
const COUNT_MS = 200;
/** Paths judged, and files read, in one go, and how long the server may be held by one slice of work. */
const BATCH_PATHS = 2_000;
const BATCH_FILES = 256;
const BATCH_BYTES = 4 * 1024 * 1024;
const SLICE_MS = 15;
/** Searches at work at one time in the whole process: each holds the texts of a batch. */
const SEARCHES_AT_ONCE = 4;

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

/**
 * `list`: the folder has more files than dp lists. `words`: their words take too much memory. `pieces`: they are too many pieces. `time`, `room`:
 * no more entries could be made, for time or because the searches of all projects together took the memory; another search may get further.
 */
export type IndexCut = "list" | "files" | "bytes" | "words" | "pieces" | "time" | "room";
/** The cuts that only say what was not made: what is there already is still searched. */
const UNMADE: ReadonlySet<IndexCut> = new Set(["time", "room"]);

export interface UpToDate {
  docs: SearchDoc[];
  /** How many files were searched, and how many could be; `counted` false: at least that many. */
  searched: number;
  total: number;
  counted: boolean;
  cuts: ReadonlySet<IndexCut>;
}

export interface WorkOptions {
  /** Milliseconds for making entries, or null: as long as it takes. */
  budgetMs: number | null;
  now?: () => number;
  /** The one who asked is gone. */
  signal?: AbortSignal | undefined;
}

// ------------------------------------------------------------------ taking turns

/** So many at a time; the others wait in the order they came. */
class Places {
  #free: number;
  readonly #waiting: (() => void)[] = [];
  constructor(n: number) {
    this.#free = n;
  }

  /** A place, to be given back by calling what comes, or null when there was none within `ms`. */
  take(ms: number): Promise<(() => void) | null> {
    let given = false;
    const back = (): void => {
      if (given) return;
      given = true;
      const next = this.#waiting.shift();
      if (next) next();
      else this.#free++;
    };
    if (this.#free) {
      this.#free--;
      return Promise.resolve(back);
    }
    return new Promise((resolve) => {
      const mine = (): void => {
        clearTimeout(timer);
        resolve(back);
      };
      const late = (): void => {
        this.#waiting.splice(this.#waiting.indexOf(mine), 1);
        resolve(null);
      };
      this.#waiting.push(mine);
      const timer = ms === Infinity ? undefined : setTimeout(late, Math.max(0, ms));
    });
  }
}

const searches = new Places(SEARCHES_AT_ONCE);
const makers = new Places(1);

/** One search at work on a store: its turn to make entries, its time for that, and the memory its files take. */
export class Work {
  readonly #now: () => number;
  /** Milliseconds left for making entries, and for waiting for the turn to make some. */
  #left: number;
  #patience: number;
  #turn: (() => void) | null = null;
  #sliceEnd: number;
  #bytes = 0;
  #pieces = 0;
  /** The words of the files it went through, marked by their numbers. */
  #seen = new Uint8Array(0);
  constructor(
    readonly store: WordStore,
    private readonly o: WorkOptions,
  ) {
    this.#now = o.now ?? (() => performance.now());
    this.#left = this.#patience = o.budgetMs ?? Infinity;
    this.#sliceEnd = this.#now() + SLICE_MS;
  }

  /** Throws when nobody waits for the search any more. */
  check(): void {
    this.store.check();
    if (this.o.signal?.aborted) throw new SearchStopped("The one who asked is gone.");
  }

  /** The entry of a text, made when the store has none. Or why it has none: the time for making some is used up, or memory is full. */
  async entry(key: string, file: string, text: string, mask: (text: string) => string | null): Promise<Entry | "time" | "room"> {
    this.check();
    return this.store.get(key, file, text) ?? (await this.#make(key, file, text, mask));
  }

  async #make(key: string, file: string, text: string, mask: (text: string) => string | null): Promise<Entry | "time" | "room"> {
    if (this.#left > 0 && !this.#turn) {
      const asked = this.#now();
      this.#turn = await makers.take(this.#patience);
      this.check();
      this.#patience -= this.#now() - asked;
      if (!this.#turn) this.#left = 0;
      // Someone else may have made it while this one waited.
      const made = this.store.get(key, file, text);
      if (made) return made;
    }
    if (this.#left <= 0) return "time";
    if (!makeRoom(this.store)) return "room";
    const start = this.#now();
    const entry = this.store.add(key, file, text, mask);
    this.#left -= this.#now() - start;
    return entry;
  }

  /** Lets others make entries. */
  giveTurn(): void {
    this.#turn?.();
    this.#turn = null;
  }

  /** Counts an entry in. Or what there would be too much of with it. */
  fits(entry: Entry): "words" | "pieces" | null {
    if (this.#seen.length < this.store.words.length) {
      const more = new Uint8Array(2 * this.store.words.length);
      more.set(this.#seen);
      this.#seen = more;
    }
    this.#bytes += this.store.cost(entry, this.#seen);
    this.#pieces += entry.first.length;
    return this.#bytes > SEARCH_MAX_BYTES ? "words" : this.#pieces > PIECES_MAX ? "pieces" : null;
  }

  /** Lets the server answer others when this slice was long enough. */
  async breathe(): Promise<void> {
    if (this.#now() <= this.#sliceEnd) return;
    await new Promise((r) => setImmediate(r));
    this.#sliceEnd = this.#now() + SLICE_MS;
  }

  end(): void {
    this.giveTurn();
    this.store.rest();
  }
}

/**
 * The entries of the files at `paths` that the gate allows, made where they are missing. `paths` are of the version as the person sees it;
 * `more`: there are others that were not listed. The caller holds the store (`using`), and ends the work it gives.
 */
export async function bringUpToDate(store: WordStore, source: CodeSource, gate: CodeGate, paths: readonly string[], o: WorkOptions & { more?: boolean }, work?: Work): Promise<UpToDate> {
  const mine = work ?? new Work(store, o);
  try {
    return await goThrough(mine, source, gate, inReadingOrder(paths), !!o.more, o.now ?? (() => performance.now()));
  } finally {
    if (!work) mine.end();
  }
}

async function goThrough(work: Work, source: CodeSource, gate: CodeGate, files: { path: string; cls: FileClass }[], more: boolean, now: () => number): Promise<UpToDate> {
  const { store } = work;
  const allowed = (rel: string): boolean => cleanRel(rel) === rel && gate.allows(rel);
  const docs: SearchDoc[] = [];
  const cuts = new Set<IndexCut>();
  let at = 0;
  let total = 0;
  let searched = 0;
  let bytes = 0;
  /** Gated, not read yet: a batch ends early when its texts are many bytes. */
  let queue: { path: string; cls: FileClass }[] = [];
  store.load();
  // When no more entries can be made it goes on for a moment, whatever the store holds: what it has of others is not told by how far this comes.
  let until = Infinity;
  const goesOn = (): boolean => now() < until && [...cuts].every((c) => UNMADE.has(c));
  while ((queue.length || at < files.length) && goesOn()) {
    const texts = withRealpathMemo(() => {
      // The gate again for what waits: it is asked in the same breath as the file is read.
      queue = queue.filter((f) => allowed(f.path));
      for (const end = at + BATCH_PATHS; at < Math.min(end, files.length) && queue.length < BATCH_FILES && total < INDEX_FILES_MAX; at++) {
        if (!allowed(files[at]!.path)) continue;
        total++;
        queue.push(files[at]!);
      }
      const got: { path: string; cls: FileClass; text: string | null }[] = [];
      const read = readFiles(
        source,
        queue.map((f) => f.path),
        Math.min(BATCH_BYTES, INDEX_BYTES_MAX - bytes),
      );
      for (const [path, text] of read) {
        got.push({ path, cls: queue[got.length]!.cls, text });
        if (text !== null) bytes += Buffer.byteLength(text, "utf-8");
      }
      if (!got.length && queue.length) cuts.add("bytes");
      return got;
    });
    queue = queue.slice(texts.length);
    if (!texts.length && total >= INDEX_FILES_MAX && at < files.length) cuts.add("files");
    for (const f of texts) {
      if (f.text !== null) {
        const key = store.keyOf(f.path, f.text);
        const entry = await work.entry(key, f.path, f.text, (t) => gate.mask(f.path, t));
        if (typeof entry === "string") {
          cuts.add(entry);
          if (until === Infinity) until = now() + GO_ON_MS;
          continue;
        }
        const tooMuch = work.fits(entry);
        if (tooMuch) {
          cuts.add(tooMuch);
          break;
        }
        docs.push({ id: f.path, name: f.path, cls: f.cls, entry, key });
      }
      searched++;
      await work.breathe();
    }
    work.check();
    work.giveTurn();
    await work.breathe();
  }
  // What a cut left out is counted, as far as that is quick: "of at least" says that it was not.
  let counted = true;
  if (cuts.size) {
    const end = now() + COUNT_MS;
    withRealpathMemo(() => {
      while (at < files.length && (counted = now() < end)) if (allowed(files[at++]!.path)) total++;
    });
    // Every file behind the last one is closed: nothing is left out.
    if (counted && searched === total) cuts.clear();
  }
  if (more) cuts.add("list");
  return { docs, searched, total, counted: counted && !more, cuts };
}

/** What a search is told when there was no place for it. */
export const BUSY = Symbol("busy");

/**
 * Holds the store while `work` uses entries of it, once there is a place for it, and keeps memory within its limit after it, however it ended.
 * `BUSY`: there was no place in time. Null: the search was stopped.
 */
export async function using<T>(store: WordStore, o: WorkOptions, work: (w: Work) => Promise<T>): Promise<T | typeof BUSY | null> {
  // Before the wait: a store that nobody uses can be dropped, and then what this search makes would be lost and counted nowhere.
  store.users++;
  const place = await searches.take(o.budgetMs ?? Infinity);
  const w = place && new Work(store, o);
  try {
    if (!w) return BUSY;
    w.check();
    return await work(w);
  } catch (e) {
    if (e instanceof SearchStopped) return null;
    throw e;
  } finally {
    w?.end();
    store.users--;
    trimMemory(store);
    place?.();
  }
}

// ------------------------------------------------------------------ ranking

/** A word in the path or the name of a file counts for each of its pieces as if it stood there this many times. */
const NAME_COUNT = 2;
/** BM25's b, how much a long piece is held back: less than for whole texts (wordIndex.ts), since a piece is never long (chunks.ts). */
export const PIECE_B = 0.4;
/**
 * Length counts from the average piece up to this many times it. A short piece is not better for being short, or the last lines of a long
 * function would come before its first.
 */
const LONG_MAX = 2;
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
  /** One of them stands in the piece itself, not only in the name of the file. */
  own: boolean;
}

export interface RankOptions {
  /** Only these classes compete. */
  classes?: ReadonlySet<FileClass>;
  /** At most this many pieces of one file. */
  perFile?: number;
  /** Which pieces count at all, by the words they have (`found`), and by those that are not only in the name of the file (`own`). */
  enough?: (found: readonly number[], own: readonly number[]) => boolean;
  limit: number;
}

/** The words of paths and names, which are asked for at every search. A text of a file is split by another one: what is remembered would keep it in memory. */
const names = new CodeWords(20_000);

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
    /** What of `counts` is from the name of the file. */
    inName: readonly number[];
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
      hits.push({ doc, chunk: c, counts, inName });
    }
  }
  const average = length / Math.max(1, pieces);
  const weight = query.map((w, q) => Math.log(1 + (pieces - having[q]! + 0.5) / (having[q]! + 0.5)) * (w.kind === "pair" ? PAIR_WEIGHT : 1));
  const ranked = hits.flatMap(({ doc, chunk, counts, inName }): Ranked[] => {
    const found = counts.flatMap((n, q) => (n ? [q] : []));
    const own = found.filter((q) => counts[q]! > inName[q]!);
    if (o.enough && !o.enough(found, own)) return [];
    const long = average ? Math.min(LONG_MAX, Math.max(1, doc.entry.length[chunk]! / average)) : 1;
    const norm = 1 - PIECE_B + PIECE_B * long;
    let score = 0;
    for (const q of found) score += (weight[q]! * counts[q]! * (K1 + 1)) / (counts[q]! + K1 * norm);
    return [{ doc, chunk, found, own: own.length > 0, score: Math.round(score * (doc.cls === "late" ? lateWeight : 1) * 1e6) / 1e6 }];
  });
  ranked.sort((a, b) => b.score - a.score || (a.doc.id < b.doc.id ? -1 : a.doc.id > b.doc.id ? 1 : a.chunk - b.chunk));
  return bestOf(ranked, o);
}

/** The first `limit` of what was ranked, at most `perFile` of one file. */
export function bestOf(ranked: readonly Ranked[], o: Pick<RankOptions, "limit" | "perFile">): Ranked[] {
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
 * different words of the question that say something about code. A question with only one such word ("Where do we retry?") is about that word.
 * One of them has to stand in the piece itself: by the name of a folder alone, every piece in it would do.
 */
export function enoughFor(query: readonly QueryWord[]): (found: readonly number[], own: readonly number[]) => boolean {
  const least = Math.max(1, Math.min(2, query.filter((w) => w.kind === "word").length));
  const whole = (q: number): boolean => query[q]!.kind === "whole";
  const word = (q: number): boolean => query[q]!.kind === "word";
  return (found, own) => (found.some(whole) || found.filter(word).length >= least) && own.some((q) => whole(q) || word(q));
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
  /** The words of the question that are in it, in the name of the file or in that of the function it is a later piece of, as the question says them. */
  words: string[];
}

/** The words of the question behind `found`, as it says them. Two words that were found as one name are named when nothing else was. */
export function saidOf(found: readonly number[], query: readonly QueryWord[]): string[] {
  const all = [...found].sort((a, b) => a - b).map((q) => query[q]!);
  const single = all.filter((w) => w.kind !== "pair");
  return [...new Set((single.length ? single : all).map((w) => w.said))];
}

/** A text as it is now, masked, cut into its pieces. */
export interface CutUp {
  lines: string[];
  chunks: ReturnType<typeof chunksOf>;
}
/** `name`: what the text is called, which says how it is cut (`SearchDoc.name`). */
export const cutUp = (name: string, masked: string): CutUp => ({ lines: masked.split("\n"), chunks: chunksOf(name, masked) });

/**
 * The piece `r` of a text. `same`: the text is the one the index knows. When it changed, the piece with the most words of the question is the one.
 */
export function pieceIn(r: Ranked, { lines, chunks }: CutUp, same: boolean, query: readonly QueryWord[]): Piece | null {
  const byForm = new Map<string, number>();
  for (const [q, w] of query.entries()) for (const f of w.forms) if (!byForm.has(f)) byForm.set(f, q);
  const splitter = new CodeWords();
  const has = (text: string): Set<number> => {
    const out = new Set<number>();
    splitter.each(cutLine(text), (w) => {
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
  // A later piece of a long function is ranked by the function's name too.
  for (const q of has(chunk.inside ?? "")) all.add(q);
  let best = { line: chunk.first, n: -1 };
  for (let l = chunk.first; l <= chunk.last; l++) {
    const text = lines[l - 1] ?? "";
    const words = has(text);
    for (const q of words) all.add(q);
    if (words.size > best.n && text.trim()) best = { line: l, n: words.size };
  }
  return { first: chunk.first, last: chunk.last, title: chunk.title, line: best.line, text: lines[best.line - 1] ?? "", words: saidOf([...all], query) };
}
