/**
 * A BMO text answer after dp checked its citations (Wave 1): the statements that hold, with chips that lead to what they
 * cite; the claims held back, behind a button; and BMO's questions. Everything is plain text in React elements. A chip
 * follows only the target the server resolved from the material that was sent (never a string of the model's), and is a
 * button that moves inside dp: no link is made from the answer.
 */

import { Fragment, useId, useState, type ReactNode } from "react";
import type { BmoCheckedCite, BmoCiteTarget, BmoCitedAnswer, BmoStatement } from "../types";
import { chipLabel, labelText } from "./bmoChatText";
import { useAttachmentOpener } from "./Attachments";
import { MarkdownInline } from "./Markdown";

export interface BmoAnswerProps {
  answer: BmoCitedAnswer;
  model?: string | null;
  provider?: string | null;
  /** Show an element or relationship on the diagram. */
  onReveal?(id: string): void;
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
  /** A part of a split question: names its statements, so the combined answer's chips can find them. */
  scope?: string;
  part?: number;
  /** Shown under one of BMO's questions (the chat: ask again with what it names included). */
  unknownExtra?(unknown: string): ReactNode;
}

/** The places a chip can lead (an answer's cite or a command's chip). */
export type ChipHandlers = Pick<BmoAnswerProps, "onReveal" | "onOpenFile" | "onOpenDecision" | "onOpenComment" | "onOpenSticky" | "onOpenDoc" | "onOpenAttachment">;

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

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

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

export function BmoAnswer({ answer, model, provider, onReveal, onOpenFile, onOpenDecision, onOpenComment, onOpenSticky, onOpenDoc, onOpenAttachment, scope, part, unknownExtra }: BmoAnswerProps) {
  const opener = useAttachmentOpener();
  const openAttachment = onOpenAttachment ?? ((a: { hash: string; name: string }) => void opener.open(a));
  const [open, setOpen] = useState(false);
  const listId = useId();
  const held = answer.heldBack;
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
    </li>
  );

  return (
    <div className="bmo-answer" data-testid="bmo-cited-answer">
      {opener.dialog}
      <p className="bmo-answer-label muted small" data-testid="bmo-answer-label">
        {labelText(answer, { provider, model })}
      </p>
      {answer.shown.length > 0 ? <ul className="bmo-statements">{answer.shown.map(statement)}</ul> : <p className="muted small">No statement with a valid citation.</p>}
      {held.length > 0 && (
        <div className="bmo-held">
          <button type="button" className="ghost tiny" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((o) => !o)} data-testid="bmo-held-toggle">
            {plural(held.length, "claim")} without a valid citation
          </button>
          {open && (
            <ul id={listId} className="bmo-held-list small" data-testid="bmo-held-list">
              {held.map((s) => (
                <li key={s.index} data-testid="bmo-held">
                  <span>{s.text}</span> <span className="bmo-mark warn">{s.status === "bad-cite" ? "bad cite" : "no citation"}</span>
                  {s.cites
                    .filter((c) => !c.ok)
                    .map((c, i) => (
                      <span key={i} className="muted">
                        {" "}
                        {chipLabel(c)}: {c.problem ?? "does not hold"}
                      </span>
                    ))}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {answer.unknowns.length > 0 && (
        <div className="bmo-asks" data-testid="bmo-asks">
          <p className="small">
            <strong>BMO asks</strong>
          </p>
          <ul>
            {answer.unknowns.map((u, i) => (
              <li key={i}>
                {u}
                {unknownExtra?.(u)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
