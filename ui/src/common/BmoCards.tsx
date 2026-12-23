/** What became of an answer of BMO's that was asked for the cards of the guided import (COD-17). The words are the server's; plain text only. */

import type { BmoCardsMade } from "../types";
import { BmoProposal } from "./BmoProposal";
import { plural } from "./plural";

export function BmoCardsResult({
  made,
  notes = [],
  modelName,
  onGoTo,
}: {
  made: BmoCardsMade;
  /** What dp says about a pasted reply. */
  notes?: readonly string[];
  /** What a thing of the model is called, for an answer that dp did not keep. */
  modelName?(id: string): string | undefined;
  /** To the first page with something of this answer. */
  onGoTo?(section: string, page: string): void;
}) {
  const said = notes.map((n, i) => (
    <p key={i} className="muted small">
      {n}
    </p>
  ));
  if (!made.stored)
    return (
      <div className="stack" data-testid="bmo-cards" data-stored="false">
        <p className="warn-note">BMO's answer is not on the cards: {made.reason}</p>
        {said}
        <BmoProposal proposal={made.proposal} pointers={false} nameOf={(id) => made.proposal.objects.find((o) => o.id === id)?.name ?? modelName?.(id) ?? id} />
      </div>
    );
  const { first, warnings } = made;
  return (
    <div className="stack" data-testid="bmo-cards" data-stored="true">
      <p>{made.text}</p>
      {said}
      {first && onGoTo && (
        <div className="row">
          <button type="button" className="primary" onClick={() => onGoTo(first.section, first.page)} data-testid="bmo-cards-first">
            Go to the first suggestion
          </button>
        </div>
      )}
      {warnings.length > 0 && (
        <details className="import-details small">
          <summary>{plural(warnings.length, "warning")}</summary>
          <ul>
            {warnings.map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
