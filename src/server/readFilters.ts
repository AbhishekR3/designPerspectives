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
 * A route with no entry counts as `whole`, and tests/unit/read-filters.test.ts fails: nothing unfiltered is ever sent.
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

const CODE_SEEN: ReadFilter = { own: "routeContext.ts seenCode (core/codeView.ts closedCode): a file that only hidden parts hold is not there" };
const CODE_PLANNED: ReadFilter = { own: "routes/code.ts writeRel: nothing is planned, changed or dropped at a path that is closed" };

const CATALOG_EDIT: ReadFilter = { own: "ctx.edit, from the catalog as the person sees it (hub.ts catalogWorkspace)" };
const COMMENTS: ReadFilter = { own: "routes/comments.ts: every thread, without what it is about where that is not in what the person sees" };
const CHECKLIST: ReadFilter = { own: "checklistRequest.ts: an item about something the person does not see is not there" };
const FILES: ReadFilter = { own: "seenFiles.ts: a stored file that nothing they see refers to is not there" };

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
  "GET /api/home": { own: "routes/hub.ts and core/homeSummary.ts: each project's card, lines and numbers of what the person sees there" },
  "GET /api/home/diagrams": { own: "routes/hub.ts and core/homeSummary.ts homeDiagrams: main of each project as the person sees it; a hidden diagram is left out like one that is gone" },
  "GET /api/home/notices": { own: "routes/notices.ts noticeStores, with the person's role in each project" },
  "GET /api/history": { own: "routes/hub.ts and core/history.ts: each project as the person sees it; a fixed text for a commit that touches a hidden part of any (commitForRole)" },
  "GET /api/catalog": { own: "routes/hub.ts catalogSeen: the catalog as the person's role there sees it" },
  "GET /api/catalog/usage": { own: "routes/hub.ts usageModels: the catalog and each project as the person sees them" },

  // ---- the version shown
  "GET /api/state": { own: "routeContext.ts state: the version as the person sees it; drafts.ts list(sight) for the drafts, with a stand-in for the ID of one whose title they are not told" },
  "GET /api/diagrams/:key": "model",
  "GET /api/changes": "model",
  "GET /api/notes": "model",
  "GET /api/metrics": "model",
  "GET /api/metrics/scan": "whole",
  "GET /api/characteristics": "model",
  "GET /api/findings": { own: "findingsRun.ts: the real model with the hidden set beside it" },
  "POST /api/findings/acknowledge": { own: "findingsRun.ts, and ctx.edit" },
  "POST /api/findings/clear": { own: "findingsRun.ts, and ctx.edit" },
  "GET /api/contracts": { own: "findingsRun.ts, and core/contracts.ts contractsResponse, which leaves out what is hidden" },
  "POST /api/contracts/checked": { own: "core/contracts.ts markPlan, which knows only what the person is shown, and ctx.edit" },
  "GET /api/decisions": "model",
  "GET /api/decisions/compliance": { own: "findingsRun.ts for what dp says; the decisions as the person sees them" },
  "GET /api/decisions/:id": "model",
  "GET /api/decisions/:id/history": { own: "core/decisionHistory.ts: main and each commit as the person sees them, up to the first one that hides the decision; always marked as the visible parts" },
  "GET /api/decisions/:id/markdown": "model",
  "GET /api/backtrack": { own: "routes/readModel.ts seesOf: older versions as the person sees them, commits by commitForRole; the code as in routes/code.ts" },

  // ---- changes of the model
  "PATCH /api/workspace": "model",
  "POST /api/edits": "model",
  "POST /api/elements": "model",
  "POST /api/notes": "model",
  "PATCH /api/elements/:id": "model",
  "DELETE /api/elements/:id": "model",
  "POST /api/elements/:id/move": "model",
  "POST /api/elements/:id/duplicate": "model",
  "POST /api/elements/update": "model",
  "POST /api/elements/delete": "model",
  "POST /api/elements/from-catalog": CATALOG_EDIT,
  "POST /api/elements/:id/catalog": CATALOG_EDIT,
  "POST /api/elements/:id/catalog/sync": CATALOG_EDIT,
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
  "PUT /api/diagrams/:key/pin": "model",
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
  "POST /api/undo": { own: "core/seenDrafts.ts needSeenStep; what it says of the apply of a draft: routes/readModel.ts stepSeen" },
  "POST /api/redo": { own: "core/seenDrafts.ts needSeenStep; what it says of the apply of a draft: routes/readModel.ts stepSeen" },

  // ---- drafts. The one in a path is looked up by what the person's lists call it (core/drafts.ts named).
  "POST /api/drafts": { own: "core/drafts.ts create: a copy of main as it is; its answer is an ID, and with a list of changes what core/batchEdit.ts says of them, made on what the person sees" },
  "PATCH /api/drafts/:id": { own: "core/drafts.ts update: refused for a draft that touches a hidden part, a Deprecated mark on one included; a mark is set only on an element the person sees" },
  "DELETE /api/drafts/:id": { own: "core/drafts.ts remove: refused for a draft that touches a hidden part" },
  "POST /api/drafts/:id/apply": { own: "core/drafts.ts applyAndReport: the merge of what they see, carried into main, with follow-ups only for marked elements of it; routes/commit.ts commitApplied" },
  "GET /api/drafts/:id/apply-preview": { own: "core/drafts.ts previewWithResult: the merge of what they see, and showsOnApply, which names nothing to them; routes/commit.ts commitAhead" },
  "GET /api/drafts/:id/plan": { own: "core/drafts.ts plan: the base and the draft as they see them; the code without closed files" },
  "POST /api/drafts/:id/rebase": { own: "core/drafts.ts rebase: the update of what they see, carried into main" },
  "POST /api/drafts/:id/rebase-preview": { own: "core/drafts.ts rebasePreview: the update of what they see" },
  // The copies of a draft that these three go by hold the draft as it was, hidden parts and all (core/draftCopies.ts).
  "GET /api/drafts/:id/agent-changes": "whole",
  "POST /api/drafts/:id/take-out": "whole",
  "POST /api/drafts/:id/put-back": "whole",

  // ---- code
  "GET /api/code/tree": CODE_SEEN,
  "GET /api/code/files": CODE_SEEN,
  "GET /api/code/file": CODE_SEEN,
  "PUT /api/code/file": CODE_PLANNED,
  "POST /api/code/file": CODE_PLANNED,
  "DELETE /api/code/file": CODE_PLANNED,
  "POST /api/code/revert": CODE_PLANNED,
  "GET /api/code/key": CODE_SEEN,
  "GET /api/code/search": CODE_SEEN,
  "POST /api/code/open-local": { own: "routes/code.ts isGone: a closed file does not open, whatever version is shown" },
  "GET /api/code/dot-paths": "whole",
  "PUT /api/code/dot-paths": "whole",

  // ---- what is kept beside the model
  "GET /api/comments": COMMENTS,
  "POST /api/comments": COMMENTS,
  "PATCH /api/comments/:id": COMMENTS,
  "DELETE /api/comments/:id": COMMENTS,
  "POST /api/comments/:id/replies": COMMENTS,
  "DELETE /api/comments/:id/replies/:rid": COMMENTS,
  "GET /api/checklist": CHECKLIST,
  "POST /api/checklist": CHECKLIST,
  "PATCH /api/checklist/:id": CHECKLIST,
  "DELETE /api/checklist/:id": CHECKLIST,
  "POST /api/checklist/:id/comment": CHECKLIST,
  "POST /api/checklist/:id/follow-up": CHECKLIST,
  "POST /api/checklist/clear": CHECKLIST,
  "POST /api/checklist/starters/:id": CHECKLIST,
  "POST /api/reviews": CHECKLIST,
  "GET /api/reviews/:id": CHECKLIST,
  "DELETE /api/reviews/:id": CHECKLIST,
  "GET /api/reviews/choices": CHECKLIST,
  "GET /api/notices": { own: "routes/notices.ts noticeStores: main, the drafts, the comments and the checklist as the person sees them" },
  "GET /api/attachments": FILES,
  "POST /api/attachments": FILES,
  "GET /api/attachments/:hash": FILES,
  "DELETE /api/attachments/:hash": FILES,
  "POST /api/attachments/remove-unused": FILES,
  "GET /api/attachments/open-types": "none",
  "PUT /api/attachments/open-types": "none",
  "POST /api/open-local": { own: "routes/attachments.ts: a path that the version shown, as the person sees it, or a comment names" },
  "POST /api/elements/:id/attachments": FILES,
  "POST /api/relationships/:id/attachments": FILES,
  "POST /api/diagrams/:key/attachments": FILES,
  // The notes of the project's own handbook: texts beside the model, about no part of it.
  "GET /api/reference": "none",
  "POST /api/reference": "none",
  "GET /api/reference/:slug": "none",
  "PUT /api/reference/:slug": "none",
  "DELETE /api/reference/:slug": "none",
  "POST /api/reference/:slug/copy-from-hub": "none",
  "POST /api/reference/starters": "none",

  // ---- BMO, search and help
  "GET /api/bmo": { own: "routes/bmo.ts statusOf: the settings; the command backend is no route for a person with a rule" },
  // They say where the prompts of people who see everything go.
  "PUT /api/bmo/settings": "whole",
  "POST /api/bmo/preview": { own: "assistant/sight.ts: a prompt of the version as the person sees it, with a second look at its text (contextPack.ts); the import tasks are refused" },
  "POST /api/bmo/run": { own: "as the preview; the answer is not shown when the person's role or what it hides changed meanwhile" },
  "POST /api/bmo/handoff": { own: "as the preview" },
  "POST /api/bmo/handoff/result": { own: "as the run; only a pasted reply, never a file of the folder" },
  "POST /api/bmo/test": { own: "routes/bmo.ts: the command, which can read the project folder, is not started for a person with a rule" },
  "POST /api/bmo/runtime": "none",
  "POST /api/bmo/claude": "whole",
  "GET /api/bmo/not-secret": { own: "assistant/sight.ts entriesSeen: without the entries that name a hidden part or a closed file" },
  // It replaces the whole list, and with it what others would not get back.
  "PUT /api/bmo/not-secret": "whole",
  "GET /api/bmo/command": { own: "routes/help.ts: the version as the person sees it; comments without what they do not see; files as code search, attached ones by seenFiles.ts" },
  // The program of the command backend runs in the project's folder, where it can read everything.
  "POST /api/bmo/command/accept": "whole",
  "GET /api/bmo/conversations": { own: "routes/bmoConversations.ts mayRead: the person's own; no title of one with a turn from when their role saw something else" },
  "POST /api/bmo/conversations": { own: "as the preview; an import in parts is refused" },
  "GET /api/bmo/conversations/:id": { own: "routes/bmoConversations.ts mayRead: without the turns from when their role saw something else" },
  "DELETE /api/bmo/conversations/:id": "none",
  "POST /api/bmo/conversations/:id/plan": { own: "as the preview; not for turns that the person may not read" },
  "GET /api/bmo/talk": {
    own: "routes/bmoTalk.ts: the plan of main as the person sees it (talkPlan.ts), with nothing of the scan; of their own talk only the turns from when their role saw what it sees now",
  },
  "PATCH /api/bmo/talk": { own: "as the GET; a part that the person does not see is answered as one that is not there" },
  // What comes of an import of the code.
  "POST /api/bmo/conversations/:id/cards": "whole",
  "POST /api/bmo/conversations/:id/draft": "whole",
  "GET /api/help/search": "none",
  "GET /api/help/news": "none",
  "GET /api/find": {
    own: "routes/help.ts: the version as the person sees it; comments without what they do not see; docs and reference notes are words; files as code search, attached ones by seenFiles.ts",
  },
  "GET /api/context": { own: "assistant/sight.ts, as a preview" },

  // ---- the whole project, for good: the code import, System Testing, traces, git, the export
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
  // Digests tell what the code of each part holds (routes/digests.ts).
  "GET /api/digests": "whole",
  "GET /api/digests/:id": "whole",
  "POST /api/digests/build": "whole",
  "POST /api/digests/:id/summary": "whole",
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
  "POST /api/export": "whole",
  "POST /api/export/file": "whole",
};

/** Whether a route (its key) is refused to a person with a rule: it is `whole`, or nothing says how it is filtered. */
export const needsWhole = (key: string): boolean => (Object.hasOwn(READ_FILTERS, key) ? READ_FILTERS[key] === "whole" : true);
