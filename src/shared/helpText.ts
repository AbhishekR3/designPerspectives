/**
 * A section of dp's own help (src/assistant/help.ts) made ready to read in the help card: what is Markdown, what is a table and what
 * is plain text, and the excerpt of a search result as plain text. The docs are wrapped at a fixed width, link to files of the
 * repository and hold tables; the small Markdown of dp (markdown.ts) keeps line breaks, links only to the web and knows no table. Pure:
 * the server (the excerpt) and the UI (the opened section) share it. What `dp help` and BMO print is made elsewhere (helpSnippet.ts).
 */

import { inlineMarkdown, inlineText, markdownBlocks, type MdBlock } from "./markdown.js";

export type HelpBlock =
  /** Text for the project's Markdown renderer: one line per paragraph and list item, no link into the repository, no table. */
  | { type: "md"; text: string }
  /** The cells hold inline Markdown. */
  | { type: "table"; head: string[]; rows: string[][] }
  /** Not Markdown: a paragraph of a command's help, or a hint of the help card itself. */
  | { type: "text"; text: string };

const FENCE = /^(\s*)(`{3,}|~{3,})/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/;
/** A code span, which is left as it is, or a link or image: its text (code spans allowed in it) and its target. */
const CODE_OR_LINK = /(`+)(?!`)[^]*?[^`]\1(?!`)|!?\[((?:[^[\]`\n]|`[^`\n]*`)*)\]\(([^()\s]*)\)/g;

/** A link that is not a web address leads to a file of the repository, which the page cannot open: its text stands alone. */
const webLinksOnly = (text: string): string => text.replace(CODE_OR_LINK, (all: string, ticks: string | undefined, label: string, target: string) => (ticks || /^https?:/i.test(target) ? all : label));

/** The cells of a table row; `\|` is a bar inside a cell. */
const cellsOf = (line: string): string[] =>
  line
    .trim()
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((c) => webLinksOnly(c.trim().replaceAll("\\|", "|")));

/** One block of Markdown as text again, a wrapped paragraph on one line. */
function blockText(b: MdBlock): string {
  switch (b.type) {
    case "p":
      return webLinksOnly(
        b.text
          .split("\n")
          .map((l) => l.trim())
          .join(" "),
      );
    case "h":
      return `${"#".repeat(b.level)} ${webLinksOnly(b.text)}`;
    case "ul":
      return b.items.map((it) => `- ${webLinksOnly(it)}`).join("\n");
    case "ol":
      return b.items.map((it, i) => `${(b.start ?? 1) + i}. ${webLinksOnly(it)}`).join("\n");
    case "code": {
      const longest = Math.max(2, ...[...b.text.matchAll(/`+/g)].map((m) => m[0].length));
      const fence = "`".repeat(longest + 1);
      return `${fence}\n${b.text}\n${fence}`;
    }
  }
}

const literal = (s: string): string => s.replace(/[\\`*_[\]!]/g, "\\$&");
const asCode = (s: string): string => (s.includes("`") ? literal(s) : `\`${s}\``);

/** The help of a command, printed for a terminal (`cliHelpOf`): paragraphs and two columns (an option, what it does), both wrapped at a fixed width. */
function commandBlocks(text: string): HelpBlock[] {
  const out: HelpBlock[] = [];
  for (const line of text.split("\n")) {
    const last = out[out.length - 1];
    const row = /^ {2}(\S.*?)(?: {2,}(\S.*))?$/.exec(line);
    if (row) {
      const cells = [asCode(row[1]!), literal(row[2] ?? "")];
      if (last?.type === "table") last.rows.push(cells);
      else out.push({ type: "table", head: ["", ""], rows: [cells] });
    } else if (last?.type === "table" && /^\s+\S/.test(line)) last.rows[last.rows.length - 1]![1] += ` ${literal(line.trim())}`;
    else if (last?.type === "text" && last.text && line.trim()) last.text += ` ${line.trim()}`;
    else out.push({ type: "text", text: line.trim() }); // a blank line ends the paragraph
  }
  return out.filter((b) => b.type !== "text" || b.text);
}

/** A section's text in blocks to show, in order. `file`: where the section is from (`HelpSection.file`). */
export function helpBlocks(file: string, text: string): HelpBlock[] {
  if (!text.trim()) return [];
  if (file === "cli") return commandBlocks(text);
  if (file === "ui") return [{ type: "text", text }];
  const out: HelpBlock[] = [];
  let md: string[] = [];
  const flush = () => {
    const t = markdownBlocks(md.join("\n")).map(blockText).join("\n\n");
    if (t) out.push({ type: "md", text: t });
    md = [];
  };
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let fence: string | null = null;
  let indent = ""; // of the open fence: code inside a list is indented, and its text starts where the fence does
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const [, blanks = "", mark] = FENCE.exec(line) ?? [];
    if (mark && fence === null) [fence, indent] = [mark, blanks];
    else if (mark && fence !== null && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    if (fence === null && !mark && TABLE_ROW.test(line) && TABLE_RULE.test(lines[i + 1] ?? "")) {
      flush();
      const rows: string[][] = [];
      let end = i + 2;
      while (end < lines.length && TABLE_ROW.test(lines[end]!)) rows.push(cellsOf(lines[end++]!));
      out.push({ type: "table", head: cellsOf(line), rows });
      i = end - 1;
    } else md.push(fence !== null || mark ? (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart()) : line);
  }
  flush();
  return out;
}

const plain = (s: string): string => inlineText(inlineMarkdown(s)).replace(/\s+/g, " ").trim();

/** The pieces an excerpt is taken from, as plain text: a paragraph, a list item, a line of code, a table row ("Draft: A copy of ..."). */
function pieces(blocks: readonly HelpBlock[]): string[] {
  const linesOf = (t: string) => t.split("\n").map((l) => l.trim());
  return blocks
    .flatMap((b): string[] => {
      if (b.type === "table") return b.rows.map(([first = "", ...rest]) => [plain(first), rest.map(plain).filter(Boolean).join(" · ")].filter(Boolean).join(": "));
      if (b.type === "text") return [b.text];
      return markdownBlocks(b.text).flatMap((m) => (m.type === "code" ? linesOf(m.text) : m.type === "ul" || m.type === "ol" ? m.items.map(plain) : [plain(m.text)]));
    })
    .filter(Boolean);
}

/** The excerpt of a search result as plain text: the first piece that `matches`, else the first one, cut at a word to `max` characters. */
export function helpExcerpt(file: string, text: string, matches: (piece: string) => boolean, max = 140): string {
  const all = pieces(helpBlocks(file, text));
  const one = all.find(matches) ?? all[0] ?? "";
  if (one.length <= max) return one;
  const cut = one.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s·]+$/, "")}…`;
}

/** The longest section text an answer of the help search holds. */
export const HELP_TEXT_MAX = 12_000;

/** A section's text for the answer: whole, or up to the last line end within `max` characters and marked as cut. */
export function boundedText(text: string, max = HELP_TEXT_MAX): { text: string; textCut?: true } {
  if (text.length <= max) return { text };
  const end = text.lastIndexOf("\n", max);
  return { text: text.slice(0, end > 0 ? end : max).trimEnd(), textCut: true };
}
