/**
 * The digest routes (COD-13, Wave 22).
 *
 *   GET  /api/digests                DigestsResponse      which digests are up to date, and why not
 *   GET  /api/digests/:id            DigestResponse       one of them, with its text as Markdown (null where nothing may be shown) and its summaries
 *   POST /api/digests/build          DigestBuildResult    read the code and write them: {ids?} or {level?}, neither for all (permission `import`)
 *   POST /api/digests/:id/summary    DigestResponse       accept or discard the summary that BMO wrote: {do, hash} (permission `edit`, on main)
 *
 * All of them are about the main model and the code folder on disk, whatever version the request shows, and are refused to a role with a "Cannot
 * see" list (readFilters.ts). The GETs write nothing and read files within the time a look has.
 */

import type { Context, Hono } from "hono";
import { acceptSummary, discardSummary, SummaryStale } from "../../assistant/digestKeep.js";
import { NotFound } from "../../core/project.js";
import { buildDigests, DigestsBusy, DigestShelf, digestStates, partMarkdown, summariesOf, whyNoDigest, type BuildOptions } from "../../import/digests.js";
import { isoDay } from "../../shared/decisionAlerts.js";
import * as words from "../../shared/digestWords.js";
import { NEEDS_WHOLE } from "../../shared/hidingWords.js";
import { DIGEST_IDS_MAX, type DigestBuildResult, type DigestResponse, type DigestsResponse } from "../../shared/types.js";
import { decide } from "../auth.js";
import { actingNow, HttpError, objBody, type Ctx } from "../routeContext.js";

const NONE: DigestsResponse = { rows: [], map: { state: "not-checked", why: words.NO_DIGESTS_IN_COPY }, gone: [], noCode: 0, changed: 0, notChecked: 0, problem: words.NO_DIGESTS_IN_COPY };

/** Which parts a build is asked for; 422 for anything else than `{}`, `{ids}` or `{level}`. */
function asked(body: Record<string, unknown>): Pick<BuildOptions, "ids" | "level"> {
  const refuse = (why: string): never => {
    throw new HttpError(422, why);
  };
  const unknown = Object.keys(body).find((k) => k !== "ids" && k !== "level");
  if (unknown !== undefined) refuse(words.unknownField(unknown));
  const { ids, level } = body;
  if (ids !== undefined && level !== undefined) refuse(words.IDS_OR_LEVEL);
  if (level !== undefined) return level === "c2" || level === "c3" ? { level } : refuse(words.BAD_LEVEL);
  if (ids === undefined) return {};
  const isId = (x: unknown): x is string => typeof x === "string" && x !== "";
  return Array.isArray(ids) && ids.length > 0 && ids.length <= DIGEST_IDS_MAX && ids.every(isId) ? { ids: [...new Set(ids)] } : refuse(words.BAD_IDS(DIGEST_IDS_MAX));
}

export function registerDigests(app: Hono, ctx: Ctx): void {
  /** Main as it is on disk: a request that shows a draft or a git version has not looked at it. */
  const main = () => {
    ctx.project.reloadIfChanged();
    return ctx.project;
  };

  /** Who may keep a summary, or accept one, sees what BMO wrote and nobody accepted yet. */
  const mayDecide = (c: Context): boolean => decide("import", actingNow(ctx, c), "main") === null || decide("edit", actingNow(ctx, c), "main") === null;

  /** Looking at the code waits, and by then the person can have no access any more, or a role with a "Cannot see" list: they get none of this. */
  const seesWhole = (c: Context): void => {
    const why = ctx.auth.refusedThere(c, ctx.projectId ?? null, ctx.project.root);
    if (why !== null) throw new HttpError(403, why);
    if (ctx.sightFor(actingNow(ctx, c))) throw new HttpError(403, NEEDS_WHOLE);
  };
  /** The same for the right to change something, asked right before it is written. */
  const again = (c: Context, permission: "import" | "edit") => (): void => {
    const why = decide(permission, actingNow(ctx, c), "main");
    if (why) throw new HttpError(403, why);
    seesWhole(c);
  };

  /** One look after the other: looks that run side by side each take their slice in the same turn of the event loop, and hold everybody else up for all of them. */
  let looks: Promise<unknown> = Promise.resolve();

  app.get("/api/digests", async (c) => {
    if (ctx.noCode) return c.json(NONE);
    const { signal } = c.req.raw; // read before the wait: the server watches the connection from then on
    const look = looks.then(() => digestStates(main(), { signal, proposals: mayDecide(c) }));
    looks = look.catch(() => undefined);
    const states = await look;
    seesWhole(c);
    return c.json(states satisfies DigestsResponse);
  });

  const one = async (c: Context, id: string): Promise<DigestResponse> => {
    const project = main();
    // One shelf for all, so that the state and the texts are of the same record.
    const shelf = new DigestShelf(project);
    const [row] = (await digestStates(project, { ids: [id], shelf, signal: c.req.raw.signal, proposals: mayDecide(c) })).rows;
    seesWhole(c);
    if (!row) throw new NotFound(whyNoDigest(project, id));
    return { ...row, markdown: partMarkdown(project, id, shelf), ...summariesOf(shelf, id, mayDecide(c)) };
  };

  app.get("/api/digests/:id", async (c) => {
    if (ctx.noCode) throw new NotFound(words.NO_DIGESTS_IN_COPY);
    return c.json((await one(c, c.req.param("id"))) satisfies DigestResponse);
  });

  app.post("/api/digests/build", async (c) => {
    const which = asked(await objBody(c));
    try {
      const built = await buildDigests(main(), { ...which, today: isoDay(new Date(ctx.now())), again: again(c, "import"), signal: c.req.raw.signal });
      return c.json(built satisfies DigestBuildResult);
    } catch (e) {
      // Every other ModelError is a 422 by itself (app.ts).
      if (e instanceof DigestsBusy) throw new HttpError(409, e.message);
      throw e;
    }
  });

  app.post("/api/digests/:id/summary", async (c) => {
    const id = c.req.param("id");
    const b = await objBody(c);
    const unknown = Object.keys(b).find((k) => k !== "do" && k !== "hash");
    if (unknown !== undefined || (b.do !== "accept" && b.do !== "discard") || typeof b.hash !== "string") throw new HttpError(422, words.SUMMARY_DO);
    const how = { again: again(c, "edit"), signal: c.req.raw.signal };
    try {
      if (b.do === "accept") await acceptSummary(main(), id, b.hash, { by: ctx.who(c).user?.name ?? ctx.gitName(), today: isoDay(new Date(ctx.now())) }, how);
      else await discardSummary(main(), id, b.hash, how);
    } catch (e) {
      if (e instanceof SummaryStale) throw new HttpError(409, e.message);
      throw e;
    }
    return c.json((await one(c, id)) satisfies DigestResponse);
  });
}
