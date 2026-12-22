/**
 * Key code as text (Wave 5a, COD-15), pure: an entry's label, the name a search line pins, what a line's Pin keeps, an entry's
 * check in words, and when two entries are the same. Used by the Key code section and the BMO sheet's proposed rows.
 */

import { CODE_SEARCH_LINE_CHARS, type CodeSearchLine, type KeyCodeCheck, type KeyCodeEntry } from "../../../src/shared/types.js";

/** The rule the server applies to a pinned name (`isKeyCodeName`): identifier characters joined by ".", "::" or "#", at most 120. */
const NAME_RULE = /^[\p{L}\p{N}_$]+(?:(?:\.|::|#)[\p{L}\p{N}_$]+)*$/u;
const NAME_MAX = 120;
/** One identifier character (one code point). */
const IDENT = /^[\p{L}\p{N}_$]$/u;

/** "path" or "path: name (line N)". */
export const keyCodeLabel = (e: KeyCodeEntry): string => (e.name ? `${e.path}: ${e.name}${e.line ? ` (line ${e.line})` : ""}` : e.path);

/** The same pinned thing: the same path and name (the line is where it was, not what it is). */
export const sameEntry = (a: KeyCodeEntry, b: KeyCodeEntry): boolean => a.path === b.path && (a.name ?? "") === (b.name ?? "");

/**
 * The name to pin from a search line: the whole identifier around the match, so a match that is part of a longer name pins
 * the longer name (the check looks for whole names). None when it does not pass the name rule, or when it touches an edge of
 * a shown text that was cut (`CODE_SEARCH_LINE_CHARS`), where it may be longer than shown.
 */
export function nameAt(line: CodeSearchLine): string | undefined {
  const t = line.text;
  const [a, b] = line.at;
  if (!(a >= 0 && b > a && b <= t.length)) return undefined;
  // The code point that ends at i, and the one that starts at i (a letter outside the BMP is two UTF-16 units).
  const before = (i: number) => (i >= 2 && /[\uDC00-\uDFFF]/.test(t[i - 1]!) && /[\uD800-\uDBFF]/.test(t[i - 2]!) ? t.slice(i - 2, i) : t.slice(i - 1, i));
  const after = (i: number) => String.fromCodePoint(t.codePointAt(i)!);
  let from = a;
  let to = b;
  while (from > 0 && IDENT.test(before(from))) from -= before(from).length;
  while (to < t.length && IDENT.test(after(to))) to += after(to).length;
  // A cut text is CODE_SEARCH_LINE_CHARS long, or one or two shorter: the cut keeps whole characters, so it may drop one
  // UTF-16 unit at each edge (codeSearch.ts `cutAround`). A shorter text is a whole line.
  if (t.length >= CODE_SEARCH_LINE_CHARS - 2 && (from === 0 || to === t.length)) return undefined;
  const name = t.slice(from, to);
  return name.length <= NAME_MAX && NAME_RULE.test(name) ? name : undefined;
}

/**
 * What a search line's Pin keeps: the name around the match, at that line. None when no name can be taken there (`nameAt`): a
 * line without a name would be kept as the file with a line nobody sees or checks, and the file's own Pin covers the file.
 */
export function linePin(path: string, line: CodeSearchLine): KeyCodeEntry | null {
  const name = nameAt(line);
  return name ? { path, name, line: line.line } : null;
}

/**
 * An entry's check as the Key code section shows it: a problem with "Warning: " before it; a moved line and a file dp did not
 * check in the server's own words (which say "Not checked: ..." themselves); a found entry as "Found" with its line. A line
 * that looks like the name's definition is said too.
 */
export function checkLine(check: KeyCodeCheck): { text: string; warn: boolean } {
  if (check.status === "ok") return { text: `Found${check.line ? ` at line ${check.line}` : ""}${check.def ? ", looks like the definition" : ""}.`, warn: false };
  if (check.status === "moved" && check.def) return { text: `${check.text.replace(/\.$/, "")}, looks like the definition.`, warn: false };
  if (check.status === "moved" || check.status === "not-checked") return { text: check.text, warn: false };
  return { text: `Warning: ${check.text}`, warn: true };
}
