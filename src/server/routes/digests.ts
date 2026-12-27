/**
 * The digest routes (COD-13, Wave 22).
 *
 *   GET  /api/digests          DigestsResponse      which digests are up to date, and why not
 *   GET  /api/digests/:id      DigestResponse       one of them, with its text as Markdown (null where nothing may be shown)
 *   POST /api/digests/build    DigestBuildResult    read the code and write them: {ids?} or {level?}, neither for all (permission `import`)
 *
 * All three are about the main model and the code folder on disk, whatever version the request shows, and are refused to a role with a "Cannot
 * see" list (readFilters.ts). The GETs write nothing and read files within the time a look has.
 */

import type { Context, Hono } from "hono";
import { NotFound } from "../../core/project.js";
import { buildDigests, DigestsBusy, DigestShelf, digestStates, partMarkdown, type BuildOptions } from "../../import/digests.js";
import { isoDay } from "../../shared/decisionAlerts.js";
import * as words from "../../shared/digestWords.js";
import type { DigestBuildResult, DigestResponse, DigestsResponse } from "../../shared/types.js";
import { decide } from "../auth.js";
import { actingNow, HttpError, objBody, type Ctx } from "../routeContext.js";

const IDS_MAX = 1000;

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
  return Array.isArray(ids) && ids.length > 0 && ids.length <= IDS_MAX && ids.every(isId) ? { ids: [...new Set(ids)] } : refuse(words.BAD_IDS(IDS_MAX));
}

export function registerDigests(app: Hono, ctx: Ctx): void {
  /** Main as it is on disk: a request that shows a draft or a git version has not looked at it. */
  const main = () => {
    ctx.project.reloadIfChanged();
    return ctx.project;
  };

  app.get("/api/digests", async (c) => {
    if (ctx.noCode) return c.json(NONE);
    return c.json((await digestStates(main(), { signal: c.req.raw.signal })) satisfies DigestsResponse);
  });

  app.get("/api/digests/:id", async (c) => {
    if (ctx.noCode) throw new NotFound(words.NO_DIGESTS_IN_COPY);
    const project = main();
    const id = c.req.param("id");
    // One shelf for both, so that the state and the text are of the same record.
    const shelf = new DigestShelf(project);
    const [row] = (await digestStates(project, { ids: [id], shelf, signal: c.req.raw.signal })).rows;
    if (!row) throw new NotFound(words.noSuchPart(id));
    return c.json({ ...row, markdown: partMarkdown(project, id, shelf) } satisfies DigestResponse);
  });

  /** Reading the code takes seconds: the role, and with it a "Cannot see" list, can be another one by then (`import` is not held with one). */
  const again = (c: Context) => (): void => {
    const why = decide("import", actingNow(ctx, c), "main");
    if (why) throw new HttpError(403, why);
  };

  app.post("/api/digests/build", async (c) => {
    const which = asked(await objBody(c));
    try {
      const built = await buildDigests(main(), { ...which, today: isoDay(new Date(ctx.now())), again: again(c), signal: c.req.raw.signal });
      return c.json(built satisfies DigestBuildResult);
    } catch (e) {
      // Every other ModelError is a 422 by itself (app.ts).
      if (e instanceof DigestsBusy) throw new HttpError(409, e.message);
      throw e;
    }
  });
}
