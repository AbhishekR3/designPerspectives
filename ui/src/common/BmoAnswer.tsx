/**
 * A BMO text answer after dp checked its citations (Wave 1): the statements that hold, with chips that lead to what they
 * cite (BmoStatements.tsx); the claims held back, behind a button; and BMO's questions. Everything is plain text in React elements.
 */

import { useId, useState, type ReactNode } from "react";
import type { BmoCitedAnswer } from "../types";
import { chipLabel, labelText } from "./bmoChatText";
import { useBmoStatements, type ChipHandlers } from "./BmoStatements";

export { chipAction, chipTitle, type ChipHandlers } from "./BmoStatements";

export interface BmoAnswerProps extends ChipHandlers {
  answer: BmoCitedAnswer;
  model?: string | null;
  provider?: string | null;
  /** A part of a split question: names its statements, so the combined answer's chips can find them. */
  scope?: string;
  part?: number;
  /** Shown under one of BMO's questions (the chat: ask again with what it names included). */
  unknownExtra?(unknown: string): ReactNode;
  /** In place of the list of statements: an answer that is shown as rows (BmoReview.tsx). */
  body?: ReactNode;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function BmoAnswer({ answer, model, provider, scope, part, unknownExtra, body, ...handlers }: BmoAnswerProps) {
  const { statement, dialog } = useBmoStatements(answer, handlers, { scope, part });
  const [open, setOpen] = useState(false);
  const listId = useId();
  const held = answer.heldBack;

  return (
    <div className="bmo-answer" data-testid="bmo-cited-answer">
      {dialog}
      <p className="bmo-answer-label muted small" data-testid="bmo-answer-label">
        {labelText(answer, { provider, model })}
      </p>
      {body ?? (answer.shown.length > 0 ? <ul className="bmo-statements">{answer.shown.map(statement)}</ul> : <p className="muted small">No statement with a valid citation.</p>)}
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
