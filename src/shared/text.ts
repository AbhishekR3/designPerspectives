/**
 * Plain-text trims in time linear in the text: index loops, no backtracking pattern. Each gives exactly what the older
 * pattern it replaces gave (named in its comment); a long run of white space or line feeds costs one pass. Pure: the
 * server and the UI share them.
 */

const LF = 10;
const WS = /\s/;

/** Whether the UTF-16 code unit `c` is white space as `\s` and `String.prototype.trim` read it (line breaks included). */
export function isSpaceCode(c: number): boolean {
  if (c < 128) return c === 32 || (c >= 9 && c <= 13);
  return WS.test(String.fromCharCode(c));
}

/** Whether `c` ends a line as `.` reads it: `.` matches every code unit but these four. */
export const isLineEndCode = (c: number): boolean => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;

/**
 * A sample's trim (a relationship's or a stage's, RUN-01): the blank lines at the start dropped (the white space up to and
 * including the last line feed before the first other character; the indent of the first line is kept), and the white
 * space at the end. Exactly `raw.replace(/^\s*\n|\n\s*$/g, "").replace(/\s+$/, "")`.
 */
export function trimSample(raw: string): string {
  const lead = raw.length - raw.trimStart().length;
  let start = 0;
  for (let i = lead - 1; i >= 0; i--) {
    if (raw.charCodeAt(i) === LF) {
      start = i + 1;
      break;
    }
  }
  return (start ? raw.slice(start) : raw).trimEnd();
}

/** Line feeds at both ends dropped, and nothing else: exactly `s.replace(/^\n+|\n+$/g, "")`. */
export function trimNewlines(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s.charCodeAt(start) === LF) start++;
  while (end > start && s.charCodeAt(end - 1) === LF) end--;
  return start === 0 && end === s.length ? s : s.slice(start, end);
}

/** Line feeds at the end dropped, and nothing else: exactly `s.replace(/\n+$/, "")`. */
export function trimTrailingNewlines(s: string): string {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === LF) end--;
  return end === s.length ? s : s.slice(0, end);
}

/**
 * Whether the label of a line says nothing about what flows: none, or the "Uses", "Uses 2", ... that dp fills in for a new line
 * (MOD-16). A label that is no text, which only a file edited by hand holds, does not count as saying nothing.
 */
export const saysNothing = (label: unknown): boolean => (typeof label === "string" ? /^(uses( \d+)?)?$/i.test(label.trim()) : label === undefined || label === null);

/** `text` on one line: every kind of line break is a space. */
export const withoutLineBreaks = (text: string): string => text.replace(/\r\n?|[\n\u0085\u2028\u2029]/g, " ");

/** Text for one cell of a Markdown table, at most `max` characters of it. Every kind of line break is a space: one would end the row. */
export const markdownCell = (text: string, max = 300): string => withoutLineBreaks(text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|")).replace(/</g, "&lt;").slice(0, max);

/**
 * A text as the entries of a role's "Cannot see" list and the tags of an element are compared (SEC-04): one form for each character (NFKC),
 * no case, one space for each run of white space, none at the ends or beside a colon.
 */
export function asTag(text: string): string {
  const folded = text.normalize("NFKC").toUpperCase().toLowerCase();
  return folded.split(/\s+/).filter(Boolean).join(" ").replace(/ ?: ?/g, ":");
}
