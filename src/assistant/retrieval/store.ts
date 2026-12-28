/**
 * The word index of a project (Wave 14b, COD-19): for each file text it has read, the pieces of it and the words in each.
 *
 *   <project>/.dp/index/words.json    file 0600, folder 0700, written atomically, never through a link
 *   <project>/.dp/index/.gitignore    `*`
 *
 *   {"seal":"<64 hex>","v":1,"words":[...],"files":[[key,[first],[last],[length],[distinct words],[word],[count]],...]}
 *
 * - **By content.** An entry is found by a keyed hash of the file's text and type, so main, a draft and a git version share the files they
 *   have in common, a changed file is read anew and an unchanged one is not. An entry names no path: which files there are, and who may
 *   see them, is asked anew by every search (search.ts).
 * - **Masked.** Words are taken from the text as the file gate masks it, strictly: no "send as it is", no "not a secret" list.
 * - **Sealed** with this computer's key (localKey.ts): an index that came with a folder, or that was made for another project, another code
 *   folder or another version of dp, fails the seal and is made again. The seal hides nothing: the words are there in plain form.
 * - **What is written**: only the files of the code folder itself, never those of a draft or a git version, and only by someone who sees the
 *   whole project. Each save drops what is no longer there or closed by now; until then its masked words stay in the file.
 * - **In memory** the stores of all projects of the process share one limit; the one used longest ago goes first.
 *
 * Whatever fails here fails quietly: without a key, a folder or a readable file the index is made again in memory.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { keyDir } from "../../core/credentials.js";
import { logWentOn } from "../../core/logContext.js";
import { CodeWords } from "../../core/nameWords.js";
import { FolderProblem, privateFolder } from "../../core/privateFolder.js";
import { ARCH_DIR, version } from "../../core/project.js";
import { atomicWrite, isObj, realLoose } from "../../core/util.js";
import { isSealed, keyForWriting, readKey, readPlain, sealed, StoreProblem, type KeyWords } from "../localKey.js";
import { CHUNKER_VERSION, chunksOf, cutLine } from "./chunks.js";
import { indexable } from "./files.js";

/** The levels of the folder below the project, and where it is as a message names it. */
const LEVELS = [".dp", "index"] as const;
export const INDEX_FOLDER = LEVELS.join("/");
export const INDEX_FILE = "words.json";
/** Raised when the file's form changes. */
const FORMAT = 1;
/** A larger index file is not read: dp never writes one. */
const FILE_MAX_BYTES = 256 * 1024 * 1024;
/** What the indexes of all projects may take in memory together between searches, about, and what one search may go through. */
export const MEMORY_MAX_BYTES = 256 * 1024 * 1024;
export const SEARCH_MAX_BYTES = 128 * 1024 * 1024;
/** Of an index that a search is using nothing can be dropped, so no more entries are made when those take this much together. */
const MEMORY_FULL_BYTES = 2 * MEMORY_MAX_BYTES;
/** How much more the words of a definition's name or of a heading count: they are added this many times. */
const NAME_WEIGHT = 2;
const COUNT_MAX = 0xffff;

/** The pieces of one text. Piece `i` has the words `terms[at[i] .. at[i + 1])`, each once, with how often it is there in `counts`. */
export interface Entry {
  /** First and last line of each piece, from 1. */
  first: Uint32Array;
  last: Uint32Array;
  /** How many words each has, repeats included. */
  length: Uint32Array;
  at: Uint32Array;
  terms: Uint32Array;
  counts: Uint16Array;
}

const EMPTY: Entry = { first: new Uint32Array(), last: new Uint32Array(), length: new Uint32Array(), at: new Uint32Array(1), terms: new Uint32Array(), counts: new Uint16Array() };

const bytesOf = (e: Entry): number => 200 + 12 * e.first.length + 4 * e.at.length + 6 * e.terms.length;
/** What a word takes in the table, about: the text and its place in the map. */
const wordBytes = (w: string): number => 60 + 2 * w.length;
/** The word as a text of its own: cut out of a file, it would keep the whole file in memory. */
const ownText = (w: string): string => Buffer.from(w, "utf-8").toString("utf-8");

const KEY_WORDS: KeyWords = { not: "the word index is not stored", gone: "the word index is then made again" };

/** Nobody waits for the search any more: its project was removed, or the one who asked left. */
export class SearchStopped extends Error {}

export interface IndexPlace {
  root: string;
  codeRoot: string | null;
}

