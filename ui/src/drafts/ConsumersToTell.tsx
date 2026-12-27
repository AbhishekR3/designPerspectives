/**
 * "Consumers to tell" (Wave 13): who should hear of what a change does to something they read, for the change list, the apply
 * dialog and the update dialog. Nothing is shown when nobody should, unless dp stopped before it had compared everything.
 */
import { useId } from "react";
import { cannotTellWords } from "../common/contractsText";
import { VisibleOnly } from "../common/Visibility";
import { CONSUMERS_CUT } from "../../../src/shared/contractText";
import type { WhoToTell } from "../types";

export function ConsumersToTellList({ who, partial = false, onShowLine }: { who: WhoToTell | null | undefined; partial?: boolean; onShowLine(relationshipId: string): void }) {
  const id = useId();
  const list = who?.consumersToTell ?? [];
  if (!list.length && !who?.consumersCut) return null;
  return (
    <section className="consumers-to-tell" aria-labelledby={id} data-testid="consumers-to-tell">
      <h4 id={id}>
        Consumers to tell <VisibleOnly on={partial} />
      </h4>
      <ul role="list">
        {list.map((row) => (
          <li key={`${row.producerId} ${row.what} ${row.why}`}>
            <div>
              <strong>{row.producer}</strong>: {row.what} <span className="muted">({row.why})</span>
            </div>
            {row.consumers.length > 0 && (
              <ul className="consumers" role="list">
                {row.consumers.map((c) => (
                  <li key={c.relationshipId}>
                    <button type="button" className="link" onClick={() => onShowLine(c.relationshipId)} title="Show the relationship" data-testid={`tell-${c.relationshipId}`}>
                      {c.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!!row.cannotTell && (
              <div className="muted small" data-testid="tell-cannot">
                {cannotTellWords(row.cannotTell)}
              </div>
            )}
          </li>
        ))}
      </ul>
      {who?.consumersCut && <p className="muted small">{CONSUMERS_CUT}</p>}
    </section>
  );
}
