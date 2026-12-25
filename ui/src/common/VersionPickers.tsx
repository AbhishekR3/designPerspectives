/**
 * "Showing" and "Compared with" in the head of a page: they choose the app's own version and comparison, so the diagram under the
 * page shows the same. Not in a static export, which holds one version.
 */

import { promptDialog } from "./dialogs";
import { fixedComparisons, gitRefs, keptCompare } from "./versions";
import type { RecentVersion } from "../preferences";
import type { AppState } from "../types";

const OTHER = "__other";

export function VersionPickers({
  state,
  version,
  recent,
  onSwitch,
}: {
  state: AppState;
  /** The version asked for, which the state follows. */
  version: { model: string; compare: string | null };
  recent: readonly RecentVersion[];
  onSwitch(model: string, compare: string | null): void;
}) {
  const { model, compare } = version;
  const refs = state.git ? gitRefs(state, recent, [model, compare]) : [];
  const pick = async (value: string, choose: (v: string) => void) => {
    if (value !== OTHER) return choose(value);
    const typed = await promptDialog({ title: "Branch, tag or commit", placeholder: "e.g. main, v1.0, HEAD~3, a1b2c3d", confirmLabel: "Use" });
    if (typed) choose(`ref:${typed}`);
  };
  const show = (m: string) => onSwitch(m, keptCompare(m, compare));
  /** The drafts and git versions of a picker, without the one on the other side. */
  const rest = (without: string | null) => {
    const drafts = state.drafts.filter((d) => `draft:${d.id}` !== without);
    const git = refs.filter((r) => `ref:${r}` !== without);
    return (
      <>
        {drafts.length > 0 && (
          <optgroup label="Drafts">
            {drafts.map((d) => (
              <option key={d.id} value={`draft:${d.id}`}>
                {d.title}
              </option>
            ))}
          </optgroup>
        )}
        {(git.length > 0 || state.git) && (
          <optgroup label="Git">
            {git.map((r) => (
              <option key={r} value={`ref:${r}`}>
                Git: {r}
              </option>
            ))}
            {state.git && <option value={OTHER}>Other…</option>}
          </optgroup>
        )}
      </>
    );
  };
  return (
    // Kept together, so that a narrow head moves both to one new line.
    <div className="version-pickers">
      <label className="version-pick">
        Showing
        <select value={model} onChange={(e) => void pick(e.target.value, show)} data-testid="version-showing">
          <option value="main">Main model</option>
          {rest(null)}
        </select>
      </label>
      <label className="version-pick">
        Compared with
        <select value={compare ?? ""} onChange={(e) => void pick(e.target.value, (c) => onSwitch(model, keptCompare(model, c || null)))} data-testid="version-compared">
          {fixedComparisons(model).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          {rest(model)}
        </select>
      </label>
    </div>
  );
}
