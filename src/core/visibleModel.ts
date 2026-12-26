/**
 * A version of the model as a role with a rule sees it (Wave 19, SEC-04): the same version without the hidden parts, live, read-only. Every
 * reader that takes a `ModelSource` can take one, and then cannot show what is not in it.
 *
 * Built from the units of the real version (modelUnits.ts). Each unit is visible, hidden (left out) or cleaned: visible, without the
 * fields, or the parts of a field, that name something hidden. `CLEANED` classifies every `dp.*` key, sidecar part and decision field, and a
 * test fails when one is missing there. A reference to a hidden thing reads like a reference to one that never existed.
 */

import type { ModelSource } from "./project.js";
import type { Units } from "./modelUnits.js";
import type { HiddenSet, HideRule } from "./visibility.js";
import type { Workspace } from "./workspace.js";
import type { Sidecar } from "./designPerspectivesFile.js";
import type { Decision, PartialView } from "../shared/types.js";

/** A version as a role sees it. Every property is live: it follows the real version, and main, whatever was written meanwhile. */
export interface VisibleModel extends ModelSource {
  readonly real: ModelSource;
  readonly hidden: HiddenSet;
  /** Where the page puts its marks. */
  readonly marks: Omit<PartialView, "role">;
  /** The units of the version as shown, and the keys among them that were cleaned (visibleEdit.ts). */
  readonly units: Units;
  readonly cleaned: ReadonlySet<string>;
}

export const isVisibleModel = (src: ModelSource): src is VisibleModel => "real" in src;

/** The version behind the one a person sees: itself for a person with no rule. For what must be true of the whole model, with the hidden set beside it. */
export const realOf = (src: ModelSource): ModelSource => (isVisibleModel(src) ? src.real : src);

/**
 * What one role sees of the versions of one project. Keep one per project and rule (`sightOf`): it remembers what it built, by the
 * revision of the version and of main.
 */
export interface Sight {
  readonly rule: HideRule;
  /** The version as the role sees it. `with`: other versions whose hidden things are hidden here too (the compared version, a draft's base); main always counts. */
  see(version: ModelSource, ...withThese: (ModelSource | null | undefined)[]): VisibleModel;
  /** What is hidden in a model that is no `ModelSource` (a commit in the history, a merged draft before it is written). */
  hiddenIn(model: { workspace: Workspace; decisions: readonly Decision[] }, ...withThese: (ModelSource | null | undefined)[]): HiddenSet;
  /** The same model without the hidden parts, for a one-off comparison (nothing is kept). */
  filter(
    model: { workspace: Workspace; sidecar: Sidecar; decisions: Decision[] },
    ...withThese: (ModelSource | null | undefined)[]
  ): { workspace: Workspace; sidecar: Sidecar; decisions: Decision[]; hidden: HiddenSet };
}

/** The sight of a rule on a project whose main model is `main`; the same object for the same main and rule. */
export function sightOf(_main: ModelSource, _rule: HideRule): Sight {
  throw new Error("not built");
}

/** `see` for a person who may have no rule: the version itself then. */
export const seenBy = (sight: Sight | null, version: ModelSource, ...withThese: (ModelSource | null | undefined)[]): ModelSource => (sight ? sight.see(version, ...withThese) : version);
