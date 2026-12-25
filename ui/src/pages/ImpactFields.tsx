/** "Expected impact" in the decision editor (MOD-14): which characteristics the decision should move, and by how many stars. */

import { impactProblem, newImpactRow, type ImpactRow } from "../common/impactText";

export function ImpactFields({
  rows,
  names,
  unread,
  replaced,
  tried,
  onRows,
  onReplace,
}: {
  rows: ImpactRow[];
  /** The list of characteristics. */
  names: string[];
  /** A stored `impacts:` that is no list, as it is written. */
  unread: string | undefined;
  /** The person chose to replace it. */
  replaced: boolean;
  /** A save was tried: a row that is not filled in says so. */
  tried: boolean;
  onRows(rows: ImpactRow[]): void;
  onReplace(on: boolean): void;
}) {
  const set = (key: number, patch: Partial<ImpactRow>) => onRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (key: number) => onRows(rows.filter((r) => r.key !== key));
  return (
    <div className="field" data-testid="decision-impacts-edit">
      <span>Expected impact</span>
      <span className="muted small">Which characteristics this should move, and by how many stars. It sets no stars.</span>
      {unread !== undefined && !replaced ? (
        <div data-testid="impact-unread">
          <p className="warn-note">This cannot be read as a list. It stays as it is when you save.</p>
          <code className="impact-written">{unread}</code>
          <button type="button" className="add" onClick={() => onReplace(true)} data-testid="impact-replace">
            Replace it
          </button>
        </div>
      ) : (
        <>
          <ul className="impact-rows">
            {rows.map((r, i) => {
              const n = i + 1;
              const problem = tried || r.value || r.item !== null ? impactProblem(r, rows) : null;
              const said = `impact-problem-${r.key}`;
              return (
                <li key={r.key} className="impact-row" data-testid={`impact-row-${i}`}>
                  {r.asWritten ? (
                    <>
                      <code className="impact-written">{r.item}</code>
                      <span className="muted small">Cannot be read, or not in the list of characteristics.</span>
                    </>
                  ) : (
                    <>
                      <select value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} aria-label={`Characteristic of impact ${n}`} data-testid={`impact-${i}-name`}>
                        <option value="">Choose a characteristic…</option>
                        {names
                          .filter((x) => x === r.name || !rows.some((o) => o.name === x))
                          .map((x) => (
                            <option key={x} value={x}>
                              {x}
                            </option>
                          ))}
                      </select>
                      <input
                        type="number"
                        min={-4}
                        max={4}
                        step={0.25}
                        value={r.value}
                        onChange={(e) => set(r.key, { value: e.target.value })}
                        aria-label={`Stars of impact ${n}`}
                        aria-invalid={problem ? true : undefined}
                        aria-describedby={problem ? said : undefined}
                        placeholder="+1"
                        data-testid={`impact-${i}-value`}
                      />
                    </>
                  )}
                  <button type="button" className="tiny" onClick={() => remove(r.key)} aria-label={`Remove impact ${n}${r.name ? `, ${r.name}` : ""}`} data-testid={`impact-${i}-remove`}>
                    Remove
                  </button>
                  {problem && (
                    <span className="error-text small impact-problem" role="alert" id={said}>
                      {problem}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <button type="button" className="add" onClick={() => onRows([...rows, newImpactRow(rows)])} data-testid="impact-add">
            + Add an expected impact
          </button>
          {unread !== undefined && (
            <button type="button" className="add" onClick={() => onReplace(false)} data-testid="impact-keep">
              Keep it as written
            </button>
          )}
        </>
      )}
    </div>
  );
}
