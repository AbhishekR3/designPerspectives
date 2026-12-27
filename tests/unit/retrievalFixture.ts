/** Fixtures of the word index tests (Wave 14b): a code folder in memory, a gate that counts what it is asked, a project on disk with BMO's own gate, the folder of a project, and everything a folder holds with its times, to tell that nothing was written. */

import fs from "node:fs";
import path from "node:path";
import { searchGate } from "../../src/assistant/fileGate.js";
import { findInFiles, type FileSearch } from "../../src/assistant/retrieval/inFiles.js";
import { queryWords } from "../../src/assistant/retrieval/query.js";
import { bringUpToDate, rank, type RankOptions, type UpToDate, type WorkOptions } from "../../src/assistant/retrieval/search.js";
import { WordStore } from "../../src/assistant/retrieval/store.js";
import { DiskCode, type CodeGate, type CodeSource } from "../../src/core/codeFiles.js";
import { hideFolders, ownFolderTest } from "../../src/core/codeView.js";
import type { FindFiles } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

export type Files = Record<string, string>;

/** A code folder in memory. It lists its files in the order given (a real folder lists them by path), and it can change between two reads. */
export function memoryCode(files: Files | Map<string, string>): CodeSource & { files: () => string[] } {
  const map = files instanceof Map ? files : new Map(Object.entries(files));
  return {
    hasRoot: true,
    label: "memory",
    kind: (rel) => (map.has(rel) ? "file" : null),
    list: () => [],
    read: (rel) => map.get(rel) ?? null,
    files: () => [...map.keys()],
  };
}

/** A gate that allows everything and masks nothing, but what `more` says; `masked` holds the path of each text it was given to mask. */
export function openGate(more: Partial<CodeGate> = {}): CodeGate & { masked: string[] } {
  const masked: string[] = [];
  return {
    allows: more.allows ?? (() => true),
    closed: more.closed ?? (() => null),
    mask: (rel, text) => {
      masked.push(rel);
      return more.mask ? more.mask(rel, text) : text;
    },
    masked,
  };
}

/** A store of a project that is nowhere, with a key folder of its own. */
export function newStore(root = tmpDir(), keys = path.join(tmpDir(), "dp")): WordStore {
  return new WordStore({ root, codeRoot: root }, () => keys);
}

/** Goes through the files of a source, with no time limit unless `o` gives one. */
export const goThrough = (store: WordStore, source: CodeSource, gate: CodeGate = openGate(), o: Partial<WorkOptions> = {}, paths = source.files!()): Promise<UpToDate> =>
  bringUpToDate(store, source, gate, paths, { budgetMs: null, ...o });

export interface Row {
  at: string;
  score: number;
  said: string[];
}

/** The pieces a question finds in a folder in memory, best first: `path:first line`, the score, and the words of the question each has. */
export async function rankedIn(files: Files | Map<string, string>, question: string, o: Partial<RankOptions> = {}, store = newStore()): Promise<Row[]> {
  const words = queryWords(question);
  const { docs } = await goThrough(store, memoryCode(files));
  return rank(store, docs, words, { limit: 100, ...o }).map((r) => ({ at: `${r.doc.id}:${r.doc.entry.first[r.chunk]}`, score: r.score, said: r.found.map((q) => words[q]!.said) }));
}

/** A folder with a model folder in it, or dp stores nothing for it: a project without one was removed. */
export function projectDir(): string {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, "architecture"));
  return dir;
}

export function write(root: string, files: Files): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

/** What `findInFiles` is asked for a folder that is its own code folder, through BMO's gate and without the project's own folders, as `dp find` asks it. */
export function diskSearch(root: string, more: Partial<FileSearch> = {}): FileSearch {
  const place = { root, codeRoot: root };
  const disk = new DiskCode(root);
  const source = hideFolders(disk, ownFolderTest(place, disk));
  return { place, source, gate: () => searchGate({ project: place, view: { code: source } }), attached: [], budgetMs: null, ...more };
}

export const findOnDisk = (root: string, query: string, more: Partial<FileSearch> = {}): Promise<FindFiles> => findInFiles(query, diskSearch(root, more));

export const pathsIn = (r: FindFiles): (string | undefined)[] => r.files.map((f) => f.path);

/** Every folder, file and link below `dir`, with its mode, its times and what it holds: two equal ones say that nothing was written, not even the same bytes again. */
export function everything(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string): void => {
    const st = fs.lstatSync(at);
    const facts = `${(st.mode & 0o7777).toString(8)} ${st.ino} ${st.mtimeMs} ${st.ctimeMs}`;
    if (st.isSymbolicLink()) out[path.relative(dir, at)] = `${facts} -> ${fs.readlinkSync(at)}`;
    else if (st.isDirectory()) {
      out[path.relative(dir, at)] = facts;
      for (const name of fs.readdirSync(at)) walk(path.join(at, name));
    } else out[path.relative(dir, at)] = `${facts} ${fs.readFileSync(at).toString("base64")}`;
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

/** Texts made of `parts` at random, the same for the same seed. */
export function randomTexts(parts: readonly string[], count: number, most: number, seed = 20261226): string[] {
  let a = seed >>> 0;
  const below = (n: number): number => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return Math.floor((a / 2 ** 32) * n);
  };
  return Array.from({ length: count }, () => Array.from({ length: below(most + 1) }, () => parts[below(parts.length)]).join(""));
}
