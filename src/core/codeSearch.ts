/**
 * Code search (Wave 5a, COD-06): the files that hold a name, found as plain text when asked. No index, no rule per language.
 *
 * Match, in three labelled tiers, best first:
 * - `whole`: the name as typed, as a whole token (a token is letters, digits, `_` and `$`);
 * - `style`: the same words in another naming style (camelCase, snake_case, PascalCase, kebab-case), letter case ignored, so
 *   `parseOrder` finds `parse_order`, `ParseOrder`, `parse-order` and `PARSE_ORDER`; only for a query that is a name
 *   (letters, digits, `_`, `-` and spaces: `parse order` is one too), so `a.b(c)` or `[x]` is searched as typed;
 * - `part`: the name, letter case ignored, inside a longer token (only for a name of CODE_SEARCH_PART_MIN characters or more).
 * Every pattern is built from escaped literals with lookaround boundaries: nothing in a query is pattern syntax, and each
 * pattern runs in one pass over a text.
 *
 * What is read: the files of the version shown (`filesOf`: of the dot paths, only those the source's rule covers; nothing in
 * a SKIP_DIRS folder), under the scope's code paths when there is a scope, that the gate allows (`CodeGate.allows`: a closed,
 * deny-listed or outside path, and the project's own folders, are never counted or read). A file over MAX_BYTES, or with a NUL byte in its first 8 KB, is
 * skipped.
 *
 * Definitions (Wave 5b): a `whole` or `style` line is marked `def` when a definition the pattern reader finds (codeReader.ts,
 * on the masked text) starts on it and is named as the text matched. A `part` match is never marked, and a query with `.`,
 * `::` or `#` in it gets no marks. The reader runs only for a file with a `whole` or `style` line.
 *
 * Masking (security): the raw text only picks the candidate files, by a cheap test that some variant could be there. A
 * candidate's text is then masked by the gate (`CodeGate.mask`); a file that cannot be masked is dropped and never named. The
 * match runs again on the masked text, and every number of the result comes from it: whether the file matched at all, its
 * tier, the words found, the hit count, the lines shown, their order and the offsets. A token that masking removed is not a
 * hit, so a search for a secret value finds nothing.
 *
 * Caps: at most FILES_MAX paths listed, SEARCH_FILES_MAX files or READ_MANY_MAX_BYTES of text read, and a time budget. Files
 * are gated and read in rounds (`readGated`): each round gates in path order for at most half of the time left, then reads
 * what it gated in one batch, so a slow gate (a large folder on disk, where a file costs a few file-system calls) still has
 * its first files read in time, and a fast one (a git version) reads in one batch. Once a cap is full, the rest is counted
 * with the time left. A cut search says what cut it and how many of the files it could read it read (`cut`, from `searched`
 * and `total`): "of at least M" when the time ran out before every file was counted, and "No file was searched" when it ran
 * out before a file was read (a slow listing). The real paths the listing and the gate ask for are asked of the disk once per
 * search (`withRealpathMemo`).
 *
 * Order: a file with a marked line first, then the name in the path, then whole before style before part, then more hits,
 * then the shorter path, then path order. Of a file's lines the marked ones are shown first. The same input gives the same bytes. Core only: the gate comes from the caller (`src/assistant/fileGate.ts`).
 */

import { definitionsIn } from "./codeReader.js";
import { cleanRel, filesOf, FILES_MAX, READ_MANY_MAX_BYTES, readFiles, type CodeGate, type CodeSource } from "./codeFiles.js";
import { ModelError } from "./modelEdits.js";
import { withRealpathMemo } from "./util.js";
import {
  CODE_SEARCH_LIMIT,
  CODE_SEARCH_LIMIT_MAX,
  CODE_SEARCH_LINE_CHARS,
  CODE_SEARCH_LINES,
  CODE_SEARCH_PART_MIN,
  CODE_SEARCH_QUERY_MAX,
  type CodeSearchFile,
  type CodeSearchLine,
  type CodeSearchMatch,
  type CodeSearchResult,
} from "../shared/types.js";

