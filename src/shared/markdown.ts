/**
 * The small, safe Markdown of dp: object notes, sticky notes, BMO's answers and (Wave 3) decision prose. A pure parser
 * from text to plain data; the UI (`ui/src/common/Markdown.tsx`) builds React elements from that data and never sets
 * HTML. No Node or DOM imports, so the server and the UI share it.
 *
 * Blocks (`markdownBlocks`):
 * - paragraphs (lines up to a blank line; a line break inside a paragraph is kept as a `br`);
 * - bullet lists (`-`, `*`, `+`) and numbered lists (`1.` or `1)`; the first number is kept as `start`); an indented
 *   line right after an item continues it;
 * - headings: one to three `#` give level 3, four give 4, five give 5, six give 6 (a note never shows a heading larger
 *   than a panel's own titles);
 * - fenced code (three or more backticks or tildes; closed by a fence of the same character at least as long). An
 *   unclosed fence runs to the end of the text and is still code.
 *
 * Inline (`inlineMarkdown`, run on a paragraph, heading or list item):
 * - `code`, **strong** or __strong__, *emphasis*, nested (`**a *b* c**`, `***both***`); `\*` is a literal star;
 * - links `[text](url)`, kept only when `safeLinkUrl` accepts the URL (http or https only); otherwise the whole
 *   `[text](url)` stays literal text. Bare URLs are not made into links.
 * - a stored attachment (Wave 16a): `![alt](attachment:<hash>)` is an `image` node and `[text](attachment:<hash>)` an
 *   `attachment` node, where `<hash>` is exactly 64 lower-case hex digits, a file of the project's store. The node carries
 *   the hash only: the UI shows the file from the project's own store (GET /api/attachments/<hash>), never from a URL in
 *   the text. `attachmentRefsIn` lists the hashes a text refers to this way (what keeps a stored file from being removed).
 *
 * Everything else is text: raw HTML (`<script>`, `<img onerror=...>`) is shown as typed, every other image (`![alt](src)`,
 * any `src` that is not `attachment:<hash>`) stays its literal text, and an entity such as `&#106;` is not decoded.
 */

import { isLineEndCode, isSpaceCode } from "./text.js";

export type MdBlock =
  { type: "p"; text: string } | { type: "h"; level: 3 | 4 | 5 | 6; text: string } | { type: "ul"; items: string[] } | { type: "ol"; items: string[]; start?: number } | { type: "code"; text: string };

export type MdInline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "br" }
  | { type: "strong" | "em"; children: MdInline[] }
  /** `href` is the checked, normalised URL (http or https); `children` the link text. */
  | { type: "link"; href: string; children: MdInline[] }
  /** `![alt](attachment:<hash>)`: a stored image, shown from the project's store; `alt` is plain text. */
  | { type: "image"; hash: string; alt: string }
  /** `[text](attachment:<hash>)`: a stored file, opened from the project's store; `children` the link text. */
  | { type: "attachment"; hash: string; children: MdInline[] };

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** The start of a heading line: up to three spaces, one to six `#`, then a space, a tab or the end. */
const HEADING_START = /^ {0,3}(#{1,6})(?=[ \t]|$)/;
/** The start of a list item: white space, its marker (`-`, `*`, `+`, or a number and `.` or `)`), the spaces or tabs after it. */
const ITEM_START = /^\s*(?:([-*+])|(\d{1,9})[.)])[ \t]+/;

const isSpaceOrTab = (c: number): boolean => c === 32 || c === 9;

/** Whether `s` holds, from `from` on, a line break that `.` does not cross. */
function lineEndFrom(s: string, from: number): boolean {
  for (let i = from; i < s.length; i++) if (isLineEndCode(s.charCodeAt(i))) return true;
  return false;
}

// The three readers below give exactly what the older one-pattern readers gave, in time linear in the line: those patterns
// took time quadratic in a run of spaces or tabs inside the line (and the older list item one, before a U+2028 or U+2029).

/**
 * A heading line, as `/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/` read it: the number of `#`, and the text after the first run
 * of spaces and tabs with the spaces and tabs at its end dropped (undefined when nothing follows the `#`s). null for any
 * other line, and when a line break that `.` does not cross (U+2028, U+2029) follows the `#`s.
 */
function headingOf(line: string): { level: number; text: string | undefined } | null {
  const m = HEADING_START.exec(line);
  if (!m) return null;
  const level = m[1]!.length;
  let i = m[0].length;
  if (i === line.length) return { level, text: undefined };
  while (i < line.length && isSpaceOrTab(line.charCodeAt(i))) i++;
  if (lineEndFrom(line, i)) return null;
  let end = line.length;
  while (end > i && isSpaceOrTab(line.charCodeAt(end - 1))) end--;
  return { level, text: line.slice(i, end) };
}