export class WordStore {
  readonly words: string[] = [];
  readonly #ids = new Map<string, number>();
  /** By key, the ones used longest ago first. */
  readonly #entries = new Map<string, Entry>();
  #bytes = 0;
  #key: Buffer | null = null;
  /** The key before this computer had one for good: entries made with it are found by it once, and get the new one. */
  #oldKey: Buffer | null = null;
  /** The entries the file holds, as far as this process knows; null: it has not looked yet. */
  #saved: Set<string> | null = null;
  #splitter = new CodeWords();
  #closed = false;
  /** Searches that hold entries of it now: while there is another one, its words keep their numbers and it stays in memory. */
  users = 0;

  constructor(
    private readonly place: IndexPlace,
    private readonly keys: () => string = keyDir,
  ) {}

  get bytes(): number {
    return this.#bytes;
  }

  /** Throws when the project was removed meanwhile, so that nothing is made or written for it any more. */
  check(): void {
    if (this.#closed) throw new SearchStopped("The project was removed while its files were being read.");
  }
  close(): void {
    this.#closed = true;
    this.#clear();
  }

  idOf(word: string): number | undefined {
    return this.#ids.get(word);
  }

  // ---------------------------------------------------------------- entries

  /** The key of a text. The file's type is part of it: how a text is cut depends on its language. */
  keyOf(file: string, text: string): string {
    return this.#keyWith(this.#ownKey(), file, text);
  }
  #keyWith(key: Buffer, file: string, text: string): string {
    const type = path.posix.extname(file).toLowerCase();
    return crypto.createHmac("sha256", key).update(`dp-word-index-text\u0000${CHUNKER_VERSION}\u0000${type}\u0000`, "utf-8").update(text, "utf-8").digest("hex").slice(0, 32);
  }

  get(key: string, file: string, text: string): Entry | null {
    let e = this.#entries.get(key);
    if (!e && this.#oldKey) {
      const old = this.#keyWith(this.#oldKey, file, text);
      e = this.#entries.get(old);
      if (e) this.#entries.delete(old);
    } else if (e) this.#entries.delete(key);
    if (!e) return null;
    this.#entries.set(key, e);
    return e;
  }

  /** Makes the entry of a text. `mask`: the file gate's; null when a text cannot be masked, and then nothing of it is kept. */
  add(key: string, file: string, text: string, mask: (text: string) => string | null): Entry {
    const masked = indexable(file, text) ? mask(text) : null;
    const e = masked === null ? EMPTY : this.#entryOf(file, masked);
    this.#put(key, e);
    return e;
  }

