import { api } from "../api";
import { useChosen } from "../common/chosen";
import type { AppState } from "../types";

/** Whether the diagram or the flow shown is pinned (HUB-03): for everybody, in the version shown. Only for who may change that version. */
export function PinSwitch({ state, diagram, mutate }: { state: Pick<AppState, "pinned">; diagram: string; mutate(fn: () => Promise<unknown>): Promise<boolean> }) {
  const { value, choose } = useChosen(state.pinned.includes(diagram));
  return (
    <label className="check" title="Everybody finds a pinned diagram on the home page, and first in the search">
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => {
          const pinned = e.target.checked;
          choose(
            pinned,
            mutate(() => api.pin(diagram, pinned)),
          );
        }}
        data-testid="diagram-pinned"
      />
      Pinned
    </label>
  );
}
