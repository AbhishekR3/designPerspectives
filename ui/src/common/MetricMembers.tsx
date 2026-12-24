/** The members of a dependency cycle as chips (Wave 7): a long cycle shows the first ones, and the rest when asked. */

import { useState } from "react";
import { MEMBERS_SHOWN } from "./metricsText";

export function MetricMembers({
  ids,
  label,
  name,
  note,
  testId,
  onOpen,
}: {
  ids: readonly string[];
  label: string;
  name(id: string): string;
  /** Words after a member's name, as "another system". */
  note?(id: string): string | null;
  testId?(id: string): string;
  onOpen(id: string): void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? ids : ids.slice(0, MEMBERS_SHOWN);
  return (
    <>
      <ul className="metric-chips" aria-label={label}>
        {shown.map((id) => {
          const more = note?.(id);
          return (
            <li key={id}>
              <button className="chip metric-chip" onClick={() => onOpen(id)} data-testid={testId?.(id)}>
                {name(id)}
                {more && <span className="muted"> ({more})</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {ids.length > MEMBERS_SHOWN && (
        <button className="link small metric-more" aria-expanded={all} onClick={() => setAll(!all)} data-testid="metric-members-all">
          {all ? "Show fewer" : `Show all ${ids.length}`}
        </button>
      )}
    </>
  );
}