  #put(key: string, e: Entry): void {
    const had = this.#entries.get(key);
    if (had) this.#bytes -= bytesOf(had);
    this.#entries.set(key, e);
    this.#bytes += bytesOf(e);
  }

  /** Whether `text` is the one that `key` was made of, also when this computer got its key in between (`prepareToSave`). */
  isOf(key: string, file: string, text: string): boolean {
    return key === this.keyOf(file, text) || (this.#oldKey !== null && key === this.#keyWith(this.#oldKey, file, text));
  }

  /** What an entry takes in memory, with those of its words that are not marked in `seen` yet (by their numbers; it is as long as `words`). They are marked. */
  cost(e: Entry, seen: Uint8Array): number {
    let bytes = bytesOf(e);
    for (const t of e.terms) {
      if (seen[t]) continue;
      seen[t] = 1;
      bytes += wordBytes(this.words[t]!);
    }
    return bytes;
  }

  #entryOf(file: string, text: string): Entry {
    const lines = text.split("\n");
    const chunks = chunksOf(file, text);
    const at = [0];
    const length: number[] = [];
    const terms: number[] = [];
    const counts: number[] = [];
    for (const c of chunks) {
      const count = new Map<number, number>();
      let n = 0;
      const add = (weight: number) => (word: string) => {
        const id = this.#idFor(word);
        count.set(id, (count.get(id) ?? 0) + weight);
        n += weight;
      };
      for (let l = c.first - 1; l < c.last; l++) this.#splitter.each(cutLine(lines[l]!), add(1));
      for (const name of c.names) this.#splitter.each(name, add(NAME_WEIGHT));
      if (c.inside !== undefined) this.#splitter.each(c.inside, add(1));
      for (const [id, k] of [...count].sort(([a], [b]) => a - b)) {
        terms.push(id);
        counts.push(Math.min(k, COUNT_MAX));
      }
      at.push(terms.length);
      length.push(n);
    }
    return {
      first: Uint32Array.from(chunks, (c) => c.first),
      last: Uint32Array.from(chunks, (c) => c.last),
      length: Uint32Array.from(length),
      at: Uint32Array.from(at),
      terms: Uint32Array.from(terms),
      counts: Uint16Array.from(counts),
    };
  }

  #idFor(found: string): number {
    const known = this.#ids.get(found);
    if (known !== undefined) return known;
    const word = ownText(found);
    const id = this.words.length;
    this.words.push(word);
    this.#ids.set(word, id);
    this.#bytes += wordBytes(word);
    return id;
  }

  #clear(): void {
    this.#entries.clear();
    this.#ids.clear();
    this.words.length = 0;
    this.#bytes = 0;
  }

  /** Keeps the entries used last, as many as take at most `max` bytes with their words, and only the words they have. */
  shrink(max: number): void {
    if (this.#bytes <= max) return;
    const seen = new Uint8Array(this.words.length);
    const all = [...this.#entries];
    let from = all.length;
    for (let left = max; from > 0 && (left -= this.cost(all[from - 1]![1], seen)) >= 0; from--);
    const words = this.words.slice();
    this.#clear();
    this.#take(words, all.slice(from));
  }

  /** Takes entries whose word numbers belong to `words`. */
  #take(words: readonly string[], entries: Iterable<[string, Entry]>): void {
    const mine = new Uint32Array(words.length).fill(0xffffffff);
    for (const [key, e] of entries) {
      const pairs = new Uint32Array(e.terms.length);
      for (const [i, t] of e.terms.entries()) {
        if (mine[t] === 0xffffffff) mine[t] = this.#idFor(words[t]!);
        pairs[i] = mine[t]!;
      }
      this.#put(key, { ...e, terms: pairs });
    }
  }

  /** The working text splitter remembers names; between two builds it is only in the way. */
  rest(): void {
    this.#splitter = new CodeWords();
  }

  // ---------------------------------------------------------------- on disk

  #ownKey(): Buffer {
    if (this.#key) return this.#key;
    let key: Buffer | null = null;
    try {
      key = readKey(this.keys(), KEY_WORDS);
    } catch (e) {
      if (!(e instanceof StoreProblem)) throw e;
    }
    // No key yet, and a reader makes none: one for this process.
    return (this.#key = key ?? crypto.randomBytes(32));
  }

  #purpose(): string {
    const real = (p: string | null): string => (p === null ? "" : realLoose(p));
    return ["dp-word-index", FORMAT, CHUNKER_VERSION, version(), real(this.place.root), real(this.place.codeRoot)].join("\u0000");
  }

  /** Reads what an earlier dp left, once. */
  load(): void {
    if (this.#saved) return;
    this.#saved = new Set();
    try {
      const key = readKey(this.keys(), KEY_WORDS);
      const dir = key && privateFolder(this.place.root, LEVELS, LEVELS.length - 1, false);
      const bytes = dir ? readPlain(path.join(dir, INDEX_FILE), FILE_MAX_BYTES) : null;
      if (!key || !Buffer.isBuffer(bytes) || !isSealed(key, this.#purpose(), bytes)) return;
      const read = parseIndex(bytes.toString("utf-8"));
      if (!read) return;
      this.#take(read.words, read.files);
      for (const [k] of read.files) this.#saved.add(k);
    } catch (e) {
      if (!(e instanceof StoreProblem || e instanceof FolderProblem)) logWentOn("The stored word index could not be read", "; it is made again", e);
    }
  }

  /** Makes this computer's key when there is none, before the first entry that is to be stored. */
  prepareToSave(): void {
    try {
      const key = keyForWriting(this.keys(), KEY_WORDS);
      if (this.#key && !this.#key.equals(key)) this.#oldKey = this.#key;
      this.#key = key;
    } catch (e) {
      if (!(e instanceof StoreProblem)) throw e;
    }
  }

  /**
   * Stores the entries `used`: those of all files of the code folder that a search just went through, by someone who sees the whole project.
   * What else the file holds is dropped: it is gone, or closed by now. Nothing is written when the file has them already.
   */
  save(used: ReadonlySet<string>): void {
    this.check();
    const saved = this.#saved ?? new Set<string>();
    const keys = [...used].filter((k) => this.#entries.has(k)).sort();
    if (keys.length === saved.size && keys.every((k) => saved.has(k))) return;
    // A project whose model is gone was removed, maybe by another process: its folder gets nothing from dp any more.
    const removed = (): boolean => !fs.existsSync(path.join(this.place.root, ARCH_DIR));
    try {
      const key = readKey(this.keys(), KEY_WORDS);
      if (!key || removed()) return;
      const bytes = sealed(key, this.#purpose(), this.#text(keys));
      // Asked again: writing down a large index takes a while.
      const dir = bytes.length <= FILE_MAX_BYTES && !removed() ? privateFolder(this.place.root, LEVELS, LEVELS.length - 1, true) : null;
      if (!dir) return;
      atomicWrite(path.join(dir, INDEX_FILE), bytes, 0o600);
      this.#saved = new Set(keys);
    } catch (e) {
      if (!(e instanceof StoreProblem || e instanceof FolderProblem)) logWentOn("The word index could not be stored", "; the search went on without it", e);
    }
  }

  #text(keys: readonly string[]): string {
    const words: string[] = [];
    const theirs = new Map<number, number>();
    const files = keys.map((k) => {
      const e = this.#entries.get(k)!;
      const terms = Array.from(e.terms, (t) => {
        let id = theirs.get(t);
        if (id === undefined) {
          id = words.length;
          theirs.set(t, id);
          words.push(this.words[t]!);
        }
        return id;
      });
      return [k, [...e.first], [...e.last], [...e.length], Array.from(e.first, (_, i) => e.at[i + 1]! - e.at[i]!), terms, [...e.counts]];
    });
    return JSON.stringify({ v: FORMAT, words, files });
  }
}

const numbers = (v: unknown, max: number): v is number[] => Array.isArray(v) && v.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max);
const U32 = 0xffffffff;

/** The stored index, or null when anything of it is not as dp writes it. */
function parseIndex(text: string): { words: string[]; files: [string, Entry][] } | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(data) || data.v !== FORMAT || !Array.isArray(data.words) || !Array.isArray(data.files)) return null;
  const words = data.words as unknown[];
  if (!words.every((w): w is string => typeof w === "string")) return null;
  const files: [string, Entry][] = [];
  for (const f of data.files as unknown[]) {
    if (!Array.isArray(f) || f.length !== 7) return null;
    const [key, first, last, length, distinct, terms, counts] = f as unknown[];
    if (typeof key !== "string" || !numbers(first, U32) || !numbers(last, U32) || !numbers(length, U32) || !numbers(distinct, U32)) return null;
    if (!numbers(terms, words.length - 1) || !numbers(counts, COUNT_MAX) || terms.length !== counts.length) return null;
    if (last.length !== first.length || length.length !== first.length || distinct.length !== first.length) return null;
    const at = [0];
    for (const n of distinct) at.push(at[at.length - 1]! + n);
    if (at[at.length - 1] !== terms.length) return null;
    files.push([
      key,
      { first: Uint32Array.from(first), last: Uint32Array.from(last), length: Uint32Array.from(length), at: Uint32Array.from(at), terms: Uint32Array.from(terms), counts: Uint16Array.from(counts) },
    ]);
  }
  return { words, files };
}

// ------------------------------------------------------------------ the stores of this process

/** By project and code folder, the ones used longest ago first. */
const stores = new Map<string, WordStore>();
const idOf = (p: IndexPlace): string => [realLoose(p.root), p.codeRoot === null ? "" : realLoose(p.codeRoot)].join("\u0000");

/** The store of a project, made when it has none. */
export function storeOf(place: IndexPlace): WordStore {
  const id = idOf(place);
  const store = stores.get(id) ?? new WordStore({ root: place.root, codeRoot: place.codeRoot });
  stores.delete(id);
  stores.set(id, store);
  return store;
}

const allBytes = (): number => [...stores.values()].reduce((n, s) => n + s.bytes, 0);

/** Drops the stores of other projects that no search uses, the ones used longest ago first, until all take at most `max`. How much they take then. */
function dropIdle(store: WordStore, max: number): number {
  let all = allBytes();
  for (const [id, s] of stores) {
    if (all <= max) break;
    if (s === store || s.users) continue;
    all -= s.bytes;
    stores.delete(id);
  }
  return all;
}

/** Whether more may be put into `store`; what no search uses makes room for it. */
export const makeRoom = (store: WordStore, max = MEMORY_FULL_BYTES): boolean => dropIdle(store, max) <= max;

/**
 * Keeps memory within `MEMORY_MAX_BYTES` after a search: the stores of other projects go first, then what `store` used longest ago. Half of it
 * is its own in any case, so that a search never loses what it just made. A store that a search still uses keeps everything.
 */
export function trimMemory(store: WordStore, max = MEMORY_MAX_BYTES): void {
  const all = dropIdle(store, max);
  if (all > max && !store.users) store.shrink(Math.max(max / 2, max - (all - store.bytes)));
}

/** The project's files are being deleted: what is being made for it stops, and nothing is written for it any more. */
export function dropIndexOf(root: string): void {
  const start = `${realLoose(root)}\u0000`;
  for (const [id, s] of stores) {
    if (!id.startsWith(start)) continue;
    s.close();
    stores.delete(id);
  }
}
