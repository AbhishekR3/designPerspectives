/**
 * How every route leaves out what the request's person cannot see (Wave 19, SEC-04): one entry for each route of the app and of the hub, under
 * the keys of ROUTE_RULES ("METHOD /path"). A person whose role has a "Cannot see" list gets only the routes that say how they are filtered.
 *
 * - `model`: it reads only what `ctx.sel()` gives (`src`, `cmp`, `code`, `cmpCode`, `planned`), and writes the model only through `ctx.edit`.
 *   Both leave the hidden parts out by themselves.
 * - `{ own }`: it reads something else as well (a store, the real model beside the hidden set, another project) and filters that itself.
 *   `own` says where, in a few words.
 * - `none`: it says nothing about any part of a model, or only gives back what the request sent.
 * - `whole`: it shows or needs the whole project, so it is refused (403, NEEDS_WHOLE).
 *
 * A route with no entry counts as `whole`, and tests/unit/read-filters.test.ts fails. A route is `LATER` while nobody wired it yet: refused like
 * `whole`, so nothing unfiltered is ever sent. None is left when the wave is built.
 *
 * Who asks: `authorize` (auth.ts), the last middleware before the routes of a project's app, for reading routes too. A server of one project
 * also answers the routes of the hub there, with the person's role in that project.
 *
 * In a hub, the hub's own app answers some routes itself (`hubReadGuard` in hub.ts, before all of them), where no single project is asked for
 * and a person can have a rule in one project and none in the next. So there a `whole` route is refused to a person who has a rule in any
 * project they may open: what it says can be about that project, and nothing tells. A route that is `own` looks up the person's role in each
 * project it speaks of (`whoIn` in routes/hub.ts, or `Auth.roleAndRule`), and reads that project's model only through `Ctx.sightFor`. What a
 * request passes on to a project ("ALL /api/*") is decided by that project's app. `hub.admin` is held by a person, not by a role, and stands
 * above the lists of the roles: who runs the hub sees every project's folder and its files by name.
 */

export type ReadFilter = "model" | "none" | "whole" | { own: string };

/** Not wired yet: refused as `whole`. */
const LATER: ReadFilter = "whole";

const HUB_ADMIN: ReadFilter = { own: "hub.admin stands above a role's list" };

