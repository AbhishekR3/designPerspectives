/** Vitality (OQ-MOD-3): a few figures computed from the model about how alive its ratings and decisions are. No single score. */

import { useState } from "react";
import { vitality, type VitalityInput } from "../../../src/shared/characteristics";

export function VitalitySection({ of, input }: { of: string; input: VitalityInput }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  return (
    <section className="vitality" data-testid="vitality" aria-labelledby="vitality-title">
      <h2 id="vitality-title">Vitality</h2>
      <p className="muted small">Figures about {of}, computed from the model. They set no stars.</p>
      <ul>
        {vitality(input).map((f) => (
          <li key={f.id} data-testid={`vitality-${f.id}`}>
            <span className="vitality-label">{f.label}</span>
            <span className={f.counted ? "vitality-value" : "muted"}>{f.value}</span>
            {f.note && <span className="muted small">{f.note}</span>}
            <button
              className="tiny"
              aria-expanded={open.has(f.id)}
              aria-controls={open.has(f.id) ? `vitality-how-${f.id}` : undefined}
              aria-label={`How it is calculated: ${f.label}`}
              onClick={() => setOpen((o) => new Set(o.has(f.id) ? [...o].filter((x) => x !== f.id) : [...o, f.id]))}
              data-testid={`vitality-how-${f.id}`}
            >
              How it is calculated
            </button>
            {open.has(f.id) && (
              <p className="muted small vitality-how" id={`vitality-how-${f.id}`}>
                {f.how}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
