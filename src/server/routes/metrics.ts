/**
 * The metrics routes (COD-12, Wave 7). GET only, and nothing is stored: both answers are computed at each request.
 *
 *   GET /api/metrics        MetricsResponse        the figures of the version shown, and what was other in the version compared with
 *   GET /api/metrics/scan   ScanMetricsResponse    the figures of the last code scan. The scan is of the code folder, so the answer is
 *                                                  the same whatever version is shown. An app that reads no code has none.
 */

import type { Context, Hono } from "hono";
import { metricsResponse } from "../../core/metrics.js";
import { currentScanMetrics, NO_SCAN_METRICS } from "../../import/importStatus.js";
import type { MetricsResponse, ScanMetricsResponse } from "../../shared/types.js";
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

  app.get("/api/metrics/scan", (c) => c.json((ctx.noCode ? NO_SCAN_METRICS : currentScanMetrics(ctx.project.root)) satisfies ScanMetricsResponse));
}
