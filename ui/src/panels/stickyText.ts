/** The words of a sticky note's row in the panels' list (StickyList.tsx), pure. */

import { inlineMarkdown, inlineText, markdownBlocks } from "../../../src/shared/markdown.js";

const MAX = 70;

/** The first line of the note as it reads, without its Markdown marks, cut at 70 characters. "" for an empty note. */
export function firstLine(text: string): string {
  for (const b of markdownBlocks(text)) {
    for (const part of b.type === "ul" || b.type === "ol" ? b.items : [b.text]) {
      const plain = b.type === "code" ? part : inlineText(inlineMarkdown(part));
      const line = plain
        .split("\n")
        .find((l) => l.trim())
        ?.trim();
      if (line) return line.length > MAX ? `${line.slice(0, MAX)}…` : line;
    }
  }
  // A picture without a description, for example.
  return text.trim() ? "(no text)" : "";
}
