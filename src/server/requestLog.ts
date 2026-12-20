/**
 * The request log and the request's log context (HUB-04).
 *
 * `requestLog` runs first in a project's app and in the hub's app. It always runs the request inside the log context
 * (core/logContext.ts), so the error lines written while it runs name the project and, once `logPerson` has run after
 * sign-in, the person. With a writer (`dp serve --log-requests`: standard error) it also writes one JSON line per request
 * the app answers, once the answer is final (the error handler has run), with these keys in this order:
 *
 *   {"time":"2026-12-20T10:15:02.123Z","person":"ann","project":"payments","method":"PATCH","route":"/api/elements/:id","status":200,"ms":12}
 *
 * - `time`: when the request came in (ISO); `ms`: the milliseconds until the answer was ready (a streamed body may go on).
 * - `person`: the signed-in name, or null (sign-in off, not signed in, or a page or asset, which does not look at the sign-in).
 * - `project`: the project's ID in a hub, or null (a single project; a request the hub answers itself).
 * - `route`: the pattern of the route that answered (`routeOf`), never the path that was asked for: paths hold people's
 *   names, credential names and element and draft IDs. A line holds no value from the path, the query string, a header,
 *   a cookie or the body.
 *
 * Once per request: a hub passes most `/api/*` requests on to a project's app, which writes their line itself. The hub's
 * forwarding route calls `markForwarded` just before it does, and the hub's own `requestLog` then writes nothing. The mark
 * is a context variable, set in process: no header a client could send can switch a line off. Intercept points (System
 * Testing) are listeners of their own and are not logged here.
 */

import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { runWithLogContext, setLogPerson, type LogContext } from "../core/logContext.js";

declare module "hono" {
  interface ContextVariableMap {
    /** Set by the hub just before it passes the request on to a project's app (`markForwarded`): that app writes its line. */
    dpForwarded: true;
  }
}

/** Where request lines go: one line per call, with no line break. */
export type RequestLogWriter = (line: string) => void;

/** The writer of `dp serve --log-requests`: each line on standard error. */
export const stderrRequestLog: RequestLogWriter = (line) => process.stderr.write(line + "\n");

/** What `route` says for the built UI: its catch-all `/*` (index.html and the assets), or any path that is not under /api. */
const PAGE = "page";
const API_PATH = /^\/api(\/|$)/;

/**
 * The route that answered, for a log line: the pattern of the first matched route with a method of its own (not a
 * middleware or a route for every method, whose method is ALL) among the routes that ran, up to the one that answered.
 * The UI's catch-all `/*` is "page". When no such route ran (only middleware answered: a 401 before sign-in, a 413 body,
 * a refused host; or nothing matched: an unknown /api path), it is `/api/*` for an /api path and "page" for any other.
 */
export function routeOf(c: Context): string {
  const ran = matchedRoutes(c).slice(0, c.req.routeIndex + 1);
  const route = ran.find((r) => r.method !== "ALL");
  if (route) return route.path === "/*" ? PAGE : route.path;
  return API_PATH.test(c.req.path) ? "/api/*" : PAGE;
}

/** The hub's forwarding route, just before it passes the request on: the project's app writes this request's line. */
export function markForwarded(c: Context): void {
  c.set("dpForwarded", true);
}

/**
 * Middleware, installed first (before the request protection): runs the request in its log context for `project`, and
 * with `write` writes the request's line once the answer is final.
 */
export function requestLog(opts: { project: string | null; write?: RequestLogWriter }): MiddlewareHandler {
  const { project, write } = opts;
  return async function dpRequestLog(c, next) {
    const time = new Date().toISOString();
    const started = performance.now();
    const ctx: LogContext = { project, person: null };
    await runWithLogContext(ctx, next);
    if (!write || c.get("dpForwarded")) return;
    const line = { time, person: ctx.person, project, method: c.req.method, route: routeOf(c), status: c.res.status, ms: Math.round(performance.now() - started) };
    try {
      write(JSON.stringify(line));
    } catch {
      /* a line that cannot be written never changes the answer */
    }
  };
}

/** Middleware, right after `authenticate` (which sets `dpWho`): the rest of the request's lines name the signed-in person. */
export const logPerson: MiddlewareHandler = async (c, next) => {
  setLogPerson(c.get("dpWho")?.user?.name ?? null);
  await next();
};
