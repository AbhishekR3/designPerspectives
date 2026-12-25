/** "Expected impact" in the decision editor (MOD-14): which characteristics the decision should move, and by how many stars. */

import { useEffect, useRef } from "react";
import { impactProblem, newImpactRow, untouched, type ImpactRow } from "../common/impactText";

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
  /** How many saves were refused because of these rows: a row that is not filled in says so, and gets the focus. */
  tried: number;
  onRows(rows: ImpactRow[]): void;
  onReplace(on: boolean): void;
}) {
  const set = (key: number, patch: Partial<ImpactRow>) => onRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const root = useRef<HTMLDivElement>(null);
  const focus = (selector: string) => root.current?.querySelector<HTMLElement>(selector)?.focus();
  // The control that was pressed goes away: the focus moves to the one that stands there now.
  const next = useRef<string | null>(null);
  useEffect(() => {
    if (next.current) focus(next.current);
    next.current = null;
  }, [rows, replaced]);
  useEffect(() => {
    if (tried) focus('[aria-invalid="true"]');
  }, [tried]);
  const remove = (i: number) => {
    next.current = i < rows.length - 1 ? `[data-testid="impact-${i}-remove"]` : '[data-testid="impact-add"]';
    onRows(rows.filter((_, j) => j !== i));
  };
  const replace = (on: boolean) => {
    next.current = on ? '[data-testid="impact-add"]' : '[data-testid="impact-replace"]';
    onReplace(on);
  };
  return (
    <div className="field" data-testid="decision-impacts-edit" ref={root}>
      <span>Expected impact</span>
      <span className="muted small">Which characteristics this should move, and by how many stars. It sets no stars.</span>
      {unread !== undefined && !replaced ? (
        <div data-testid="impact-unread">
          <p className="warn-note">This cannot be read as a list. It stays as it is when you save.</p>
          <code className="impact-written">{unread}</code>
          <button type="button" className="add" onClick={() => replace(true)} data-testid="impact-replace">
            Replace it
          </button>
        </div>
      ) : (
        <>
          <ul className="impact-rows">
            {rows.map((r, i) => {
              const n = i + 1;
              const problem = (tried > 0 && (replaced || !untouched(r))) || r.value || r.item !== null ? impactProblem(r, rows) : null;
              const atName = !r.name || rows.some((o) => o !== r && o.name === r.name);
              const wrong = (here: boolean) => (problem && here ? { "aria-invalid": true, "aria-describedby": said } : {});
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
                      <select value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} {...wrong(atName)} aria-label={`Characteristic of impact ${n}`} data-testid={`impact-${i}-name`}>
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
                        {...wrong(!atName)}
                        placeholder="+1"
                        data-testid={`impact-${i}-value`}
                      />
                    </>
                  )}
                  <button type="button" className="tiny" onClick={() => remove(i)} aria-label={`Remove impact ${n}${r.name ? `, ${r.name}` : ""}`} data-testid={`impact-${i}-remove`}>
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
          {unread !== undefined && rows.length === 0 && (
            <p className="warn-note" role="status" data-testid="impact-gone">
              With no impact added here, saving takes away what is written.
            </p>
          )}
          {unread !== undefined && (
            <button type="button" className="add" onClick={() => replace(false)} data-testid="impact-keep">
              Keep it as written
            </button>
          )}
        </>
      )}
    </div>
  );
}
