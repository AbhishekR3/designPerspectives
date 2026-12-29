/** `POST /api/edits` (Wave 36, PRO-12): a list of changes in one step, on the draft or the main model that the request names. A person's coding agent
 *  proposes with it, in a draft only; people may use it too. The work is core/batchEdit.ts. A change that was meant for another version is a 409 with
 *  `stale` (app.ts). What a new draft and this route share is here: `POST /api/drafts` takes such a list as well (drafts.ts). */

import type { Hono } from "hono";
import { parseBatch } from "../../core/batch.js";
import { editDraft, editMain } from "../../core/batchEdit.js";
import { DraftLinked } from "../../core/drafts.js";
import { ModelError } from "../../core/modelEdits.js";
import { NEEDS_WHOLE } from "../../shared/hidingWords.js";
import type { BatchAnswer } from "../../shared/types.js";
import { AGENT_READS } from "../agentAuth.js";
import { agentBy, type Who } from "../auth.js";
import { HttpError, objBody, type Ctx } from "../routeContext.js";

/** The longest `version` a request may send. */
const MAX_VERSION = 64;

export const NEEDS_VERSION =
  'Send the "version" of the draft as you read it: the draft\'s plan has it, and so has the answer of every change. dp changes nothing in a draft that is another one by now.';

/** The version that a change was asked for on; undefined: none was sent. */
export function versionIn(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !v || v.length > MAX_VERSION) throw new HttpError(422, `"version" must be the text of 1 to ${MAX_VERSION} characters that dp gave.`);
  return v;
}

/** By whom a change is that an agent asks for, as dp writes it down; null: a person asks, or nobody who signed in. */
export function agentIn(who: Who): string | null {
  if (!who.agent) return null;
  const by = agentBy(who);
  if (by === null) throw new HttpError(403, AGENT_READS); // its app is read-only and refused it already
  return by;
}

/** Run `work` for the request's person. A message about a link in a draft's folder names a file there, which can be that of a hidden decision. */
export function keepingPaths<T>(ctx: Ctx, work: () => T): T {
  try {
    return work();
  } catch (e) {
    throw e instanceof DraftLinked && ctx.sel().sight ? new ModelError(NEEDS_WHOLE) : e;
  }
}

export function registerEdits(app: Hono, ctx: Ctx): void {
  app.post("/api/edits", async (c) => {
    const b = await objBody(c);
    if (Object.keys(b).some((k) => k !== "operations" && k !== "version")) throw new HttpError(422, 'The request body must be a JSON object with only "operations" and "version".');
    const agent = agentIn(ctx.who(c));
    const version = versionIn(b.version);
    if (agent !== null && version === undefined) throw new HttpError(422, NEEDS_VERSION);
    const operations = parseBatch(b.operations);
    ctx.writable(); // a git version is refused
    const { ref, sight } = ctx.sel();
    const ask = { operations, version, sight };
    const answer = keepingPaths(ctx, () => (ref === "main" ? editMain(ctx.project, ask) : editDraft(ctx.drafts, ctx.draftId(ref), { ...ask, agent })));
    return c.json(answer satisfies BatchAnswer);
  });
}
