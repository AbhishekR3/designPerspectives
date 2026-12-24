/**
 * The metrics routes (COD-12, Wave 7). GET only, and nothing is stored: both answers are computed at each request.
 *
 *   GET /api/metrics        MetricsResponse        the figures of the version shown, and what was other in the version compared with
 */

import type { Context, Hono } from "hono";
import { metricsResponse } from "../../core/metrics.js";
import type { MetricsResponse } from "../../shared/types.js";
import type { Ctx } from "../routeContext.js";

export function registerMetrics(app: Hono, ctx: Ctx): void {
  /** The elements the request's person may not see: none until Wave 19 fills it. */
  const hiddenFor = (_c: Context): ReadonlySet<string> => new Set();

  app.get("/api/metrics", (c) => {
    const { src, cmp, cmpTitle, cmpRef } = ctx.sel();
    const hidden = hiddenFor(c);
    const compared = cmp ? { workspace: cmp.workspace, title: cmpTitle ?? cmpRef ?? "", hidden } : null;
    return c.json(metricsResponse({ workspace: src.workspace, hidden }, compared) satisfies MetricsResponse);
  });
}
