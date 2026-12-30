/**
 * A small reusable word index with BM25 ranking (Wave 2b; `assistant/retrieval/` ranks files, and shares only K1 and the small words). Pure: no file, network or clock access, and the same
 * input always gives the same output (everything is sorted; no Map iteration order reaches a result).
 *
 *   tokenize(text)                      -> string[]   lowercase, accents folded (NFKD, combining marks removed), split on anything that is not
 *                                                     a letter or digit. A word with "-" or "_" (an id such as "dp-bmo" or "decision_log") is
 *                                                     indexed whole and also split into its parts. A short fixed English stopword list is dropped.
 *                                                     No stemming: "decision" and "decisions" are different words (kept simple and predictable).
 *   buildIndex(docs)                    -> WordIndex  docs are { id, fields: [{ name, text, weight? }] }; weight defaults to 1 (a heading can
 *                                                     get 3, say). Ids must be unique; a repeated id keeps its first document.
 *   buildIndex(docs, words)             -> WordIndex  the same for one search that looks for these words only: no other word gets postings, and the
 *                                                     scores are the same, because the lengths count every word.
 *   search(index, query, { limit? })    -> { id, score }[]  BM25 (k1 = 1.2, b = 0.75) summed over the query words, scores rounded to 6 decimals,
 *                                                     ties broken by id ascending. An empty or stopword-only query gives [].
 */

import { STOPWORDS, tokenize } from "../shared/words.js";

export interface IndexField {
  name: string;
  text: string;
  /** How much a word in this field counts, default 1. */
  weight?: number;
}
export interface IndexDoc {
  id: string;
  fields: IndexField[];
}
export interface SearchHit {
  id: string;
  score: number;
}
export interface WordIndex {
  /** Document ids in the order they were added. */
  ids: string[];
  /** Weighted length of each document (parallel to `ids`). */
  lengths: number[];
  avgLength: number;
  /** word -> postings (document position, weighted frequency), sorted by position. */
  postings: Record<string, [number, number][]>;
}

export const K1 = 1.2;
export const B = 0.75;

export { STOPWORDS, tokenize };

export function buildIndex(docs: IndexDoc[], only?: ReadonlySet<string>): WordIndex {
  const ids: string[] = [];
  const lengths: number[] = [];
  const postings: Record<string, [number, number][]> = Object.create(null) as Record<string, [number, number][]>;
  const seen = new Set<string>();
  for (const doc of docs) {
    if (seen.has(doc.id)) continue;
    seen.add(doc.id);
    const pos = ids.length;
    ids.push(doc.id);
    const freq: Record<string, number> = Object.create(null) as Record<string, number>;
    let len = 0;
    for (const f of doc.fields) {
      const w = f.weight ?? 1;
      for (const t of tokenize(f.text)) {
        if (!only || only.has(t)) freq[t] = (freq[t] ?? 0) + w;
        len += w;
      }
    }
    lengths.push(len);
    for (const t of Object.keys(freq).sort()) (postings[t] ??= []).push([pos, freq[t]!]);
  }
  const avgLength = lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0;
  return { ids, lengths, avgLength, postings };
}

export function search(index: WordIndex, query: string, opts: { limit?: number } = {}): SearchHit[] {
  const words = [...new Set(tokenize(query))].sort();
  if (!words.length || !index.ids.length) return [];
  const n = index.ids.length;
  const scores = new Map<number, number>();
  for (const w of words) {
    const list = index.postings[w];
    if (!list) continue;
    const idf = Math.log(1 + (n - list.length + 0.5) / (list.length + 0.5));
    for (const [pos, tf] of list) {
      const norm = index.avgLength ? 1 - B + (B * index.lengths[pos]!) / index.avgLength : 1;
      scores.set(pos, (scores.get(pos) ?? 0) + (idf * tf * (K1 + 1)) / (tf + K1 * norm));
    }
  }
  const hits = [...scores].map(([pos, s]) => ({ id: index.ids[pos]!, score: Math.round(s * 1e6) / 1e6 }));
  hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return opts.limit === undefined ? hits : hits.slice(0, Math.max(0, opts.limit));
}
