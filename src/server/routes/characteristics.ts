/**
 * The characteristics table (MOD-14, Wave 9). GET only, and nothing is stored: it is computed at each request.
 *
 *   GET /api/characteristics   CharacteristicsResponse   the needed and current stars of every part of the version shown, and what was
 *                                                        other in the version compared with. The whole model: the page picks the part.
 *
 * The stars are changed with the element routes (`characteristic` of a patch, routes/model.ts) and the list of characteristics with
 * PUT /api/characteristics (routes/sidecar.ts).
 */

import type { Context, Hono } from "hono";
import { characteristicsResponse } from "../../core/characteristics.js";
import type { ModelSource } from "../../core/project.js";
import type { CharacteristicsResponse } from "../../shared/types.js";
import type { Ctx } from "../routeContext.js";

export function registerCharacteristics(app: Hono, ctx: Ctx): void {
  /** The elements the request's person may not see: none until Wave 19 fills it. */
  const hiddenFor = (_c: Context): ReadonlySet<string> => new Set();

  app.get("/api/characteristics", (c) => {
    const { src, cmp, cmpTitle, cmpRef } = ctx.sel();
    const hidden = hiddenFor(c);
    const table = (m: ModelSource) => ({ workspace: m.workspace, characteristics: m.sidecar.characteristics, decisions: m.decisions, hidden });
    return c.json(characteristicsResponse(table(src), cmp ? { ...table(cmp), title: cmpTitle ?? cmpRef ?? "" } : null) satisfies CharacteristicsResponse);
  });
}
