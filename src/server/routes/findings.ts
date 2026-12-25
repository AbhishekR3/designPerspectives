/**
 * The findings routes (MOD-19, Wave 6): the findings of the version a request shows (main, a draft or a git ref), and the
 * acknowledgements of them.
 *
 *   GET  /api/findings                                   FindingsResponse
 *   POST /api/findings/acknowledge  {finding, reason}    FindingsResponse, with the acknowledgement
 *   POST /api/findings/clear        {finding}            FindingsResponse, without it
 *
 * The findings are computed at each request (server/findingsRun.ts). A request names a finding by its ID and never says what it is
 * about: the target is the finding's own, and who and when are the server's. Which rules run, and how serious each is, is in the
 * version shown (its sidecar's `rules`, MOD-20). The answer holds the first findings of each rule whole and says of the rest what
 * they are about (`findingsResponse`); acknowledging and clearing look at all of them.
 */

import type { Context, Hono } from "hono";
import { ruleOf } from "../../core/ackData.js";
import { acknowledgeFinding, clearAcknowledgement } from "../../core/acknowledgements.js";
import { canAcknowledge, findingsResponse } from "../../core/findings.js";
import { buildIndex } from "../../core/modelEdits.js";
import { isoDay } from "../../shared/decisionAlerts.js";
import type { FindingsResponse } from "../../shared/types.js";
import { findingsRunner } from "../findingsRun.js";
import { HttpError, needStr, objBody, type Ctx } from "../routeContext.js";

export function registerFindings(app: Hono, ctx: Ctx): void {
  const run = findingsRunner(ctx);

  const answer = (c: Context, first?: string) => {
    const r = run(c, { first });
    return c.json(findingsResponse(r.run, r) satisfies FindingsResponse);
  };

  /** The body of a change: a finding's ID and nothing but the fields named. */
  const changeBody = async (c: Context, allowed: readonly string[]) => {
    const b = await objBody(c);
    for (const k of Object.keys(b)) if (!allowed.includes(k)) throw new HttpError(422, `"${k}" is not a field of this request.`);
    return { b, finding: needStr(b, "finding") };
  };

  app.get("/api/findings", (c) => answer(c));

  app.post("/api/findings/acknowledge", async (c) => {
    const { b, finding } = await changeBody(c, ["finding", "reason"]);
    const now = run(c, { first: finding }).run;
    const found = now.items.find((i) => i.finding.id === finding)?.finding;
    const unchecked = now.notChecked.find((n) => n.rules.includes(ruleOf(finding)));
    if (!found && unchecked) throw new HttpError(409, `dp could not look at that finding again, so it was not acknowledged. ${unchecked.reason}`);
    if (!found) throw new HttpError(404, "That finding is gone: it was fixed, its rule was switched off, or the model or the code changed. Reload the findings.");
    if (!canAcknowledge(found)) throw new HttpError(422, "An error cannot be acknowledged: it has to be fixed.");
    const { by } = ctx.attachOptions(c);
    const date = isoDay(new Date(ctx.now()));
    ctx.edit((ws) => acknowledgeFinding(ws, buildIndex(ws), found.target, { finding, reason: b.reason, by, date }));
    return answer(c, finding);
  });

  app.post("/api/findings/clear", async (c) => {
    const { finding } = await changeBody(c, ["finding"]);
    ctx.edit((ws) => clearAcknowledgement(ws, buildIndex(ws), finding));
    return answer(c, finding);
  });
}
