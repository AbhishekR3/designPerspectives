/** Local web server: a JSON API over the model files, plus the built browser UI. */

import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { AttachmentError } from "../core/attachments.js";
import { DraftStale } from "../core/batchEdit.js";
import { ApplyConflict, RebaseConflict } from "../core/drafts.js";
import { GitError } from "../core/git.js";
import * as diagrams from "../core/diagrams.js";
import { ModelError } from "../core/modelEdits.js";
import { NotFound } from "../core/project.js";
import { logError } from "../core/logContext.js";
import { UnreadableFile } from "../core/workspace.js";
import { createContext, HttpError, isSeen, type AppOptions, type Ctx } from "./routeContext.js";
import { migrateAllowedRoles } from "../assistant/settings.js";
import { CANNOT_FILTER, PARTS_HIDDEN } from "../shared/hidingWords.js";
import type { DraftStaleFailure } from "../shared/types.js";
import { keepsHouse } from "./agentAuth.js";
import { authorize, ruleOf } from "./auth.js";
import { installProtection } from "./requestProtection.js";
import { logPerson, requestLog, routeOf, type RequestLogWriter } from "./requestLog.js";
import { registerAttachments } from "./routes/attachments.js";
import { registerCharacteristics } from "./routes/characteristics.js";
import { registerCode } from "./routes/code.js";
import { registerCommit } from "./routes/commit.js";
import { registerPush } from "./routes/push.js";
import { registerChecklist } from "./routes/checklist.js";
import { registerReference } from "./routes/reference.js";
import { registerReviews } from "./routes/reviews.js";
import { registerComments } from "./routes/comments.js";
import { registerDecisions } from "./routes/decisions.js";
import { registerDigests } from "./routes/digests.js";
import { registerDrafts } from "./routes/drafts.js";
import { registerEdits } from "./routes/edits.js";
import { registerExport } from "./routes/export.js";
import { registerCredentials, registerHub, type HubCtx } from "./routes/hub.js";
import { registerBmo } from "./routes/bmo.js";
import { registerHelp } from "./routes/help.js";
import { registerImport } from "./routes/import.js";
import { registerPeople, registerRoles } from "./routes/people.js";
import { registerCatalog, registerFlows, registerModel } from "./routes/model.js";
import { registerContracts } from "./routes/contracts.js";
import { registerFindings } from "./routes/findings.js";
import { registerMetrics } from "./routes/metrics.js";
import { registerNotices } from "./routes/notices.js";
import { registerBacktrack, registerHistory, registerRead } from "./routes/readModel.js";
import { registerSidecar } from "./routes/sidecar.js";
import { registerTesting } from "./routes/testing.js";
import { registerTraces } from "./routes/traces.js";
import { registerUi } from "./routes/ui.js";

export { codePair, HttpError, state, type Access, type AppOptions, type Selection } from "./routeContext.js";
export { ROUTE_RULES } from "./auth.js";
export { LOOPBACK_HOSTS, MAX_BODY_BYTES } from "./requestProtection.js";

/** A server's options: AppOptions, and the request log. */
export interface ServerOptions extends AppOptions {
  /** Set: one JSON line per request the app answers goes to it (requestLog.ts; `dp serve --log-requests`). A hub passes it to each project's app. */
  requestLog?: RequestLogWriter;
}

export function createApp(root: string, opts: ServerOptions = {}): Hono {
  return buildApp(root, opts).app;
}

/** Whether the request's person may not see everything. One whose role was not looked up counts as such (a request the hub answers itself). */
function seesPart(c: Context): boolean {
  const who = c.get("dpWho");
  try {
    return who !== undefined && ruleOf(who) !== null;
  } catch {
    return true;
  }
}

/**
 * Errors as JSON answers; the same mapping for a project's app and for the hub's.
 *
 * A person with a rule gets the message of an ordinary error as it is: a change ran on what they see, so it can only name that, and
 * `HiddenPart` names nothing. The two conflicts are worked out on the real models and list what is in them, so such a person gets
 * PARTS_HIDDEN, unless the code that threw one filtered it and says so (`markSeen`). Nor are they told what is wrong in a file of the
 * model that dp cannot read, as in `readerFor` (routeContext.ts).
 */
export function onError(app: Hono): void {
  app.onError((err, c) => {
    if ((err instanceof ApplyConflict || err instanceof RebaseConflict) && !isSeen(err) && seesPart(c)) return c.json({ detail: PARTS_HIDDEN }, 409);
    if (err instanceof GitError) return c.json({ detail: err.message }, 422);
    if (err instanceof ApplyConflict) return c.json({ detail: err.message, conflicts: err.conflicts }, 409);
    if (err instanceof RebaseConflict) return c.json({ detail: err.message, conflicts: err.conflicts, rebase: err.preview }, 409);
    if (err instanceof DraftStale) return c.json({ detail: err.message, stale: true } satisfies DraftStaleFailure, 409);
    if (err instanceof NotFound) return c.json({ detail: err.message }, 404);
    if (err instanceof AttachmentError) return c.json({ detail: err.message }, err.status); // 413 for a size, else 422
    if (err instanceof ModelError) return c.json({ detail: err.message }, 422);
    if (err instanceof UnreadableFile) return c.json({ detail: seesPart(c) ? CANNOT_FILTER : err.message }, 422);
    if (err instanceof HttpError) return c.json({ detail: err.message }, err.status as 400);
    if (err instanceof diagrams.UnknownDiagram) return c.json({ detail: `No diagram ${err.message}` }, 404);
    if (err instanceof HTTPException) return c.json({ detail: err.message || "Bad request." }, err.status);
    // Unexpected: the details (paths, stack) go to the server log, not to the browser. The line names the route's pattern
    // (never the path asked for) and, in a request, the project and the person (core/logContext.ts).
    logError(`${c.req.method} ${routeOf(c)} failed with an unexpected error:`, err);
    return c.json({ detail: "Internal error. See the server log." }, 500);
  });
}

