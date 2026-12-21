# Wave 34 review: Notifications and comment counts

|                   |                                                                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave**          | 34, Notifications and comment counts ("Since you looked" in the bell and an "N new" pill on the home page, comment counts in `dp check` and `dp diff`, `dp check --json`, who last changed a draft; REC-01 built; CAN-11, DRF-03 and HUB-03 edited) |
| **Release**       | 0.9.0 (with Waves 3, 16, 4, 27, 32a); the last wave of the group                                                                                                             |
| **Branch**        | `feat/w34-notifications`, from `main` 5c35475 (Wave 32a merged), run in its own worktree because the main checkout was on the branch of the open PR #51                      |
| **Merge**         | PR #54, merge commit `609c990`, December 21, 2026 (commits `e4ddd7f`, `062fdcd`, `15e3bf6`, `ae5ad69`, `b751678`, `ec232c6`, `2516607`, `4038fa3`, `77ed4e6`, `2b790ec`, `782511e`, `16fc55e`, `b968548`) |
| **Size**          | planned M; built L (five notice kinds, a browser record that two tabs share, the draft change record, the counts in two commands, and the review, security and accessibility fixes) |
| **Real runs**     | No BMO run: the wave sends nothing to an LLM, and the eval's combined hash is unchanged. `dp check`, `dp check --json` and `dp diff --base HEAD~1` (Markdown, JSON, `--exit-code`) were run by hand on a fresh demo folder (below) |

## What was built

### 1. Notices (REC-01, CAN-11)

- **`src/core/notices.ts` (new; core and shared imports only).**
  - `NOTICE_SOURCES` lists the kinds in order: `comment`, `draft-changed`, `draft-behind`, `decision`, `bmo`. Waves 6 and 13 add theirs to it.
  - `computeNotices` is pure: the server's time is a parameter, so the same input gives the same list.
  - `projectNotices` gathers a project's input from main. It reads the thread files and their times in one look at the folder (`CommentStore.listWithTimes`). It also reads the drafts, main's decisions with the wrong assumptions of the checklist it is given, and that checklist.
  - `noticeScope` is the first 16 hex characters of the SHA-256 of the project's real folder path. The browser keeps its record under it.
- **A notice** is `{subject, kind, at, sig, change, text, target}`, one per subject.
  - Event notices (comment, draft-changed, bmo) carry `at`. State notices (draft-behind, decision) have `at: null`.
  - `sig` and `change` (`count`, `time` or `text`) tell a browser whether a notice moved on since it was seen.
  - Events come newest first, at most 100 (`total` counts them all), then the state notices by kind and subject. `since` leaves out the events at or before it.
  - `target` is a thread, a draft, a decision or the checklist, never an element ID.
- **Which comments count:** those by others after my own last comment in that thread.
  - Signed in: only threads I started or replied to, or whose target I own (the shown owner, MOD-18; for a diagram, its element's owner).
  - Sign-in off: every thread. "Me" is the name typed for comments (the `me` query) and the server's git `user.name`, else "Anonymous". Names are compared trimmed and without regard to case.
  - `sig` is the number of comments by others in the whole thread, so it grows only when someone else writes. `at` is the later of the newest counted comment's time and the thread file's modification time, so a `git pull` counts as arrival.
- **The text** of a comment notice has three forms:
  - a thread new to me with only its start, or only its starter's own replies: `Ana Lima started an idea about ATM: "…"`, with "(N comments)" when there are several;
  - a thread new to me with replies: `Ana Lima and Tom Becker replied to a question by Priya Shah about E-mail System: "…" (3 comments)`;
  - a thread I wrote in: `Tom Becker replied to "…" on API Application`, with "(N replies)" when there are several.

  At most two names are written, then "N others". The excerpt is cut at 60 characters with `lineBreaksAsSpaces`, never inside a character. The target is named from main, else from an open draft, else "an object not in the main model". A target the person may not see reads "a hidden element"; the hidden set is empty until Wave 19.
- **The other kinds:**
  - `draft-changed:<id>` is for the draft's author, sign-in on only: `X changed your draft "…".`
  - `draft-behind:<id>@<base>` is for the author when signed in, and for every draft with sign-in off. `<base>` is the first 12 hex digits of the SHA-256 of the draft's base copy (`Drafts.baseKey`, cached by the file's inode, size and time), so a rebase starts a new subject and the same bytes written again do not. The sig is the behind count.
  - `decision:<id>` uses the home page's rule (CAN-10). Its sig is the flag texts plus the sorted IDs of the wrong assumptions it cites.
  - `bmo` is the open BMO questions of the checklist: the count only, at the newest one's time.

