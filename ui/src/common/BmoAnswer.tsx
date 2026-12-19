/**
 * A BMO text answer after dp checked its citations (Wave 1): the statements that hold, with chips that lead to what they
 * cite; the claims held back, behind a button; and BMO's questions. Everything is plain text in React elements. A chip
 * follows only the target the server resolved from the material that was sent (never a string of the model's), and is a
 * button that moves inside dp: no link is made from the answer.
 */

import { useId, useState, type ReactNode } from "react";
import type { BmoCheckedCite, BmoCitedAnswer, BmoStatement } from "../types";
import { chipLabel, labelText } from "./bmoChatText";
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
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A statement's inline Markdown; links off, so a URL in an answer is never a link (COD-10). */
const inline = (s: string): ReactNode => <MarkdownInline text={s} links={false} />;

export function BmoAnswer({ answer, model, provider, onReveal, onOpenFile, onOpenDecision, onOpenComment, onOpenSticky }: BmoAnswerProps) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const held = answer.heldBack;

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
    const go =
      t?.to === "object" && onReveal
        ? () => onReveal(t.id)
        : t?.to === "file" && onOpenFile
          ? () => onOpenFile(t.path, { from: t.from, to: t.to_ })
          : t?.to === "decision" && onOpenDecision
            ? () => onOpenDecision(t.id)
            : t?.to === "comment" && onOpenComment
              ? () => onOpenComment(t.id)
              : t?.to === "sticky" && onOpenSticky
                ? () => onOpenSticky(t.diagram, t.id)
                : null;
    if (!go)
      return (
        <span key={key} className="bmo-cite plain">
          {label}
        </span>
      );
    const title =
      t?.to === "object"
        ? `Show ${t.name} on the diagram`
        : t?.to === "file"
          ? `Open ${t.path}`
          : t?.to === "decision"
            ? `Open the decision: ${t.title}`
            : t?.to === "comment"
              ? "Show the comment thread"
              : t?.to === "sticky"
                ? "Show the sticky note on its diagram"
                : undefined;
    return (
      <button key={key} type="button" className="chip bmo-cite" onClick={go} title={title} data-testid="bmo-cite" data-cite-to={t?.to}>
        {label}
      </button>
    );
  };

  const statement = (s: BmoStatement): ReactNode => (
    <li key={s.index} className={`bmo-statement ${s.status}`} data-testid="bmo-statement" data-status={s.status}>
      <span>{inline(s.text)}</span>
      {s.status === "partly-cited" && <span className="bmo-mark muted small"> partly cited</span>}
      {s.status === "general" && <span className="bmo-mark muted small"> general</span>}
      {s.cites.length > 0 && <span className="bmo-cites"> {s.cites.map(chip)}</span>}
    </li>
  );

  return (
    <div className="bmo-answer" data-testid="bmo-cited-answer">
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
              <li key={i}>{u}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
