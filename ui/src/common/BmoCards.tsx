/** What became of an answer of BMO's that was asked for the questions of the guided import (COD-17). The words are the server's; plain text only. */

import type { BmoCardsMade } from "../types";
import { BmoProposal } from "./BmoProposal";
import { plural } from "./plural";

export function BmoCardsResult({
  made,
  notes = [],
  modelName,
  onGoTo,
  part,
  main,
}: {
  made: BmoCardsMade;
  /** What dp says about a pasted reply. */
  notes?: readonly string[];
  /** What a thing of the model is called, for an answer that dp did not keep. */
  modelName?(id: string): string | undefined;
  /** To the first page with something of this answer. */
  onGoTo?(section: string, page: string): void;
  /** What was asked, where nothing else beside the result names it. */
  part?: string;
  /** In a dialog of its own the way to the first suggestion is the main button; on a page it is one of several. */
  main?: boolean;
}) {
  const about = part ? `${part}: ` : "";
  const said = notes.map((n, i) => (
    <p key={i} className="muted small">
      {n}
    </p>
  ));
  if (!made.stored)
    return (
      <div className="stack" data-testid="bmo-cards" data-stored="false">
        <p className="warn-note">
          {about}BMO's answer was not added to the questions. {made.reason}
        </p>
        {said}
        <BmoProposal proposal={made.proposal} pointers={false} nameOf={(id) => made.proposal.objects.find((o) => o.id === id)?.name ?? modelName?.(id) ?? id} />
      </div>
    );
  const { first, warnings } = made;
  return (
    <div className="stack" data-testid="bmo-cards" data-stored="true">
      <p>
        {about}
        {made.text}
      </p>
      {said}
      {first && onGoTo && (
        <div className="row">
          <button type="button" className={main ? "primary" : undefined} onClick={() => onGoTo(first.section, first.page)} data-testid="bmo-cards-first">
            {made.suggestions + made.extras > 0 ? "Go to the first suggestion" : "Go to BMO's first question"}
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
