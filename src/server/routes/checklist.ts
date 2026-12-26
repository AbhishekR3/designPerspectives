/**
 * Checklist routes (REC-05): the items with their checks for the version shown, starter lists, and changes to items. The rows of design
 * reviews are items too: PATCH takes their verdict and note, in the version the review is about; they are made and deleted a review at a
 * time (routes/reviews.ts).
 */

import type { Hono } from "hono";
import { checklistResponse } from "../../core/checklistView.js";
import { ModelError } from "../../core/modelEdits.js";
import type { ChecklistResponse } from "../../shared/types.js";
import { checklistRequests } from "../checklistRequest.js";
import { objBody, type Ctx } from "../routeContext.js";

export function registerChecklist(app: Hono, ctx: Ctx): void {
  const { checklist, sel } = ctx;
  const { nameOf, files, list, needSeen, needTarget, annotate, one, versions, needHere } = checklistRequests(ctx);
  /** The whole answer, as the version the request shows sees it. What a file that cannot be read is about is not known, so a person with a rule is not told of it. */
  const response = (): ChecklistResponse => checklistResponse({ list, problems: () => (sel().sight ? [] : checklist.problems()) }, sel().src, files, versions());

  app.get("/api/checklist", (c) => c.json(response()));

  app.post("/api/checklist", async (c) => {
    const b = await objBody(c);
    needTarget(b.target);
    return c.json(one(checklist.add({ text: b.text, kind: b.kind, section: b.section, target: b.target, source: b.source, author: nameOf(c) })));
  });

  /** Add the items of a starter list that are not on the checklist yet; answers the whole checklist. */
  app.post("/api/checklist/starters/:id", (c) => {
    checklist.addStarter(c.req.param("id"), nameOf(c));
    return c.json(response());
  });

  app.patch("/api/checklist/:id", async (c) => {
    const b = await objBody(c);
    const keys = ["text", "kind", "section", "status", "answer", "target", "verdict"] as const;
    if (!keys.some((k) => b[k] !== undefined)) throw new ModelError(`Nothing to change: send ${keys.join(", ")}.`);
    const id = c.req.param("id");
    needSeen(id);
    needTarget(b.target);
    const item = checklist.get(id);
    if (item) needHere(item);
    const patch = { text: b.text, kind: b.kind, section: b.section, status: b.status, answer: b.answer, target: b.target, verdict: b.verdict };
    return c.json(one(checklist.update(id, patch, nameOf(c))));
  });

  app.delete("/api/checklist/:id", (c) => {
    needSeen(c.req.param("id"));
    checklist.remove(c.req.param("id"));
    return ctx.ok(c);
  });

  /** Delete every done item, or every skipped one ({"status": "done" | "skipped"}), of those the person sees; answers the whole checklist. */
  app.post("/api/checklist/clear", async (c) => {
    const b = await objBody(c);
    if (b.status !== "done" && b.status !== "skipped") throw new ModelError('Send {"status": "done"} or {"status": "skipped"}.');
    const mine = new Set(list().map((i) => i.id));
    // By the status shown, so an item dp ticked goes with the ones people ticked.
    checklist.removeMany((items) =>
      annotate(items.filter((i) => mine.has(i.id)))
        .filter((i) => i.status === b.status)
        .map((i) => i.id),
    );
    return c.json(response());
  });
}
