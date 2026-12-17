# Wave 26: Permissions and project roles

|                 |                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | **26a built** on `feat/w26-permissions` (see "Part 26a as built" below); 26b planned. The design below is settled (SEC-04, SEC-05, HUB-07); the wave agent fills in the details marked [Proposal]. 26b (the People and permissions page, steps 5 and 6) is ready to run                                                                                                    |
| **Branch**      | `feat/w26-permissions`, from `main`. Split point: 26a the permission engine, role files, presets, migration and the routes (steps 2 to 4); 26b the People and permissions page (steps 5 and 6)                                                                                                                                                                                     |
| **Size**        | L (26a M–L, 26b M)                                                                                                                                                                                                                                                                                                                                                                 |
| **Release**     | 0.7.0 (with Waves 24 and 21a). Runs **first in the group**: Wave 24 needs `hub.admin`, Wave 21a needs a role to export as                                                                                                                                                                                                                                                          |
| **Depends on**  | [Wave 28a](wave-28-quality-for-1-0.md) (the fixtures and the public-surface snapshot, so the migration of today's users file is checked byte for byte). Better after [Wave 23](wave-23-review.md) (the `credentials` permission guards sealed values). Every later wave that writes a rule or a test about who may do something uses the permission names defined here |
| **Owner items** | Feature E of [../product-vision.md](../product-vision.md) (several accounts working on one project). SEC-04, SEC-05, HUB-07 in [../decisions.md](../decisions.md). The role table of [Wave 4](wave-04-roles-data-variants.md)'s help card moves to this wave's page                                                                                                                |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

Each project defines its own roles. A role is a name, a set of permissions, a default lens and (from Wave 19) a list of tags its holders cannot see. A person holds one role in each project, or none. Today's Architect, Engineer and Viewer become editable presets with exactly today's rights, so nothing changes for anyone until a person edits a role. One page, "People and permissions", shows and changes all of it in plain words. The Overview lens goes; each role names the lens its holders start with.

## What exists today [Fact; re-anchor first]

- **Actions.** `src/server/auth.ts:68` lists 14 actions (`open`, `comment`, `edit`, `code`, `draft.create`, `draft.edit`, `draft.discard`, `draft.apply`, `import`, `import.final`, `bmo.run`, `testing`, `checklist`, `admin`). `ROUTE_RULES` (`:74`) maps every changing route to one; a route with no entry is architect-only and a test fails (`tests/unit/auth.test.ts`).
- **`decide()`** (`auth.ts:224`) is already action-based, but switches on three fixed roles (`src/core/users.ts:23`, `ROLES`; `Role` in `src/shared/types.ts`). Architect: everything. Viewer: `open`, `comment`, `bmo.run`. Engineer: the rest except main-model edits, code on main, `draft.apply`, `import.final` and `admin`.
- **Rules that are not plain actions:** an engineer edits, plans code in, renames and discards only drafts they started (`notOwn`, `auth.ts:212`); a comment is changed or deleted only by its author or an architect (`mayChange`, `src/server/routes/comments.ts:23`); who may run BMO is also BMO's own `allowedRoles` list, with a per-project part (`src/assistant/settings.ts:65-67`, `canRun`); the start lens follows the role (`LENS_BY_ROLE`, `auth.ts:282`: architect, engineer, overview).
- **Hub-level routes** use `admin`: credentials (`auth.ts:115-118`), BMO settings (`:178`), adding projects (`src/server/routes/hub.ts`, `needAdmin`).
- **Users file** `.dp/users.json` (outside git): each person has a hub-wide `role` and optional `projects: {<id>: role | "none"}` (`users.ts:31-60`, `roleIn`). `none` hides the project everywhere (SEC-05). Managed only with `dp users init|add|passwd|remove|role|list` (`src/cli.ts:876`). The first user must be an architect; the last architect cannot be removed or demoted. No users route and no page exist.
- **Sign-in** is off while the users file does not exist: every request then acts as architect. `--read-only` makes everyone a viewer. A git version (`ref:`) is read-only for everyone.
- **Lenses** are views kept in the browser (MOD-12); `OVERVIEW` and `BUILTIN_LENSES` are in `src/core/designPerspectivesFile.ts:142-150`.
- **Catalog sync** runs before the project's access check: a read by anyone signed in, even a person with no access to that project, can start a write of linked copies (`src/server/hub.ts`, `syncCatalog`; `src/server/routes/hub.ts`).

## Design [settled; details marked Proposal]

### 1. Permissions

A permission is a server action. Scopes are separate `.any` permissions, never a field. `admin` is split and goes away.

**Project permissions**

| Group (shown on the page) | Permission          | What it allows                                                                                       |
| ------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------- |
| See                       | `open`              | Open the project and read everything in it                                                           |
| Comment                   | `comment`           | Add comments, ideas, questions and replies; change or delete one's own                               |
|                           | `comment.moderate`  | Change or delete other people's comments                                                             |
| Change the model          | `edit`              | Change the main model                                                                                |
| Drafts                    | `draft.create`      | Start a draft                                                                                        |
|                           | `draft.edit`        | Change one's own drafts (model, title, description)                                                  |
|                           | `draft.edit.any`    | Change anyone's draft                                                                                |
|                           | `draft.discard`     | Discard one's own drafts                                                                             |
|                           | `draft.discard.any` | Discard anyone's draft                                                                               |
|                           | `draft.apply`       | Apply a draft to main                                                                                |
| Code                      | `code`              | Plan code edits in a draft the person may change (dp does not edit real code files on main; Wave 16) |
| Import                    | `import`            | Scan code, fill the intake, check an import file, make an import draft                               |
|                           | `import.final`      | Finalize or reopen an import level; change what the import ignores                                   |
| BMO                       | `bmo.run`           | Preview and run BMO tasks (a task that writes also needs the draft or edit right it writes with)     |
| System Testing            | `testing`           | Open intercept points; pause, change, answer or resend calls                                         |
| Checklist                 | `checklist`         | Add, change, tick, answer and delete checklist items                                                 |
| Manage                    | `people.manage`     | Give people a role in this project; edit, copy and accept its roles                                  |

Later waves add a permission with its route rules and say which presets hold it: `decision.propose` and `reference` (Wave 3), `attach` (Wave 16), `commit` and `push` (Wave 17). This wave reserves those names (the page lists none of them until its wave adds it).

**Hub permissions** (in a single project they apply to that server, a hub of one)

| Permission     | What it allows                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------- |
| `hub.admin`    | Add and remove projects; add and remove accounts; reset passwords; a per-project code folder (Wave 17b) |
| `credentials`  | Add, change, test, back up and remove saved credentials                                                 |
| `bmo.settings` | Change BMO's settings (backend, models, budgets)                                                        |

[Proposal] A person holds hub permissions directly (three tick boxes on the People tab), not through a second role system: three permissions do not need roles, and the page stays one grid.

**Fixed rules around the permissions**

- Sign-in off: everyone has every permission (one person on a local server).
- `--read-only`: `open` and `bmo.run` only, whatever the role.
- A git version (`ref:`) is read-only for everyone: `edit`, `code` and the draft rights are refused there.
- A route with no `ROUTE_RULES` entry is refused, and a test fails.

### 2. Roles and presets

- A role: `name`, `permissions` (a list), `defaultLens` (a lens id), `cannotSee` (a list of tags and tag-group values; read and kept by this wave, enforced by Wave 19).
- **Presets** with exactly today's rights. A new project gets all three; they are ordinary roles a person with `people.manage` may rename, change or delete.

  | Preset    | Permissions                                                                                                           | Default lens |
  | --------- | --------------------------------------------------------------------------------------------------------------------- | ------------ |
  | Architect | every project permission                                                                                              | Architect    |
  | Engineer  | `open`, `comment`, `draft.create`, `draft.edit`, `draft.discard`, `code`, `import`, `bmo.run`, `testing`, `checklist` | Engineer     |
  | Viewer    | `open`, `comment`, `bmo.run`                                                                                          | Architect    |

- A new role starts with nothing ticked, or from a preset, or as a copy of a role of another project.
- **Overview is removed** from the built-in lenses. A browser that remembered Overview, and a role whose default lens no longer exists, fall back to Architect. Wave 19 adds the DevOps, Security and Business lenses; a role may name any built-in or project lens.

### 3. Where it is stored

- **Role definitions and hiding rules: in the project**, in `architecture/roles.json` [Proposal: the file name], shared through git, written with stable key order like the sidecar, shown by History and `dp diff` (units `role:<name>` in `src/core/modelUnits.ts`, labels in `src/core/diff.ts`). Drafts never carry a role change: the page edits main only and an apply never writes the file. dp's own file: its format is promised from the 1.0.0 release candidate (STK-04).
- **Assignments: in the users file** `.dp/users.json` (outside git, readable only by the account that runs dp): per person a hub-wide role name, `projects: {<id>: <role name> | "none"}` and `hub: [hub permissions]`.
- **Accept step.** dp keeps the definitions it uses in `.dp/roles-accepted.json` [Proposal: one per project folder]. When `architecture/roles.json` on disk differs from it (a pull, a checkout, a hand edit), dp keeps using the accepted copy and shows people with `people.manage` "The role definitions changed on disk: review and accept", with a diff of who gains and loses which permission. Accepting writes the accepted copy. So a pull cannot grant itself rights. A project with no accepted copy uses the presets until a person accepts. Saving on the page writes both files.
- A role name in the users file that the project does not define counts as no access in that project, and the People tab marks it.

### 4. Who gets in

- A person's hub-wide role is the default in every project of the hub, matched by name; a per-project entry overrides it, `none` included.
- **New hub project:** everyone keeps their hub-wide role there, unless the creator ticks "Only people I add" in the New project dialog (everyone else gets `none`; the creator gets the project's role that holds `people.manage`).
- **Last-manager guard:** every project always keeps at least one person who holds `people.manage`, and the hub at least one who holds `hub.admin`. Removing a person, changing a role assignment, setting `none`, editing or deleting a role, or accepting a changed file so that none would be left is refused with the reason. With sign-in off the guard does not apply.

### 5. The engine

- `decide()` asks one question: does this person's role in this project hold the route's permission? The draft rules become `draft.edit` / `draft.edit.any` and `draft.discard` / `draft.discard.any`; `edit` and `code` inside a draft need the draft right for that draft (own or any); on main, `edit`. Comment change and delete: own with `comment`, others' with `comment.moderate`.
- `permissions()` (`auth.ts`) and the state response list the person's permissions in this project, so the UI hides what is refused and a refusal can name the missing permission ("You need `draft.apply` here. People who hold it: Sam, Ana").
- **BMO:** `bmo.run` replaces BMO's own `allowedRoles`. Migration: a `.dp/bmo.json` whose `allowedRoles` (hub or per project) leaves out a role removes `bmo.run` from that preset once, writes the role file and its accepted copy, and drops the field on the next settings write.
- **Catalog sync after the access check (HUB-07):** a request syncs a project's linked copies only after the person passes `open` there; `/api/hub`, `/api/home` and `/api/catalog/usage` sync only the projects the person may open.
- `dp users` keeps its commands and calls the same functions as the routes: `dp users role NAME ROLE [--project ID]` takes a role name of that project; `dp users add` still requires a role. New: `dp roles list [PATH]` (read-only: roles, permissions, default lens) and `dp roles accept [PATH]` (the accept step for a server with no browser; a person with a shell on that machine can already edit `.dp/`).

### 6. Migration of today's users file

A users file written by 0.6.0 (`role: architect|engineer|viewer`, `projects`) loads as the presets of the same names in every project; a hub-wide `architect` also holds the three hub permissions. The file is read unchanged and written byte for byte the same until a person changes something (a compatibility fixture, Wave 28a). The first user created by `dp users init` holds the Architect preset and the three hub permissions.

### 7. The page: People and permissions (26b)

Reached from the user chip menu and from Settings; visible to people with `people.manage` in some project or `hub.admin`.

- **People tab:** rows are people, columns are projects (one column in a single project). Each cell is a role dropdown plus "No access". Columns for the three hub permissions, editable with `hub.admin`. Add person (name, a role per project, a one-time password shown once), reset password, remove (both `hub.admin`). A line under the grid: "Every project keeps at least one person who can manage it"; a refused change shows the guard's reason.
- **Roles tab:** pick a project; roles are columns, permissions are rows with tick boxes in the plain-word groups of section 1, one sentence per permission. Default lens per role. New role (empty, from a preset, or a copy from another project), rename, delete, reset to presets. The "Cannot see" section joins in Wave 19.
- **Who can see it:** wherever the page shows a thing whose visibility could be in doubt (a role's "Cannot see" list, the comments rule), it uses the visibility symbol of SEC-08 (Anyone, Only some, Only you), built in [Wave 19](wave-19-lenses-for-roles.md). The page says in one line that comments are visible to everyone who can open the project and that no role hides them.
- **"What can Sam do here?"**: a plain list of a person's role and permissions in this project, reached from the People grid and as "What can I do here?" from the user chip.
- **Before saving:** a diff in words ("Sam: Engineer to Viewer"; "Reviewer gains `draft.apply`"). Changes take effect on the next request.
- **Accept panel:** the changed-on-disk notice of section 3, with the same diff and an Accept button.
- **Sign-in off:** the Roles tab works (roles can be prepared before sign-in is turned on); the People tab explains `dp users init` and does not turn sign-in on (a remote lock-out risk). Sign-in stays off by default on a loopback server and is required for another host (SEC-04).
- [Wave 4](wave-04-roles-data-variants.md)'s help card links here instead of carrying its own table of roles.

### 8. Demo

The demo tour gains a stop: open People and permissions, look at the three presets, and use "What can a Viewer do here?". The demo ships no accounts or passwords.

## Part 26a as built

Built on `feat/w26-permissions` (steps 2 to 4 of the plan, with the UI following permissions). The plan above stays as the plan; this part says what exists and where it differs. The review file `docs/waves/wave-26-review.md` is written when 26b closes the wave; the "why" of each surface change that CLAUDE.md asks of it is given here.

### What was built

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

### Differences from the plan

- **A role has an ID.** The plan keyed roles by name. The code stores a stable slug `id` (the users file holds it) besides `name`, so a rename changes no assignment. The 0.6.0 IDs are `architect`, `engineer`, `viewer`; `none` and `default` are never role IDs. Units are `role:<id>`.
- **"Only people I add" is not built.** It belongs to the New project dialog (26b). A new hub project still gives everyone their hub-wide role.
- **`allowedRoles` is not dropped on the next settings write.** Only a finished move removes it (item 7); a settings save keeps it exactly as the file holds it.
- **Hub permissions have their own route** (`PUT /api/people/:name/hub`), so a `hub.admin` holder without `people.manage` can change them.
- **No `roles.json` is written for a new project.** The presets apply with no accepted copy; the first save writes both files.
- **The accept step takes the hash of the change shown** (`RolesStale`, HTTP 409, when the file changed since), and a corrupt accepted copy fails closed. The plan said neither.
- **The people routes are hub-level and `PATCH` names the project in the body**, not in `X-DP-Project`, so one page can show every project the caller manages (`GET` lists a column for each).
- **No `docs/determinism.md` yet**, so its row is here:

| Permissions: who may do what, the guard, the diffs, the migration | computed | same input, same result; nothing here uses BMO |

### How it was checked

- `npm test`: 1,540 unit and API tests; `npm run test:browser`: 296 tests; the full CI (`npm run ci`) passed, including `surface:check`, `test:list` and the package check.
- The new tests were written by agents that did not write the code: `permissions.test.ts`, `roles.test.ts`, `people-api.test.ts`, `people-routes.test.ts`, `cli-roles.test.ts`, `migration-26.test.ts`. Tests name permissions and build each role from exactly the permissions they need.
- `/code-review` (high): 7 findings, all fixed in a70869d (the BMO move wrote an unreadable `roles.json` and finished without every project; settings saves dropped the old fields; `dp users init` could write a file nobody could manage; Finalize and Ignore followed `edit` instead of `import.final`; refusals named the role id; `roleFiles` missing from the snapshot).
- `/security-review`: 1 finding, fixed in 21c5ca0 (restoring a backup that adds or replaces the BMO settings needed only `credentials`, so a credentials holder could point BMO and the stored key at another host; it needs `bmo.settings` now).

### Public-surface changes and why

`npm run surface:update` was run; `tests/fixtures/surface.json` differs as follows.

- **Actions.** `admin` is split into `hub.admin`, `credentials` and `bmo.settings`; `people.manage`, `comment.moderate`, `draft.edit.any` and `draft.discard.any` are new. Why: SEC-04, the plan's section 1.
- **Routes.** The people and roles routes of item 5, each with its permission. Why: accounts and roles are managed through the server, and the CLI and a page use the same routes.
- **Commands.** `dp roles list`, `dp roles accept` and `dp users hub` are new; `dp users add --role` has no fixed choices; `dp bmo set --roles` is removed. Why: roles are defined per project; BMO's own role list is replaced by `bmo.run`.
- **Exit codes.** `dp roles accept`: 0 done or nothing pending, 1 refused.
- **`roleFiles`** (was `null`): the two files, the role keys, the permission names (project, hub, reserved) and the presets. Why: dp's own role file format is promised from the 1.0.0 release candidate (STK-04), so the snapshot guards it from now on.
- **Files.** `architecture/roles.json` (new, in git) and `.dp/roles-accepted.json` (new, outside git). The users file gains an optional `hub` list per person (additive; absent for a 0.6.0 file).

### Limits

- No page: roles are changed with `PUT /api/roles`, by editing `roles.json` and `dp roles accept`, and people with `dp users` or the routes. 26b adds the People and permissions page, "What can Sam do here?", the demo tour stop and the link from Wave 4's help card.
- `cannotSee` is stored, kept and shown in diffs, and enforced by nothing until Wave 19.
- The static export function exists (`roleAccess`) and has no caller yet (Wave 21a).
- The `dp users` commands rewrite the whole users file without a lock: two at once can lose a change (unchanged from before).
- The roles `GET` routes show every role's definition to anyone who may open the project (owner's choice, SEC-04).

### Questions

OQ-SEC-1 (who may see the list of accounts), OQ-SEC-2 (a broken accepted copy locks a project) and OQ-SEC-3 (role definitions are readable by everyone who can open the project) were answered by the owner on 2026-12-17: keep each as built. The answers are in SEC-04.

### Notes for the release entry

- Added: each project defines its roles (`architecture/roles.json`) with 17 permissions; Architect, Engineer and Viewer are editable presets with the rights they had; a changed role file takes effect only after `dp roles accept`; `dp roles list|accept`, `dp users hub`; routes to manage people and roles; a one-time password for a new account; role changes show in History and `dp diff`.
- Changed: `admin` is split into `hub.admin`, `credentials` and `bmo.settings`; BMO's `allowedRoles` becomes the permission `bmo.run` (an old list is moved once at the first writable start, which may create `architecture/roles.json`); the Overview lens is removed, each role names its default lens; the catalog sync runs only for people who may open the project; `dp bmo set --roles` is removed; the backup restore needs `bmo.settings` when it carries BMO settings.
- A 0.6.0 users file works unchanged.

## Determinism

| Output                                               | Class    |
| ---------------------------------------------------- | -------- |
| Who may do what, the guard, the diffs, the migration | computed |
| Nothing here uses BMO                                | —        |

## Questions, options and answers

None open. The choices are recorded in SEC-04, SEC-05 and HUB-07: roles per project with presets equal to today's bundles; three hub permissions; `.any` permissions instead of scopes; role definitions and hiding rules in the project, assignments in the users file, a changed definition used only after it is accepted; the hub-wide role as the default for a new project unless the creator picks "Only people I add"; the page sketch above; the catalog sync after the access check; Overview removed with a default lens per role. A question that comes up while building goes to [../open_questions.md](../open_questions.md) and this file cites its id.

## Stop and ask if

- A change would let a person lock every manager out of a project or the hub in a way the guard cannot catch.
- A route or a response would return a password, a hash or a session.
- A pulled `architecture/roles.json` could change what anyone may do before it is accepted.
- The presets cannot reproduce one of today's rules exactly (the role tests against the presets must pass unchanged).

## Steps and agents

| #   | Step                                                                                                                                     | Agent · model                                    | Files                                                                                                                                                                                                                                                  | Done when                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| 1   | Re-anchor                                                                                                                                | Explore · Haiku                                  | `src/server/auth.ts`, `src/core/users.ts`, `src/shared/types.ts`, `src/assistant/settings.ts`, `src/server/routes/comments.ts`, `routes/bmo.ts`, `routes/hub.ts`, `src/server/hub.ts`, `src/core/designPerspectivesFile.ts`, `src/cli.ts` (`dp users`) | Anchors confirmed; every role word in `src/` and `ui/src/` listed                                                 |
| 2   | The engine: permissions, roles, presets, `decide()`, the accept step, the guard, migration of the users file and of BMO's `allowedRoles` | general-purpose · Opus                           | `auth.ts`, `users.ts`, a new `src/core/roles.ts`, `settings.ts`, `routes/comments.ts`, `routes/bmo.ts`, `routes/hub.ts`, `hub.ts` (sync after the check), `types.ts`                                                                                   | The presets pass today's role tests; a changed file on disk changes nothing until accepted                        |
| 3   | Routes for people and roles, `ROUTE_RULES`, `dp users` on the same functions, `dp roles list                                             | accept`; Overview removed, default lens per role | general-purpose · Opus                                                                                                                                                                                                                                 | a new `src/server/routes/people.ts`, `auth.ts`, `cli.ts`, `designPerspectivesFile.ts`, `modelUnits.ts`, `diff.ts` | Every route allowed with its permission and refused without |
| 4   | Tests of 2 and 3 (not their authors)                                                                                                     | general-purpose · Sonnet                         | `tests/unit/permissions*.test.ts`, `auth.test.ts`, `cli-users.test.ts`, a 0.6.0 users-file fixture                                                                                                                                                     | As listed below                                                                                                   |
| 5   | The page (26b)                                                                                                                           | general-purpose · Sonnet                         | `ui/src/pages/PeoplePage.tsx` (new), `ui/src/common/UserChip.tsx`, `Router.tsx`, `ui/src/hooks/`, the refusal messages                                                                                                                                 | Keyboard reachable; `cd ui && npm run build` committed                                                            |
| 6   | Browser tests                                                                                                                            | general-purpose · Sonnet (not the author of 5)   | `tests/browser/people.spec.ts`                                                                                                                                                                                                                         | As listed below                                                                                                   |
| 7   | Docs                                                                                                                                     | general-purpose · Sonnet                         | as in Docs                                                                                                                                                                                                                                             | All docs updated                                                                                                  |
| 8   | Review                                                                                                                                   | the wave agent                                   | —                                                                                                                                                                                                                                                      | `/code-review` (high) and `/security-review` findings fixed or named                                              |

Only one agent builds the UI or runs browser tests at a time.

## Required in this wave

- Every new non-GET route has a `ROUTE_RULES` entry naming its permission; the test for routes without one passes.
- Works in a hub with per-project roles, in a single project, with sign-in off and with `--read-only`.
- No response, log line or error carries a password, a hash or a session.
- `architecture/roles.json` is byte-stable (same roles, same bytes) and is written with forward slashes.
- The public-surface snapshot (Wave 28a) lists every route with its permission, the permission names, the presets and the role file format; the review file says why each changed.
- The static export (Wave 21a, next in the group) can take a role: this wave exposes "the permissions and hiding rules of role R in project P" as one function.
- New UI can be reached with the keyboard.

## Tests

Tests name permissions, never a role: each builds a role with exactly the permissions it needs.

- **Each route:** allowed with its permission, refused without it, with a message that names the permission.
- **Draft rules:** `draft.edit` changes one's own draft and is refused on another's; `draft.edit.any` changes any; the same for discard; `edit` and `code` in a draft follow the draft right; `edit` on main.
- **Comments:** change or delete one's own with `comment`; another's only with `comment.moderate`. Every comment is visible to everyone with `open`; no role rule hides one (SEC-04).
- **Presets:** one table test compares the three presets with today's bundles; the existing role tests pass against them unchanged.
- **Accept step:** a changed `architecture/roles.json` on disk grants nothing until accepted; after accepting it applies; a project with no accepted copy uses the presets.
- **Guard:** the last holder of `people.manage` in a project and of `hub.admin` in the hub cannot be removed, set to `none`, or lose the permission by a role edit, a role delete or an accept.
- **Hub:** a person with no role in a project does not see it on the home page, in search or in the catalog usage; the catalog sync does not run for them; a new project with "Only people I add" gives everyone else `none`.
- **Migration:** a 0.6.0 users file loads as the presets and is written back byte for byte until changed; a `.dp/bmo.json` with `allowedRoles` limited to two roles removes `bmo.run` from the third.
- **Fixed rules:** sign-in off has every permission; `--read-only` has `open` and `bmo.run` only; a git version refuses `edit`.
- **Lens:** a role's default lens is the start lens; a remembered Overview falls back to Architect.
- **CLI:** `dp users` and the routes give the same result on the same input; `dp roles list` prints the roles; `dp roles accept` accepts.
- **Browser:** add a person, give them a role in one project and none in another, tick one permission in a role and see the person gain it, the diff before save, the guard's refusal, "What can I do here?".

## Docs

- **decisions.md:** edit SEC-04 (permissions, roles per project, presets, accept step, guard), SEC-05 (who gets in, "Only people I add"), SEC-06 (who manages credentials: `credentials`), HUB-07 (sync after the access check), MOD-13 (no Overview; a default lens per role), COD-08 (`bmo.run` replaces `allowedRoles`). Current state only.
- **CONTRIBUTING** security model: permissions, the accept step, the role file in git and the users file outside it, the guard; "people with the repository can read every file".
- **README** (sign-in section), **`.claude/CLAUDE.md`** code map (`roles.ts`, `routes/people.ts`, the page), **demo/README.md** (the new tour stop), **manual-test-plan** (rows for the page and the accept step), **planned_features.md** (A5 built), **docs/determinism.md** (one row).
- The wave's review file, with the notes for the release entry.

## Out of scope

- Hiding data from a role (the "Cannot see" filter): [Wave 19](wave-19-lenses-for-roles.md). This wave only stores and keeps the field.
- Hosted accounts, sign-up, password reset by e-mail, organisations, real-time collaboration (planned feature A6).
- Per-person exceptions to a role (a role with one member gives per-person rights when needed).
- Changing the sign-in idle time or the lock after failed sign-ins (they stay as they are in the code).

## Start prompt

```
Run Wave 26 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-26-permissions-and-roles.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