/** At most this many files are read in one search. */
export const SEARCH_FILES_MAX = 10_000;
/** A search stops after this long (milliseconds) and says it was cut. */
export const SEARCH_BUDGET_MS = 2_000;
/** A file with a NUL character among its first this many is binary, and skipped. */
export const BINARY_PROBE = 8192;

/** The element whose code paths bound a search. */
export interface CodeSearchScope {
  id: string;
  /** Its code paths, relative to the code root: files or folders. */
  paths: readonly string[];
}

export interface CodeSearchOptions {
  /** Null (the default): the whole code folder. */
  scope?: CodeSearchScope | null;
  /** How many files to give (default CODE_SEARCH_LIMIT, at most CODE_SEARCH_LIMIT_MAX); `more` says whether more matched. */
  limit?: number;
  /** The clock in milliseconds (default `performance.now`) and the time budget (default SEARCH_BUDGET_MS); tests set both. */
  now?: () => number;
  budgetMs?: number;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// ------------------------------------------------------------------ the query

/** The query as searched: trimmed. A ModelError (a 422 at a route) when it is empty or longer than CODE_SEARCH_QUERY_MAX. */
/** Why a search scoped to an element with no code paths is refused: nothing would be searched, and "no file holds it" would mislead. */
export const noCodeToSearch = (name: string): string => `"${name}" has no code paths, so it has no code to search: map its code first.`;

export function searchQuery(query: string): string {
  const q = query.trim();
  if (!q) throw new ModelError("Type a name to search the code for.");
  if (q.length > CODE_SEARCH_QUERY_MAX) throw new ModelError(`A code search can be at most ${CODE_SEARCH_QUERY_MAX} characters.`);
  return q;
}

/** How many files to give: CODE_SEARCH_LIMIT unless given, else a whole number from 1 to CODE_SEARCH_LIMIT_MAX. */
function limitOf(n: number | undefined): number {
  if (n === undefined || !Number.isFinite(n)) return CODE_SEARCH_LIMIT;
  return Math.min(CODE_SEARCH_LIMIT_MAX, Math.max(1, Math.floor(n)));
}

const upper = (c: string | undefined): boolean => c !== undefined && /\p{Lu}/u.test(c);
const digit = (c: string | undefined): boolean => c !== undefined && /\p{N}/u.test(c);
const letterOrDigit = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/**
 * The words of a name, in lower case. A name is split at every character that is not a letter or a digit, and where the
 * letter case turns: before an upper-case letter that follows a lower-case letter or a digit (`parse|Order`, `v2|Api`), and
 * before the last upper-case letter of a run that a lower-case letter follows (`HTTP|Server`). Digits stay with the word
 * before them (`sha256`). A path is split the same way, at `/` and `.` too.
 */
export function nameWords(name: string): string[] {
  const words: string[] = [];
  let word = "";
  const chars = [...name];
  for (const [i, c] of chars.entries()) {
    if (!letterOrDigit(c)) {
      if (word) words.push(word);
      word = "";
      continue;
    }
    const prev = chars[i - 1];
    const next = chars[i + 1];
    const afterLowerOrDigit = letterOrDigit(prev) && !upper(prev);
    const beforeLower = letterOrDigit(next) && !upper(next) && !digit(next);
    if (word && upper(c) && (afterLowerOrDigit || (upper(prev) && beforeLower))) {
      words.push(word);
      word = "";
    }
    word += c;
  }
  if (word) words.push(word);
  return words.map((w) => w.toLowerCase());
}

const capital = (w: string): string => {
  const [first = "", ...rest] = [...w];
  return first.toUpperCase() + rest.join("");
};

/** The same words in the four naming styles: camelCase, snake_case, PascalCase and kebab-case (none for no words). */
export function styleVariants(words: readonly string[]): string[] {
  const [first, ...rest] = words;
  if (first === undefined) return [];
  return [first + rest.map(capital).join(""), words.join("_"), words.map(capital).join(""), words.join("-")];
}

// ------------------------------------------------------------------ matching

/** A token character: letters, digits, `_` and `$`. */
export const TOKEN = "[\\p{L}\\p{N}_$]";
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** The tiers, best first. `satisfies` makes a new member of CodeSearchMatch fail the build here until it has a rank. */
const RANK = { whole: 0, style: 1, part: 2 } as const satisfies Record<CodeSearchMatch, number>;

interface Matcher {
  /** The query's words (`nameWords`). */
  words: string[];
  /** Picks the candidates from the raw text: the query or a variant, letter case ignored, anywhere (it finds whatever a tier finds). */
  candidate: RegExp;
  /** The tiers, best first, each a global pattern. */
  tiers: { match: CodeSearchMatch; re: RegExp }[];
  /** Whether lines are marked as definitions: not for a query that names a member (`a.b`, `a::b`, `a#b`). */
  marks: boolean;
}

/** A query that is a name in some naming style: letters, digits and the styles' separators. Only such a query has a `style` tier. */
const NAME = /^[\p{L}\p{N}_\- ]+$/u;

function matcherOf(q: string): Matcher {
  const words = nameWords(q);
  const literal = escapeRe(q);
  // Letter case is ignored, so camelCase and PascalCase are one pattern; the longest first, then in path order.
  const variants = NAME.test(q) ? styleVariants(words) : [];
  const styles = [...new Set(variants.map((v) => v.toLowerCase()))].sort((a, b) => b.length - a.length || cmp(a, b)).map(escapeRe);
  const tiers: Matcher["tiers"] = [{ match: "whole", re: new RegExp(`(?<!${TOKEN})${literal}(?!${TOKEN})`, "gu") }];
  if (styles.length) tiers.push({ match: "style", re: new RegExp(`(?<!${TOKEN})(?:${styles.join("|")})(?!${TOKEN})`, "giu") });
  if ([...q].length >= CODE_SEARCH_PART_MIN) tiers.push({ match: "part", re: new RegExp(`(?<=${TOKEN})${literal}|${literal}(?=${TOKEN})`, "giu") });
  return { words, candidate: new RegExp([...new Set([literal, ...styles])].join("|"), "iu"), tiers, marks: !/[.#]|::/.test(q) };
}

/** A line's hit: the tier and the first match of the best tier the line has, as [start, end) offsets in the line. */
interface LineHit {
  match: CodeSearchMatch;
  start: number;
  end: number;
  text: string;
}

/** Where each line of a text starts. */
function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) out.push(i + 1);
  return out;
}

/** The line (from 0) that holds offset `at`. */
function lineAt(starts: readonly number[], at: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? Infinity) <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Each matching line's hit, by line (from 0): the tiers run in rank order, so the first hit a line gets is its best. */
function lineHits(m: Matcher, text: string, starts: readonly number[]): Map<number, LineHit> {
  const hits = new Map<number, LineHit>();
  for (const t of m.tiers) {
    t.re.lastIndex = 0;
    for (let x = t.re.exec(text); x !== null; x = t.re.exec(text)) {
      const line = lineAt(starts, x.index);
      const from = starts[line] ?? 0;
      // A match is on one line (a query that holds a line break never matches).
      if (!x[0].includes("\n") && !hits.has(line)) hits.set(line, { match: t.match, start: x.index - from, end: x.index - from + x[0].length, text: x[0] });
      // Nothing later on this line changes its hit: go on at the next line.
      const next = starts[line + 1];
      if (next === undefined) break;
      t.re.lastIndex = Math.max(t.re.lastIndex, next);
    }
  }
  return hits;
}

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** At most CODE_SEARCH_LINE_CHARS of a line around [start, end) (the match in the middle when the line is longer), and the match in what is kept. */
function cutAround(line: string, start: number, end: number): { text: string; at: [number, number] } {
  const max = CODE_SEARCH_LINE_CHARS;
  if (line.length <= max) return { text: line, at: [start, end] };
  let from = end - start >= max ? start : Math.max(0, Math.min(start - Math.floor((max - (end - start)) / 2), line.length - max));
  let to = Math.min(line.length, from + max);
  // Never half a character at an edge.
  if (from > 0 && isLowSurrogate(line.charCodeAt(from))) from++;
  if (to < line.length && isHighSurrogate(line.charCodeAt(to - 1))) to--;
  const at = (n: number): number => Math.min(Math.max(n - from, 0), to - from);
  return { text: line.slice(from, to), at: [at(start), at(end)] };
}

/** A shown line: its number (from 1), its text (a line ending's CR left out) cut around the match, and the match in it. */
function shownLine(text: string, starts: readonly number[], line: number, hit: LineHit): CodeSearchLine {
  const from = starts[line] ?? 0;
  const next = starts[line + 1];
  let whole = text.slice(from, next === undefined ? text.length : next - 1);
  if (whole.endsWith("\r")) whole = whole.slice(0, -1);
  const cut = cutAround(whole, hit.start, Math.min(hit.end, whole.length));
  return { line: line + 1, text: cut.text, at: cut.at };
}

/** Whether `words` appear in `all` one after another (never for no words). */
function hasWords(all: readonly string[], words: readonly string[]): boolean {
  if (!words.length) return false;
  for (let i = 0; i + words.length <= all.length; i++) if (words.every((w, j) => all[i + j] === w)) return true;
  return false;
}

/** The lines (from 0) with a `whole` or `style` hit that a definition named as the matched text starts on. */
function definitionLines(path: string, text: string, hits: ReadonlyMap<number, LineHit>): Set<number> {
  const marked = new Set<number>();
  if (![...hits.values()].some((h) => h.match !== "part")) return marked;
  for (const d of definitionsIn(path, text)) {
    const hit = hits.get(d.line - 1);
    if (hit && hit.match !== "part" && hit.text === d.name) marked.add(d.line - 1);
  }
  return marked;
}

/** A file's result from its masked text, or null when no line of it matches. */
function fileHit(m: Matcher, path: string, text: string): CodeSearchFile | null {
  const starts = lineStarts(text);
  const hits = lineHits(m, text, starts);
  const byLine = [...hits].sort(([a], [b]) => a - b);
  // The file's tier is its best line's, and the words found are that line's (the first such line).
  let top: LineHit | null = null;
  for (const [, h] of byLine) if (top === null || RANK[h.match] < RANK[top.match]) top = h;
  if (top === null) return null;
  const marked = m.marks ? definitionLines(path, text, hits) : new Set<number>();
  const shown = [...byLine]
    .sort(([la, a], [lb, b]) => Number(marked.has(lb)) - Number(marked.has(la)) || RANK[a.match] - RANK[b.match] || la - lb)
    .slice(0, CODE_SEARCH_LINES)
    .sort(([a], [b]) => a - b);
  return {
    path,
    match: top.match,
    matched: top.text,
    inPath: hasWords(nameWords(path), m.words),
    hits: hits.size,
    lines: shown.map(([line, h]) => ({ ...shownLine(text, starts, line, h), ...(marked.has(line) ? { def: true as const } : {}) })),
    ...(marked.size ? { def: true as const } : {}),
  };
}

/** One file's result: none for a binary file; the raw text only says whether it is a candidate; the result comes from the masked text. */
function searchFile(m: Matcher, gate: CodeGate, rel: string, raw: string): CodeSearchFile | null {
  if (raw.slice(0, BINARY_PROBE).includes("\u0000")) return null;
  if (!m.candidate.test(raw)) return null;
  const masked = gate.mask(rel, raw);
  return masked === null ? null : fileHit(m, rel, masked);
}

/**
 * The order of the result (COD-06), key by key: a line that looks like the definition, the name in the path, the tier, more
 * hits, the shorter path, path order.
 */
function byRank(a: CodeSearchFile, b: CodeSearchFile): number {
  return (
    Number(b.def ?? false) - Number(a.def ?? false) || Number(b.inPath) - Number(a.inPath) || RANK[a.match] - RANK[b.match] || b.hits - a.hits || a.path.length - b.path.length || cmp(a.path, b.path)
  );
}

// ------------------------------------------------------------------ what is read

/** A scope's code paths as listing roots: clean, without repeats, none inside another ("" is the whole code folder). */
function rootsOf(paths: readonly string[]): string[] {
  const clean = [...new Set(paths.map((p) => cleanRel(p)).filter((p): p is string => p !== null))].sort(cmp);
  const out: string[] = [];
  for (const p of clean) if (!out.some((r) => r === "" || p === r || p.startsWith(`${r}/`))) out.push(p);
  return out;
}

/** The paths to search, in path order, at most `most` (FILES_MAX); `cut` when there were more. */
export function pathsOf(source: CodeSource, scope: CodeSearchScope | null, most: number = FILES_MAX): { paths: string[]; cut: boolean } {
  const paths: string[] = [];
  let cut = false;
  for (const under of scope ? rootsOf(scope.paths) : [""]) {
    const room = most - paths.length;
    const got = filesOf(source, { under, max: room + 1 });
    if (got.length > room) cut = true;
    for (const p of got.slice(0, room)) paths.push(p);
  }
  return { paths: paths.sort(cmp), cut };
}

/** What cut a gated read (see `readGated`). */
export type ReadCut = "files" | "bytes" | "time";

/** What `readGated` did. */
export interface GatedRead {
  /** The files read: each was given to `onFile`. */
  read: number;
  /** The files the gate allowed: all of them when `counted`, else those gated before the time ran out. */
  total: number;
  /** Every path was gated, so `total` is exact. */
  counted: boolean;
  /** What cut the reading. */
  cuts: Set<ReadCut>;
}

/**
 * Gates `paths` in order and reads the files the gate allows, in rounds, so a slow gate cannot take the whole time budget
 * before a file is read: each round gates until half of the time left is used (with at least one file to read), the files
 * cap is reached or the paths run out, then reads what it gated in one batch with the part of the bytes cap that is left.
 * The rounds stop at SEARCH_FILES_MAX files, READ_MANY_MAX_BYTES of text (over every round), the last path or the end of the
 * budget; the paths left are then gated with the time left, only to count them. A fast gate (a git version) makes one round,
 * so one batch. `onFile` gets each file read, its text null when it could not be read. The clock is looked at once at the
 * start, once after each path gated and once after each file read; a file read after the budget ends is not given.
 *
 * A listed name is read as it is, and the gate judges a path as `cleanRel` reads it, so a name `cleanRel` would change (a
 * space at either end, a backslash) is neither read nor counted: next to `notes.md`, a link named `notes.md ` would be judged
 * as `notes.md` and read as the link (into the project's own folders, or a closed file). No route can name such a file anyway.
 */
export function readGated(
  source: CodeSource,
  gate: CodeGate,
  paths: Iterable<string>,
  clock: { elapsed: () => number; budgetMs: number },
  onFile: (rel: string, text: string | null) => void,
): GatedRead {
  const { elapsed, budgetMs } = clock;
  const cuts = new Set<ReadCut>();
  const pending = paths[Symbol.iterator]();
  const allowed = (rel: string): boolean => cleanRel(rel) === rel && gate.allows(rel);
  let read = 0;
  let total = 0;
  let counted = false;
  /** Files gated into a round: the files cap counts these. */
  let queued = 0;
  let bytes = 0;
  let t = elapsed();
  let timedOut = t > budgetMs;
  while (!timedOut) {
    const shareEnd = t + (budgetMs - t) / 2;
    const batch: string[] = [];
    while (queued + batch.length < SEARCH_FILES_MAX) {
      const next = pending.next();
      if (next.done) {
        counted = true;
        break;
      }
      if (allowed(next.value)) {
        total++;
        batch.push(next.value);
      }
      t = elapsed();
      if (t > budgetMs) timedOut = true;
      if (timedOut || (batch.length && t > shareEnd)) break;
    }
    if (timedOut) break;
    queued += batch.length;
    let given = 0;
    for (const [rel, text] of readFiles(source, batch, READ_MANY_MAX_BYTES - bytes)) {
      given++;
      t = elapsed();
      if (t > budgetMs) {
        timedOut = true;
        break;
      }
      read++;
      if (text !== null) bytes += Buffer.byteLength(text, "utf-8");
      onFile(rel, text);
    }
    if (timedOut) break;
    if (given < batch.length) {
      cuts.add("bytes");
      break;
    }
    if (counted || queued >= SEARCH_FILES_MAX) break;
  }
  if (!timedOut && !counted) {
    for (let next = pending.next(); ; next = pending.next()) {
      if (next.done) {
        counted = true;
        break;
      }
      if (allowed(next.value)) {
        total++;
        if (queued >= SEARCH_FILES_MAX) cuts.add("files");
      }
      if (elapsed() > budgetMs) {
        timedOut = true;
        break;
      }
    }
  }
  if (timedOut) cuts.add("time");
  return { read, total, counted, cuts };
}

const CUTS = ["list", "files", "bytes", "time"] as const;
type Cut = (typeof CUTS)[number];
const count = (n: number): string => n.toLocaleString("en-US");
const seconds = (ms: number): string => `${ms / 1000} second${ms === 1000 ? "" : "s"}`;
/** What each cap says when it cut a search. */
const CUT_WORDS = {
  list: () => `the code has more than ${count(FILES_MAX)} files, and only the first ${count(FILES_MAX)} were listed`,
  files: () => `a search reads at most ${count(SEARCH_FILES_MAX)} files`,
  bytes: () => `a search reads at most ${READ_MANY_MAX_BYTES / (1024 * 1024)} MB of text`,
  time: (budgetMs) => `the search stopped at its time limit of ${seconds(budgetMs)}`,
} satisfies Record<Cut, (budgetMs: number) => string>;

/**
 * What a cut search says, or null when nothing cut it: how many files it searched of how many it could ("of at least" when
 * `counted` is false: the time ran out before every listed file was counted; "No file was searched" when it ran out before
 * one was read), then the caps that cut it, in a fixed order.
 */
function cutText(cuts: ReadonlySet<Cut>, budgetMs: number, searched: number, total: number, counted: boolean): string | null {
  const said = CUTS.filter((c) => cuts.has(c))
    .map((c) => CUT_WORDS[c](budgetMs))
    .join("; ");
  if (!said) return null;
  const head = searched === 0 && !counted ? "No file was searched" : `Searched ${count(searched)} of ${counted ? "" : "at least "}${count(total)} files`;
  return `${head}: ${said}.`;
}

// ------------------------------------------------------------------ the search

/** The files of `source` that hold `query` (see the top of this file). Throws ModelError for an empty or too long query. */
export function searchCode(source: CodeSource, gate: CodeGate, query: string, opts: CodeSearchOptions = {}): CodeSearchResult {
  return withRealpathMemo(() => search(source, gate, query, opts));
}

function search(source: CodeSource, gate: CodeGate, query: string, opts: CodeSearchOptions): CodeSearchResult {
  const q = searchQuery(query);
  if (source.off !== undefined) throw new ModelError(source.off); // "no file holds it" would not be true
  const limit = limitOf(opts.limit);
  const scope = opts.scope ?? null;
  const now = opts.now ?? (() => performance.now());
  const budgetMs = opts.budgetMs ?? SEARCH_BUDGET_MS;
  const started = now();
  const m = matcherOf(q);
  const listed = source.hasRoot ? pathsOf(source, scope) : { paths: [], cut: false };
  const found: CodeSearchFile[] = [];
  const got = readGated(source, gate, listed.paths, { elapsed: () => now() - started, budgetMs }, (rel, text) => {
    const hit = text === null ? null : searchFile(m, gate, rel, text);
    if (hit) found.push(hit);
  });
  const cuts = new Set<Cut>(got.cuts);
  if (listed.cut) cuts.add("list");
  found.sort(byRank);
  return {
    query: q,
    scope: scope?.id ?? null,
    files: found.slice(0, limit),
    more: found.length > limit,
    searched: got.read,
    total: got.total,
    cut: cutText(cuts, budgetMs, got.read, got.total, got.counted),
  };
}