### 2. The routes

- **`GET /api/notices?since=&me=`** (`src/server/routes/notices.ts`, new) answers `{now, scope, notices, total}`.
  - `since` must be a UTC time as the server writes it, at most 40 characters, read back to the second. Otherwise the answer is 422, which also covers a date that does not exist.
  - `me` is cleaned like a comment's author (422 over 80 characters). With sign-in on it is not read at all.
  - The route reads main whatever version the request selects. It is registered after the checklist routes.
- **`GET /api/home/notices`** (`routes/hub.ts`) answers for each project the person may open (`visibleEntries`) with `{id, scope, notices, total}`.
  - It gives the notice keys only (subject, kind, at, sig, change), never the text.
  - A project that fails to load is left out. There is no catalog sync. A single project answers as a hub of one.
- Both routes are GET, so neither has a `ROUTE_RULES` entry. The request log keeps the route pattern only.
- `HomeProject` gains `root` and `ProjectCard` gains `noticeScope`. `Ctx` gains `now`, `gitName()` (cached) and `noticeScope`.

### 3. Who last changed a draft (DRF-03)

- **`draft.json` gains `changed: {by, at}`:** the last change by a signed-in person other than the author.
  - **The path:** `Selection.person`, set in `selectVersion` from the session, then `Drafts(main, author, {changedBy, now})`, then `noteChange`.
  - **What calls `noteChange`:** `Project.onWrite` (edit, undo and redo; `write(..., noted)` is false for an edit that is not an undo step, such as auto layout), `CodePlan.onSave` and `Drafts.update`. A rebase after a partial apply, BMO's propose and the import review's edits are recorded the same way, because they all write through the draft's `Project`.
  - **Never written:** from the CLI, from `make-demo`, with `--read-only` or with sign-in off.
- **Safety:**
  - `readPlainFile` never reads a `draft.json` that is a link or not a plain file. The type is checked before the open, and the open refuses a link.
  - `update()` keeps keys it does not know. It refuses to write over a `draft.json` it cannot read, naming the file. `noteChange` skips one.
  - `FolderBackup` covers `draft.json`.
    - It records only plain files, each read without following a link, and nothing behind a `base/` or decisions folder that is a link.
    - It puts files back through `atomicWrite`, which now also takes bytes.
- `Drafts.list()` reads main again once for all drafts, not once per draft (a pre-existing cost the notices made larger).

### 4. The bell and the home page (UI)

- **`ui/src/hooks/useNotices.ts` (new)** loads the list:
  - when the bell mounts, when the model version changes and when the window gets the focus (not while the person types);
  - with a sequence guard;
  - and never in the static export.

  It listens to `storage` events, so two tabs agree.
- **`ui/src/preferences.ts`, the browser's record:**
  - The key is `dp.notices:<scope>`, plus `:user:<name in lower case>` when signed in. The value is `{v:1, opened, cleared, seen, dismissed}`, with each map at most 500 entries. Bad data reads as no record.
  - Opening the bell sets `opened` to the list's `now` (never the newest `at`: a comment dated ahead by a wrong clock would hide what comes after it) and `seen` to the current sigs. Dismiss stores the notice's sig. Clear dismisses every current notice and sets `cleared`.
  - A list older than the record never takes back what the record holds: another tab may have looked at a newer one. It only adds the subjects the record lacks. A dismiss never takes back a later count or time.
- **`Notifications.tsx`:**
  - A "Since you looked" section sits above "Now", with Clear and the line "Nothing new since you looked."
  - Each row opens its thread, draft, decision or the checklist, and shows a "New" marker as text and how long ago. A × dismisses it.
  - The count on the bell is the new notices plus the unread log entries. The hub pages' bell is unchanged.