export const READ_FILTERS: Readonly<Record<string, ReadFilter>> = {
  // The 404 answer; in a hub, what is passed on to a project's app, which asks here again.
  "ALL /api/*": "none",

  // ---- sign-in, the server, people, credentials
  "POST /api/login": "none",
  "POST /api/logout": "none",
  "GET /api/me": "none",
  "GET /api/health": "none",
  "GET /api/hub": { own: "routes/hub.ts hubInfo: the projects the person may open; why one cannot be loaded without its words for a person with a rule there" },
  "GET /api/people": "none",
  "POST /api/people": "none",
  "PATCH /api/people/:name": "none",
  "DELETE /api/people/:name": "none",
  "PUT /api/people/:name/hub": "none",
  "POST /api/people/:name/password": "none",
  "GET /api/roles": { own: "routes/people.ts: of the lists only the one of the person's own role" },
  "PUT /api/roles": "none",
  "POST /api/roles/accept": "none",
  "GET /api/roles/pending": "none",
  "GET /api/credentials": "none",
  "POST /api/credentials": "none",
  "PUT /api/credentials/:name": "none",
  "PATCH /api/credentials/:name": "none",
  "DELETE /api/credentials/:name": "none",
  "POST /api/credentials/:name/test": "none",
  "POST /api/credentials/backup": "none",
  "POST /api/credentials/restore": "none",

  // ---- the hub's own
  "GET /api/hub/folders": HUB_ADMIN,
  "POST /api/hub/projects": { own: "hub.ts copySource: no copy of a project the person sees in part; the rest is hub.admin" },
  "DELETE /api/hub/projects/:id": HUB_ADMIN,
  "PATCH /api/hub/projects/:id": HUB_ADMIN,
  "GET /api/hub/projects/:id/removal": HUB_ADMIN,
  "GET /api/hub/projects/:id/settings": HUB_ADMIN,
  "GET /api/hub/reference": "none",
  "POST /api/hub/reference": "none",
  "GET /api/hub/reference/:slug": "none",
  "PUT /api/hub/reference/:slug": "none",
  "DELETE /api/hub/reference/:slug": "none",
  "POST /api/hub/reference/starters": "none",
  "GET /api/home": LATER,
  "GET /api/home/notices": LATER,
  "GET /api/history": LATER,
  "GET /api/catalog": LATER,
  "GET /api/catalog/usage": LATER,

  // ---- the version shown
  "GET /api/state": { own: "routeContext.ts state: the version as the person sees it; drafts by seenDraft" },
  "GET /api/diagrams/:key": "model",
  "GET /api/changes": "model",
  "GET /api/notes": "model",
  "GET /api/metrics": "model",
  "GET /api/metrics/scan": "whole",
  "GET /api/characteristics": "model",
  "GET /api/findings": { own: "findingsRun.ts: the real model with the hidden set beside it" },
  "POST /api/findings/acknowledge": { own: "findingsRun.ts, and ctx.edit" },
  "POST /api/findings/clear": { own: "findingsRun.ts, and ctx.edit" },
  "GET /api/decisions": "model",
  "GET /api/decisions/compliance": { own: "findingsRun.ts for what dp says; the decisions as the person sees them" },
  "GET /api/decisions/:id": "model",
  "GET /api/decisions/:id/markdown": "model",
  "GET /api/backtrack": LATER,

  // ---- changes of the model
  "PATCH /api/workspace": "model",
  "POST /api/elements": "model",
  "PATCH /api/elements/:id": "model",
  "DELETE /api/elements/:id": "model",
  "POST /api/elements/:id/move": "model",
  "POST /api/elements/:id/duplicate": "model",
  "POST /api/elements/update": "model",
  "POST /api/elements/delete": "model",
  "POST /api/elements/from-catalog": LATER,
  "POST /api/elements/:id/catalog": LATER,
  "POST /api/elements/:id/catalog/sync": LATER,
  "DELETE /api/elements/:id/catalog": "model",
  "POST /api/relationships": "model",
  "PATCH /api/relationships/:id": "model",
  "DELETE /api/relationships/:id": "model",
  "POST /api/flows": "model",
  "PUT /api/flows/:key": "model",
  "DELETE /api/flows/:key": "model",
  "POST /api/flows/:key/variants": "model",
  "PUT /api/diagrams/:key/positions": "model",
  "PUT /api/diagrams/:key/layout": "model",
  "POST /api/diagrams/:key/stickies": "model",
  "PATCH /api/diagrams/:key/stickies/:id": "model",
  "DELETE /api/diagrams/:key/stickies/:id": "model",
  "POST /api/styles": "model",
  "PUT /api/styles/:target{.+}": "model",
  "POST /api/tag-groups": "model",
  "PUT /api/tag-groups/:name": { own: "routes/sidecar.ts: no renaming or removing, whatever hidden parts use" },
  "DELETE /api/tag-groups/:name": { own: "routes/sidecar.ts: refused" },
  "PUT /api/characteristics": { own: "routes/sidecar.ts: no renaming or removing, whatever hidden parts use" },
  "PUT /api/cost-settings": "model",
  "PATCH /api/rules-settings": "model",
  "POST /api/lenses": "model",
  "PUT /api/lenses/:id": "model",
  "DELETE /api/lenses/:id": "model",
  "POST /api/decisions": "model",
  "PUT /api/decisions/:id": "model",
  "PATCH /api/decisions/:id/status": "model",
  "DELETE /api/decisions/:id": "model",
  "POST /api/undo": { own: "visibleEdit.ts mayStep" },
  "POST /api/redo": { own: "visibleEdit.ts mayStep" },

  // ---- drafts
  "POST /api/drafts": LATER,
  "PATCH /api/drafts/:id": LATER,
  "DELETE /api/drafts/:id": LATER,
  "POST /api/drafts/:id/apply": LATER,
  "GET /api/drafts/:id/apply-preview": LATER,
  "GET /api/drafts/:id/plan": LATER,
  "POST /api/drafts/:id/rebase": LATER,
  "POST /api/drafts/:id/rebase-preview": LATER,

  // ---- code
  "GET /api/code/tree": LATER,
  "GET /api/code/files": LATER,
  "GET /api/code/file": LATER,
  "PUT /api/code/file": LATER,
  "POST /api/code/file": LATER,
  "DELETE /api/code/file": LATER,
  "POST /api/code/revert": LATER,
  "GET /api/code/key": LATER,
  "GET /api/code/search": LATER,
  "POST /api/code/open-local": LATER,
  "GET /api/code/dot-paths": LATER,
  "PUT /api/code/dot-paths": LATER,

  // ---- what is kept beside the model
  "GET /api/comments": LATER,
  "POST /api/comments": LATER,
  "PATCH /api/comments/:id": LATER,
  "DELETE /api/comments/:id": LATER,
  "POST /api/comments/:id/replies": LATER,
  "DELETE /api/comments/:id/replies/:rid": LATER,
  "GET /api/checklist": LATER,
  "POST /api/checklist": LATER,
  "PATCH /api/checklist/:id": LATER,
  "DELETE /api/checklist/:id": LATER,
  "POST /api/checklist/:id/comment": LATER,
  "POST /api/checklist/:id/follow-up": LATER,
  "POST /api/checklist/clear": LATER,
  "POST /api/checklist/starters/:id": LATER,
  "POST /api/reviews": LATER,
  "GET /api/reviews/:id": LATER,
  "DELETE /api/reviews/:id": LATER,
  "GET /api/reviews/choices": LATER,
  "GET /api/notices": LATER,
  "GET /api/attachments": LATER,
  "POST /api/attachments": LATER,
  "GET /api/attachments/:hash": LATER,
  "DELETE /api/attachments/:hash": LATER,
  "POST /api/attachments/remove-unused": LATER,
  "GET /api/attachments/open-types": "none",
  "PUT /api/attachments/open-types": "none",
  "POST /api/open-local": LATER,
  "POST /api/elements/:id/attachments": LATER,
  "POST /api/relationships/:id/attachments": LATER,
  "POST /api/diagrams/:key/attachments": LATER,
  // The notes of the project's own handbook: texts beside the model, about no part of it.
  "GET /api/reference": "none",
  "POST /api/reference": "none",
  "GET /api/reference/:slug": "none",
  "PUT /api/reference/:slug": "none",
  "DELETE /api/reference/:slug": "none",
  "POST /api/reference/:slug/copy-from-hub": "none",
  "POST /api/reference/starters": "none",

  // ---- BMO, search and help
  "GET /api/bmo": LATER,
  "PUT /api/bmo/settings": LATER,
  "POST /api/bmo/preview": LATER,
  "POST /api/bmo/run": LATER,
  "POST /api/bmo/handoff": LATER,
  "POST /api/bmo/handoff/result": LATER,
  "POST /api/bmo/test": LATER,
  "POST /api/bmo/runtime": LATER,
  "GET /api/bmo/not-secret": LATER,
  "PUT /api/bmo/not-secret": LATER,
  "GET /api/bmo/command": LATER,
  // The program of the command backend runs in the project's folder, where it can read everything.
  "POST /api/bmo/command/accept": "whole",
  "GET /api/bmo/conversations": LATER,
  "POST /api/bmo/conversations": LATER,
  "GET /api/bmo/conversations/:id": LATER,
  "DELETE /api/bmo/conversations/:id": LATER,
  "POST /api/bmo/conversations/:id/plan": LATER,
  // What comes of an import of the code.
  "POST /api/bmo/conversations/:id/cards": "whole",
  "POST /api/bmo/conversations/:id/draft": "whole",
  "GET /api/help/search": "none",
  "GET /api/find": LATER,
  "GET /api/context": LATER,

  // ---- the whole project, for good: the code import, System Testing, traces, git
  "GET /api/import": "whole",
  "POST /api/import/check": "whole",
  "GET /api/import/example": "whole",
  "POST /api/import/file": "whole",
  "POST /api/import/handoff": "whole",
  "POST /api/import/handoff/result": "whole",
  "POST /api/import/ignore": "whole",
  "PUT /api/import/intake": "whole",
  "GET /api/import/interview": "whole",
  "PUT /api/import/interview/answers": "whole",
  "POST /api/import/interview/build": "whole",
  "GET /api/import/interview/files": "whole",
  "GET /api/import/interview/search": "whole",
  "POST /api/import/levels/:level": "whole",
  "GET /api/import/review": "whole",
  "POST /api/import/review/accept-all": "whole",
  "POST /api/import/review/feedback": "whole",
  "POST /api/import/review/items/:key{.+}": "whole",
  "POST /api/import/review/verify": "whole",
  "POST /api/import/scan": "whole",
  "GET /api/testing": "whole",
  "PUT /api/testing/breakpoints": "whole",
  "DELETE /api/testing/calls": "whole",
  "GET /api/testing/calls/:id": "whole",
  "POST /api/testing/calls/:id/release": "whole",
  "POST /api/testing/calls/:id/resend": "whole",
  "GET /api/testing/events": "whole",
  "PUT /api/testing/options": "whole",
  "POST /api/testing/points": "whole",
  "DELETE /api/testing/points/:id": "whole",
  "POST /api/testing/release-all": "whole",
  "POST /api/testing/step": "whole",
  "PUT /api/testing/watches": "whole",
  "GET /api/traces": "whole",
  "GET /api/traces/:id": "whole",
  "GET /api/commit": "whole",
  "POST /api/commit": "whole",
  "PUT /api/commit/on-apply": "whole",
  "POST /api/commit/programs": "whole",
  "GET /api/push": "whole",
  "POST /api/push": "whole",
  "POST /api/push/look": "whole",
  "PUT /api/push/remote": "whole",
  "POST /api/push/accept": "whole",
};

/** Whether a route (its key) is refused to a person with a rule: it is `whole`, or nothing says how it is filtered. */
export const needsWhole = (key: string): boolean => (Object.hasOwn(READ_FILTERS, key) ? READ_FILTERS[key] === "whole" : true);
