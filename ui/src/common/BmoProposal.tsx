/** What one part of an import proposed, in short (Wave 33b). Plain text only. */

import type { BmoPartProposal } from "../types";
import { plural } from "./plural";

const TYPE_WORDS: Record<string, string> = { softwareSystem: "software system" };

/** `pointers`: where in BMO's file a warning stands. Without that file in hand it says nothing to a person. */
export function BmoProposal({ proposal, nameOf, pointers = true }: { proposal: BmoPartProposal; nameOf(id: string): string; pointers?: boolean }) {
  const { objects, relationships, questions, warnings } = proposal;
  return (
    <details className="small bmo-proposal" open data-testid="bmo-proposal-short">
      <summary>
        Proposed: {plural(objects.length, "object")}, {plural(relationships.length, "relationship")}
        {questions.length > 0 && `, ${plural(questions.length, "question")}`}
        {warnings.length > 0 && `, ${plural(warnings.length, "warning")}`}
      </summary>
      {objects.length > 0 && (
        <ul aria-label="Proposed objects">
          {objects.map((o) => (
            <li key={o.id} data-testid="bmo-proposal-object">
              {o.name} <span className="muted">({TYPE_WORDS[o.type] ?? o.type})</span>
            </li>
          ))}
        </ul>
      )}
      {relationships.length > 0 && (
        <ul aria-label="Proposed relationships">
          {relationships.map((r, i) => (
            <li key={i} data-testid="bmo-proposal-relationship">
              {nameOf(r.source)} <span aria-hidden="true">→</span>
              <span className="sr-only">to</span> {nameOf(r.target)}: {r.description}
            </li>
          ))}
        </ul>
      )}
      {questions.length > 0 && (
        <>
          <p>Questions</p>
          <ul>
            {questions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
        </>
      )}
      {warnings.length > 0 && (
        <>
          <p>Warnings</p>
          <ul data-testid="bmo-proposal-warnings">
            {warnings.map((w, i) => (
              <li key={i}>
                {pointers && w.pointer && <code>{w.pointer}</code>} {w.message}
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
