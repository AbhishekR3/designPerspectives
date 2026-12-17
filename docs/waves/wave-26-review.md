# Wave 26 review: permissions and project roles

| | |
|---|---|
| Wave | 26: Permissions and project roles (26a the engine, 26b the People and permissions page) |
| Release | 0.7.0 (with Waves 24 and 21a) |
| Branch | 26a: `feat/w26-permissions`, from `main` (merged as GitHub PR #14, `62c683a`). 26b: `feat/w26b-people-page`, from `main` at `62c683a` |
| Merge | 26a: `62c683a` (PR #14), 2026-12-17. 26b: `3cb70b7` (PR #15), 2026-12-17 |
| Size | Planned L (26a M–L, 26b M). 26b as built: 27 files, about 3,500 lines added and 180 removed (code, tests, the rebuilt `static/`); M |

## What was built

### 26a: the engine (steps 2 to 4)

Built on `feat/w26-permissions` and merged before 26b. What exists and where it differs from the plan is in "Differences from the plan".

1. **The permission engine.** `src/shared/permissions.ts` (no Node or DOM imports): 17 project permissions, 3 hub permissions (`hub.admin`, `credentials`, `bmo.settings`), 5 reserved names that dp never grants (`decision.propose`, `reference`, `attach`, `commit`, `push`), one plain-word sentence per permission, and the presets. `src/server/auth.ts`: `ROUTE_RULES` gives each changing route one permission and `decide()` asks one question; the fixed rules are sign-in off = every permission, `--read-only` = `open` and `bmo.run` (and listing and testing credentials for a signed-in `credentials` holder), `ref:` refuses `edit` and `code`, and a route with no rule needs every project permission. Inside a draft `edit` and `code` follow `draft.edit` / `draft.edit.any`; `draft.discard` / `draft.discard.any`; on main `edit`, and `code` needs `code` and `edit`. A refusal names the permission and the role as people see it. `projectAccess` refuses a person with no access (`none`, a role the project does not define, a role without `open`) everything in that project, reading included.
2. **Presets.** Architect (every project permission, lens Architect), Engineer (the 10 of 0.6.0, lens Engineer), Viewer (`open`, `comment`, `bmo.run`, lens Architect): exactly the rights of the three fixed roles of 0.6.0. A table test compares them.
3. **Role files and the accept step** (`src/core/roles.ts`). `architecture/roles.json` (in git, strict reader, fixed key order, permissions in the order of `PROJECT_PERMISSIONS`, `cannotSee` sorted, byte-stable) and `.dp/roles-accepted.json` (what dp uses). A changed `roles.json` grants nothing until accepted (`dp roles accept`, or `POST /api/roles/accept` with the `hash` of the change shown, so what was shown is what is accepted). No accepted copy: the presets. A broken accepted copy fails closed (nobody holds a role in that project; `dp roles accept` repairs it, and with no `roles.json` restores the presets). A deleted `roles.json` is a pending change back to the presets. `PUT /api/roles` is refused while a valid change waits on disk. `roleAccess(root, roleId)` is the one function Wave 21a's static export uses to act as a role.
4. **The users file** (`src/core/users.ts`). A role is a role ID everywhere; a hub project may hold another ID or `none`; hub permissions are the `hub` list per person. An entry without `hub` derives them (a hub-wide `architect` holds all three, others none), and `hub` is written only when changed, so a 0.6.0 file is read and written byte for byte (fixture `tests/fixtures/compat/0.6.0/users/users.json`, `tests/unit/migration-26.test.ts`). The last-manager guard (`guardChange`): every project keeps one person with `people.manage`, the hub one with `hub.admin`; not applied with sign-in off. `dp users init` and the first `dp users add` refuse a users file nobody could manage.
5. **Routes** (`src/server/routes/people.ts`, mounted by `app.ts` for a single project and by `hub.ts` for a hub): `GET /api/people`; `POST /api/people` (`hub.admin`; the one-time password is in that answer only, `Cache-Control: no-store`); `PATCH /api/people/:name` (a role in a project: `people.manage` there, named in the body; `everywhere`: `hub.admin`); `PUT /api/people/:name/hub` (`hub.admin`); `DELETE /api/people/:name` (`hub.admin`); `POST /api/people/:name/password` (`hub.admin`; ends the person's sessions); `GET /api/roles` (anyone who may open the project), `PUT /api/roles`, `GET /api/roles/pending`, `POST /api/roles/accept` (`people.manage`). Account routes are hub-level, roles are per project. With sign-in off the account routes answer 409 and the roles routes work. No answer carries a password hash or a session.
6. **CLI.** `dp roles list|accept [path] [--project ID] [--users FILE]` (exit 0 done or nothing pending, 1 refused or invalid; `ROLES_EXIT`); `dp users hub NAME --set LIST|none`; `dp users add` and `role` take any role ID a project defines (no fixed choices); `dp bmo set --roles` is removed.
7. **BMO.** `bmo.run` is a permission of each role and replaces `allowedRoles`. `migrateAllowedRoles` (`src/assistant/settings.ts`) runs once when a server that may write starts, and in `dp bmo set`: a preset role that the old list left out loses `bmo.run` in the affected project (it writes `roles.json` and the accepted copy, so a `roles.json` can appear as a new uncommitted file). It stays unfinished until every project is moved: the old fields stay in `.dp/bmo.json` and the old refusal still applies. It never writes an unreadable `roles.json`, and a read-only server never moves anything. Ordinary settings saves keep the old fields. A restore of a credentials backup that adds or replaces the BMO settings needs `bmo.settings` (security fix).
8. **Hub.** The catalog sync (`Hub.syncCatalog`) runs for a project only after the person may open it; `/api/hub`, `/api/home` and `/api/catalog/usage` sync only the projects the person may open (HUB-07).
9. **Lenses and diffs.** Overview is removed from `BUILTIN_LENSES`; a request for it gets Architect unless the project defines a lens `overview`. A role names its default lens. `role:<id>` units: History and `dp diff` show role changes in plain words (`roleChangeText`); roles never enter a draft.
10. **UI.** Role labels come from the role names; the screens check permissions, not role words (`AppState.permissions`, `AppState.readOnlyServer`; `ui/src/pages/importPermissions.ts`: Finalize, Reopen and Ignore follow `import.final`); the BMO roles editor is removed. `static/` is rebuilt.

### 26b: the People and permissions page (steps 5 and 6)

Commits: `79f62ed` the server pieces, `c033052` the page, `47d47fa` the browser tests, `114f99a` the review fixes.

- **The page** `#/people?tab=people|roles&project=ID` (`ui/src/pages/PeoplePage.tsx`; the tab and the project are in the address, so Back works). It is reached from the user chip and from the rail (`Shell.tsx`) when `HubInfo.canManagePeople` is true: a person who holds `people.manage` in some project or `hub.admin`. `Router.tsx` routes it as a hub page.
- **People tab** (`ui/src/pages/PeopleTab.tsx`):
  - Rows are people, columns are projects; each cell is a role, "No access" or "Default" (the person's role everywhere). In a project made with "Only people I add" the default reads "Default (no access: only people added)". A single project has one column and no "No access".
  - The three hub permissions are tick boxes. Add person, Reset password and Remove need `hub.admin`.
  - The one-time password is shown once; the page never keeps it.
  - Every change is shown in words before it is sent ("Sam: Engineer to Viewer"; hub changes through `hubChangeLines`), and a refused change shows the guard's reason.
  - "What can X do here?" opens the plain list of a person's role and permissions in that project.
  - With sign-in off the tab explains `dp users init` and turns nothing on.
- **Roles tab** (`ui/src/pages/RolesTab.tsx`):
  - Pick a project; roles are columns and permissions are rows with tick boxes in the plain-word groups, one sentence each.
  - Rename, default lens (`RolesInfo.lenses`: the built-in lenses and the project's own on main), delete, new role (empty, from a preset, or copied from another project), reset to the presets.
  - The diff in words (`diffRoles`, `roleChangeText`) is shown before saving; the accept panel shows the same diff for a change on disk, with Accept (it sends the hash of the change shown).
  - Without `people.manage` the tab is read-only. One line says that comments are visible to everyone who can open the project and that no role hides them. "Cannot see" is read-only and is not enforced until Wave 19.
- **"What can I do here?"** (`ui/src/common/WhatCanDo.tsx`, `UserChip.tsx`): the same list for the signed-in person, in the user chip.
- **Bell notice** (`ui/src/App.tsx`): a person who holds `people.manage` gets "The role definitions changed on disk: review and accept." (a link to the Roles tab) while `GET /api/roles/pending` says a change waits.
- **"Only people I add"** (`ui/src/pages/HomePage.tsx`, the New project dialog; offered only with sign-in on; refused by the server with sign-in off). The project's entry in `hub.json` gets `"onlyPeopleIAdd": true` (`src/server/hub.ts`, `HubProject.onlyPeopleIAdd`). A person with no role of their own in the users file for that project has no access there, instead of their hub-wide role, so people added later get none either (`roleIn` with `ProjectRule`, `src/shared/roleWords.ts`; `RoleScope.onlyPeopleIAdd` for the guard and `dp roles`). `onlyPeopleIAdd()` in `src/core/users.ts` gives the creator an entry of their own with a role that holds `open` and `people.manage` (their own role there, else the role they act with everywhere, else Architect, else the first such role), and removes any other person's stale entry for that project ID. The answer (`NewProjectAnswer.onlyPeopleIAdd`) names who has no access, and the dialog shows it.
- **Failed create** (`Hub.addProject`): when the users file step or writing `hub.json` fails, only what the call made is removed (the new folder, or the parts of a model that were not there), and the users file gets its bytes back. An adopted folder is never touched, and the same request can be sent again.
- **hub.json keeps unknown fields**, at the top and on each project (`PROJECT_KEYS`; `extra`). `onlyPeopleIAdd` is written only where it is true, so a `hub.json` from 0.6.0 is read and written back byte for byte.
- **Shared pure helpers** `src/shared/roleWords.ts` (no Node or DOM imports), used by the page, the server (History and `dp diff` use `roleChangeText`) and the tests: `diffRoles`, `roleChangeText`, `accessChange`, `hubChangeLines`, `whatCanDo`, `heldGroups`, `permissionGroups`, `holdersIn`, `roleIn` (with the project rule), `roleIdFor` (a role ID from any name; the search for a free ID ends).
- **Answer shapes** (`src/shared/types.ts`): `HubInfo.canManagePeople`, `RolesInfo.lenses`, `PeopleProject.onlyPeopleIAdd`, `NewProjectAnswer`. No new route, command, flag, exit code, permission or `dp.*` key.
- **Navigation details**: the New project link reloads the hub; the Add person form counts a role change as unsaved (`ui/src/common/unsavedRegistry.ts`).
- **Decision entries edited:** SEC-04 (the page built; the "Planned" and "Not built: the page" lines gone), SEC-05 ("Only people I add" built as the flag with the access rule and the creator's entry), HUB-04 (the optional project field, unknown fields kept), SEC-08 (the page shows the symbol from Wave 19 on). Each has a dated row in `docs/decisions-history.md`; the "Decided, not built" table keeps only SEC-04's hiding by tag.

## How it was checked

- **26a:**
  - `npm test`: 1,540 unit and API tests; `npm run test:browser`: 296 tests; the full CI (`npm run ci`) passed, including `surface:check`, `test:list` and the package check.
  - The new tests were written by agents that did not write the code: `permissions.test.ts`, `roles.test.ts`, `people-api.test.ts`, `people-routes.test.ts`, `cli-roles.test.ts`, `migration-26.test.ts`. Tests name permissions and build each role from exactly the permissions they need.
  - `/code-review` (high): 7 findings, all fixed in `a70869d` (the BMO move wrote an unreadable `roles.json` and finished without every project; settings saves dropped the old fields; `dp users init` could write a file nobody could manage; Finalize and Ignore followed `edit` instead of `import.final`; refusals named the role id; `roleFiles` missing from the snapshot).
  - `/security-review`: 1 finding, fixed in `21c5ca0` (restoring a backup that adds or replaces the BMO settings needed only `credentials`, so a credentials holder could point BMO and the stored key at another host; it needs `bmo.settings` now).
- **26b:**
  - Full CI green at `114f99a`: 1,565 unit and API tests, 318 browser tests (typecheck, lint, format, `tests/TESTS.csv`, the UI build with `static/` committed, `make-demo` unchanged, the package check).
  - Tests added: `tests/unit/people-page.test.ts` (24 tests: the shared helpers, the New project rule, the rollback, hub.json round trips), 34 added lines in `tests/unit/cli-roles.test.ts`, and `tests/browser/people.spec.ts` (20 tests).
  - The browser tests were written by an agent that did not write the page. They found no bug and passed 54 of 54 runs over 3 repeats.
  - `/code-review` (high): 7 findings. Six were fixed in `114f99a`: "Only people I add" was a `none` written per person and missed people added later (now the flag on the project); a failed new project left files behind and changed the users file; `hub.json` lost fields dp does not know; a role ID from some names could not be made; the New project link did not reload the hub; the pending-roles notice did not follow the model shown; and Add person did not count a role change as unsaved. The seventh was these docs.
  - `/security-review` of 26b: no findings at confidence 7 or more. Security check of `114f99a` (the `onlyPeopleIAdd` flag, the guard with it, the rollback, hub.json extras): no findings at confidence 7 or more; every server and CLI role lookup was traced and passes the project's rule.
  - By hand: not walked in a browser by a person; the browser tests drove the page.
- BMO: on in this project with the handoff backend and no LLM connected, so it was not used for the wave's checks. A local Ollama (`gemma3:1b`) was used on 2026-12-17 in a scratch copy of the demo to run every BMO task once; that found the Ollama schema fix that shipped with 26a (U1 in the manual test plan).

## Public-surface changes and why

**26a** (`npm run surface:update` was run; `tests/fixtures/surface.json` differs as follows):

- **Actions.** `admin` is split into `hub.admin`, `credentials` and `bmo.settings`; `people.manage`, `comment.moderate`, `draft.edit.any` and `draft.discard.any` are new. Why: SEC-04, the plan's section 1.
- **Routes.** The people and roles routes of item 5, each with its permission. Why: accounts and roles are managed through the server, and the CLI and a page use the same routes.
- **Commands.** `dp roles list`, `dp roles accept` and `dp users hub` are new; `dp users add --role` has no fixed choices; `dp bmo set --roles` is removed. Why: roles are defined per project; BMO's own role list is replaced by `bmo.run`.
- **Exit codes.** `dp roles accept`: 0 done or nothing pending, 1 refused.
- **`roleFiles`** (was `null`): the two files, the role keys, the permission names (project, hub, reserved) and the presets. Why: dp's own role file format is promised from the 1.0.0 release candidate (STK-04), so the snapshot guards it from now on.
- **Files.** `architecture/roles.json` (new, in git) and `.dp/roles-accepted.json` (new, outside git). The users file gains an optional `hub` list per person (additive; absent for a 0.6.0 file).

**26b:** none. The snapshot did not change (`npm run surface:check` passes). The page uses the routes of 26a. Only answer shapes grew: `HubInfo.canManagePeople`, `RolesInfo.lenses`, `PeopleProject.onlyPeopleIAdd`, `NewProjectAnswer`. The new optional `onlyPeopleIAdd` field of a `hub.json` project entry is additive: an old file opens and is written back byte for byte.

## Differences from the plan

**26a**

- **A role has an ID.** The plan keyed roles by name. The code stores a stable slug `id` (the users file holds it) besides `name`, so a rename changes no assignment. The 0.6.0 IDs are `architect`, `engineer`, `viewer`; `none` and `default` are never role IDs. Units are `role:<id>`.
- **`allowedRoles` is not dropped on the next settings write.** Only a finished move removes it (item 7); a settings save keeps it exactly as the file holds it.
- **Hub permissions have their own route** (`PUT /api/people/:name/hub`), so a `hub.admin` holder without `people.manage` can change them.
- **No `roles.json` is written for a new project.** The presets apply with no accepted copy; the first save writes both files.
- **The accept step takes the hash of the change shown** (`RolesStale`, HTTP 409, when the file changed since), and a corrupt accepted copy fails closed. The plan said neither.
- **The people routes are hub-level and `PATCH` names the project in the body**, not in `X-DP-Project`, so one page can show every project the caller manages (`GET` lists a column for each).

**26b**

- **The diff before saving is computed in shared code** (`src/shared/roleWords.ts`), not by a preview route. The page and the server use the same functions, and no route was added. Trade-off: the page shows what it computes from the answers it holds; the server still checks the real request.
- **"Only people I add" is a flag on the project in `hub.json`**, not `none` written for each person (the plan's section 4 and the Tests list). Why: `none` per person missed people added after the project was made. Trade-off: `hub.json` (in git) now carries an access rule; it is read as the rule, and the rule only removes access, so a pulled `hub.json` cannot grant any.
- **The creator gets an entry that manages the project** (a role with `open` and `people.manage`), so somebody can give the others a role; the plan said "the project's role that holds `people.manage`".
- **A bell notice for `people.manage` holders** when the role definitions changed on disk, refreshed when the model shown changes. The plan named only the accept panel.
- **"Cannot see" is shown read-only** and the visibility symbol is not shown yet (Wave 19), as the plan allowed.
- **The page is reached from the user chip and the rail**; the plan also named Settings, and it is not linked from there.
- **Added, not in the plan:** a failed new project removes only what it made and puts the users file back; `hub.json` keeps fields dp does not know; `RolesInfo.lenses` for the default-lens choice.
- The demo ships no accounts, so the tour stop (step 17 of `demo/README.md`) tells how to try the page in a copy with `dp users init`.
- No "Stop and ask" fired.

## Limits and not verified

- `cannotSee` is stored, kept and shown in diffs and on the Roles tab, and enforced by nothing until Wave 19. The visibility symbol of SEC-08 waits for Wave 19.
- [Wave 4](wave-04-roles-data-variants.md)'s help card will link to the page when that wave is built; nothing links from a help card yet.
- The static export function `roleAccess` has no caller yet (Wave 21a).
- The `dp users` commands and the people routes rewrite the whole users file without a lock: two at once can lose a change (unchanged from before).
- The bell notice looks again when the model shown changes, not when the browser window gets focus: a role file changed on disk while a tab sits open shows after the next change of model or a reload.
- The roles `GET` routes show every role's definition to anyone who may open the project (owner's choice, SEC-04).
- The page was checked by the browser tests, not walked by a person in a browser.
- Manual test plan rows: MT-DRAFT-259 to 269 were added with 26a; MT-DRAFT-270 to 279 are added for the page (`docs/manual-test-plan.md`).

## Determinism row (for `docs/determinism.md`, which Wave 1 creates)

| Feature | Class | Notes |
|---|---|---|
| Permissions: who may do what, the guard, the diffs, the migration, the page's wording | computed | same input, same result; nothing here uses BMO |

## Notes for the release entry

For the 0.7.0 section (written by the release change; 26a and 26b together):

- **Added:**
  - Each project defines its roles (`architecture/roles.json`) with 17 permissions; Architect, Engineer and Viewer are editable presets with the rights they had.
  - The People and permissions page: who holds which role in which project, what each role allows in plain words, the hub permissions, add a person with a one-time password, reset a password, remove a person; every change is shown in words before it is sent and a refusal says why.
  - "What can I do here?" in the user chip and "What can X do here?" for each person.
  - "Only people I add" when making a project in a hub with sign-in on: nobody else has access until given a role, people added later included.
  - A changed role file takes effect only after it is accepted (`dp roles accept`, or Accept on the page); the bell tells people who manage the project.
  - `dp roles list|accept`, `dp users hub`; routes to manage people and roles; role changes show in History and `dp diff`.
- **Changed:**
  - `admin` is split into `hub.admin`, `credentials` and `bmo.settings`.
  - BMO's `allowedRoles` becomes the permission `bmo.run` (an old list is moved once at the first writable start, which may create `architecture/roles.json`).
  - The Overview lens is removed; each role names its default lens.
  - The catalog sync runs only for people who may open the project.
  - `dp bmo set --roles` is removed; the backup restore needs `bmo.settings` when it carries BMO settings.
  - `hub.json` keeps fields dp does not know.
- A 0.6.0 users file and a 0.6.0 `hub.json` work unchanged.

## Questions

None open. OQ-SEC-1 (who may see the list of accounts), OQ-SEC-2 (a broken accepted copy locks a project) and OQ-SEC-3 (role definitions are readable by everyone who can open the project) were answered by the owner on 2026-12-17: keep each as built. The answers are in SEC-04.

## Feedback

## Questions, options and answers

The wave file's section of that name, word for word:

> None open. The choices are recorded in SEC-04, SEC-05 and HUB-07: roles per project with presets equal to today's bundles; three hub permissions; `.any` permissions instead of scopes; role definitions and hiding rules in the project, assignments in the users file, a changed definition used only after it is accepted; the hub-wide role as the default for a new project unless the creator picks "Only people I add"; the page sketch above; the catalog sync after the access check; Overview removed with a default lens per role. A question that comes up while building goes to [../open_questions.md](../open_questions.md) and this file cites its id.

Answers given by the owner on 2026-12-17:

- **OQ-SEC-1, who may see the list of accounts:** a person who holds `people.manage` in any project sees every account name, with roles only for projects they manage (chosen, as built).
- **OQ-SEC-2, a broken accepted copy:** it fails closed until `dp roles accept` repairs it (chosen, as built).
- **OQ-SEC-3, who reads role definitions:** everyone who can open the project (chosen, as built; the file is in git anyway).
