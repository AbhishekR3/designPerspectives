/** What the request's person sees of every version of the project, for the routes about what is kept beside the model (Wave 19). */

import { SeenPlaces } from "../core/seenPlaces.js";
import { isVisibleModel } from "../core/visibleModel.js";
import type { Ctx } from "./routeContext.js";

/** Null: they see everything. */
export function placesOf(ctx: Ctx): SeenPlaces | null {
  const { sight, src } = ctx.sel();
  return sight && new SeenPlaces(sight, ctx.project, ctx.drafts, isVisibleModel(src) ? src : undefined);
}
