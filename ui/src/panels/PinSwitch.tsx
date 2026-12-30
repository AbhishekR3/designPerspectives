import { api } from "../api";
import { useChosen } from "../common/chosen";
import { Icon } from "../common/icons";
import type { AppState } from "../types";

interface Pin {
  state: Pick<AppState, "pinned">;
  diagram: string;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
}

/** The same at the end of the path above the diagram, where the panel is not open: filled while the diagram is pinned. */
export function PinButton({ state, diagram, mutate }: Pin) {
  const { value, choose } = useChosen(state.pinned.includes(diagram));
  return (
    <button
      className="ghost icon pin-btn"
      aria-label="Pin this diagram"
      aria-pressed={value}
      title={
        value ? "Pinned: everybody finds this diagram on the home page, and first in the search. Click to unpin it" : "Pin this diagram: everybody finds it on the home page, and first in the search"
      }
      onClick={() =>
        choose(
          !value,
          mutate(() => api.pin(diagram, !value)),
        )
      }
      data-testid="diagram-pin"
    >
      <Icon name="pin" size={14} fill={value} />
    </button>
  );
}

/** Whether the diagram or the flow shown is pinned (HUB-03): for everybody, in the version shown. Only for who may change that version. */
export function PinSwitch({ state, diagram, mutate }: Pin) {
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
