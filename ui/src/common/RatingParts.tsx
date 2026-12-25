/** The parts of a rating row that the characteristics page and the element panel share: "Driving" and the details of a row. */

import { setByText } from "../../../src/shared/characteristics";
import type { CharacteristicDef, Rating } from "../types";

export function DrivingToggle({ name, driving, onSave }: { name: string; driving: boolean; onSave?(driving: boolean): void }) {
  if (!onSave) return driving ? <span className="pill-badge">Driving</span> : null;
  return (
    <button
      className={`tiny driving${driving ? " on" : ""}`}
      onClick={() => onSave(!driving)}
      title="A driving characteristic: one this part must be good at"
      aria-label={`Driving: ${name}`}
      aria-pressed={driving}
    >
      Driving
    </button>
  );
}

/** Who set the stars of a row, and when, shows here and nowhere else (MOD-14). `stored`: the part has stars of its own on this row. */
export function RatingDetails({ id, stored, row, def }: { id: string; stored: boolean; row: Pick<Rating, "by" | "date">; def: CharacteristicDef | undefined }) {
  return (
    <dl className="rating-details" id={id} data-testid={id}>
      <dt>Stars</dt>
      <dd>{stored ? setByText(row) : "This part has no stars of its own here."}</dd>
      <dt>What it means</dt>
      <dd>{def ? def.description || "Not written." : "It is not in the project's list of characteristics."}</dd>
      <dt>How it is measured</dt>
      <dd>{def?.measure || "Not written."}</dd>
    </dl>
  );
}