/** `text` without a closing run of `#` and the spaces or tabs before it: `text.replace(/[ \t]+#+$/, "")`. */
function cutClosingHashes(text: string): string {
  let k = text.length;
  while (k > 0 && text.charCodeAt(k - 1) === 35) k--; // "#"
  if (k === text.length) return text;
  let w = k;
  while (w > 0 && isSpaceOrTab(text.charCodeAt(w - 1))) w--;
  return w === k ? text : text.slice(0, w);
}

/** A list item line, as `/^\s*(?:([-*+])|(\d{1,9})[.)])[ \t]+(.*)$/` read it: its bullet or its number, and its text; or null. */
function listItemOf(line: string): { bullet: string | undefined; number: string | undefined; text: string } | null {
  const m = ITEM_START.exec(line);
  if (!m || lineEndFrom(line, m[0].length)) return null;
  return { bullet: m[1], number: m[2], text: line.slice(m[0].length) };
}

/** The blocks of a text. Inline Markdown inside them is left as written; `inlineMarkdown` parses it. */
export function markdownBlocks(text: string): MdBlock[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: MdBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ type: "p", text: para.join("\n") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const mark = fence[1]!;
      const body: string[] = [];
      for (i++; i < lines.length; i++) {
        const close = FENCE.exec(lines[i]!);
        if (close && close[1]![0] === mark[0] && close[1]!.length >= mark.length && !lines[i]!.slice(close[0].length).trim()) break;
        body.push(lines[i]!);
      }
      out.push({ type: "code", text: body.join("\n") });
      continue;
    }
    const h = headingOf(line);
    if (h && (h.text ?? "").replace(/(^|[ \t])#+$/, "").trim()) {
      flush();
      const level = Math.max(3, h.level) as 3 | 4 | 5 | 6;
      out.push({ type: "h", level, text: cutClosingHashes(h.text!).trim() });
      continue;
    }
    const li = listItemOf(line);
    if (li) {
      flush();
      const last = out[out.length - 1];
      if (li.bullet) {
        if (last && last.type === "ul") last.items.push(li.text);
        else out.push({ type: "ul", items: [li.text] });
      } else {
        if (last && last.type === "ol") last.items.push(li.text);
        else {
          const start = Number(li.number);
          out.push(start === 1 ? { type: "ol", items: [li.text] } : { type: "ol", items: [li.text], start });
        }
      }
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    // A line that continues a list item (indented) joins it.
    const last = out[out.length - 1];
    if (!para.length && last && (last.type === "ul" || last.type === "ol") && /^\s+\S/.test(line)) {
      last.items[last.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

/**
 * The URL a link may open, or null. Only an absolute `http://` or `https://` URL that `new URL` accepts, with no
 * whitespace or control characters anywhere (so `java\tscript:`, `&#106;avascript:`, `data:`, relative and
 * protocol-relative `//host` URLs are all refused). Returns the normalised `href`.
 */
export function safeLinkUrl(url: string): string | null {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f-\u009f\u00a0\u1680\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\ufeff]/.test(url)) return null;
  if (!/^https?:\/\//i.test(url)) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  return u.href;
}

/** The target of a stored attachment: `attachment:` and 64 lower-case hex digits, nothing else. */
const ATTACHMENT_TARGET = /^attachment:([0-9a-f]{64})$/;
/** The hash of a stored attachment's target, or null. */
const attachmentHashOf = (target: string): string | null => ATTACHMENT_TARGET.exec(target)?.[1] ?? null;

/** Characters a backslash makes literal. */
const ESCAPABLE = "\\`*_{}[]()#+-.!<>|~";
// Sticky patterns, tried at the current position. Bounded lengths keep a long note linear enough.
/** `[text](url)`: text without brackets, URL without spaces (one level of parentheses allowed). */
const LINK = /\[([^[\]\n]{0,1000})\]\(([^\s()]{0,2000}(?:\([^\s()]{0,2000}\)[^\s()]{0,2000})*)\)/y;
const STRONG_STAR = /\*\*(?=\S)([\s\S]{0,4000}?\S)\*\*(?!\*)/y;
const STRONG_UNDER = /__(?=[^\s_])([\s\S]{0,4000}?[^\s_])__(?![_\p{L}\p{N}])/uy;
const EM_STAR = /\*(?=[^\s*])([\s\S]{0,4000}?[^\s*])\*(?!\*)/y;
const SPECIAL = /[\\`![*_\n]/g;
const WORD = /[\p{L}\p{N}]/u;
/** Deeper nesting than this is shown as text. */
const MAX_DEPTH = 8;

const at = (re: RegExp, text: string, i: number): RegExpExecArray | null => {
  re.lastIndex = i;
  return re.exec(text);
};
const runAt = (text: string, i: number): string => {
  let j = i;
  while (text[j] === text[i]) j++;
  return text.slice(i, j);
};

/**
 * Whether a code span's text has one space at each end around something that is not white space, the padding that is then
 * dropped: exactly `/^ .*\S.* $/.test(body)` (no line break that `.` does not cross), in linear time.
 */
function paddedCode(body: string): boolean {
  const n = body.length;
  if (n < 3 || body.charCodeAt(0) !== 32 || body.charCodeAt(n - 1) !== 32) return false;
  let shown = false;
  for (let i = 1; i < n - 1; i++) {
    const c = body.charCodeAt(i);
    if (isLineEndCode(c)) return false;
    if (!isSpaceCode(c)) shown = true;
  }
  return shown;
}

/** The inline Markdown of one block's text. */
export function inlineMarkdown(text: string): MdInline[] {
  return parseInline(text, 0, true);
}

function parseInline(text: string, depth: number, allowLinks: boolean): MdInline[] {
  const out: MdInline[] = [];
  let buf = "";
  const push = (node: MdInline) => {
    if (buf) out.push({ type: "text", text: buf });
    buf = "";
    out.push(node);
  };
  let i = 0;
  while (i < text.length) {
    SPECIAL.lastIndex = i;
    const found = SPECIAL.exec(text);
    const next = found ? found.index : text.length;
    if (next > i) {
      buf += text.slice(i, next);
      i = next;
      continue;
    }
    const c = text[i]!;
    if (c === "\n") {
      push({ type: "br" });
      i++;
    } else if (c === "\\") {
      const n = text[i + 1];
      const lit = n !== undefined && ESCAPABLE.includes(n);
      buf += lit ? n : c;
      i += lit ? 2 : 1;
    } else if (c === "`") {
      const run = runAt(text, i);
      // The closing run must be exactly as long (not part of a longer run).
      let end = text.indexOf(run, i + run.length);
      while (end >= 0 && text[end + run.length] === "`") end = text.indexOf(run, runAt(text, end).length + end);
      if (end >= 0) {
        let body = text.slice(i + run.length, end).replace(/\n/g, " ");
        if (paddedCode(body)) body = body.slice(1, -1);
        push({ type: "code", text: body });
        i = end + run.length;
      } else {
        buf += run;
        i += run.length;
      }
    } else if (c === "!") {
      // Only a stored attachment is shown as an image. Any other `![alt](src)` stays its literal text, and its inner
      // `[alt](src)` is no link either.
      const img = text[i + 1] === "[" ? at(LINK, text, i + 1) : null;
      const hash = img && allowLinks && depth < MAX_DEPTH ? attachmentHashOf(img[2]!) : null;
      if (img && hash) push({ type: "image", hash, alt: inlineText(parseInline(img[1]!, depth + 1, false)) });
      else buf += img ? `!${img[0]}` : c;
      i += img ? 1 + img[0].length : 1;
    } else if (c === "[") {
      const m = at(LINK, text, i);
      const ok = m && allowLinks && depth < MAX_DEPTH;
      const hash = ok ? attachmentHashOf(m[2]!) : null;
      const href = ok && !hash ? safeLinkUrl(m[2]!) : null;
      if (m && hash) push({ type: "attachment", hash, children: parseInline(m[1]!, depth + 1, false) });
      else if (m && href) push({ type: "link", href, children: parseInline(m[1]!, depth + 1, false) });
      else buf += m ? m[0] : c;
      i += m ? m[0].length : 1;
    } else {
      // "*" or "_"
      const strong = c === "*" ? at(STRONG_STAR, text, i) : i > 0 && WORD.test(text[i - 1]!) ? null : at(STRONG_UNDER, text, i);
      const m = strong ?? (c === "*" ? at(EM_STAR, text, i) : null);
      if (m && depth < MAX_DEPTH) {
        push({ type: strong ? "strong" : "em", children: parseInline(m[1]!, depth + 1, allowLinks) });
        i += m[0].length;
      } else {
        const run = runAt(text, i);
        buf += run;
        i += run.length;
      }
    }
  }
  if (buf) out.push({ type: "text", text: buf });
  return out;
}

/** The plain text of inline nodes (a link's text without its URL, an image's alt text, a line break as "\n"). */
export function inlineText(nodes: MdInline[]): string {
  return nodes.map((n) => (n.type === "br" ? "\n" : n.type === "text" || n.type === "code" ? n.text : n.type === "image" ? n.alt : inlineText(n.children))).join("");
}

/** The hashes of the stored files a text refers to (`![alt](attachment:<hash>)` and `[text](attachment:<hash>)`, read as
 *  the parser reads them: not inside code), each once, in order of first use. */
export function attachmentRefsIn(text: string): string[] {
  const out = new Set<string>();
  const walk = (nodes: MdInline[]): void => {
    for (const n of nodes) {
      if (n.type === "image" || n.type === "attachment") out.add(n.hash);
      if (n.type === "strong" || n.type === "em" || n.type === "link" || n.type === "attachment") walk(n.children);
    }
  };
  if (!text.includes("attachment:")) return [];
  for (const b of markdownBlocks(text)) {
    if (b.type === "p" || b.type === "h") walk(inlineMarkdown(b.text));
    else if (b.type === "ul" || b.type === "ol") for (const item of b.items) walk(inlineMarkdown(item));
  }
  return [...out];
}
