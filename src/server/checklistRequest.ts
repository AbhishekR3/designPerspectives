/**
 * What the checklist routes (routes/checklist.ts) and the design review routes (routes/reviews.ts) share: who asks, the items as the
 * version a request shows sees them, and which version a design review is about.
 *
 * For a person whose role has a "Cannot see" list an item that `itemsSeen` leaves out is not there, for every route (Wave 19): it is in no
 * list and no count, and a change of it answers as a change of an item that was never there.
 */

import type { Context } from "hono";
import { ITEM_GONE } from "../core/checklist.js";
import { checkedItems, itemsSeen } from "../core/checklistView.js";
import { cleanTarget } from "../core/comments.js";
import { draftNow, whereOf, type ReviewVersions } from "../core/designReview.js";
import { ModelError } from "../core/modelEdits.js";
import { NotFound } from "../core/project.js";
import type { ReviewFiles } from "../core/rules/index.js";
import type { SeenPlaces } from "../core/seenPlaces.js";
import { HIDDEN_DRAFT } from "../shared/hidingWords.js";
import type { ChecklistItem } from "../shared/types.js";
import { HttpError, type Ctx } from "./routeContext.js";
import { placesOf } from "./seenPlaces.js";

/** Why an item is not put on something: the same words for what is hidden, deleted and made up. */
export const ITEM_ABOUT = "What the item is about is not in this version of the model.";

export interface ChecklistRequests {
  /** Whose name goes on what the request adds or changes: never one it sends. */
  nameOf(c: Context): string;
  /** The files the checks of the code import read. */
  files(): ReviewFiles;
  /** The checklist: the items the person may know of. */
  list(): ChecklistItem[];
  /** Refuse (404), as the store does an item that is not there, one the person may not know of. */
  needSeen(id: string): void;
  /** Refuse what a request puts an item on when the person sees no such thing. */
  needTarget(target: unknown): void;
  /** The items as the version shown sees them. */
  annotate(items: readonly ChecklistItem[]): ChecklistItem[];
  /** The same for an item the request made or changed. */
  one(item: ChecklistItem): ChecklistItem;
  /** The version shown and the others there are. */
  versions(): ReviewVersions;
  /** Refuse (409) a change of a row of a design review unless the version shown is the one it is about; an ordinary item always may. */
  needHere(item: ChecklistItem): void;
}

/** Of `items` (all of the checklist when left out), what a person with a rule may know of, with the names and IDs of drafts as their lists have them. `person`: who they are, outside a request of the project. */
export const itemsFor = (ctx: Pick<Ctx, "checklist" | "drafts">, places: SeenPlaces, items: readonly ChecklistItem[] = ctx.checklist.list(), person?: string | null): ChecklistItem[] =>
  itemsSeen(items, places, (id) => ctx.drafts.nameFor(id, places.sight, person));

export function checklistRequests(ctx: Ctx): ChecklistRequests {
  const { project, drafts, sel } = ctx;
  const files = (): ReviewFiles => ({ root: project.root, modelDir: project.dir, draftIds: drafts.ids() });
  const seen = (items: ChecklistItem[]): ChecklistItem[] => {
    const places = placesOf(ctx);
    return places ? itemsFor(ctx, places, items) : items;
  };
  const list = (): ChecklistItem[] => seen(ctx.checklist.list());
  const annotate = (items: readonly ChecklistItem[]): ChecklistItem[] => checkedItems(items, sel().src, files);
  const versions = (): ReviewVersions => {
    const { workspace } = sel().src;
    const places = placesOf(ctx);
    if (!places) return { shown: sel().ref, workspace, draftIds: drafts.ids(), model: (ref) => drafts.modelOf(ref), titleOf: (id) => drafts.info(id).title };
    // Of the drafts, everything here is in the words of the person's lists, as the rows that `itemsSeen` leaves are.
    const names = new Map(
      drafts.ids().map((id) => {
        const { id: shown, title } = drafts.nameFor(id, places.sight);
        return [shown, { id, title }] as const;
      }),
    );
    const seen = (ref: string) => (ref === "main" ? places.main : places.draft(names.get(ctx.draftId(ref))?.id ?? ""));
    return { shown: sel().shownRef, workspace, draftIds: [...names.keys()], model: (ref) => seen(ref)?.workspace ?? null, titleOf: (id) => names.get(id)?.title ?? HIDDEN_DRAFT };
  };
  return {
    nameOf: (c) => ctx.who(c).user?.name ?? ctx.gitName() ?? "Anonymous",
    files,
    list,
    needSeen(id) {
      if (sel().sight && !list().some((i) => i.id === id)) throw new NotFound(ITEM_GONE);
    },
    needTarget(target) {
      const places = placesOf(ctx);
      if (!places || target === undefined || target === null) return;
      if (!places.find(cleanTarget(target))) throw new ModelError(ITEM_ABOUT);
    },
    annotate,
    one(item) {
      const [shown] = annotate(seen([item]));
      if (!shown) throw new NotFound(ITEM_GONE);
      return shown;
    },
    versions,
    needHere({ review }) {
      if (!review) return;
      const now = versions();
      const { sight } = sel();
      // The row as it is stored, with the draft's own ID.
      const about = review.draft && sight ? drafts.nameFor(review.draft.id, sight) : review.draft;
      const where = whereOf(about, now);
      if (where === "here") return;
      const draft = `the draft "${draftNow(about, now)?.title ?? ""}"`;
      const why = {
        main: "This design review is about the main model. Open the main model to change it.",
        draft: `This design review is about ${draft}. Open that draft to change it.`,
        gone: `This design review was about ${draft}, which was applied or discarded. It is a record now, and cannot be changed.`,
      }[where];
      throw new HttpError(409, why);
    },
  };
}
