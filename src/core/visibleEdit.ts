/**
 * Writing for a person whose role has a rule (Wave 19, SEC-04). The change is made once, on a copy of the version as they see it, so its
 * errors and its answer are the ordinary ones and a hidden thing simply does not exist. The units it changed are then carried into the real
 * model. What cannot be carried without touching a hidden part is refused with one sentence that names nothing (`PARTS_HIDDEN`).
 */

import { ModelError } from "./modelEdits.js";
import type { Project, StepWay } from "./project.js";
import type { Sidecar } from "./designPerspectivesFile.js";
import type { Workspace } from "./workspace.js";
import type { Decision } from "../shared/types.js";
import type { Sight, VisibleModel } from "./visibleModel.js";
import { PARTS_HIDDEN } from "../shared/hidingWords.js";

/** A change reaches something the person cannot see. Its message never says what, so it can go to them as it is (422). */
export class HiddenPart extends ModelError {
  constructor() {
    super(PARTS_HIDDEN);
  }
}

export interface ModelParts {
  workspace: Workspace;
  sidecar: Sidecar;
  decisions: Decision[];
}

/** `project.edit(fn, record)` for a person who sees `view` of it (`sight.see(project, ...)`). Returns what `fn` returned. Throws HiddenPart, or the ordinary error of the change. */
export function editSeen<T>(_project: Project, _view: VisibleModel, _fn: (ws: Workspace, sc: Sidecar, decisions: Decision[]) => T, _record = true): T {
  throw new Error("not built");
}

/** Throws HiddenPart when the hidden parts of two models differ: for a person with this rule, one may not take the place of the other (an undo, a redo, an apply, an update). `where`: other versions whose hidden things count. */
export function sameHidden(_sight: Sight, _before: ModelParts, _after: ModelParts): void {
  throw new Error("not built");
}

/** Throws HiddenPart when the step that an undo or a redo would take changes something hidden, or writes a code file that is closed. */
export function mayStep(_sight: Sight, _project: Project, _way: StepWay): void {
  throw new Error("not built");
}
