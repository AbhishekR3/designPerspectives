/**
 * Everything of one project that a person with a rule sees: main, the version shown and the open drafts, each without the hidden parts
 * (Wave 19, SEC-04). For what is kept beside the model and is about a thing of one version or another: a comment, a notice, an item of the
 * checklist, a stored file. What none of them has is hidden, deleted or made up, and reads the same.
 */

import { targetNamesIn, targetsIn } from "./comments.js";
import type { Drafts } from "./drafts.js";
import type { ModelSource } from "./project.js";
import type { Sight, VisibleModel } from "./visibleModel.js";
import type { CommentTarget } from "../shared/types.js";

export class SeenPlaces {
  /** The version shown, else main. */
  readonly shown: VisibleModel;
  readonly main: VisibleModel;
  private readonly seenDrafts = new Map<string, VisibleModel | null>();
  private readonly has = new Map<VisibleModel, (t: CommentTarget) => boolean>();
  private ids: string[] | null = null;

  /** `shown`: the version shown, as they see it (beside a compared one it can hide more). */
  constructor(
    readonly sight: Sight,
    project: ModelSource,
    private readonly drafts: Pick<Drafts, "ids" | "get" | "base">,
    shown?: VisibleModel,
  ) {
    this.main = shown?.real === project ? shown : sight.see(project);
    this.shown = shown ?? this.main;
  }

  /** An open draft as they see it: what was hidden in the copy of main it was made from is hidden in it too. Null when one of the two cannot be read, or there is no such draft. */
  draft(id: string): VisibleModel | null {
    const known = this.seenDrafts.get(id);
    if (known !== undefined) return known;
    let seen: VisibleModel | null;
    try {
      const draft = this.drafts.get(id);
      seen = this.shown.real === draft ? this.shown : this.sight.see(draft, this.drafts.base(id));
      seen.reloadIfChanged();
    } catch {
      seen = null;
    }
    this.seenDrafts.set(id, seen);
    return seen;
  }

  /** The version shown, main, then each open draft; a draft is read only when the ones before did not do. */
  *versions(): Generator<VisibleModel> {
    yield this.shown;
    if (this.shown !== this.main) yield this.main;
    for (const id of (this.ids ??= this.drafts.ids())) {
      const seen = this.draft(id);
      if (seen && seen !== this.shown) yield seen;
    }
  }

  /** Whether one version has what a target names. */
  isIn(version: VisibleModel, t: CommentTarget): boolean {
    let has = this.has.get(version);
    if (!has) this.has.set(version, (has = hasIn(version)));
    return has(t);
  }

  /** The first version that has it, or null: then it is nothing they see. */
  find(t: CommentTarget): VisibleModel | null {
    for (const v of this.versions()) if (this.isIn(v, t)) return v;
    return null;
  }

  /** What it is called in the first version that has it; null when none does. */
  nameOf(t: CommentTarget): string | null {
    const at = this.find(t);
    return at && targetNamesIn(at.workspace)(t);
  }
}

/** Two objects with one ID: nothing says which of them a target is about. */
const hasIn = (version: VisibleModel): ((t: CommentTarget) => boolean) => {
  try {
    return targetsIn(version.workspace);
  } catch {
    return () => false;
  }
};