/**
 * A project's app and its context. `opts.hub` set: the app is one project of a hub, which answers the
 * hub-level routes and the UI itself (hub.ts). Otherwise the app serves one project, and answers the
 * hub-level routes as a hub of one.
 */
export function buildApp(root: string, opts: ServerOptions & { hub?: boolean } = {}): { app: Hono; ctx: Ctx } {
  const ctx = createContext(root, opts);
  // BMO's `allowedRoles` of before Wave 26 becomes `bmo.run` in this project's roles, once (a hub does this for its projects).
  if (!opts.hub && keepsHouse(opts)) migrateAllowedRoles(ctx.credentials.root, [{ id: null, root: ctx.project.root }]);
  const app = new Hono();
  onError(app);

  // First: every request runs in its log context (this project, and the person after sign-in), and with the option its
  // line is written once the answer is final, refusals included. In a hub, this app writes the requests the hub passes on.
  app.use("*", requestLog({ project: opts.projectId ?? null, write: opts.requestLog }));
  installProtection(app, { allowedHosts: opts.allowedHosts });

  // Sign-in first (401 before anything about the model is looked at), then the person's role in this project (no access:
  // 403), then the model version, then the permission check, which needs the version: one place decides every change (auth.ts).
  // The person's name goes into the request's log context as soon as the sign-in is known.
  app.use("/api/*", ctx.auth.authenticate);
  app.use("/api/*", logPerson);
  app.use("/api/*", ctx.auth.projectAccess(opts.projectId ?? null, ctx.project.root));
  app.use("/api/*", ctx.selectVersion);
  app.use("/api/*", authorize(ctx));

  ctx.auth.register(app);

  if (!opts.hub) {
    const hub = singleHub(root, ctx);
    registerHub(app, hub);
    registerCredentials(app, hub, ctx.credentials, ctx.fetch);
    registerPeople(app, hub); // accounts are hub-level: a hub answers these itself (hub.ts)
  }
  registerRead(app, ctx);
  registerDrafts(app, ctx);
  registerEdits(app, ctx); // a list of changes in one step (Wave 36)
  registerCommit(app, ctx); // the model folder to git (Wave 17a); an apply uses it too (drafts.ts)
  registerPush(app, ctx); // the repository's commits to its remote (Wave 17c)
  registerExport(app, ctx); // the snapshot as one file, for a person at this computer (Wave 38b)
  registerImport(app, ctx); // before the model routes: its paths are under /api/import
  registerBmo(app, ctx); // before the model routes: its paths are under /api/bmo
  registerHelp(app, ctx, { hub: !!opts.hub }); // GET only: /api/help/search and /news (a hub answers them itself), /api/find, /api/context, /api/bmo/command
  registerCatalog(app, ctx); // before the model routes: "/api/elements/from-catalog" is not an element ID
  registerModel(app, ctx);
  registerSidecar(app, ctx);
  registerHistory(app, ctx);
  registerCode(app, ctx);
  registerFlows(app, ctx);
  registerDecisions(app, ctx);
  registerTraces(app, ctx);
  registerTesting(app, ctx);
  registerBacktrack(app, ctx);
  registerComments(app, ctx);
  registerAttachments(app, ctx); // /api/attachments*: the project's attachment store, beside the model like comments
  registerChecklist(app, ctx);
  registerReviews(app, ctx); // design reviews: rows of the checklist, beside what dp's rules say (Wave 31)
  registerFindings(app, ctx); // the findings of the version shown, and their acknowledgements (Wave 6)
  registerContracts(app, ctx); // the contracts of the version shown, and what was marked as checked (Wave 13)
  registerMetrics(app, ctx); // GET only: coupling and cycles of the version shown (Wave 7)
  registerDigests(app, ctx); // what the code of each container and component of main holds (Wave 22)
  registerCharacteristics(app, ctx); // GET only: the needed and current stars of the version shown (Wave 9)
  registerNotices(app, ctx); // GET only: the person's notices (Wave 34), read from main whatever version is shown
  registerReference(app, ctx);
  registerRoles(app, ctx); // this project's role definitions (X-DP-Project in a hub)

  app.all("/api/*", (c) => c.json({ detail: "Not Found" }, 404));

  if (!opts.hub && !opts.agent) registerUi(app); // an agent asks for data, never for the page

  return { app, ctx };
}

/** A single project seen as a hub of one. */
function singleHub(root: string, ctx: Ctx): HubCtx {
  const entry = { id: "main", name: "", path: root, root: ctx.project.root, catalog: false, ctx: () => ctx };
  return {
    mode: "single",
    name: () => ctx.project.workspace.name,
    dir: root,
    auth: ctx.auth,
    readOnly: ctx.readOnly,
    localAdmin: ctx.localAdmin,
    entries: () => [entry],
    catalogId: null,
    now: ctx.now,
  };
}
