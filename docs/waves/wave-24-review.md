# Wave 24 review: remove a project from a hub

| | |
|---|---|
| Wave | 24: Remove a project from a hub, and start a new project from a copy of another |
| Release | 0.7.0 (with Waves 26 and 21a) |
| Branch | `feat/w24-remove-project`, from `main` at `daad90a` |
| Merge | `f17cdcf` (PR #17), 2026-12-17 |
| Size | Planned M. As built: 25 files, about 1,570 lines added and 120 removed (code, tests, docs, the rebuilt `static/`); M |

## What was built

Commits: `5008305` the server pieces, `6a321a7` the home page and the tests, `0dce398` the docs, `1761ed4` the review fixes.

1. **Remove from this hub** (`Hub.removeProject`, `src/server/hub.ts`). It refuses the shared catalog (422) and an ID the hub does not list (404). In one synchronous step it writes `hub.json` without the entry (other entries and unknown fields kept), drops the project's app and its catalog sync key, and then closes its System Testing session (intercept points, paused calls). The project is unlisted before any file is deleted, so a failed delete never leaves a half-listed project. One line on standard error names who removed which project and whether the files were kept or deleted; nothing is stored.
2. **Also delete the files** (`src/core/projectRemoval.ts`: `removalPlan`, `deletePaths`). The folder is exactly the one `hub.json` names; it is never searched for or guessed.
   - Made by dp and inside the hub (real paths): the whole folder goes.
   - Anything else (an adopted folder, a hand-written entry, a folder outside the hub, a code repository holding `architecture/`): only `architecture/` and `.dp/` go; the folder and everything else in it stay.
   - The delete step is refused (the project can still be removed from the hub) when the folder is missing, is a link (by `lstat`, or because its real path is not its parent's real path plus its name), has no real `architecture/` folder, its `architecture/` or `.dp` is a link, or it is or holds the hub folder, the catalog or another listed project.
   - `fs.rmSync` removes links inside the folder as links and never follows them.
3. **The `"madeByDp": true` flag in `hub.json`** (`HubProject.madeByDp`). Written only where true, so an older `hub.json` is read and written back byte for byte; read as "not made by dp" when absent; a value that is not true or false is refused. dp sets it only when it creates the folder: `addProject` on a folder that did not exist (empty, demo or copy), the demo of a new hub (`initHub`, only when `demo/` did not exist), and the projects `dp init --hub --demo` copies (`copyDemoHub`, only folders the copy created; the shipped `demo/hub/hub.json` carries no flag).
4. **Routes** (hub app only; `needAdmin`, the hub permission `hub.admin`):
   - `GET /api/hub/projects/:id/removal`: the preview (`ProjectRemovalPreview`: folder as written, made by dp, whole or not, "Only people I add", every path, or why deleting is refused). Paths are relative to the hub when inside it.
   - `DELETE /api/hub/projects/:id`, body `{deleteFiles?, paths?}` (`ProjectRemovalAnswer`). With `deleteFiles`, `paths` is required and must be exactly the preview's list, otherwise 422 (missing) or 409 "The files to delete changed since the list was shown. Look again." The server deletes only from its own plan; the list sent is only compared.
   - `POST /api/hub/projects` accepts `template: "copy"` with `from`.
5. **Start from a copy of project X** (`Hub.addProject` with `opts.copyFrom`, `Hub.sourceModel`, `copySource` in `createHubApp`). It copies the main model only, written through `Project.write` as any edit is: the workspace (named for the new project), the sidecar and the decision records. It does not copy role definitions (the copy starts with the starter roles), comments, the checklist, drafts, the import review, `.dp/`, git history or code. It is refused for the catalog, an unknown or missing source, a source whose model cannot be loaded (422), a target folder that already holds a model, a person who cannot open the source (403), and a person whose role there has a non-empty "Cannot see" list (403: a partial copy would silently differ). The copy is made by dp.
6. **Role grants around a removal** (`clearProjectRoles` and `onlyPeopleIAdd(..., {keepOthers})` in `src/core/users.ts`). A removal leaves each person's own role for the project ID in the users file, so adding the folder back (adopt) gives people their roles back; with "Only people I add" ticked on that re-add, the people who had a role of their own keep it. A new project that does not adopt a model clears every person's own role for its ID before it is listed (inside the existing rollback: a failed create puts the users file back byte for byte), so it inherits nobody's access from a removed project of the same ID.
7. **The home page** (`ui/src/pages/HomePage.tsx`, new `ui/src/pages/RemoveProjectDialog.tsx`, `ui/src/styles/home.css`, `ui/src/api.ts`).
   - A Remove button (trash icon) beside each project card, a sibling of the card link so Tab reaches it, and a "Remove…" button in list view. Shown only in a hub, to a person who holds `hub.admin`, not on a read-only server and not on the catalog.
   - Step 1, "Remove {name} from this hub?": the files stay; how to add the project back (New project with its ID when the folder is named for its ID, otherwise by listing it in `hub.json`); for an "Only people I add" project, to tick that box when adding it back.
   - Step 2, a separate confirmation, "Delete the files of {name}?": the folder, the flag in plain words ("dp created this folder, so all of it goes", "dp created this folder, but it is outside the hub, so only these go", "This folder was not made by dp, so only these go"), every path, "This cannot be undone." When deleting is refused, the reason and no delete button.
   - New project: a third template, "A copy of another project", with a picker of the projects that are not the catalog and load without errors.
8. **Decision entries edited:** HUB-05 (removal, the flag, what may be deleted, the routes, the log line, role grants after a removal), HUB-01 (the copy as built; only Wave 15's start step is still not built), HUB-04 (the `madeByDp` field), SEC-05 (adopting with "Only people I add" keeps the roles people already have there). The "Decided, not built" table no longer lists HUB-05, and HUB-01 lists only the start step.

## How it was checked

- `npm run ci` passed in full on `1761ed4` (134 s): typecheck, lint, format, 1,597 unit and API tests, `TESTS.csv` fresh, `static/` unchanged after the build, 323 browser tests, `demo/` unchanged after `make-demo`, the package check and `surface:check`.
- Before the review fixes the browser suite also passed (323); after them `hub.spec.ts` and `people.spec.ts` ran first (43 passed), then the full CI above.
- New tests:
  - `tests/unit/project-removal.test.ts` (16, by the agent that wrote the server pieces): the guards, the flag, byte-for-byte `hub.json`, links not followed, the refusals, the 409 when the list changed, the routes, the copy.
  - `tests/unit/hub-remove.test.ts` (16, by a different agent): `hub.admin` required (403, 401 signed out), `--read-only` refused, no removal route in a single project, `paths` required, re-add with adopt restores role definitions and assignments, the demo added back after its files were deleted, the testing session's port freed, the copy leaves out comments, drafts, checklist, import, `.dp/`, roles and `.git`, the copy refused by "Cannot see" and by no access, `dp init --hub` writes the flag, and the five tests of the review fixes (each failed before its fix).
  - `tests/browser/hub.spec.ts` (5): remove with files deleted (card and folder gone), remove with files kept, the Remove button by keyboard and in list view, New project as a copy, no Remove button without `hub.admin`.
  - `tests/unit/hub.test.ts` and `people-page.test.ts`: three expectations now include `"madeByDp": true`.
- `/code-review` (high): 8 findings.
  - Fixed: a new project with the ID of a removed one inherited its per-person roles (could raise a hub-wide viewer to architect there); "Only people I add" was lost, or its people's roles deleted, when the project was added back; the dialog told people to use a folder field New project does not have; a copy took its source's name; step 2 said "not made by dp" for a dp-made folder outside the hub; a broken source gave a 500.
  - Named, not fixed: work a removed project had already started (a BMO run waiting on its provider, a draft write) can write into the deleted folder when it finishes, recreating `.dp/` or `architecture/` there (see Limits).
  - Fixed by this file: the review file was missing.
- `/security-review`: no finding above low confidence. Candidates checked and rejected: client `paths` choosing what is deleted (only compared), `:id` traversal (never part of a path), links at or above the folder, a whole delete leaving the hub, case-insensitive disks, a copy leaking a model the person cannot read, role escalation through the new users-file helpers (both run only under `hub.admin`), cross-site requests (the existing request protection), XSS.
- Also fixed by the main session before the reviews: `DELETE` with `deleteFiles` and no `paths` skipped the "what was shown is what goes" check; `paths` is now required.

## Public-surface changes and why

`npm run surface:update` added two hub routes to `tests/fixtures/surface.json`: `DELETE /api/hub/projects/:id` ("handler") and `GET /api/hub/projects/:id/removal` ("open" in the snapshot because it is a GET; its handler checks `hub.admin`). They are the removal this wave adds. `POST /api/hub/projects` gains `template: "copy"` and `from`, which the snapshot does not record. No command, flag, exit code, permission or `dp.*` key changed.

## Differences from the plan

- **No `ROUTE_RULES` entry.** The wave file asked for one. Hub-only routes are not in the single-project app, check `hub.admin` in their handler (`needAdmin`), and `tests/unit/auth.test.ts` fails on a rule that names no route of the single-project app. The new routes follow `POST /api/hub/projects`. The read-only refusal and the 404 on a single-project server follow from that.
- **No `.git` in the limited delete.** Nothing records yet whether dp made a project's `.git` (Wave 17b adds the record and the unpushed-commits check). For a project not made by dp a `.git` stays; a whole-folder delete takes everything, a `.git` included (for example the demo's made-up history).
- **The demo hub's projects are flagged when copied**, not in the shipped `demo/hub/hub.json`, so serving the demo hub in place never deletes its folders whole.
- **Added:** the preview route and the required `paths` list (the dialog lists every path, and what was shown is what goes); clearing stale role grants for a new project and keeping them for "Only people I add" on a re-add (from `/code-review`); the copy is named for its new ID.
- **Not changed:** the start choices of Wave 15 do not exist yet, so the copy is a third template in the New project dialog.
- No "Stop and ask" condition fired.

## Limits and not verified

- Work a removed project had already started can write into its deleted folder when it finishes (a BMO provider run, an import, a draft write), recreating `.dp/` or `architecture/` there; nothing lists it again. [Proposal] mark a removed project's context as closed so later writes are refused.
- A project not made by dp keeps its `.git` (Wave 17b).
- Older hubs: an existing demo entry has no flag, so its delete is the limited one; `sample_code/`, `traces/` and `.git` stay.
- A project added back by adopting its folder is not flagged made by dp, so a later delete is the limited one.
- Adopting a different folder under an ID that has stale role grants (from a removed project of that ID) keeps those grants: adopting is how a removed project gets its people back, and dp cannot tell the two apart.
- A project whose folder is not named for its ID cannot be added back from the browser (New project has no folder field); the dialog says to list it in `hub.json`.
- An admin can remove an "Only people I add" project they have no role in; `hub.admin` can already give themselves a role anywhere.
- Not run by hand: a removal on Linux, a hub on a case-insensitive disk with mixed-case paths, a folder outside the hub listed by hand and deleted (covered by unit tests only).
- Manual test rows MT-DRAFT-280 to 286 are in `docs/manual-test-plan.md`, section 9.

## Determinism row (for `docs/determinism.md`, which Wave 1 creates)

| Output | Class |
|---|---|
| The removal preview (what may be deleted, or why not) | computed |

## Notes for the release entry

Added:
- Remove a project from a hub on the home page (people who hold `hub.admin`): remove it from the hub and keep its files, or, in a separate confirmation that lists every path first, also delete its files. The whole folder goes only for a folder dp created inside the hub (`"madeByDp": true` in `hub.json`); otherwise only `architecture/` and `.dp/`. Deleting never follows a link.
- `GET /api/hub/projects/:id/removal` and `DELETE /api/hub/projects/:id`.
- New project as a copy of another project: the model and its decision records, without roles, comments, drafts, history or code (`POST /api/hub/projects` with `template: "copy"`).

Changed:
- A new hub project that does not adopt an existing model clears any role a person still held for its ID from a removed project.
- Adding back a project made with "Only people I add" with that box ticked keeps the roles its people had there.

## Questions

None.

## Feedback