- **`App.tsx`** wires the notices to `openThread`, the draft switch, `openDecision` and `openChecklist`. It passes no notices in the export.
- **`HomePage.tsx`:** an "N new" pill on a project card (grid and list), with a sequence guard on its request. A screen reader reads "N new since you looked".
- **Accessibility (step 7):**
  - Escape gives focus back to the bell button. `useDismiss` now tells its close callback whether Escape or a press outside closed the menu.
  - Focus goes to the next row after a dismiss, else Clear, else the heading. After Clear it goes to the heading. A row that goes while it has focus (another tab dismissed it) leaves focus on the heading. A new list leaves focus alone when focus was never in the panel.
  - After the log's Clear, focus goes to that section's heading (CAN-11, older).
  - The two Clear buttons have their own names.

### 5. Comment counts in `dp check` and `dp diff`

- **`dp check`** prints one information line when there are threads or thread files dp cannot use, for example `Comments: 12 open threads, 4 resolved; 3 about objects not in the main model (1 still in a draft); 1 comment file could not be read.`
  - It is never a warning or an error, so the exit codes and `--strict` are unchanged.
  - The counts are opt-in (`CheckOptions.comments`), so the home page, BMO and the import status do not count. One read-only `CommentStore` serves the attachment check and the counts.
- **`dp check --json`** (new) prints `{errors, warnings, infos, comments}` with the same exit codes. With `--hub`, `comments` is per project ID (`checkHubFolder` returns `commentsByProject`), and the text line carries the `[id]` prefix.
- **`dp diff`** counts new threads and new replies between the thread files at the base commit and those on disk, or at `--head`. An old single `comments.json` is included.
  - It reads through `GitModels.commentsAt` and `commentsAtSha`, which ask git for the old file by its path alone.
  - The line `Comments: 2 new threads, 3 new replies since `HEAD~1` (bde3ad4).` comes right after the summary in both layouts, and is left out when both counts are 0.
  - `--format json` gains `comments: {newThreads, newReplies}`. `--exit-code` ignores comments.
  - When git cannot read the comment folder at a ref, the line reads `Comments: not counted (git could not read the comment files).` and the JSON has `comments: null`.

### 6. Shared code

- `recordFiles.ts` gains the pure readers `parseRecordText`, `parseLegacyText` and `readRecordData`, which `dp diff` uses at a commit. It also gains `Entry.mtimeMs`, and `modifiedAt`, which gives each record of an unsplit old file that file's time, from an ID set made once per read.
- `comments.ts` gains `THREAD_RULES`, `threadsFromFiles` and `listWithTimes`.

### Demo

- Two new threads:
  - `c-0de0000002`: a question by Priya Shah on **E-mail System**, with replies by Tom Becker and Ana Lima.
  - `c-0de0000003`: an idea by Ana Lima on the ATM's line to **Mainframe Banking System**, with a reply by Priya Shah, resolved.

  Both are on objects that no BMO eval case uses.
- A fifth history commit (Ana Lima, a day ago) brings them in, so `dp diff --base HEAD~1` shows the comment line. `backtrack.test.ts` and `shown-owner.test.ts` count five commits where there were four.
- The tour has a stop 25, "Since you looked".
- On a first visit the demo's bell shows four notices: the three threads and decision 0004.
- `npm run make-demo` twice gives the same bytes.

### Docs

