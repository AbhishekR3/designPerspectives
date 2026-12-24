/**
 * What the checklist routes (routes/checklist.ts) and the design review routes (routes/reviews.ts) share: who asks, the items as the
 * version a request shows sees them, and which version a design review is about.
 */

import type { Context } from "hono";
import { checkedItems } from "../core/checklistView.js";
import { draftNow, whereOf, type ReviewVersions } from "../core/designReview.js";
import type { ReviewFiles } from "../core/rules/index.js";
import type { ChecklistItem } from "../shared/types.js";
import { HttpError, type Ctx } from "./routeContext.js";

export interface ChecklistRequests {
  /** Whose name goes on what the request adds or changes: never one it sends. */
  nameOf(c: Context): string;
  /** The files the checks of the code import read. */
  files(): ReviewFiles;
  /** The items as the version shown sees them. */
  annotate(items: readonly ChecklistItem[]): ChecklistItem[];
  /** The version shown and the others there are. */
  versions(): ReviewVersions;
  /** Refuse (409) a change of a row of a design review unless the version shown is the one it is about; an ordinary item always may. */
  needHere(item: ChecklistItem): void;
}

export function checklistRequests(ctx: Ctx): ChecklistRequests {
  const { project, drafts, sel } = ctx;
  const files = (): ReviewFiles => ({ root: project.root, modelDir: project.dir, draftIds: drafts.ids() });
  const versions = (): ReviewVersions => ({
    shown: sel().ref,
    workspace: sel().src.workspace,
    draftIds: drafts.ids(),
    model: (ref) => drafts.modelOf(ref),
    titleOf: (id) => drafts.info(id).title,
  });
  return {
    nameOf: (c) => ctx.who(c).user?.name ?? ctx.gitName() ?? "Anonymous",
    files,
    annotate: (items) => checkedItems(items, sel().src, files),
    versions,
    needHere({ review }) {
      if (!review) return;
      const now = versions();
      const where = whereOf(review.draft, now);
      if (where === "here") return;
      const draft = `the draft "${draftNow(review.draft, now)?.title ?? ""}"`;
      const why = {
        main: "This design review is about the main model. Open the main model to change it.",
        draft: `This design review is about ${draft}. Open that draft to change it.`,
        gone: `This design review was about ${draft}, which was applied or discarded. It is a record now, and cannot be changed.`,
      }[where];
      throw new HttpError(409, why);
    },
  };
}
