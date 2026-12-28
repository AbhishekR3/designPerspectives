/**
 * The statements of a checked BMO answer with their chips (Wave 1), for every place that shows them. Everything is plain text in React
 * elements. A chip follows only the target the server resolved from the material that was sent (never a string of the model's), and is a
 * button that moves inside dp: no link is made from the answer.
 */

import { Fragment, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { BmoCheckedCite, BmoCiteTarget, BmoCitedAnswer, BmoStatement } from "../types";
import { chipLabel } from "./bmoChatText";
import { useAttachmentOpener } from "./Attachments";
import { MarkdownInline } from "./Markdown";

/** The places a chip can lead (an answer's cite or a command's chip). */
export interface ChipHandlers {
  /** Show an element or relationship on the diagram. */
  onReveal?(id: string): void;
  /** Whether the version shown has this element or relationship; where it is given, a chip of one that is gone says so and leads nowhere. */
  has?(id: string): boolean;
  /** Open a code file, at the cited lines. */
  onOpenFile?(path: string, lines?: { from: number; to: number }): void;
  /** Open the decisions page at one decision. */
  onOpenDecision?(id: string): void;
  /** Show a comment thread in the discussion (REC-03). */
  onOpenComment?(id: string): void;
  /** Open the diagram that holds a sticky note and show the note there. */
  onOpenSticky?(diagram: string, id: string): void;
  /** Open the help card on a section of dp's own docs. */
  onOpenDoc?(id: string, heading: string): void;
  /** Open an attached file of the project's store (the answer opens its own viewer when this is not given). */
  onOpenAttachment?(a: { hash: string; name: string }): void;
}

/** What a chip does when pressed, or null when nothing can open it here. */
export function chipAction(t: BmoCiteTarget | undefined, h: ChipHandlers): (() => void) | null {
  if (!t) return null;
  if (t.to === "object") return h.onReveal ? () => h.onReveal!(t.id) : null;
  if (t.to === "file") return h.onOpenFile ? () => h.onOpenFile!(t.path, { from: t.from, to: t.to_ }) : null;
  if (t.to === "decision") return h.onOpenDecision ? () => h.onOpenDecision!(t.id) : null;
  if (t.to === "comment") return h.onOpenComment ? () => h.onOpenComment!(t.id) : null;
  if (t.to === "sticky") return h.onOpenSticky ? () => h.onOpenSticky!(t.diagram, t.id) : null;
  if (t.to === "doc") return h.onOpenDoc ? () => h.onOpenDoc!(t.id, t.heading) : null;
  if (t.to === "attachment") return t.hash && h.onOpenAttachment ? () => h.onOpenAttachment!({ hash: t.hash!, name: t.name }) : null;
  return null;
}

export function chipTitle(t: BmoCiteTarget | undefined): string | undefined {
  if (!t) return undefined;
  if (t.to === "object") return `Show ${t.name} on the diagram`;
  if (t.to === "file") return `Open ${t.path}`;
  if (t.to === "decision") return `Open the decision: ${t.title}`;
  if (t.to === "comment") return "Show the comment thread";
  if (t.to === "sticky") return "Show the sticky note on its diagram";
  if (t.to === "doc") return `Open the help: ${t.heading}`;
  if (t.to === "attachment") return `Attached file ${t.name}`;
  return undefined;
}

type AnswerTarget = Extract<BmoCiteTarget, { to: "answer" }>;

/** Scroll to a part's statement and focus it; false when it is not on screen (folded away, or not in this list). */
function goToStatement(ref: string): boolean {
  const el = document.querySelector<HTMLElement>(`[data-answer-ref="${CSS.escape(ref)}"]`);
  if (!el || el.closest("details:not([open])")) return false;
  el.scrollIntoView({ block: "nearest" });
  el.focus();
  return true;
}

/** A statement's inline Markdown; links off, so a URL in an answer is never a link (COD-10). */
const inline = (s: string): ReactNode => <MarkdownInline text={s} links={false} />;

/**
 * `statement` draws one statement of the answer as a list item; `dialog` belongs beside it (the viewer of an attached file).
 * `scope` and `part`: a part of a split question, whose statements the combined answer's chips can find.
 */
export function useBmoStatements(
  answer: BmoCitedAnswer,
  handlers: ChipHandlers,
  { scope, part, after }: { scope?: string; part?: number; /** Said or offered at the end of a statement. */ after?(s: BmoStatement): ReactNode } = {},
) {
  const { onReveal, has, onOpenFile, onOpenDecision, onOpenComment, onOpenSticky, onOpenDoc, onOpenAttachment } = handlers;
  const opener = useAttachmentOpener();
  const openAttachment = onOpenAttachment ?? ((a: { hash: string; name: string }) => void opener.open(a));
  // A part's statements that were not on screen when their chip was pressed: shown under it instead.
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  // The combine turn numbers the statements of a part over those it was given, from 1.
  const numbered = answer.shown.filter((s) => s.text.trim());

  const chip = (c: BmoCheckedCite, key: number): ReactNode => {
    const t = c.target;
    const label = chipLabel(c);
    if (!c.ok) {
      return (
        <span key={key} className="bmo-cite bad" data-testid="bmo-cite-bad">
          {label} <span className="muted">{c.problem ?? "does not hold"}</span>
        </span>
      );
    }
    if (t?.to === "object" && has && !has(t.id))
      return (
        <span key={key} className="bmo-cite plain" data-testid="bmo-cite-gone">
          {label} <span className="muted">not in this version</span>
        </span>
      );
    const go = chipAction(t, { onReveal, onOpenFile, onOpenDecision, onOpenComment, onOpenSticky, onOpenDoc, onOpenAttachment: openAttachment });
    if (!go)
      return (
        <span key={key} className="bmo-cite plain" title={chipTitle(t)}>
          {label}
        </span>
      );
    const title = chipTitle(t);
    return (
      <button key={key} type="button" className="chip bmo-cite" onClick={go} title={title} data-testid="bmo-cite" data-cite-to={t?.to}>
        {label}
      </button>
    );
  };

  /** A cite of a statement of an earlier part: a chip that leads there, and that statement's own cites behind it. */
  const answerChip = (t: AnswerTarget, key: string): ReactNode => {
    const open = unfolded.has(key);
    const press = () => {
      if (!open && goToStatement(`${scope ?? ""}:${t.part}.${t.statement}`)) return;
      setUnfolded((u) => {
        const next = new Set(u);
        if (!next.delete(key)) next.add(key);
        return next;
      });
    };
    return (
      <Fragment key={key}>
        <button type="button" className="chip bmo-cite" onClick={press} aria-expanded={open} data-testid="bmo-cite" data-cite-to="answer">
          Part {t.part}, statement {t.statement}
        </button>
        {open && (
          <span className="bmo-cite-part small" data-testid="bmo-turns-cited">
            {inline(t.text)} {t.cites.map(chip)}
          </span>
        )}
      </Fragment>
    );
  };

  const cites = (s: BmoStatement): ReactNode => {
    // The first cites behind the parts' statements, each once.
    const behind = new Map<string, BmoCheckedCite>();
    for (const c of s.cites) if (c.ok && c.target?.to === "answer") for (const o of c.target.cites) if (o.ok) behind.set(chipLabel(o), o);
    return (
      <span className="bmo-cites">
        {" "}
        {s.cites.map((c, i) => (c.ok && c.target?.to === "answer" ? answerChip(c.target, `${s.index}:${i}`) : chip(c, i)))}
        {[...behind.values()].map((c, i) => chip(c, s.cites.length + i))}
      </span>
    );
  };

  const statement = (s: BmoStatement): ReactNode => (
    <li
      key={s.index}
      className={`bmo-statement ${s.status}`}
      data-testid="bmo-statement"
      data-status={s.status}
      {...(part !== undefined && s.text.trim() ? { "data-answer-ref": `${scope ?? ""}:${part}.${numbered.indexOf(s) + 1}`, tabIndex: -1 } : {})}
    >
      <span>{inline(s.text)}</span>
      {s.status === "partly-cited" && <span className="bmo-mark muted small"> partly cited</span>}
      {s.status === "general" && <span className="bmo-mark muted small"> general</span>}
      {s.cites.length > 0 && cites(s)}
      {after?.(s)}
    </li>
  );

  // In the page itself: an answer can stand in the chat's log, which reads out everything that is put into it.
  return { statement, chip, dialog: opener.dialog && createPortal(opener.dialog, document.body) };
}
