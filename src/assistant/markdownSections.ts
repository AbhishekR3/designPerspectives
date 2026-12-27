/** Splits a Markdown text at its headings, for the doc sections of a context pack and for the word index. Pure, and linear in the text whatever it holds. */

export interface MarkdownSection {
  /** The heading as text; "(top of the file)" for what stands before the first one. */
  heading: string;
  /** Its first line in the file, from 1. */
  start: number;
  lines: string[];
}

const isSpace = (ch: string): boolean => /\s/.test(ch);
const isLineEnd = (ch: string): boolean => ch === "\n" || ch === "\r" || ch === "\u2028" || ch === "\u2029";

/**
 * The title of a Markdown heading line, exactly what `/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/` captures (untrimmed), or null
 * when the line is not a heading; in linear time. That pattern backtracks in cubic time on a long run of spaces, so a
 * Markdown file in the code folder could hold the server for minutes (found by the Wave 4 security review).
 */
export function headingTitle(line: string): string | null {
  const n = line.length;
  let i = 0;
  while (i < n && isSpace(line[i]!)) i++;
  if (i > 3) return null;
  let h = i;
  while (h < n && line[h] === "#") h++;
  if (h - i < 1 || h - i > 6) return null;
  let p = h;
  while (p < n && isSpace(line[p]!)) p++;
  if (p === h) return null;
  if (p === n) {
    // Only spaces after the hashes: the pattern gives back spaces until its title (one character) is not a line end.
    for (let q = n - 1; q > h; q--) if (!isLineEnd(line[q]!)) return line[q]!;
    return null;
  }
  // The title runs to where the longest closing part (spaces, hashes, spaces) starts, and is at least one character.
  let e = n;
  while (e > p && isSpace(line[e - 1]!)) e--;
  while (e > p && line[e - 1] === "#") e--;
  while (e > p && isSpace(line[e - 1]!)) e--;
  const title = line.slice(p, Math.max(e, p + 1));
  for (const ch of title) if (isLineEnd(ch)) return null;
  return title;
}

/** The sections of a Markdown text: a heading and the lines up to the next heading (headings inside code fences do not count). */
export function sectionsOf(text: string): MarkdownSection[] {
  const all = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  const out: MarkdownSection[] = [];
  let cur: MarkdownSection = { heading: "(top of the file)", start: 1, lines: [] };
  let fence: string | null = null;
  all.forEach((l, i) => {
    const f = /^\s{0,3}(```|~~~)/.exec(l);
    if (f) fence = fence === null ? f[1]! : fence === f[1] ? null : fence;
    const title = fence === null && !f ? headingTitle(l) : null;
    if (title !== null) {
      if (cur.lines.some((x) => x.trim())) out.push(cur);
      cur = { heading: title.trim(), start: i + 1, lines: [l] };
    } else cur.lines.push(l);
  });
  if (cur.lines.some((x) => x.trim())) out.push(cur);
  return out;
}
