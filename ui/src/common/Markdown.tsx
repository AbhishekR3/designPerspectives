/**
 * The one Markdown renderer of the UI: object notes, sticky notes, BMO's answers and (Wave 3) decision prose. The text
 * is parsed by `src/shared/markdown.ts` into plain data and built here as React elements only; nothing is ever set as
 * HTML, so a `<script>` or an `onerror=` in a note is shown as the text it is.
 *
 * Links: with `links` on, a link whose URL passed `safeLinkUrl` (http or https only) opens in a new tab with
 * `rel="noopener noreferrer nofollow"`. With `links` off (BMO's answers, COD-10: a URL BMO writes never becomes a link)
 * a link is shown as plain text: its text, then its URL in brackets, "text (https://...)" (just the URL when the text is
 * the URL itself).
 *
 * Stored files (Wave 16a): with `links` on (a person's own text: notes, sticky notes, decisions, reference notes) an image
 * of the project's store is shown and a file link opens the file. With `links` off they are plain text as well, an image
 * as its alt text and a file link as its text: nothing is fetched and no button is made, so what BMO writes opens nothing
 * past the citation check (an answer's cites lead to files through the chips of BmoAnswer.tsx only).
 */

import type { ReactNode } from "react";
import { MarkdownAttachment, MarkdownImage } from "./Attachments";
import { inlineMarkdown, inlineText, markdownBlocks, type MdInline } from "../../../src/shared/markdown";

export interface MarkdownProps {
  text: string;
  /** Make http and https links clickable, and show stored images and files. Off (BMO's text): a link is shown as
   *  "text (url)", an image as its alt text and a file link as its text, all plain text. */
  links: boolean;
  className?: string;
  "data-testid"?: string;
  /** The part of its place that this text is, for a way that leads to it (`common/spot.ts`). */
  part?: string;
}

function renderInline(nodes: MdInline[], links: boolean): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.type) {
      case "text":
        return n.text;
      case "br":
        return <br key={i} />;
      case "code":
        return <code key={i}>{n.text}</code>;
      case "strong":
        return <strong key={i}>{renderInline(n.children, links)}</strong>;
      case "em":
        return <em key={i}>{renderInline(n.children, links)}</em>;
      case "image":
        return links ? <MarkdownImage key={i} hash={n.hash} alt={n.alt} /> : n.alt;
      case "attachment":
        if (!links) return <span key={i}>{renderInline(n.children, links)}</span>;
        return (
          <MarkdownAttachment key={i} hash={n.hash} name={inlineText(n.children) || "file"}>
            {renderInline(n.children, links)}
          </MarkdownAttachment>
        );
      case "link": {
        if (links)
          return (
            <a key={i} href={n.href} target="_blank" rel="noopener noreferrer nofollow">
              {renderInline(n.children, links)}
            </a>
          );
        const label = inlineText(n.children);
        return label === n.href || `${label}/` === n.href ? n.href : <span key={i}>{[...renderInline(n.children, links), ` (${n.href})`]}</span>;
      }
    }
  });
}

/** One line of inline Markdown (emphasis, code, links, stored files), without blocks: for a statement or a title. */
export function MarkdownInline({ text, links }: { text: string; links: boolean }) {
  return <>{renderInline(inlineMarkdown(text), links)}</>;
}

/** A Markdown text as blocks: paragraphs, headings (level 3 to 6), lists and code. */
export function Markdown({ text, links, className, "data-testid": testId, part }: MarkdownProps) {
  const inline = (s: string) => renderInline(inlineMarkdown(s), links);
  return (
    <div className={className ? `md ${className}` : "md"} data-part={part} data-testid={testId}>
      {markdownBlocks(text).map((b, i) => {
        switch (b.type) {
          case "p":
            return <p key={i}>{inline(b.text)}</p>;
          case "h": {
            const H = `h${b.level}` as const;
            return <H key={i}>{inline(b.text)}</H>;
          }
          case "code":
            return (
              <pre key={i} className="md-code">
                <code>{b.text}</code>
              </pre>
            );
          case "ul":
            return (
              <ul key={i}>
                {b.items.map((it, j) => (
                  <li key={j}>{inline(it)}</li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={i} start={b.start}>
                {b.items.map((it, j) => (
                  <li key={j}>{inline(it)}</li>
                ))}
              </ol>
            );
        }
      })}
    </div>
  );
}
