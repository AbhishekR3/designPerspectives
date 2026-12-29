/** The parts of the BMO sheet that are only there for an observed call ("Send this call to BMO", Wave 29). */

import type { ReactNode } from "react";
import type { BmoCallPart, BmoCitedAnswer } from "../types";
import { BmoAnswer } from "./BmoAnswer";
import type { ChipHandlers } from "./BmoStatements";
import { answerHeading, folderWarning, NO_BODIES_TEXT, OBSERVED_CALL_TEXT, partKey, PIECES_TEXT, type CallAsked, type CallOffers, type CallPiece } from "./bmoCallText";
import { CopyButton } from "./CopyButton";

/** An answer about the call, filed under what was asked for; kept while the sheet is open and nowhere else. */
export interface CallAnswer {
  part: CallAsked;
  answer: BmoCitedAnswer;
  /** The same as text, to copy. */
  text: string;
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
  answered: readonly CallAnswer[];
  /** A run goes on: no other piece until it ends or is cancelled. */
  busy: boolean;
  onPiece(part: CallPiece): void;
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
              const done = answered.some((a) => partKey(a.part) === partKey({ ...pieces, n }));
              return (
                <li key={n}>
                  <button
                    type="button"
                    className={`small${n === pieces.n ? " on" : ""}`}
                    aria-current={n === pieces.n ? "step" : undefined}
                    aria-disabled={busy || undefined}
                    onClick={() => !busy && n !== pieces.n && onPiece({ ...pieces, n })}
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

/** The answers that are not the one shown, each marked with what it is about. */
export function CallAnswers({ answers, handlers }: { answers: readonly CallAnswer[]; handlers: ChipHandlers }) {
  return answers.map((a) => (
    <section key={partKey(a.part)} className="bmo-call-answer" aria-label={answerHeading(a.part)} data-testid={`bmo-call-answer-${typeof a.part === "object" ? a.part.n : partKey(a.part)}`}>
      <h4>{answerHeading(a.part)}</h4>
      <BmoAnswer answer={a.answer} model={a.model} provider={a.provider} {...handlers} />
      <CopyButton text={a.text} label="Copy this answer" className="small" testId="bmo-call-copy" />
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
export function CallTooLarge({ offers, onAsk }: { offers: CallOffers; onAsk(part: BmoCallPart): void }): ReactNode {
  const { first, withoutBodies } = offers;
  if (!first && !withoutBodies) return null;
  return (
    <div className="row wrap" data-testid="bmo-call-too-large">
      <span className="small">The call is too large for one request. Each of these shows a new preview first:</span>
      {first && (
        <button type="button" className="primary" onClick={() => onAsk(first)} data-testid="bmo-call-in-pieces">
          Ask in {first.of} pieces
        </button>
      )}
      {withoutBodies && (
        <button type="button" onClick={() => onAsk("no-bodies")} data-testid="bmo-call-without-bodies">
          Leave out the bodies
        </button>
      )}
    </div>
  );
}
