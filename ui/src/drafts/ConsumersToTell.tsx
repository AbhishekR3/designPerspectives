/**
 * "Consumers to tell" (Wave 13): who should hear of what a change does to something they read, for the change list, the apply
 * dialog and the update dialog. Nothing is shown when nobody should.
 */
import { useId } from "react";
import { cannotTellWords } from "../common/contractsText";
import { VisibleOnly } from "../common/Visibility";
import type { ConsumersToTell } from "../types";

export function ConsumersToTellList({ list, partial = false, onShowLine }: { list: readonly ConsumersToTell[] | undefined; partial?: boolean; onShowLine(relationshipId: string): void }) {
  const id = useId();
  if (!list?.length) return null;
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
    </section>
  );
}
