/** The mark "Deprecated" of an element in a draft (DRF-08): a checkbox for who may edit the draft, else what is marked, in words. */
import { useId } from "react";
import { api } from "../api";
import { useChosen } from "../common/chosen";
import { inDraft, markedBy, markOf, mayOfferMark, STATUS_SENTENCE } from "../common/draftStatus";
import type { ElementSummary } from "../types";
import type { Common } from "./panelProps";

export function DeprecatedField({ element, editable, state, diagram, mutate }: Pick<Common, "state" | "diagram" | "mutate"> & { element: ElementSummary; editable: boolean }) {
  const mark = markOf(state, element.id);
  const help = useId();
  const box = useChosen(!!mark);
  if (!inDraft(state)) return null;
  const offered =
    editable &&
    (!!mark ||
      mayOfferMark(
        diagram.nodes.find((n) => n.id === element.id),
        state,
      ));
  if (!offered && !mark) return null;
  return (
    <div className="deprecated-field" data-testid="deprecated-field">
      {offered ? (
        <label className="check">
          <input
            type="checkbox"
            checked={box.value}
            onChange={(e) => {
              const on = e.target.checked;
              box.choose(
                on,
                mutate(() => api.updateDraft(state.model.ref.slice("draft:".length), { deprecated: { id: element.id, on } })),
              );
            }}
            aria-describedby={help}
            data-testid="field-deprecated"
          />
          Deprecated
        </label>
      ) : (
        <p>{STATUS_SENTENCE.deprecated}.</p>
      )}
      <p className="muted small" id={help}>
        {offered && "It stays for now, but is going away. "}The mark is kept in this draft only.{mark && ` ${markedBy(mark)}`}
      </p>
    </div>
  );
}
