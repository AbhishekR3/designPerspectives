/** The parts of a rating row that the characteristics page and the element panel share: "Driving" and the details of a row. */

import { setByText } from "../../../src/shared/characteristics";
import type { CharacteristicDef, Rating } from "../types";
import { useChosen } from "./chosen";

/** Said on a row whose name was taken from the list or renamed there, on main for example while a draft rates it: the server only lets it be cleared. */
export const NOT_LISTED = "Not in the project's list of characteristics.";

/** `name`: what a screen reader says it is about, with the part where a table holds several. */
export function DrivingToggle({ name, driving: stored, onSave }: { name: string; driving: boolean; onSave?(driving: boolean): Promise<boolean> }) {
  const { value: driving, choose } = useChosen(stored);
  if (!onSave) return driving ? <span className="pill-badge">Driving</span> : null;
  return (
    <button
      className={`tiny driving${driving ? " on" : ""}`}
      onClick={() => choose(!driving, onSave(!driving))}
      title="A driving characteristic: one this part must be good at"
      aria-label={`Driving: ${name}`}
      aria-pressed={driving}
    >
      {driving && <span aria-hidden="true">✓ </span>}
      Driving
    </button>
  );
}

/**
 * Who set the stars of a row, and when, shows here and nowhere else (MOD-14). `stored`: the part has stars of its own on this row.
 * `gap`: the gap in words, where the row itself does not show it.
 */
export function RatingDetails({
  id,
  testId,
  stored,
  row,
  def,
  gap,
}: {
  id: string;
  testId: string;
  stored: boolean;
  row: Pick<Rating, "by" | "date">;
  def: CharacteristicDef | undefined;
  gap?: string;
}) {
  return (
    <dl className="rating-details" id={id} data-testid={testId}>
      {gap !== undefined && (
        <>
          <dt>Gap</dt>
          <dd data-testid={`${testId}-gap`}>{gap}</dd>
        </>
      )}
      <dt>Stars</dt>
      <dd>{stored ? setByText(row) : "This part has no stars of its own here."}</dd>
      <dt>What it means</dt>
      <dd>{def ? def.description || "Not written." : "It is not in the project's list of characteristics."}</dd>
      <dt>How it is measured</dt>
      <dd>{def?.measure || "Not written."}</dd>
    </dl>
  );
}