- **`docs/decisions.md`:** REC-01 built, and out of "Decided, not built"; CAN-11 ("Since you looked", the browser's record; "nothing is stored" removed); DRF-03 (`changed`); HUB-03 (the pill). Each has a row in `docs/decisions-history.md`.
- **Other docs:**
  - `docs/determinism.md` (two rows);
  - `docs/manual-test-plan.md` (MT-DRAFT-408 to MT-DRAFT-416; Wave 34 out of "Not built yet"; MT-DRAFT-09, MT-DRAFT-241 and G-70 updated);
  - `docs/CONTRIBUTING.md` (the security model);
  - `README.md`, `.claude/CLAUDE.md`, `docs/architecture.md`, `docs/product-vision.md`, `docs/planned_features.md` (A12) and `tests/README.md`;
  - the waves README, and the Wave 6, 13, 19 and 21 files.
- **Not changed:** the `dp diff` line of the CLAUDE.md commands block stays as on main. It sits next to a line that the open PR #51 changes, and `git merge-tree` showed that changing both conflicts.

### Public surface

`tests/fixtures/surface.json` gains `--json` on `dp check` and the routes `GET /api/home/notices` and `GET /api/notices`, both with the permission `open`.
- A new flag and two read routes: no permission, exit code or `dp.*` key changed, and `ROUTE_RULES` is as on main.
- The `draft.json` field `changed` is not part of the surface.

## How it was checked

- **CI.** `npm run ci` ran four times.
  - Run 1 failed on one older test: `model-sync.spec.ts` did not expect the notices request that a window focus now makes. The test now expects it (`2b790ec`).
  - Run 2 passed on `2b790ec` in 279 s.
  - Run 3 passed in 278 s, after the PR's code-review fixes (`782511e`), with the wave file removed and this file written:
    - 3,148 unit, API and CLI tests in 172 files;
    - 557 browser tests passed and 1 was skipped: `bmo-connect.spec.ts:215` skips itself on a single-project server, because there is no home page, and it is unchanged since Wave 25b;
    - the UI build and `make-demo` changed nothing, and the package check passed.
  - Run 4 passed in 278 s, after the security fixes (`16fc55e`): 3,150 unit, API and CLI tests in 172 files, and 557 browser tests with the same one skipped. The UI build and `make-demo` changed nothing, and the package check passed.
- **Unit tests.** `npm test` after the PR's code-review fixes: 3,148 tests in 172 files passed. After the security fixes, CI run 4 ran 3,150 (above). `tests/TESTS.csv` went from 2,941 rows on main (868 API, 117 CLI, 1,463 Unit, 493 Browser) to 3,155 (903 API, 146 CLI, 1,593 Unit, 513 Browser).
- **New test files:**
  - `tests/unit/notices.test.ts` (53), `notices-api.test.ts` (32), `draft-changes.test.ts` (33) and `notice-seen.test.ts` (43);
  - `tests/browser/notifications.spec.ts` (17).
- **Extended test files:**
  - unit: `record-files.test.ts` (one test: an old `comments.json` with 150,000 threads), `cli-check-diff.test.ts` (6 tests on main, 35 now), `scale.test.ts` (two budgets, 13 tests) and `home-needs-a-look.test.ts` (the notices' decisions give the same count as the badge, 4 tests);
  - browser: `hub.spec.ts` (24 tests: the pill, opening the project clears it, and a project the person cannot open shows nothing), `interactions.spec.ts` (no new test: the bell tests look at the notices first, and focus after the log's Clear is checked) and `export.spec.ts` (11 tests: the export's bell has no "Since you looked" section and asks for nothing the snapshot lacks).
- **Browser runs.** The four specs `notifications`, `hub`, `interactions` and `export` passed after the code-review fixes: 85 tests, the export spec in Chromium and WebKit. After the accessibility fixes, the first three specs passed again (66 tests), and so did the export spec (22 tests in the two browsers).
- **Scale** (`tests/unit/scale.test.ts`, measured on this machine, four runs, 5,000 threads on model M with one in five having two replies):
  - 29 to 34 ms in the core;
  - 35 to 43 ms through `GET /api/notices`;
  - 662 to 919 ms for the first `GET /api/home/notices` on a hub of 20 projects with 100 threads each, where every project loads.

  The budgets are 250, 250 and 2,700 ms.
- **The canned eval.** `npm run dp -- bmo eval --canned`: "Every canned answer scored as its kind says (128 answers, 23 cases)". `--preview` into a scratch folder gives the combined hash `7634b857589b1bbd15dfca0481baeea382409612`, the one Wave 27 recorded for main, so no prompt bytes changed. Both were run again on `16fc55e`, with the same results.
- **By hand, on a fresh `dp init --demo` folder** (five history commits):
  - `dp check` printed `i Comments: 2 open threads, 1 resolved.` and OK, exit 0.
  - `dp check --json` printed the same `infos` and `comments: {open: 2, resolved: 1, notInMain: 0, inDraftOnly: 0, unreadable: 0}`, exit 0.
  - `dp diff --base HEAD~1` printed "No architecture changes." and then `Comments: 2 new threads, 3 new replies since `HEAD~1` (bde3ad4).`
  - With `--exit-code` it exited 0, and `--format json` held `comments: {newThreads: 2, newReplies: 3}`.

  These are the lines the tour quotes.
- **Step 6, the read-only checks on the first three commits** (code-reviewer and security-auditor, Opus, in parallel):
  - **Security audit: no Critical, High or Medium finding; four Low.** All four are fixed in `b751678`:
    - F1: a `draft.json` that is a link was read through it and written back as a plain file. It could then be served by the code routes.
    - F2: notices did quadratic work on an unsplit old `comments.json`.
    - F3: `push(...)` spreads of lists with no cap.
    - F4: `update()` wrote over a `draft.json` it could not read.

    Its note I1 (the comment on `/api/home/notices`) and I3 (`dp diff` read every file at the top of the model folder to find `comments.json`) are fixed too. Its three gaps for Wave 19 (G1 to G3) are in the Wave 19 file. Its note I2 is under Limits.
  - **Code review: eleven findings.** Fixed in `ec232c6`:
    - (1, important) an older list in one tab undid what another tab recorded;
    - (2) the checklist was read again on every request;
    - (3, the part about draft names) the draft lookups were built again on every request;
    - (4, older) main was read again once per draft;
    - (5) the text named the starter for a reply;
    - (6) Clear lost focus, and two buttons were both named "Clear";
    - (7) unused helpers;
    - (8) the demo's question was made as a comment, and the tour's quote lacked backticks;
    - (10) the home page had no sequence guard;
    - (11) the draft-behind subject changed when the same bytes were written again.

    Finding 9 (the wording "could not be read") was kept: see Differences. The rest of finding 3 is under Limits.
- **Step 7, accessibility (accessibility-tester, Sonnet).** It found that focus was lost after Escape and when a focused row went, that the pill was explained only by its tooltip, and that focus was lost after the log's Clear.
  - Its Escape fix did not work when focus was inside the panel: `useDismiss` closes the panel first, and React ran the bell's effects before the bell's own listener saw the key. The main session replaced it with the `useDismiss` reason (`2516607`).
  - The agent reported a browser test it had not written. The main session added the checks: Escape from a row (in the keyboard test), a new test for a focused row that goes, and focus after the log's Clear.
  - [The agent's figures, computed from the tokens of the only theme; not measured again] `--muted` text is 5.20:1 on the panel and the "New" marker 11.92:1; the dismiss button is 24×24 px.
- **`/code-review` (high) on PR #54: eight findings, one important.** Fixed in `782511e`:
  - (1, important) `dp check --json` called `process.exit` right after its write. On macOS a pipe then got only its first 64 KB. [Measured on this machine, with 2,000 errors] 65,536 of 192,238 bytes arrived, and the JSON did not parse.
    - It now sets the exit code and returns, so the output drains first.
    - The text form and `dp diff --exit-code` had the same pattern, older than this wave. They are fixed the same way.
    - A new test checks a result over 128 KB in both forms.
  - (4) `FolderBackup.restore` left its temporary file when the rename failed. It now writes through `atomicWrite`, which removes the file.
  - (5) `dp diff` counted every thread on disk as new when git could not read the comment folder at the base.
    - `commentsAt` now answers null then.
    - The line reads `Comments: not counted (git could not read the comment files).`, and the JSON has `comments: null`.
    - A new test removes the folder's tree object from the repository.
  - (6) Both routes checked `me` even with sign-in on, so an overlong one was refused. They no longer read it then.
  - (8) A new list moved focus to the heading whenever the page itself had focus, as it does in Safari after a click on the bell. The bell now moves focus only when the element that had focus in the panel went away.
    - A new browser test leaves focus on the page and changes the list.
    - It fails on the old code.
  - (3, 7) Two limits: see Limits.
  - (2) The review file is committed at the close.
- **The security review of the final diff** (security-auditor, Opus, read-only, on `782511e`): no Critical, High or Medium finding; two Low findings and one note. All three are fixed in `16fc55e`.
  - **A (Low, new in this wave).** `FolderBackup` read the draft's model and decision files through links. Since `b751678`, its restore has renamed a plain file over each path.
    - The risk: a committed draft holds a decision file that is a link. After a failed partial apply, that file could come back as a plain copy of what the link points to, and the decisions routes serve it.
    - The backup now records only plain files, read without following a link (`readPlainFile`), and nothing behind a `base/` or decisions folder that is a link.
    - The restore removes only names that appeared after the backup.
    - A new test plants a linked decision file and a linked `base/`, and makes the apply fail. It checks that the link is still a link and that nothing was written behind `base/`. It fails on the previous code.
  - **B (Low, a denial of service).** `RecordFiles.records()` spread the records of an old single file that is not split yet into one `push`.
    - That throws past about 120,000 records. [Measured on this machine, Node 22.23.3] 100,000 passed and 130,000 threw.
    - The line is older than this wave, but the notices routes, `dp check` and `dp diff` now reach it.
    - It now adds the records one at a time.
    - A new test lists 150,000 threads from an old `comments.json`. It throws on the previous line.
  - **The note (older than this wave).** The restore stopped at a folder inside a decisions folder, so the code rollback after it never ran. Each removal now has its own `try`.

  The review confirmed the earlier fixes: F1 for `draft.json`, F2, F3 in the new code, F4, I1 and I3. Its other note, also older and out of scope, is under Limits.
- **Checks with no surprises:**
  - `git merge-tree` of the branch with PR #51's branch merges cleanly.
  - `npm run surface:check` and `npm run test:list -- --check` pass.

The main session did not use the app in a browser by hand; the browser tests drive the UI by keyboard and pointer.

## Differences from the wave file

- **Statements in the wave file that did not hold on main 5c35475:**
  - `checkProject` is at `src/core/cliReports.ts:58`, not `:25`, and `diffMarkdown` is at `:353`, not `:80`.
  - `dp check` had no JSON form.
  - Nothing recorded who changed a draft.
  - The demo's comments are in `demo/comments/`, not in "the demo's made-up history".
  - The test file is `cli-check-diff.test.ts` (there is no `cli-check.test.ts`).
  - `dp check` never reported unreadable thread files.
  - The surface snapshot records no command output, so it gains the routes and the flag only, not "the new lines in the command output".
- **Settled with the owner (below):**
  - `dp check --json` is new.
  - `changed` is recorded in `draft.json`.
  - With sign-in off every thread counts, except the person's own comments.
  - Rows stay until dismissed or cleared.
- **`changed` is written only for a change by someone other than the author.** The answer's option said "written on every draft edit". dp writes the field only when the person is not the author, since it serves only to tell the author. An edit that is not an undo step (auto layout) does not count.
- **A comment arrives at the later of its own time and its file's modification time**, because comments travel by git and a pulled comment has an old time. The wave file said "a comment newer than a time the client sends". The client sends `since` only to trim events; "new" is decided in the browser against what it has seen.
- **State notices have no time.** A draft behind main and a decision that needs a look are new when their sig moves on (further behind, other flags), not by a time.
- **The home route gives keys only** (no text), and the pill counts with the same browser rules as the bell.
- **The wording of `dp check` for unusable thread files stays "could not be read"** (code-review finding 9). The list behind the line also holds an old `comments.json` that dp ignores beside the folder, and any file with a name dp does not give. The UI already lists the same files under "could not be read" (step 0, C-10), so the CLI keeps the same words. The `CommentCounts.unreadable` doc says what the list holds.
- **`useDismiss` tells its close callback why the menu closed** (`"escape"` or `"outside"`). The other four callers ignore it.
- **The steps ran with other agents than the table names:**
  - Core and CLI: typescript-pro (Sonnet).
  - Server: general-purpose (Opus), for the identity and access parts.
  - UI: ui-specialist (Sonnet).
  - Demo: typescript-pro (Sonnet).
  - Tests: two test-automator agents (Sonnet), unit and browser in parallel.
  - Reviews: code-reviewer and security-auditor (Opus).
  - Accessibility: accessibility-tester (Sonnet).
  - Docs: docs-drift-editor (Sonnet).
  - No Haiku step was needed: the link fixes after the wave file's removal were one line each, done by the main session.
- **No "Stop and ask" condition fired.** No notice needs server-side state per person, and no count changes an exit code.

## Limits and not verified

- **Arrival by file time.**
  - A note someone else moves, or a branch checkout, changes a thread file's time. The count rule keeps those from showing as new.
  - A thread missing from the browser's record (past the 500-entry cap, or after an old `comments.json` is split) can show as new once.
  - A reply deleted and another written in the same thread leave the count unchanged, so the thread is not new.
- **"Changed your draft" needs sign-in.** With sign-in off, drafts give only "behind main".
- **A draft folder that is a link** resolves through `X-DP-Model`, although `list()` skips it: `Drafts.folder` checks with `existsSync`. The security review noted this. It is older than this wave and needs write access to the repository.
- **Draft-changed and BMO notices arrive at their own time** (code-review finding 3). Suppose a `changed` record or a BMO question comes through git with a time before the person last opened the bell, and its subject is new to the browser. It is then not marked new. Comments use their file's time for this; these two kinds do not. A later `changed` time, or a newer BMO question, is new as usual.
- **The server applies the cap of 100 events before the browser's dismissals** (code-review finding 7). Dismissing rows does not bring older events in. The bell does not say how many were left out, although `total` is in the answer.
- **`dp diff` on a damaged repository.**
  - Without `--no-code`, it still fails when git cannot read the tree at the base. That comes from the code read, which is older than this wave.
  - A thread file that dp cannot read at the base, but can read on disk, counts as new.
- **Hiding (Wave 19) is not built.** The hidden set is empty, and "a hidden element" is tested only by passing a set in a unit test. The security audit's three gaps are recorded in the Wave 19 file as work for that wave:
  - names from a draft;
  - relationship IDs in a decision's `affects`;
  - descendants and flows.
- **No live push.** Notices refresh on window focus and on a model change (CAN-09). Every focus reads `GET /api/notices` once, as it reads the comments and the checklist, even when nothing changed: they are not part of the model, so a `git pull` can change them while the model stays the same.
- **A layout-only change to main does not make a draft behind** (a test records it).
- **The text of every event is built before the cap of 100**, and `shown` copies each thread (the rest of code-review finding 3). It is within the budget above. Building text only for the kept notices, and a keys-only path for the home route, are left for later.
- **In a hub, a listed project the person cannot open answers 403 and an unlisted ID answers 404** (security note I2). The difference tells whether an ID exists. It is older than this wave and applies to every forwarded route (SEC-05).
- **`GET /api/notices` in a hub goes through the project forwarder,** which syncs linked catalog copies as every forwarded request does (HUB-07). Only `/api/home/notices` reads without a sync.
- **`changed.by` is visible like `author`** to everyone who can open the project, and a commit can forge it as it can forge `author`.
- **A reverse proxy in front of dp may log `since` and `me`** from the query string (docs/CONTRIBUTING.md); dp's own request log does not.
- **`noticeScope` is an unsalted hash of the folder path.** It reveals nothing new, because `/api/state` already sends `root`.
- **Not tried:**
  - a screen reader (the pill's reading and the panel's announcement are inferred from the markup);
  - 200 % zoom and a touch device;
  - Firefox, which does not start on this Mac (`docs/open_questions.md`, "Checks that wait").
- **Manual test rows** MT-DRAFT-408 to MT-DRAFT-416 are in `docs/manual-test-plan.md`.

## Notes for the release entry

Added:

- "Since you looked" in the bell: new comments and replies by others, a draft someone else changed or that fell behind main, decisions that need a look and open questions from BMO. Each row opens what it names and can be dismissed, and Clear empties the list. Your browser keeps what you have seen; the server keeps no record of who read what.
- An "N new" pill on the home page's project cards, for the projects with something you have not seen.
- `dp check` prints an information line with the comment counts, and `dp check --json` prints the whole result as JSON with the same exit codes.
- `dp diff` prints how many comment threads and replies are new since the base, and `--format json` carries them as `comments`.

Fixed:

- `dp check`, and `dp diff --exit-code`, print all of a long result to a pipe before they exit with 1. On macOS the output stopped at 64 KB.
- A project whose old single `comments.json` or `checklist.json` holds more than about 120,000 records lists them. Before, listing them failed.

Changed:

- With sign-in on, a draft records the last change by someone other than its author (`changed` in `draft.json`), so the author is told.
- Escape in the bell gives focus back to the bell button, and after the log's Clear focus stays in the panel.

For the release change: `draft.json` gains `changed: {by, at}`. [Fact, from the code of 0.8.0's main] An older dp reads such a file, but drops `changed` when it saves the draft's details (title, description, branch or link), because its `update()` writes only the keys it knows. The 0.9.0 compat fixtures (`tests/fixtures/compat/0.9.0/`) should hold a draft with `changed`.

## Questions

None. Nothing in this wave waits for an answer.

## Feedback

## Steps as run

The wave ran in its own worktree (`designPerspectives-w34`, from `main` 5c35475).

| #   | Step                                                                                              | Agent · model                     | Commits   |
| --- | ------------------------------------------------------------------------------------------------- | --------------------------------- | --------- |
| 0   | Worktree, `npm ci`, the baseline checks, the questions and answers, the plan                      | main session                      | none      |
| 1   | Core and CLI: types, the record readers, the counts, the git reader, `notices.ts`, the draft record | typescript-pro · Sonnet           | `e4ddd7f` |
| 2   | Server: `Selection.person`, the `Drafts` options, `Ctx` fields, the two routes, the surface        | general-purpose · Opus            | `e4ddd7f` |
| 3   | UI: the hook, the record, the bell section, the wiring, the pill, the styles, the build            | ui-specialist · Sonnet            | `062fdcd` |
| 4   | Demo: two threads, a history commit, the tour stop                                                 | typescript-pro · Sonnet           | `15e3bf6` |
| 5a  | Unit, API and CLI tests                                                                            | test-automator · Sonnet           | `ae5ad69` |
| 5b  | Browser tests                                                                                      | test-automator · Sonnet           | `ae5ad69` |
| 6   | Read-only checks: code review and security audit                                                   | code-reviewer and security-auditor · Opus | none |
| —   | The security fixes                                                                                 | main session                      | `b751678` |
| —   | The code-review fixes                                                                              | main session                      | `ec232c6` |
| 7   | Accessibility of the bell and the pill, then the main session's Escape fix and tests              | accessibility-tester · Sonnet     | `2516607` |
| 9   | Docs, then the main session's corrections and the export test                                     | docs-drift-editor · Sonnet        | `4038fa3`, `77ed4e6` |
| 10  | CI, the canned eval, the CLI by hand, the PR's `/code-review` (high), the final security review, the fixes, the review file, close | main session | `782511e`, `16fc55e` |

## Questions, options and answers (2026-12-21)

From the wave file:

None open. Settled in REC-01: notifications and comment counts in 1.0; counts are information lines, never errors; "seen" kept in browser storage.

Four questions came up when the wave was re-anchored. The owner answered them on 2026-12-21.

### Q34.1 Sign-in off

Wave 34, sign-in off: dp has no real identity then (comment authors are typed labels). Whose comment threads should give notices in the bell's "Since you looked"?

- **Every thread (Recommended):** Every new comment or reply in the project counts, except those written under your own name (the typed name, else git user.name). This is the rule BMO already uses with sign-in off (REC-03), and the demo shows notices on first open.
- **Only your threads:** Only threads started or replied to under your typed name or git user.name, or about objects whose owner is that name. More personal, but with no name typed you see few or none, and the demo shows none on first open.

**Answer: Every thread.** As built, "your own name" is both the typed name and git's `user.name`.

### Q34.2 Draft edits

Wave 34: dp records who started a draft but nothing about who changed it later, so the notice "your draft was changed by someone else" needs new data. What should the wave do?

- **Record last change (Recommended):** draft.json gains an additive `changed: {by, at}` field, written on every draft edit (undo, redo, rename and planned code edits included). `by` is the signed-in name, so this notice needs sign-in. It records who wrote, never who read. DRF-03 is edited.
- **Drop that notice:** Drafts give only "behind main" notices. No file format change.

**Answer: Record last change.** As built, the field holds the last change by someone other than the author (see Differences).

### Q34.3 `dp check` JSON

Wave 34: the wave file says the comment counts go into "the JSON forms" of dp check and dp diff, but dp check has no JSON form today. What should happen?

- **Add dp check --json (Recommended):** dp check --json prints {errors, warnings, infos, comments} with the same exit codes: one new flag in the public-surface snapshot. dp diff --format json gains a `comments` key.
- **Text line only for check:** dp check prints only the "Comments: …" information line; only dp diff --format json carries the counts.

**Answer: Add dp check --json.**

### Q34.4 The bell list

Wave 34: how should the bell's "Since you looked" list behave after the person opens the bell?

- **Keep until dismissed (Recommended):** Opening clears the count, and it stays cleared after a reload. The items stay listed until the person dismisses one (×) or presses Clear. This matches the wave file's per-notice dismissals.
- **Empty after a look:** Opening marks everything seen, and the next look lists only newer items. There is no per-notice dismiss, which drops that part of the wave file.

**Answer: Keep until dismissed.**
