/** The parts of the BMO sheet that are only there for an observed call ("Send this call to BMO", Wave 29). */

import type { ReactNode } from "react";
import type { BmoCallPart, BmoCitedAnswer } from "../types";
import { BmoAnswer } from "./BmoAnswer";
import type { ChipHandlers } from "./BmoStatements";
import { folderWarning, NO_BODIES_TEXT, OBSERVED_CALL_TEXT, pieceName, PIECES_TEXT } from "./bmoCallText";

/** An answer to one piece, kept while the sheet is open and nowhere else. */
export interface PieceAnswer {
  n: number;
  of: number;
  answer: BmoCitedAnswer;
  model: string | null;
  provider: string | null;
}

/** Above the preview: what "masked" means here, and the pieces when the call is asked in pieces. */
export function CallIntro({
  part,
  answered,
  busy,
  onPiece,
}: {
  part: BmoCallPart | undefined;
  answered: readonly PieceAnswer[];
  /** A run goes on: no other piece until it ends or is cancelled. */
  busy: boolean;
  onPiece(part: { n: number; of: number }): void;
}) {
  const pieces = typeof part === "object" ? part : null;
  return (
    <>
      <p className="warn-note small" data-testid="bmo-call-observed">
        {OBSERVED_CALL_TEXT}
      </p>
      {part === "no-bodies" && (
        <p className="small" data-testid="bmo-call-no-bodies">
          {NO_BODIES_TEXT}
        </p>
      )}
      {pieces && (
        <div data-testid="bmo-call-pieces">
          <p className="small">{PIECES_TEXT}</p>
          <ul className="bmo-call-pieces">
            {Array.from({ length: pieces.of }, (_, i) => i + 1).map((n) => {
              const done = answered.some((a) => a.n === n && a.of === pieces.of);
              return (
                <li key={n}>
                  <button
                    type="button"
                    className={`small${n === pieces.n ? " on" : ""}`}
                    aria-current={n === pieces.n ? "step" : undefined}
                    aria-disabled={busy || undefined}
                    onClick={() => !busy && n !== pieces.n && onPiece({ n, of: pieces.of })}
                    data-testid={`bmo-call-piece-${n}`}
                  >
                    Piece {n}
                    {done && ", answered"}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}

/** The answers to other pieces, each marked with its piece. */
export function CallAnswers({ answers, handlers }: { answers: readonly PieceAnswer[]; handlers: ChipHandlers }) {
  return answers.map((a) => (
    <section key={`${a.of}:${a.n}`} className="bmo-call-answer" aria-label={`Answer to ${pieceName(a).toLowerCase()}`} data-testid={`bmo-call-answer-${a.n}`}>
      <h4>Answer to {pieceName(a).toLowerCase()}</h4>
      <BmoAnswer answer={a.answer} model={a.model} provider={a.provider} {...handlers} />
    </section>
  ));
}

export function CallFolderWarning({ folder, command, id }: { folder: string; command: boolean; id: string }) {
  const w = folderWarning(command);
  return (
    <p className="warn-note" id={id} data-testid="bmo-call-folder">
      {/* One sentence: the parts of a note stand beside each other, and it has a path in it. */}
      <span>
        <strong>A file is written.</strong> {w.before}
        <code>{folder}</code>
        {w.after}
      </span>
    </p>
  );
}

/** Above a preview that is too large: the other ways to ask, each with a preview of its own. */
export function CallTooLarge({ offers, onAsk }: { offers: { pieces: number | null; withoutBodies: boolean }; onAsk(part: BmoCallPart): void }): ReactNode {
  if (offers.pieces === null && !offers.withoutBodies) return null;
  return (
    <div className="row wrap" data-testid="bmo-call-too-large">
      <span className="small">The call is too large for one request. Each of these shows a new preview first:</span>
      {offers.pieces !== null && (
        <button type="button" className="primary" onClick={() => onAsk({ n: 1, of: offers.pieces! })} data-testid="bmo-call-in-pieces">
          Ask in {offers.pieces} pieces
        </button>
      )}
      {offers.withoutBodies && (
        <button type="button" onClick={() => onAsk("no-bodies")} data-testid="bmo-call-without-bodies">
          Leave out the bodies
        </button>
      )}
    </div>
  );
}
