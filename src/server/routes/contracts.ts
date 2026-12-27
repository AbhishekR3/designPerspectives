/**
 * The contract routes (Wave 13): the contracts of the version a request shows (main, a draft or a git ref), and marking what
 * one of them says as checked.
 *
 *   GET  /api/contracts                                               ContractsResponse
 *   POST /api/contracts/checked  {relationshipId, items: [{id, hash}]}  ContractsResponse, with the marks
 *
 * The list is made at each request from one run of the checks (server/findingsRun.ts). A request names items by their IDs and the
 * fingerprints the person was shown; what a mark holds, and who and when, are the server's. A contract that changed since is a 409.
 *
 * Also here: who should hear of a change, as the request's person sees the two versions (`consumersSeen`, for the compare answer and
 * the previews of a draft).
 */

import type { Context, Hono } from "hono";
import { projectCodeGate } from "../../assistant/fileGate.js";
import { READ_MANY_MAX_BYTES, type CodeSource } from "../../core/codeFiles.js";
import { SEARCH_BUDGET_MS } from "../../core/codeSearch.js";
import { consumersOfChange, type CodeOfBoth } from "../../core/consumersOfChange.js";
import { ContractMoved, contractsResponse, markChecked, markPlan, type MarkPlan } from "../../core/contracts.js";
import type { Snapshot } from "../../core/diff.js";
import { buildIndex } from "../../core/modelEdits.js";
import type { Project } from "../../core/project.js";
import { isObj } from "../../core/util.js";
import { isoDay } from "../../shared/decisionAlerts.js";
import { CONTRACT_MARKS_MAX, type ConsumersToTell, type ContractsResponse } from "../../shared/types.js";
import { findingsRunner } from "../findingsRun.js";
import { HttpError, needStr, objBody, type Ctx } from "../routeContext.js";

/** The longest ID of an item and the longest fingerprint that a request may send; those of dp are far shorter. */
const SENT_MAX = 100;
/** The longest ID of a relationship that a request may send. */
const ID_MAX = 1000;

/** The code contract files are read from, and what dp may read of it, for an answer that a page waits for: with an end. */
export function contractCode(project: Project, source?: CodeSource): CodeOfBoth["before"] {
  const at = projectCodeGate(project, source);
  return "problem" in at ? at : { ...at, budget: { ms: SEARCH_BUDGET_MS, bytes: READ_MANY_MAX_BYTES } };
}

/** Who should hear of the change from `before` to `after`, both as the person sees them, with the code of each. */
export function consumersSeen(
  ctx: Pick<Ctx, "project">,
  before: Pick<Snapshot, "workspace">,
  after: Pick<Snapshot, "workspace">,
  code: () => { before: CodeSource; after: CodeSource },
): ConsumersToTell[] {
  return consumersOfChange(before, after, () => {
    const sources = code();
    return { before: contractCode(ctx.project, sources.before), after: contractCode(ctx.project, sources.after) };
  });
}

/** The items of a mark request: 1 to CONTRACT_MARKS_MAX of them, each once, with nothing but an ID and the fingerprint shown. */
function itemsOf(v: unknown): { id: string; hash: string | null }[] {
  if (!Array.isArray(v) || !v.length || v.length > CONTRACT_MARKS_MAX) throw new HttpError(422, `"items" must be a list of 1 to ${CONTRACT_MARKS_MAX} things: {id, hash}.`);
  const seen = new Set<string>();
  return v.map((x: unknown, i) => {
    if (!isObj(x) || Object.keys(x).some((k) => k !== "id" && k !== "hash")) throw new HttpError(422, `items[${i}] must be an object with only "id" and "hash".`);
    const { id, hash } = x;
    if (typeof id !== "string" || !id || id.length > SENT_MAX) throw new HttpError(422, `items[${i}].id must be the ID of a thing in the list.`);
    if (hash !== null && (typeof hash !== "string" || !hash || hash.length > SENT_MAX)) throw new HttpError(422, `items[${i}].hash must be the fingerprint that was shown.`);
    if (seen.has(id)) throw new HttpError(422, `items[${i}] is listed twice.`);
    seen.add(id);
    return { id, hash };
  });
}

export function registerContracts(app: Hono, ctx: Ctx): void {
  const run = findingsRunner(ctx);

  const answer = (c: Context) => {
    const r = run(c);
    return c.json(contractsResponse(r) satisfies ContractsResponse);
  };

  app.get("/api/contracts", (c) => answer(c));

  app.post("/api/contracts/checked", async (c) => {
    const b = await objBody(c);
    for (const k of Object.keys(b)) if (k !== "relationshipId" && k !== "items") throw new HttpError(422, `"${k}" is not a field of this request.`);
    const relationshipId = needStr(b, "relationshipId");
    if (!relationshipId || relationshipId.length > ID_MAX) throw new HttpError(422, '"relationshipId" must be the ID of a relationship.');
    const items = itemsOf(b.items);
    let plan: MarkPlan;
    try {
      plan = markPlan(run(c).run.contracts, relationshipId, items);
    } catch (e) {
      if (e instanceof ContractMoved) throw new HttpError(409, e.message);
      throw e;
    }
    const { by } = ctx.attachOptions(c); // as on an acknowledgement: with sign-in off, the name git has here
    const date = isoDay(new Date(ctx.now()));
    ctx.edit((ws) => markChecked(buildIndex(ws), plan, { by, date }));
    return answer(c);
  });
}
