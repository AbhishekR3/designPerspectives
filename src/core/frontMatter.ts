/**
 * The front matter grammar shared by the Markdown records dp keeps (decisions, reference notes). It is a
 * small fixed grammar, not YAML:
 *
 *   ---                              the first line of the file
 *   status: accepted                 `key: value`; a key is a letter, then letters, digits, `_` or `-`
 *   tags: [data, "a, b"]             `key: [a, b]`; items with a comma, `]` or `"` are double-quoted
 *   title: " leading space"          a value in double quotes is a JSON string
 *   deciders:                        a block list: `key:` then `  - item` lines (read, and written
 *     - Platform team                back as `[a, b]`)
 *   # a comment                      `#` lines and blank lines are kept as notes (see below)
 *   ---                              the closing line; everything after it is the body
 *
 * A key may appear once. Line ends are read as `\n` (a `\r\n` file is read, and written back with `\n`).
 *
 * Notes: a `#` line or a blank line inside the front matter is a note, kept with the key whose line it
 * followed (`after`; null before the first key) so a rewrite puts it back. On write, each note goes right
 * after its key's line; when that key is not written any more, after the nearest earlier key (in the
 * file's original order, `earlier`) that is written; else at the top. So an unchanged file read and
 * written again comes back byte for byte, and a comment stays next to the value it explains.
 */

/** A `#` comment line or blank line inside the front matter, kept so a rewrite writes it back. `after` is the key whose line it followed (null: before the first key). */
export interface FrontMatterNote {
  after: string | null;
  text: string;
  /** The keys above `after` in the file as read, nearest first: where the note goes when `after` is not written any more. */
  earlier?: string[];
}

/** `entries`: key and raw value text (block lists normalised to "[a, b]"), in file order. `body`: everything after the closing `---` line. */
export interface FrontMatter {
  entries: [string, string][];
  notes: FrontMatterNote[];
  body: string;
}

/** A front matter that does not follow the grammar. `line`: the 1-based line in the file (0 when not known). */
export class FrontMatterError extends Error {
  constructor(
    message: string,
    readonly line: number = 0,
  ) {
    super(message);
    this.name = "FrontMatterError";
  }
}

// ------------------------------------------------------------------ values

/** A carriage return ends a line when the file is read back, as a line feed does: written bare, the rest of the value would be a line of its own. */
function needsQuote(v: string, inList: boolean): boolean {
  return v === "" || /^\s|\s$|^["[]|[\r\n]/.test(v) || (inList && /[,\]"]/.test(v));
}

/** A scalar value as written: bare when it can be, a JSON string otherwise. */
export const scalar = (v: string): string => (needsQuote(v, false) ? JSON.stringify(v) : v);

/** A list value as written: `[a, b]`, items quoted when they need it. */
export const list = (vs: string[]): string => `[${vs.map((v) => (needsQuote(v, true) ? JSON.stringify(v) : v)).join(", ")}]`;

/** The text of a scalar value (a double-quoted value is read as a JSON string). */
export function parseScalar(raw: string): string {
  const v = raw.trim();
  if (!v.startsWith('"')) return v;
  try {
    const s = JSON.parse(v);
    if (typeof s === "string") return s;
  } catch {
    /* fall through */
  }
  throw new FrontMatterError(`the value ${v} is not a valid quoted text`);
}

/** The items of a list value `[a, b]`. */
export function parseList(raw: string): string[] {
  const v = raw.trim();
  if (!v.startsWith("[") || !v.endsWith("]")) throw new FrontMatterError(`"${v}" is not a list like [a, b]`);
  const inner = v.slice(1, -1);
  const out: string[] = [];
  let i = 0;
  while (i < inner.length) {
    while (inner[i] === " ") i++;
    if (i >= inner.length) break;
    if (inner[i] === '"') {
      // A JSON string: find its closing quote.
      let j = i + 1;
      while (j < inner.length && inner[j] !== '"') j += inner[j] === "\\" ? 2 : 1;
      out.push(parseScalar(inner.slice(i, j + 1)));
      i = j + 1;
      while (inner[i] === " ") i++;
      if (i < inner.length && inner[i] !== ",") throw new FrontMatterError(`unexpected text after a quoted value in ${v}`);
      i++;
    } else {
      const j = inner.indexOf(",", i);
      const item = (j < 0 ? inner.slice(i) : inner.slice(i, j)).trim();
      if (item) out.push(item);
      i = j < 0 ? inner.length : j + 1;
    }
  }
  return out;
}

// ------------------------------------------------------------------ split and join

const KEY_RE = /^([A-Za-z][A-Za-z0-9_-]*):(.*)$/;
const BLOCK_ITEM_RE = /^\s+- /;
const isNote = (line: string) => !line.trim() || line.trimStart().startsWith("#");

/** Split a file into its front matter and body. Throws `FrontMatterError`. */
export function splitFrontMatter(src: string): FrontMatter {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  if (lines[0] !== "---") throw new FrontMatterError('it must start with a "---" line', 1);
  const end = lines.indexOf("---", 1);
  if (end < 0) throw new FrontMatterError('the front matter has no closing "---" line', 1);
  const entries: [string, string][] = [];
  const notes: FrontMatterNote[] = [];
  const seen = new Set<string>();
  const at = (i: number) => lines[i] ?? "";
  for (let i = 1; i < end; i++) {
    const line = at(i);
    if (isNote(line)) {
      const keys = entries.map(([k]) => k).reverse();
      const note: FrontMatterNote = { after: keys[0] ?? null, text: line };
      if (keys.length > 1) note.earlier = keys.slice(1);
      notes.push(note);
      continue;
    }
    const km = KEY_RE.exec(line);
    if (!km) throw new FrontMatterError(`line ${i + 1} of the front matter is not "key: value"`, i + 1);
    const key = km[1]!;
    let value = km[2]!.trim();
    // A block list: "key:" followed by "  - item" lines.
    if (!value && i + 1 < end && BLOCK_ITEM_RE.test(at(i + 1))) {
      const items: string[] = [];
      while (i + 1 < end && BLOCK_ITEM_RE.test(at(i + 1))) {
        i++;
        try {
          items.push(parseScalar(at(i).replace(BLOCK_ITEM_RE, "")));
        } catch (e) {
          throw new FrontMatterError((e as Error).message, i + 1);
        }
      }
      value = list(items);
    }
    if (seen.has(key)) throw new FrontMatterError(`"${key}" appears twice in the front matter`, i + 1);
    seen.add(key);
    entries.push([key, value]);
  }
  return { entries, notes, body: lines.slice(end + 1).join("\n") };
}

/** The file text: `---`, the entries (`key: value`, the value as given) with the notes put back, `---`, a line end, then `body`. */
export function joinFrontMatter(entries: [string, string][], notes: FrontMatterNote[], body: string): string {
  const written = new Set(entries.map(([k]) => k));
  const top: string[] = [];
  const after = new Map<string, string[]>();
  for (const n of notes) {
    const key = [n.after, ...(n.earlier ?? [])].find((k) => k !== null && written.has(k)) ?? null;
    if (key === null) top.push(n.text);
    else after.set(key, [...(after.get(key) ?? []), n.text]);
  }
  const out = ["---", ...top];
  for (const [k, v] of entries) {
    out.push(v === "" ? `${k}:` : `${k}: ${v}`);
    const placed = after.get(k);
    if (placed) {
      out.push(...placed);
      after.delete(k); // a key written twice gets its notes once
    }
  }
  out.push("---");
  return `${out.join("\n")}\n${body}`;
}
