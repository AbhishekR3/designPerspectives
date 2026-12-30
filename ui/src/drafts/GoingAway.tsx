/** The elements that a draft marks Deprecated, in the Apply dialog: what to keep of each once the marks end, so that it is still retired (DRF-08). */
import { FOLLOW_UP_WORD, followUpFor, offeredFollowUps, type FollowUpChoice } from "../common/draftStatus";
import { VisibleOnly } from "../common/Visibility";
import { plural } from "../common/plural";
import { KIND_LABEL, type ApplyRetire, type FollowUpKind } from "../types";

/** With more of them than this, one control sets them all. */
const SET_ALL_FROM = 4;

export function GoingAway({
  marked,
  may,
  chosen,
  onChoose,
  partial,
  disabled,
}: {
  marked: ApplyRetire[];
  may: Record<FollowUpKind, boolean> | undefined;
  chosen: ReadonlyMap<string, FollowUpChoice>;
  onChoose(next: Map<string, FollowUpChoice>): void;
  partial: boolean;
  disabled: boolean;
}) {
  const offered = offeredFollowUps(may);
  const choose = offered.length > 1;
  const name = (e: ApplyRetire) => (
    <>
      <strong>{e.name}</strong> <span className="muted small">{KIND_LABEL[e.kind]}</span>
    </>
  );
  const options = offered.map((o) => (
    <option key={o} value={o}>
      {FOLLOW_UP_WORD[o]}
    </option>
  ));
  return (
    <div className="going-away" data-testid="apply-going-away">
      <h4>
        Going away: {plural(marked.length, "element")} marked Deprecated <VisibleOnly on={partial} />
      </h4>
      <p className="muted small">
        The marks end when this draft is applied.
        {choose && ' Choose what to keep for each, so that it is not forgotten. A checklist item or a proposed decision is called "Retire" and the name of the element.'}
      </p>
      {choose && marked.length >= SET_ALL_FROM && (
        <label className="going-row going-all">
          <span>Set all to</span>
          <select value="" disabled={disabled} onChange={(e) => onChoose(new Map(marked.map((m) => [m.id, e.target.value as FollowUpChoice])))} data-testid="going-all">
            <option value="" disabled>
              Choose…
            </option>
            {options}
          </select>
        </label>
      )}
      <ul>
        {marked.map((e) => (
          <li key={e.id}>
            {choose ? (
              <label className="going-row">
                <span>{name(e)}</span>
                <select
                  value={followUpFor(may, chosen.get(e.id))}
                  disabled={disabled}
                  onChange={(ev) => onChoose(new Map(chosen).set(e.id, ev.target.value as FollowUpChoice))}
                  data-testid={`going-${e.id}`}
                >
                  {options}
                </select>
              </label>
            ) : (
              name(e)
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
