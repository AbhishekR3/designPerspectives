/**
 * A file cut into the pieces that a search finds (Wave 14b). The same rule for every language: a definition that the pattern reader
 * finds starts a piece, with the comment above it; Markdown is cut at its headings; anything else at blank lines. Nothing is parsed, so a
 * piece is approximate and can split a function.
 *
 * Small neighbours are joined, so that a piece says enough to be told from the others, and so that a file of a million headings does not
 * give a million pieces. A long one is cut at a blank line, or where it is full. Pure and linear: the text is not trusted.
 */

import { definitionsIn } from "../../core/codeReader.js";
import { headingTitle, sectionsOf } from "../markdownSections.js";
import { isMarkdown } from "./files.js";

/** Raised when a change here gives other pieces for the same text: what is stored was cut by the old rule then. */
export const CHUNKER_VERSION = 2;

/** A piece is at most this long, in lines and in bytes (one longer line is a piece of its own). */
export const CHUNK_LINES = 40;
export const CHUNK_BYTES = 3_000;
/** A piece smaller than this takes its neighbour in, when both fit. */
const JOIN_LINES = 10;
const JOIN_BYTES = 400;
/** Comment lines above a definition that go with it, at most. */
const COMMENT_LINES = 40;
/** A name or a heading is kept up to this many characters. */
const NAME_CHARS = 200;
const nameCut = (name: string): string => (name.length > NAME_CHARS ? name.slice(0, NAME_CHARS) : name);

/** At most this many characters of a line give words: a longer line is data. */
const LINE_CHARS = 4_000;
export const cutLine = (line: string): string => (line.length > LINE_CHARS ? line.slice(0, LINE_CHARS) : line);

export interface Chunk {
  /** Its first and last line in the file, from 1. */
  first: number;
  last: number;
  /** What it is, for a person: the definitions that start in it, the one it is inside, or its heading; "" when there is none. */
  title: string;
  /** The names and headings that start in it, whose words count more. */
  names: string[];
  /** A piece from the middle of a definition: the name of that. It counts as if it stood there once, so that the piece with its first line comes first. */
  inside?: string;
}

/** A line that is a comment, an attribute or a decorator: it belongs to the definition below it. */
const ABOVE = /^\s{0,200}(?:\/\/|\/\*|\*|#|@|--|<!--|"""|''')/;

/** Where a piece may start (lines from 0, in order, the first is 0), with the name of what starts there and the line that has it: a comment above can be longer than a piece. */
interface Start {
  at: number;
  name: string | null;
  named: number;
}

export function chunksOf(file: string, text: string): Chunk[] {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  if (!lines.length) return [];
  return isMarkdown(file) ? cut(lines, headings(text)) : code(file, text, lines);
}

const headings = (text: string): Start[] => sectionsOf(text).map((s) => ({ at: s.start - 1, named: s.start - 1, name: headingTitle(s.lines[0] ?? "") === null ? null : nameCut(s.heading) }));

function code(file: string, text: string, lines: readonly string[]): Chunk[] {
  const definitions = definitionsIn(file, text);
  const starts: Start[] = [];
  let before = 0;
  for (const d of [...definitions].sort((a, b) => a.line - b.line)) {
    let at = d.line - 1;
    if (at < before || at >= lines.length) continue; // the second name on a line
    const top = Math.max(before, at - COMMENT_LINES);
    while (at > top && ABOVE.test(lines[at - 1]!)) at--;
    starts.push({ at, name: nameCut(d.name), named: d.line - 1 });
    before = d.line;
  }
  const out = cut(lines, starts);
  // A piece from the middle of a long definition says which one it is in: the innermost that holds its first line.
  const byStart = [...definitions].sort((a, b) => a.line - b.line || b.end - a.end);
  const open: typeof byStart = [];
  let next = 0;
  for (const c of out) {
    while (next < byStart.length && byStart[next]!.line <= c.first) open.push(byStart[next++]!);
    while (open.length && open[open.length - 1]!.end < c.first) open.pop();
    if (c.names.length) continue;
    const around = open[open.length - 1];
    if (around) Object.assign(c, { title: nameCut(around.name), inside: nameCut(around.name) });
  }
  return out;
}

/** What a piece in the making holds. */
interface Part {
  first: number;
  last: number;
  bytes: number;
  names: string[];
}

const TITLE_NAMES = 3;
const linesOf = (p: Part): number => p.last - p.first + 1;
const fits = (a: Part, b: Part): boolean => linesOf(a) + linesOf(b) <= CHUNK_LINES && a.bytes + b.bytes <= CHUNK_BYTES;
const small = (p: Part): boolean => linesOf(p) < JOIN_LINES || p.bytes < JOIN_BYTES;

function cut(lines: readonly string[], starts: readonly Start[]): Chunk[] {
  const sizes = lines.map((l) => Buffer.byteLength(l, "utf-8") + 1);
  const at = starts[0]?.at === 0 ? starts : [{ at: 0, name: null, named: 0 }, ...starts];
  const parts: Part[] = [];
  for (const [i, s] of at.entries()) {
    const end = at[i + 1]?.at ?? lines.length;
    for (const p of split(lines, sizes, s.at, end)) {
      const part: Part = { ...p, names: s.name !== null && p.first <= s.named && s.named <= p.last ? [s.name] : [] };
      const last = parts[parts.length - 1];
      if (last && (small(last) || small(part)) && fits(last, part)) Object.assign(last, { last: part.last, bytes: last.bytes + part.bytes, names: [...last.names, ...part.names] });
      else parts.push(part);
    }
  }
  const blank = (p: Part): boolean => {
    for (let l = p.first; l <= p.last; l++) if (lines[l]!.trim()) return false;
    return true;
  };
  return parts
    .filter((p) => !blank(p))
    .map((p) => ({
      first: p.first + 1,
      last: p.last + 1,
      title: p.names.length > TITLE_NAMES ? `${p.names.slice(0, TITLE_NAMES).join(", ")} and ${p.names.length - TITLE_NAMES} more` : p.names.join(", "),
      names: p.names,
    }));
}

/** The lines from `from` up to `end`, cut where they are too many: behind the last blank line of the second half, else where the piece is full. */
function split(lines: readonly string[], sizes: readonly number[], from: number, end: number): Omit<Part, "names">[] {
  const out: Omit<Part, "names">[] = [];
  let first = from;
  while (first < end) {
    let bytes = 0;
    let last = first;
    let blank = -1;
    while (last < end && last - first < CHUNK_LINES && (last === first || bytes + sizes[last]! <= CHUNK_BYTES)) {
      bytes += sizes[last]!;
      if (!lines[last]!.trim()) blank = last;
      last++;
    }
    if (last < end && blank > first + (last - first) / 2) {
      for (let l = blank + 1; l < last; l++) bytes -= sizes[l]!;
      last = blank + 1;
    }
    out.push({ first, last: last - 1, bytes });
    first = last;
  }
  return out;
}
