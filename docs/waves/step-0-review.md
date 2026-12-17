# Step 0 review: before the waves

| | |
|---|---|
| Step | 0: the 0.6.0 release change, the docs rewrite, the pre-wave code batch C-1 to C-11, `local/` and `CLAUDE.local.md`, the small chores |
| Release | 0.6.0 (the release change); the code batch goes into 0.6.1 with Waves 23 and 28a |
| Branches | `release/0.6.0`, `chore/step0-chores`, `feat/c9-remove-linked-work`, `feat/c10-comment-checklist-files`, `fix/line-editing-flake`, `feat/c4-comment-limits`, `feat/c1-rating-steps`, `feat/c3-backtrack-window`, `feat/c5-needs-a-look`, `feat/c6-multi-styles`, `feat/c7-unsaved-guard`, `feat/c8-ui-bugs`, `feat/c2-bmo-on` (each merged to `main` with a merge commit and deleted); `feat/c2-bmo-on` and `feat/w23-sealed-credentials` merged through GitHub PRs #10 and #9, branches kept |
| Merge commits | 0.6.0 `e77c081` (PR #8, tag `v0.6.0`); C-11 and chores `5d37056`; C-9 `2646185`; C-10 `b5b68a1`; line-editing test `6b279a9`; C-4 `71e9e1d`; C-1 `793ee67`; C-3 `5451cd4`; C-5 `4a9f7ee`; C-6 `0f91c2b`; C-7 `15b8bad`; C-8 ``39c371c``; C-2 `6888bce` (PR #10). Dates 2026-12-15 to 2026-12-16 |
| Not done here | C-2 (BMO on by default): built after Wave 23 on `feat/c2-bmo-on`; see the C-2 section |
| Size | Planned "S each". As built: C-9 removed about 6,200 lines; C-7 grew into a navigation gate over five review rounds (about 1,500 lines changed); the other items were S to M |

## What was built

### Before the code

- **Docs rewrite.** Already on `main` (`d638fda`) when step 0 started; nothing to merge.
- **0.6.0 release** (`docs/CONTRIBUTING.md`, Making a release). Release commit `70e3f8c`: the version in `package.json` and `package-lock.json`, the README line, and one line added to the 0.6.0 CHANGELOG section ("macOS and Linux only", STK-01), because the tagged code includes the commit that removed the Windows paths (`6534313`). PR #8, merge `e77c081`, annotated tag `v0.6.0`, GitHub release with the CHANGELOG section as its notes (not a pre-release).
- **C-11 and chores** (`9905eba`). `.gitattributes` with `static/** -diff linguist-generated=true`; the root-file lists in `.claude/CLAUDE.md` and `docs/CONTRIBUTING.md` name it; `.claude/settings.json` allows `Bash(npm test:*)`. The Apache-2.0 note already lists the files it covers (`demo/README.md`, credits section).

### C-9: linked work removed

- Removed: pinning work to objects, the Work page, How it works and the severity mapping, Work across projects, report import, status refresh from GitHub, GitLab, Jira and SonarQube, tool connections, the work overlay and counts, `dp work`, `dp integrations`, the routes `/api/work*`, `/api/work-settings`, `/api/hub/work`, `/api/integrations*` and their `ROUTE_RULES`, `demo/ci-examples/work-import.yml`, and their tests.
- `holderOf` and `Holder` moved to `src/core/targets.ts` (shared by Waves 2 and 6); the target type is `ObjectTarget` in `src/shared/types.ts`. `modelEdits.ts` must not import `targets.ts` (`diagrams.ts` imports `modelEdits.ts`). The `Fetch` type moved to `src/core/util.ts`.
- Old data opens with no migration: a `dp.work` property and a sidecar `work` key are kept as unknown data and never shown; a duplicated box does not copy `dp.work`; a `"work"` lens section and an `@work:` default overlay are dropped on read (`tests/unit/old-linked-work-data.test.ts`).
- Found in review and fixed: BMO's direct backend lost the answer's body stream on the server path, so the response size cap read the whole answer before checking it (`src/server/routes/bmo.ts`; it predates C-9).
- Decision entries: none changed (linked work was already out of 1.0.0).

### C-10: one file per comment thread and per checklist item

- `architecture/comments/<threadId>.json` and `architecture/checklist/<itemId>.json`, through one store, `src/core/recordFiles.ts`. A path is built only from an ID dp makes (`c-`/`k-` + 10 hex). A file dp cannot read (bad JSON, conflict markers, wrong shape, ID not matching the name) is listed and never written over; writes to it are refused with a message naming the file; the others keep working.
- An old single `comments.json` or `checklist.json` is read as it is and split once, on the first change, then renamed `*.json.migrated` (never over an earlier `.migrated`: `-2`, `-3`, …); one beside an already split folder is ignored and listed; one that cannot be read blocks writes until it is fixed. A read never writes.
- The UI says so: the comments panel, the checklist card and the bell list the files that could not be read, with the reason (`UnreadableFile`, `unreadable?` in `CommentList` and `ChecklistResponse`).
- Decision entries edited: REC-01 and REC-05 (the split on the first write; "Not built" removed).

### C-4: comments up to 6,000 characters

- `COMMENT_MAX` 6,000, with `COMMENT_HINT_LEFT` 100, `AUTHOR_MAX` and `ANSWER_MAX` in `src/shared/types.ts` for the server and the UI. The composer shows "N characters left" near the limit (announced to screen readers at 100, 50, 10 and 0 only) and says so when a paste is cut. Deleting one's own thread or reply already worked; it is now tested per role.
- Decision entry edited: REC-01.

### C-1: ratings in 0.25 steps

- A rating is 1 to 5 in steps of 0.25; anything else is an error, never cut or rounded. `dp check` reports a stored rating that is not a quarter step; such a rating does not block edits to other characteristics. The panel has a number field next to the stars; stars and the overlay colour use the nearest whole rating, the chip adds the exact value; a rating below 1 shows as not rated.
- Decision entry edited: the ratings entry ("Not built" removed).

### C-3: backtracking window

- A code file shows its 3 newest commits inside the window and how many more there are; the window is 7, 14, 30 or a custom 1 to 365 days, 7 by default; any other value is a 422. Commits are filtered by date in code (git's `--since` stops at the first commit with an old committer date and lost recent ones). A step's model history keeps 15.
- Decision entry edited: COD-04 and its row in the "Decided, not built" table.

### C-5: "needs a look" counted once

- The home page gives one line per decision that needs a look (proposed included) and its header counts every item it lists; past 30 items, "Show all". The top-bar badge, the Decisions page and the bell use the server's day (`AppState.today`), so the counts cannot differ by a day.
- Decision entries edited: CAN-10, HUB-03.

### C-6: box colours for several boxes

- `POST /api/styles` with `{updates: [{target, patch}]}` (1 to 1,000): one edit, one undo step, all or nothing; a patch sets a key, removes it with `null` or leaves it, so a change from another tab is not undone. `setStyles` in `modelEdits.ts`; one update-list parser shared with `POST /api/elements/update` (`updateList` in `routeContext.ts`); `ROUTE_RULES` `"POST /api/styles": "edit"`.
- The multi-selection panel has Fill, Border and Text colours with "Mixed" and Reset; a colour field commits only when the person changed it.
- Decision entry edited: CAN-04.

### C-7: one unsaved-work guard and a navigation gate

- `useUnsavedGuard(dirty, {scope, message, onDiscard})` on every form with a Save button: the settings dialogs, the draft dialog, import feedback and intake, the code editor, BMO settings, credentials, comment edits and the decision editor. The browser warns before a reload or closing the tab.
- One gate (`ui/src/common/unsavedRegistry.ts`, installed in `ui/src/main.tsx`): a move's place (project, version, diagram, page, selection) before and after decides which scopes it leaves (`selection`, `page:<name>`, `dialog`, `version`); a person-started move asks once about dirty forms there; a move the app makes itself never asks and never throws work away. Browser Back, Forward and typed addresses are held at `popstate`, before the router sees them. Deletes ask "Delete?" first and then about unsaved work. A diagram that leaves the model while a form is unsaved is shown as gone and nothing is sent for it.
- Decision entry edited: CAN-11 ("Not built" removed). [Interpretation, stated to the owner during the step] CAN-11's "moving elsewhere" includes a change of selection for the forms tied to that selection.

### C-8: three small UI bugs

- **A slow double-click on a selected box's name.** A click on a selected name starts the rename only after the double-click time (600 ms) has passed and no second click came; a double-click goes inside a box that has a diagram, or renames once when there is nothing inside. A pending rename is dropped when the box is left, made part of a multi-selection or dragged; a slow OS double-click that still opened the field is turned back into going inside (`ui/src/canvas/BoxesAndLines.tsx`).
- **Arrow keys in the Move dialog.** The list is a listbox with an active row (`aria-activedescendant`): Up and Down (stopping at the ends), Home, End, Enter to move, Down from the filter; Enter moves only to a row that is shown, or to the single match of the filter (`ui/src/common/MoveDialog.tsx`).
- **Hub pages and a deleted draft.** Hub-level requests never send a model version (one `hubLevel` option in `ui/src/api.ts`), the project view resets its version when it closes and sets it before its first load, so a deleted draft no longer breaks the catalog, history, credentials and BMO hub pages, and moving straight from one project's draft to another's opens that draft.
- Docs: `docs/manual-test-plan.md` MT-DRAFT-213 and G-55 describe the fixed behaviour; a stale "known limits" bullet (search not modal, slow double-click, Move arrows) was removed.

### C-2: BMO on by default

- `DEFAULT_SETTINGS.enabled` is `true` (`src/assistant/settings.ts`). The default backend stays `handoff`. A run with no LLM connected (handoff, no provider, no local model named, or no stored credential) is refused with "This needs an LLM: connect one" followed by the detail (`canRun`, `src/assistant/settings.ts`).
- With no `.dp/bmo.json`, BMO is on. dp writes `enabled` in the file every time. A file without `enabled` means off: 0.6.0 wrote only what differed from its defaults, so its `dp bmo set --disabled` and its settings page saved "off" by leaving the key out (`readSettings`). An explicit `enabled: false` turns BMO off ("BMO is turned off in the settings."). A settings file dp cannot read shows BMO as off, with the problem (`src/server/routes/bmo.ts`).
- The in-app BMO sheet shows the heading "This needs an LLM: connect one" with a "Connect one" link to the BMO settings on the Credentials page (`ui/src/common/BmoSheet.tsx`); the settings page text is in `ui/src/pages/BmoSettings.tsx`. `dp bmo status` prints "BMO is on." (`src/cli.ts`); the refusal text is `NEEDS_LLM` in `src/shared/types.ts`, so the server and the UI share it.
- Tests updated: `tests/unit/cli-bmo.test.ts`, `tests/unit/bmo-api.test.ts`, `tests/unit/bmo-settings.test.ts`, `tests/browser/bmo.spec.ts`.
- Not built (stays planned): the route status, the "Connect an LLM" card, the home-page line, handoff for every task, the "copy the one line" button, the paste box, the command backend (Wave 25), and the "Use an LLM" relabel and deterministic BMO (COD-10, Wave 2).

How it was checked: `CI=1 npm run ci` passed (1,206 unit and API tests, 295 browser tests, the UI build, the demo and package checks). `dp bmo status` in an empty folder printed "BMO is on." and "A run is not possible: This needs an LLM: connect one. BMO hands prompts to your own coding agent; dp calls no model." Nothing was sent: no provider or credential was set. `/code-review` (high) found that 0.6.0 settings files saved "off" by leaving `enabled` out, so the new default would have turned BMO back on for them. Fixed: dp writes `enabled` every time and reads a file without it as off (test "reads a file without enabled as off"). Also fixed from the review: an unreadable settings file shows BMO as off; the Ollama "name the local model" reason starts with "This needs an LLM"; the sheet's heading is built from the shared text. The review's last point, this placeholder, is what this paragraph replaces.

## How it was checked

- Every item: `CI=1 npm run ci` (typecheck, lint, format, unit and API tests, `tests/TESTS.csv`, the UI build with `static/` unchanged, the browser tests, `make-demo` unchanged, the package install) ended with "All CI checks passed" before its merge. From C-1 on, under `caffeinate -i` with `CI=1` (Playwright 2 workers, as on GitLab).
- Final counts on `main` after C-7: 1,083 unit and API tests, 277 browser tests (C-8 included: 1,083 unit and API tests, 284 browser tests on `main` at the end of step 0).
- `/code-review` (high) on every code item, and again after each fix round: C-9 7 findings, C-10 10, C-4 10, C-1 10, C-3 10, C-5 6, C-6 8, C-7 five rounds (10, 10, 10, 10, 10), C-8 9 findings. Every finding was fixed or is named below as a limit or a deferral; findings about the uncommitted `.gitignore` change of another session were not taken (it was never part of these branches).
- `/security-review`: C-9 (routes and outbound calls removed) and C-10 (paths built from IDs, symlinks): no findings. The C-10 review found one non-security bug (an old thread with an empty ID blocked every comment write), fixed with a test.
- The 0.6.0 release: the full CI passed (1,087 unit, 242 browser); the demo tour checked by a script in a scratch folder (25 of 25: pages, diagrams at every level, code, decisions, home, history, checklist, comments, traces, testing, import, BMO, a flow, backtracking, the sample draft, ports 4200 to 4204 answering), recorded in `docs/manual-test-plan.md` MT-DRAFT-01 and 02; the install check from the tag into a scratch prefix (`dp --version` → 0.6.0, `dp init --demo`, `dp serve` answered). Not walked in a browser by a person.
- New test files: `tests/unit/targets.test.ts`, `old-linked-work-data.test.ts`, `history.test.ts` (restored git history tests), `record-files.test.ts`, `home-needs-a-look.test.ts`, `tests/browser/unsaved-guard.spec.ts` (34 tests), plus cases in the existing comments, checklist, characteristics-cost, backtrack, features, multi-edit, auth, overlays, interactions, decisions, move-multi and canvas-fixes specs.

## Differences from the plan

- The 0.6.0 notes got one added line (macOS and Linux only); the owner chose it.
- The release walk and the install check were done by the agent, by script, not by a person (the owner chose it).
- C-10: the owner chose to split an old single file once (the decision file was silent); built as "on the first write", after review showed that splitting on read changed the git working tree.
- C-7 grew from "one hook on every form" to a navigation gate, because the first versions lost work on Back, asked twice or asked about forms the move did not leave. It stopped after five review rounds by plan; what the fifth found is listed below.
- A test fix outside the plan: `tests/browser/line-editing.spec.ts` double-clicked a line handle while it was still moving and failed in 3 of 5 full runs (`fix/line-editing-flake`).
- Process: the first C-6 fix attempt ran prettier with a wrong flag and reformatted about 90 files; the owner chose to save the diff (`~/.claude/plans/c6-fix-attempt.patch`, outside the repository), restore the files and redo the fixes. The agent rules now say to format only with `npm run format`.

## Limits and not verified

- **Deferred to Wave 23:** the Credentials form still defaults to provider `github`, and `CREDENTIAL_PROVIDERS` still lists github, gitlab, jira, sonarqube, issue-tracker, observability and ci, which nothing uses after C-9 (only BMO uses stored credentials); removing them could break saved credentials files.
- **C-10:** records from an old single file that share a time are listed by a fixed order (time, starter rank, kind, ID), not their old array order; a failed split is not remembered between requests (only the refused write shows the cause); a symlinked `comments/` or `checklist/` folder is followed (like `architecture/decisions/`).
- **C-1:** none beyond the decision.
- **C-8:** the safety net for an OS double-click slower than 600 ms has no test.
- **C-7:** notes typed for import-review items that are off screen are kept in memory but not guarded (no reload warning, no question on a version switch, a discarded note can come back); in the "gone" state the Undo and Redo buttons are hidden while the shortcuts still work; pressing Back again while a question is open can carry a Discard to an entry whose other scopes were not asked about; turning the comparison on or off for the same draft asks about the BMO note; a rename held back by an unsaved note keeps the generated ID for good (the server re-slugs only an ID that still matches the old name); a note in the panel of an element removed by undo is lost when the element leaves the state; without the Navigation API (Firefox, Safari), a Back or Forward to a history entry the gate has not tagged is asked about with the new address already showing, because its distance cannot be known.
- **Flaky under load (pass alone):** `tests/unit/routing.test.ts` "100 boxes in a grid", `redact-gaps.test.ts` "well under 500 ms", `spread.test.ts` "50 boxes", `bmo-direct.test.ts` "times out after timeoutSeconds" (timing budgets); `tests/browser/bmo.spec.ts:238` failed twice on one C-7 build and never again in 80+ runs (a fitting cause fixed: listeners now catch up on an address change made before they attached); `unsaved-guard.spec.ts:303` failed once in a single-spec run. Locally the default Playwright workers (half the cores) flaked on a busy machine; `CI=1` (2 workers) did not.
- **Environment:** the Mac slept on battery overnight and stretched runs (a 2-second test file took 16 minutes); runs were redone under `caffeinate -i`.
- **Not verified by a person:** the release walk; the browser behaviour of C-7's gate in Firefox and Safari (tested in Chromium with and without the Navigation API).
- **Rows for `docs/manual-test-plan.md`:** a "could not be read" comment or checklist file (C-10); quarter ratings and a bad stored rating in `dp check` (C-1); the backtracking custom window (C-3); home count equals the badge (C-5, MT-DRAFT-71); colours for several boxes (C-6); unsaved work on Back, a sidebar click, a dialog, Delete (C-7, MT-DRAFT-68 widened); the slow double-click, the Move dialog keys and a deleted draft with the hub pages (C-8, MT-DRAFT-213).

## Notes for the release entry

For the 0.6.1 section (written by the release change; only what is built, tested and working):

- **Added:** colours for several boxes at once in the multi-selection panel, one undo step (CAN-04); a warning before unsaved work is lost on every form with a Save button, also on browser Back, and a question before Delete when a note is being written (CAN-11); the comments panel, the checklist and the bell list comment and checklist files dp could not read (REC-01, REC-05); a number field for ratings in steps of 0.25 (C-1); a custom backtracking window of 1 to 365 days (COD-04).
- **Fixed:** the home page and the top-bar badge count the same decisions, on the server's day (CAN-10); a slow double-click on a box name goes inside instead of renaming; the Move dialog works with the arrow keys; hub pages work after the open draft was deleted; a recent commit behind one with an old committer date is no longer lost from backtracking; BMO's direct backend stops reading an answer at its size cap.
- **Changed:** comments are one file per thread and the checklist one file per item; an old single file is split on the first change and kept as `*.json.migrated` (REC-01, REC-05); comments up to 6,000 characters with a hint near the limit; ratings are 1 to 5 in steps of 0.25 and any other value is refused, never cut; backtracking shows a file's last 3 commits within the window and the window is 7 days by default; style changes for several objects merge into each style (`POST /api/styles`). BMO is on by default. The default backend stays handoff, so nothing is sent until an LLM is connected and a preview is confirmed; a run without one says "This needs an LLM: connect one". A `.dp/bmo.json` saved by 0.6.0 with BMO off stays off.
- **Remove:** linked work: `dp work`, `dp integrations`, the Work pages, report import, status refresh from external tools, tool connections and the work overlay. A `dp.work` property or a sidecar `work` key in an existing model is kept and not shown; `.dp/integrations.json` is no longer read.

## Questions

None open. (The reading of CAN-11 for selection changes was stated to the owner during the step; if it should change, it is a CAN-11 edit.)

## Feedback

## Questions, options and answers

Step 0 has no wave file; its answers were given in the session:

- 0.6.0 notes: add a Changed line for macOS and Linux only (chosen) / leave the notes as they are.
- The release walk: done by the agent by script, the owner reviews (chosen) / the owner walks before the tag / CI only.
- C-10 old files: split once (chosen) / no migration.
- Where the batch's notes go: this review file (chosen) / commit messages only.
- C-6 working tree after the prettier accident: save the diff, restore, redo (chosen) / restore 79 files and keep 13 / the owner repairs it.
