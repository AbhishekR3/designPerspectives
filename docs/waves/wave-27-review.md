# Wave 27 review: The small batch

|                   |                                                                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave**          | 27, The small batch (technology on lines, the inherited owner, tag group descriptions, appears in, the elements CSV, used by, Ctrl+S, recent versions, the request log, catalog links both ways, the sample cap and the 1 MB message, the rest of the slow white-space; MOD-18 and PRO-24 new; MOD-02, MOD-08, CAN-06, CAN-12, STK-04, DRF-04, HUB-04, HUB-06, RUN-01 and SEC-02 edited) |
| **Release**       | 0.9.0 (with Waves 3, 16, 4, 32a, 34)                                                                                                                                         |
| **Branch**        | `feat/w27-small-batch`, from `main` 7bdcf4f (Wave 4 merged), run in its own worktree because the main checkout held the owner's uncommitted edit to `docs/planned_features.md` |
| **Merge**         | PR #45, merge commit `dc521bb`, December 20, 2026 (commits `f34db91`, `09222c7`, `4d81bdb`, `3470221`, `9abbc92`, `f2d31b0`, `59e349c`, `3136c11`, `b0a8872`, `4a39abe`, `47fa1b4`, `f70994f`, `add588b`, `36ede3a`, `038fc3e`, `033dd65`, `787c382`, `1916a6b`, `14e2b20`) |
| **Size**          | planned M–L; built L (twelve items; the request log's one-line-per-request rule in a hub, the "appears in" mirror and its cross-check, and the review and security fixes)    |
| **Real runs**     | Two BMO smoke runs on scratch demo copies: a handoff answered blind by a fresh agent, and the local `gemma3:1b` through Ollama. `dp serve --log-requests`, `dp export csv` and `dp export html` run by hand on demo copies (below) |

## What was built

### 1. Technology on lines (CAN-06)

- **The setting.** `layouts[<diagram>].lineTechnology: false` in the sidecar, stored only when it is off. A file without the key does not change, and technology stays on by default (Q27.1). The writer's key order is `lineShape`, `lineTechnology`, `sizes`, `edges`, `positions`.
- **The route.** `PUT /api/diagrams/:key/layout` takes `lineTechnology`: `false` stores it, `true` or `null` removes it, anything else is a 422 "lineTechnology must be true, false or null." No new route.
- **The diagram.** `Diagram.lineTechnology` comes from `decorate` (`src/core/diagrams.ts`), so drafts, git versions and the static export carry it. A layout field is a layout unit in a diff and never conflicts in a merge.
- **The canvas.** When it is off, a line's label drops the technology row and is sized without it, and every line is planned again (`ui/src/canvas/Canvas.tsx`, `BoxesAndLines.tsx`).
- **The diagram panel.** A "Technology on lines" checkbox after Line shape (`ui/src/App.tsx`), shown only where the diagram can be changed. A lens's "Show type and technology" stays a box setting.

### 2. The inherited owner (MOD-18)

- `shownOwner(byId, id)` in `src/shared/owner.ts`: the element's own owner, else the nearest ancestor's (cycles guarded), else none. It is computed on read and never stored. `ElementSummary.owner` stays the stored value, so the diff, backtracking, BMO packs, the export report and multi-select do not change (Q27.4).
- **The panel.** The Owner field shows the inherited owner as its placeholder, with "Inherited from <ancestor>" below it as a button that selects the ancestor (`ui/src/panels/ElementPanel.tsx`). Typing an owner overrides it; clearing the field goes back to the inherited one.

### 3. Tag group descriptions (STK-04)

- **Storage.** `TagGroup.description`, written only when not empty, in the key order `name`, `description`, `values`. At most 200 characters (`TAG_DESCRIPTION_MAX`), line breaks folded to spaces in linear time (`cleanTagGroupDescription`, `src/core/modelEdits.ts`). Over the limit: "A tag group's description is at most 200 characters (yours is N)." Not text: a 422.
- **Routes.** `POST /api/tag-groups` takes it; `PUT` keeps it when it is absent, removes it with `""`, and keeps a stored description that comes back unchanged, however long (the code-review fix below).
- **Diff, merge, change list and `dp diff`.** Tag groups have the fields Description and Values in `diff.ts`; `dp diff`'s Settings table has a "What changed" column.
- **The UI.** A one-line field with a count in the tag group dialog, with no `maxLength`, so a paste is never cut; the field's check refuses over 200 and keeps the text. The description is the `title` and `aria-description` of the sidebar's group rows, the overlay dock's group tabs and the panel's tag selects.

### 4. Appears in (MOD-08)

- `appearsInIndex` in `src/shared/appearsIn.ts`, built once per state in the browser: a mirror of `mapper` and `compute()` in `diagrams.ts`. An element lists the diagrams where it is a box. A relationship lists the diagrams where it is its own line or part of a combined line, its flows, and its connector diagram when there is one. Code diagrams are left out.
- **The check.** `tests/unit/appears-in.test.ts` compares the index with `diagram()` both ways, for every diagram of the demo, of the 100-container scale model and of an edge-case fixture (`tests/fixtures/appears-in-edge.json`: a line merged into another, a system-level line, a person, an external system, nested components). The server-side fallback was not needed.
- **The panels.** An "Appears in" section in the element and relationship panels (`ui/src/panels/AppearsInSection.tsx`). Each entry opens the diagram with the object selected (`open(key, select)` in `App.tsx`). Past 10 entries, "Show all N".

### 5. The elements CSV (PRO-24)

- **The writer.** `elementsCsv(elements, tagGroups, {bom})` in `src/shared/elementsCsv.ts`, through Wave 4's `toCsv`. One row per element in state order (parents before children). Columns: ID, Name, Type, Parent ID, Parent, Technology (joined with ", "), Owner (the shown owner), Owner inherited from (the ancestor's ID; empty when the owner is the element's own), then one "Tag: <group>" column per group: the sidecar's groups in order, then groups found only on elements, sorted.
- **`dp export csv [PATH] [--model main|ref:<ref>] [--out FILE]`** (`src/core/exportCsv.ts`). It reads the version as `dp diff` does. Standard output has no byte order mark; `--out` writes the download's bytes, with one, atomically. `--out` refuses a folder, a missing folder, and a path inside the project's `architecture/` or `.dp/`. A draft is refused with `dp export html`'s message. Exit codes are `dp export html`'s: 0 done, 1 refused, 2 no model or no such version.
- **Hiding rules.** A project with a role that cannot see something (in the accepted roles, in `architecture/roles.json`, or in the commit read) is refused with exit 1 and nothing written.
- **The page.** "Elements as CSV" in the Download menu builds `elements.csv` from the version shown, as a Blob with a byte order mark. It works read-only and in the static export. There is no route: the browser builds the file from `/api/state`.

### 6. Used by (MOD-02)

- `usedByIndex(elements, relationships)` in `src/shared/usedBy.ts`: the users of an element are the distinct sources of lines into it or anything inside it, from outside it. People are not counted, and neither is a line between an element and its own ancestor. The badge needs `USED_BY_MIN = 3` users (Q27.2).
- **The badge.** "Used by N" in the box's badges, under the existing `usage` lens section, with the tooltip and label "Used by N elements: a shared resource (a library or a service)". The lens format does not change.
- **The panel.** A "Used by" list of buttons at the top of Incoming, shown at three or more users.
- **Help.** A help-card hint (`hint-used-by`). Nothing is stored, and an element keeps one parent. The demo marks exactly three elements: Mainframe Banking System, E-mail System and Monitoring Platform.

### 7. Ctrl+S (CAN-12)

- `installSaveShortcut()` in `ui/src/common/saveShortcut.ts`, called from `main.tsx`, so it works on every page, the hub pages included. One `window` keydown listener in the capture phase takes Ctrl or Cmd with S (either case, no Alt) before any component can, and stops the browser's Save dialog.
  - **A text field outside a dialog** is blurred and focused again, so a field that saves when it is left saves, as Tab saves it.
  - **A form with its own Save button and unsaved changes** gets "<its message> Use its Save button." (and "(and N more)").
  - **The static export** says "Nothing to save: this is a read-only snapshot."
  - **Otherwise** "Everything is saved; nothing to do".
- **The code editor** keeps its own Ctrl+S, which saves to the draft: its editor is marked `data-own-save`, and its key check is case-insensitive.
- The decision is the pure `saveShortcutAction`; the help card has the hint `hint-key-save`. There is no Commit action yet (Wave 17).

### 8. Recent versions (DRF-04)

- Up to five entries `{m, c?}` (a version and its comparison) per project and person in browser storage (`dp.recentVersions:<root>[:user:<name>]`, `ui/src/preferences.ts`), newest first. Bad entries are dropped on read. An entry is recorded only after its version or comparison has loaded (`useModel.ts`); plain main is never recorded. Nothing is read or recorded in the static export.
- **The picker.** A "Recent" group comes first in the Drafts section (drafts still listed, git versions and comparisons), and the git select has a "Recent" group that keeps refs typed under "Other…" (`ui/src/drafts/DraftList.tsx`). An entry opens only when chosen: a page without `m=` in its address opens on main, and a comparison never becomes the version.

### 9. The request log and error lines (HUB-04)

- **The context.** `src/core/logContext.ts` keeps `{project, person}` for the request in AsyncLocalStorage. `logError` and `logLine` add `[project <id>, person <name>]` inside a request (a part that is not known is left out) and write the text exactly as before outside one. The error-line sites in `hub.ts`, `auth.ts`, `routeContext.ts`, `roles.ts`, `drafts.ts`, `runTask.ts` and `settings.ts` use them, with or without `--log-requests`.
- **The middleware.** `requestLog` (`src/server/requestLog.ts`) runs first in each project's app and in the hub's app. With `dp serve --log-requests` it writes one JSON line per request to standard error, with the keys `time`, `person`, `project`, `method`, `route`, `status`, `ms` in that order.
  - `route` is the pattern of the route that answered (Q27.3), "page" for the UI's catch-all, the route that was asked for when a middleware refused first (a 401, a 403, a 413, a refused host), and `/api/*` for an unknown /api path. Never a value from the path, a query string, a header, a cookie or a body.
  - **Once per request.** A project's app writes the lines of the requests it answers. The hub marks a request it passes on in process (`markForwarded`, never a header a client could send) and writes no line for it.
- The 500 answer is unchanged. Intercept points are listeners of their own and are not logged.

### 10. Catalog links both ways (HUB-06)

- **The copy's panel.** "Open in catalog" (`#/catalog?e=<catalogId>`) and the sentence "Its name and description (and technology, for a container or component) come from the catalog; notes, cost, owner and tags are this project's own." Not shown outside a hub, on the catalog project itself, or in the export (`ui/src/panels/DataSections.tsx`).
- **The Catalog page** reads `e` from the address, then scrolls to and focuses that entry. Usage entries carry the copy's `name`: a chip shows "project · name" when the name differs from the catalog's, and its title always gives the name. The data sections say "which elements read and write it". Only projects the person may open are listed, as before.

### 11. The sample cap and the 1 MB message (RUN-01, SEC-02)

- **The cap.** `SAMPLE_MAX = 1000` and `sampleTooLong(what, n)` in `src/shared/samples.ts`: "The sample for <what> is too long: 1,000 characters at most (yours is N)." `cleanSample` (`modelEdits.ts`) cleans first, in linear time, and then refuses a new or changed sample over 1,000 characters on a relationship, a stage or a flow step. A text equal to a stored sample of the same holder is kept, at most as often as it is stored, so an older long sample never blocks another edit and cannot be copied into new stages. `EXAMPLE_MAX` (8,000) is gone; flow-step samples had no cap before.
- **The fields.** A `check` on `TextField` keeps a refused text in the field with the message (`ui/src/panels/formParts.tsx`). The browser's check is `sampleProblem` in `src/shared/samples.ts`, used by the relationship, stage and flow-step fields. System Testing's "save as example" no longer cuts the body: it shows the message as an error notice and sends nothing.
- **`dp check`** warns once per older long sample on main, for example `Relationship "A → B": its sample is 2,345 characters; dp takes 1,000 at most. Nothing was changed.`
- **The 1 MB message (SEC-02).** `tooLargeMessage(bytes)` in `src/core/codeFiles.ts`: "The file is 1,432,118 bytes; dp opens and saves code files of up to 1,000,000 bytes (1 MB). Edit it outside dp." It is used when a file is saved and when it is opened: from the code folder, a draft's planned file, and a git version (through `CodeSource.sizeOf`, `git cat-file -s`), which before was shown cut off without a word. The code level and BMO still read the first 1 MB. The allow-list for dot paths stays Wave 5's.

### 12. The rest of the slow white-space (Q27.4)

Exact linear rewrites, with the same output (`src/shared/text.ts`: `trimSample`, `trimNewlines`, `trimTrailingNewlines`, index loops only):

- element and relationship notes, and flow-step samples;
- BMO's trailing line feeds (`commands.ts`, `prompts.ts`) and the cite line ranges and trailing commas (`citations.ts`);
- the Markdown headings, list items and code spans (`src/shared/markdown.ts`) and the help corpus's headings (`src/assistant/help.ts`; the frozen corpus is unchanged);
- the Python and JavaScript import readers and the slash trim of a relationship's code file (`codeMap.ts`);
- the code level's function finder: it skips lines over 2,000 characters, and after the security review its patterns are linear too (below).

Prompt bytes did not change: the eval's combined hash is the same as on main.

### Demo

- Technology on lines is off on the landscape, to show the setting; the four tag groups have descriptions (`scripts/make-demo.ts`).
- The demo already shows inherited owners (27 components, 4 containers and 3 systems have none of their own) and, with the chosen rule, three "used by" badges.
- `dp check` on the demo has no warnings. The tour has a chapter 24.

### Docs

- `docs/decisions.md`: MOD-18 (the inherited owner and "appears in", shown and never stored) and PRO-24 (the elements CSV) are new; MOD-02, MOD-08, CAN-06, CAN-12 (built), STK-04, DRF-04, HUB-04 ("route", not "path"), HUB-06, RUN-01 and SEC-02 are edited; rows in `docs/decisions-history.md`.
- The Wave 5, 15, 19 and 21 files; `docs/planned_features.md` (A27); `docs/determinism.md` (five rows); `docs/CONTRIBUTING.md` (what the request log holds, in the security model, and `dp export csv` in the CSV section); `README.md`; `.claude/CLAUDE.md`; `docs/manual-test-plan.md` (MT-DRAFT-395 to MT-DRAFT-406, and Wave 27 out of "Not built yet"); `demo/README.md` (chapter 24); `tests/README.md`.

### Public surface

`tests/fixtures/surface.json` gains the command `dp export csv` (the argument `path`, `--model <version>` with the default `main`, `--out <file>`), its exit codes (0 ok, 1 refused, 2 no model), and `--log-requests` on `dp serve`: a new command and a new flag. No route, permission or `dp.*` key changed; `ROUTE_RULES` is as on main. The new sidecar keys (`lineTechnology`, a tag group's `description`) are not part of the surface.

## How it was checked

- **CI.** `npm run ci` ran twice on the final tree, after the review and security fixes.
  - **First run, failed after 269 s.** One browser test failed: "drag a piece of a line, then go back to the automatic shape" in `tests/browser/line-editing.spec.ts` timed out waiting for a double-click on a line's handle to put the line back to automatic. Everything else passed.
  - **The failing test alone** passed four times in a row, in about 3 s each. Step 0 fixed this same race once: a double-click on a handle that moves between its two clicks is not a double-click.
  - **Second run, passed in 267 s.** 2,928 unit, API and CLI tests in 167 files, and 519 browser tests passed with 1 skipped. The UI build and the demo changed nothing, and the package check passed.

  The skipped test is the home-line test in `tests/browser/bmo-connect.spec.ts` (Wave 25a). It skips itself when the line is not shown at the moment it looks, as in Waves 4 and 16. `npm run surface:check`: the public surface matches the snapshot.
- **Unit tests.** `npm test` after the security fixes: 2,928 tests in 167 files passed. `tests/TESTS.csv` went from 2,625 rows on main to 2,906.
- **Canned eval.** `npm run dp -- bmo eval --canned`: "Every canned answer scored as its kind says (128 answers, 23 cases)", and the combined hash `7634b857589b1bbd15dfca0481baeea382409612` is the same as on main.
- **New test files** (rows in `tests/TESTS.csv`).
  - Unit, by a different agent from the code (6a): `line-technology` (12), `shown-owner` (10), `tag-group-descriptions` (11), `appears-in` (6, with the fixture `tests/fixtures/appears-in-edge.json`), `elements-csv` (14), `export-csv-cli` (25), `used-by` (14), `request-log` (28), `catalog-links` (6), `sample-cap` (19), `code-file-size` (8), `whitespace-rewrites` (29). The counts include the tests added with the fixes below.
  - Browser and UI unit tests (6b): `tests/browser/line-technology` (4), `owner-and-tags` (8), `appears-in` (5), `elements-csv` (3), `used-by` (5), `save-shortcut` (9), `recent-versions` (7), `catalog-links` (4), `sample-cap` (6), with the helper `tests/browser/exportSite.ts`; `tests/unit/save-shortcut` (13), `recent-versions` (26), `sample-problem` (8).
  - Changed: `features.test.ts` (8,001 refused becomes 1,001), `linear-text-cleaning.test.ts` (`trimSample`), `security.test.ts` (the exact 1 MB message, the error line's arguments, and a new test for links in a draft's planned code).
- **`/code-review` (high): four findings.**
  - **Important, fixed (`033dd65`).** On macOS, `dp export csv --out ARCHITECTURE/workspace.json` replaced the model with CSV text, and `.DP/users.json` the users file: the check compared the folders letter for letter, and macOS treats `ARCHITECTURE/` and `architecture/` as one folder. `checkCsvOut` now resolves the target, a link's destination and the guarded folders with `realpathSync.native` and `realLoose`, and refuses when the file or where its link leads is inside them. Checked by hand on macOS, and by three tests that fail on the old check.
  - **Nit, fixed (`033dd65`).** The tag group dialog always sent the description, so a hand-edited description over 200 characters blocked every other change to the group. The dialog sends it only when it changed, and the server keeps a stored description that comes back unchanged (a test).
  - **Nit, not fixed.** A text refused by a field's check is lost without a prompt when the panel goes away. A guard would also change what Ctrl+S says; it is a limit below.
  - **Nit, not changed.** The new sidecar edits (`lineTechnology`, a tag group's description) live in `routes/sidecar.ts` rather than `modelEdits.ts`. The other sidecar edits (line shape, sizes, tag values) already live there; this wave follows them, and only the cleaning is in `modelEdits.ts`.
- **`/security-review`** (an Opus agent over the branch diff, read-only, with probes): five findings and one observation. All five are fixed, each with a test that fails on the old code.
  1. **Medium, by unlucky input, fixed (`033dd65`).** The `--out` case above, found again, with two more cases: the project folder typed in other letters, and `architecture/` itself a link to another folder (then even `--out architecture/workspace.json` wrote). Tests for both.
  2. **Medium-low, needs another local account, fixed (`787c382`).** `atomicWrite` named its temporary file `.<name>.<pid>.<Date.now()>.tmp` and opened it following links. `dp export csv --out` is the first caller that writes where a person says. With `--out /tmp/elements.csv`, another account could plant links at the next names and have the CSV overwrite a file of the person's. The name now has a random part, and the file is created only if nothing is there (`O_EXCL`), as `createExclusive` already did.
  3. **Low, fixed (`787c382`).** In a hub, a `TRACE` request for a project left no request line: the hub marked the request as passed on, then `new Request` refused the method before the project's app ran. The Request is now built first. A test sends `TRACE` over a real socket and gets one line.
  4. **Low, fixed (`787c382`).** The function finder's patterns were still quadratic within a line (`function\s*\*?\s*`, `:\s*[^=]+`, `:\s*[^{;]+`): the 2,000-character cap only bounded the cost, at about a second per crafted 1 MB file on each backtracking request. They are rewritten to `function\s*(?:\*\s*)?`, `:[^=]+` and `:[^{;]+`, which match the same lines because a space is already in `[^=]` and `[^{;]`. Tests: the same results as the old patterns on 80,000 random lines and on real shapes; the crafted 1 MB file within 250 ms (it took about 1.1 s before and takes about 2 ms now).
  5. **Older than this wave, fixed (`787c382`).** A link in a draft's planned code was followed: a committed `architecture/drafts/<id>/code/src/app.ts` linking to an outside file gave that file's text to anyone who could open the project. Writing, removing or reverting through a linked folder reached outside too, and applying the draft copied what the link pointed to into the code folder. `CodePlan.contentPath` now resolves links, as `safePath` does for the code folder: a link that leads out of the draft's `code/` folder, `code/` itself as a link, or a link to a hidden name is refused, and planned content is read only from plain files.
  - **Observation, older, not changed.** The "unexpected error" line prints the error's message, which can hold the full request URL: a client that sends an absolute URL with a password in it (`http://ann:secret@localhost:PORT/api/state`) gets a 500 and puts the password on standard error. The request line holds only the route.
  - **Checked and found safe** (the reviewer's list, in short): no request value reaches a request line; refused requests give one line each; no client header can remove or double a line; the `[project, person]` prefix cannot hold a line break (both are checked when the hub file and the users file are read); each request has its own log context; every CSV cell, the "Tag: <group>" headers included, goes through the formula rule; `--model ref:-x` is refused and git gets `--end-of-options`; the hiding-rule refusal reads the accepted roles, the roles on disk and the roles at the commit; `git cat-file -s` takes no option from a request; a file over 1 MB is refused by size before it is read; every sample writer uses `cleanSample`; the UI puts `e=` through `CSS.escape` and builds "Open in catalog" with `encodeURIComponent`; recent versions are checked on read and again by the server; the export's CSP is unchanged.
- **BMO smoke runs on scratch demo copies.**
  1. **Handoff** through `scripts/bmo-handoff-gate.ts`: explain on Sign In Controller (`explain-object@6`), answered by a fresh Haiku agent that read only `prompt.md`. The check on the real path gave "10 of 10 statements cited", line-range cites included. The answer says the controller's owner is not recorded, as Q27.4 chose (BMO packs keep the stored owner).
  2. **Local model.** `gemma3:1b` through Ollama with `dp bmo run explain … --yes-send`. On Payment Orchestrator → Fraud Check Client it gave Wave 4's result exactly: 2,849 input and 390 output tokens, 3 of 8 statements cited, 5 held back as bad cites, which shows the prompt did not change. On Mainframe Banking System it ran to the output limit three times and was refused as cut off, as designed. This checks the path, not the answer quality; it is a 1B model.
- **By hand,** on fresh `dp init --demo` copies, from a script that started `dp serve` and sent its requests with Node's `http`:
  - **`dp check`:** exit 0 and no warnings. The one info line is decision 0006's local link, as before.
  - **`dp export csv`:**
    - On main: 56 rows, no byte order mark.
    - `--model ref:HEAD~1` gave the same bytes as main, because the demo's last commit changes only code. `ref:HEAD~3` has one row fewer: the Fee Calculator arrives two commits later. After an edit on disk, `ref:HEAD` still gives the owner as committed.
    - `--out` wrote a byte order mark and then the standard output bytes.
    - `--out` into `ARCHITECTURE/workspace.json`, `architecture/x.csv` or `.dp/x.csv` exited 1 with "Nothing was written", and `workspace.json` kept its bytes. `--model draft:x` exited 1.
  - **One project with `--log-requests`:**
    - One line per request, with the keys in order.
    - `PATCH /api/elements/:id` was logged as 200.
    - `PATCH /api/people/alice-secret?token=…` with a secret header, a cookie and a body was logged as `/api/people/:name` 409. None of those values reached standard error.
    - A page was logged as `page`, and an unknown path as `/api/*` 404.
  - **`--read-only`:** a PATCH was refused with 403 and logged with its route.
  - **A hub with sign-in** (`dp init --hub --demo`, `dp users init`), signed in as architect:
    - A project request gave one line with the person and the project, and a hub route one line with no project.
    - A request without sign-in gave one 401 line.
    - A `TRACE` gave one 500 line and the error line "[person architect] TRACE /api/* failed with an unexpected error: …".
    - No password or session cookie reached standard error.
  - **`dp export html --yes`** wrote 146 files. Opened from disk in headless Chromium:
    - no technology on the landscape's lines, and the three "Used by" badges (6, 3, 3);
    - `elements.csv` downloaded, with a byte order mark;
    - no request outside `file:` and no page errors.
  - **The CSV in a spreadsheet:** LibreOffice, run headless with "Evaluate formulas" on. An element named `=1+1`, with the owner `-3+4` and the technology `@SUM(2;3)`, came out as the text `'=1+1`, `'-3+4` and `'@SUM(2;3)`. As a control, the same `=1+1` without the apostrophe became 2.

  The main session did not use the app in a browser by hand; the browser tests drive the UI by keyboard and pointer.

## Differences from the wave file

- **The function finder's patterns are linear too.** The wave file only caps lines at 2,000 characters; the security review showed the patterns were still quadratic within a line, so they were rewritten (same results). The cap stays, as a bound on the work per file.
- **`dp export csv` refuses a project with hiding rules** (exit 1). The wave file did not say what the CSV does when a role cannot see something; it refuses rather than write what some role may not see.
- **A refused request names the route it asked for** (`4d81bdb`), not `/api/*` as planned, so a 401 or a 403 line says which route was refused. An unknown /api path is still `/api/*`.
- **A draft's planned file over 1 MB is refused to open** as well, with the same message.
- **More linear rewrites than listed:** the Markdown list items and code spans, the Python and JavaScript import readers, the cite trailing commas and the slash trim of a relationship's code file, found by step 2c's search.
- **Ctrl+S runs in the capture phase**, not the bubble phase with a `defaultPrevented` check. Components that stop the key's propagation let the browser's Save dialog through, and plain inputs that save when left said "Everything is saved" without saving. The listener now takes the key first, any text entry outside a dialog is blurred and focused again, and the code editor opts out with `data-own-save` (`f70994f`).
- **The browser's sample check is shared:** `sampleProblem` moved to `src/shared/samples.ts` (`f70994f`), so the three fields and CallPanel use one rule.
- **System Testing's "save as example" refusal is an error notice** (`notify.error`), so it is kept in the bell's log.
- **The change list writes field labels in lower case** ("changed: description"), as it does for every field; the details show "Description".
- **"Appears in" names each level with the app's existing labels** (`LEVEL_LABEL`: Landscape, Context, Container, Component, Connector, Flow).
- **The CSV file has a fixed name**, `elements.csv`.
- **The docs step ran on Sonnet**, not Haiku, and the handoff's blind answerer was a Haiku agent.
- **No "Stop and ask" condition fired.** The appears-in cross-check needed no server index; the eval hash and the frozen help corpus did not change; the demo's `dp check` has no warnings.

## Limits and not verified

- **The function finder skips lines over 2,000 characters** (minified or generated code); Wave 5 replaces that table.
- **The request log.**
  - Intercept points (System Testing) are listeners of their own and are not logged.
  - Page and asset requests log `person: null`: the UI's catch-all does not look at the sign-in.
  - A `TRACE`, `CONNECT` or `TRACK` request for a project in a hub is answered 500 with an "unexpected error" line, as before this wave (the fetch standard refuses to build such a request); its request line is now written.
  - The "unexpected error" line can hold a password typed into an absolute request URL (the security observation above). Older; unchanged.
- **A text refused by a field's check is lost when the panel goes away**, with no prompt (the code-review nit).
- **The new sidecar edits live in `routes/sidecar.ts`**, with the other sidecar edits (the code-review nit).
- **A planned file whose link was refused reads as empty**, and applying the draft writes an empty file there, as for a planned file whose content is missing.
- **Tests.**
  - 6b's UI unit tests load three UI modules (`saveShortcut.ts`, `unsavedRegistry.ts`, `preferences.ts`) with a dynamic import, because their extensionless imports cannot be loaded statically by the unit tests yet.
  - The demo hub cannot show a chip whose copy is named differently from the catalog entry (renaming a linked copy is refused there); the unit tests cover the name.
  - The export's catalog-link browser test checks that the link is absent, since an export has no catalog.
  - **Under load,** "drag a piece of a line, then go back to the automatic shape" (`tests/browser/line-editing.spec.ts`) failed once in two full CI runs: the double-click did not put the line back to automatic in time. It passed alone four times and in the second run. [Interpretation: the failure's page context was not kept] it looks like the race step 0 fixed once, a double-click on a handle that is still moving, which can still happen on a busy machine.
- **Manual test rows** MT-DRAFT-395 to MT-DRAFT-406 are in `docs/manual-test-plan.md`.

## Notes for the release entry

Added:

- Technology on lines can be turned off per diagram (the "Technology on lines" checkbox in the diagram panel); it stays on by default.
- An element with no owner of its own shows the nearest ancestor's, marked "Inherited from <ancestor>".
- Tag groups take a description, shown as a tooltip in the sidebar, the overlay dock and the panel's tag selects.
- "Appears in" in the element and relationship panels: each diagram, flow and connector diagram that shows the object, opening it with the object selected.
- `dp export csv` and "Elements as CSV" in the Download menu: one row per element with its parent, technology, owner and one column per tag group.
- A "Used by N" badge and list on an element that three or more software elements use.
- Ctrl+S and Cmd+S say everything is saved, or name the form that is not, and never open the browser's Save dialog.
- Recent versions and comparisons come first in the version picker, per project and person.
- `dp serve --log-requests`: one JSON line per request on standard error, with the route pattern and never a value from the path, a query string, a header, a cookie or a body.
- "Open in catalog" on a linked copy, and the copy's name on the Catalog page's usage chips.

Fixed:

- System Testing's "save as example" no longer cuts a long body without a word: it says the sample is too long and saves nothing.
- A code file over 1 MB at a git version is refused with its size instead of being shown cut off.
- More long runs of white space no longer hold the server: notes, flow-step samples, BMO's cite parser and trailing line feeds, Markdown and help headings, the import readers and the code level's function finder are read in linear time.
- A link inside a draft's planned code no longer leads to a file outside the draft.

Changed:

- Samples on relationships, stages and flow steps are capped at 1,000 characters (8,000 before, and flow steps had no cap). An older, longer sample is kept and `dp check` warns about it.
- A code file over 1 MB is refused with its size in bytes when it is saved or opened.
- Error lines written while answering a request name the project (in a hub) and the signed-in person.

For the release change: the sidecar gains `layouts[<diagram>].lineTechnology` (only `false`) and a tag group's `description`. [From planning, not checked against an older dp here] an older dp keeps both keys when it writes the sidecar and ignores them. The 0.9.0 compat fixtures (`tests/fixtures/compat/0.9.0/`) should hold both.

## Questions

None. Nothing in this wave waits for an answer.

## Feedback

## Steps as run

The wave ran in its own worktree (`designPerspectives-w27`, from `origin/main` 7bdcf4f).

| #   | Step                                                                                              | Agent · model            | Commits |
| --- | ------------------------------------------------------------------------------------------------- | ------------------------ | ------- |
| 0   | Worktree, the planning notes, the questions and answers                                           | main session             | `f34db91` |
| 1   | Re-anchor against 7bdcf4f, the white-space search again                                           | Explore · Haiku          | none |
| 2a  | Request log and error lines (item 9)                                                              | general-purpose · Opus   | `09222c7`, `4d81bdb` |
| 2b  | `shownOwner`, `appearsInIndex`, `usedByIndex` (items 2, 4, 6)                                     | general-purpose · Opus   | `3470221` |
| 2c  | Sample cap, the 1 MB message, the rest of the white-space (items 11, 12)                          | general-purpose · Opus   | `f2d31b0` |
| 2d  | Server side of technology on lines, tag group descriptions, catalog names (items 1, 3, 10)        | general-purpose · Sonnet | `59e349c` |
| 3   | The CSV writer and `dp export csv`; `--log-requests` (items 5, 9)                                  | general-purpose · Sonnet | `9abbc92` |
| 4a  | UI: technology on lines, owner, tag groups, appears in, used by                                   | general-purpose · Sonnet | `b0a8872` |
| 4b  | UI: CSV download, Ctrl+S, recent versions, catalog links, samples                                 | general-purpose · Sonnet | `4a39abe` |
| 5   | Demo: technology off on the landscape, tag group descriptions                                     | general-purpose · Sonnet | `3136c11` |
| 6a  | Unit tests (a different agent from the code)                                                      | general-purpose · Sonnet | `47fa1b4` |
| —   | Ctrl+S in the capture phase; the shared sample check                                              | main session             | `f70994f` |
| 7   | Docs                                                                                              | general-purpose · Sonnet | `add588b`, `36ede3a` |
| 6b  | Browser tests and UI unit tests (a different agent from the UI steps)                             | general-purpose · Sonnet | `038fc3e` |
| 8   | CI, the canned eval, BMO smoke runs, `/code-review` (high), the security review (Opus agent), the fixes, the test list, close | main session | `033dd65`, `787c382`, `1916a6b` |

## Found in planning [Fact; copied from the wave file]

- **Technology is already drawn on every line**, with no setting (`ui/src/canvas/BoxesAndLines.tsx:1103`). A lens's "Show type and technology" reaches boxes only. "Off by default" would hide it on every existing diagram, so the setting is on by default and stored only when off (Q27.1).
- **`--version` cannot be the CSV flag.** The program has its own `--version` (`src/cli.ts:187`), which commander takes wherever it appears. The flag is `--model`, as for `dp export html`.
- **Wave 4's formula rule puts an apostrophe after a semicolon inside a cell** (3914815). A single "tags" cell (`group: value; …`) would therefore change values that start with `=`, `+`, `-` or `@`, so the CSV has one column per tag group.
- **No CSV route is needed.** The browser builds the file from `/api/state`, which the person has already read, so a later wave's hiding applies to it. The plan of Wave 19 hid by tag only and left CLI reads unfiltered, so "Wave 19 adds that test" did not hold. As built, `dp export csv` takes `--as ROLE` ([Wave 19](wave-19-review.md)).
- **The stored owner must stay as it is.** The diff, backtracking, BMO packs (the eval case `held-payment-product-owner` expects "owner not recorded"), the export report and multi-select all read it. The shown owner is a separate computed value. The demo already shows inheritance: 27 components, 4 containers and 3 systems have no owner of their own.
- **The rule "two or more incoming lines" marks 18 of the 56 demo elements.** Counting software users only, two or more marks 14 and three or more marks 3 (Mainframe Banking System 6, E-mail System 3, Monitoring Platform 3). The owner chose three or more (Q27.2).
- **Ctrl+S.**
  - The code editor already binds it, to save to the draft (`ui/src/panels/CodePickers.tsx:420`, lowercase "s" only).
  - `useShortcuts.ts` runs only inside the diagram app, and the hub pages render outside it (`ui/src/Router.tsx`). So the shortcut is installed from `main.tsx`.
  - There is no Commit action for the help card to point to.
- **The version picker keeps nothing.** A ref typed under "Other…" is gone after use (`ui/src/drafts/DraftList.tsx:141-253`). The address holds the version, so "opens on main" means only that remembered versions never choose one.
- **The Catalog page already links to the copies** (`ui/src/pages/CatalogPage.tsx:165-180`). Only the link from a copy to its catalog entry is missing, and usage entries have no element name.
- **The log can hold no value from a path.** No route carries a secret in its path, but paths carry people's names (`/api/people/:name`), credential names and element, draft and attachment ids. The log holds the route pattern (Q27.3).
- **Older long samples would block edits.** Every stage and every flow-step sample is sent again on each edit (`ConnectorStagePanel.tsx`, `FlowPanel.tsx`), so only a new or changed sample is refused.
- **Two silent cuts.**
  - System Testing's "save as example" cuts at 8,000 characters (`ui/src/testing/CallPanel.tsx`).
  - A git version's code file over 1 MB is shown cut off (`src/server/routes/code.ts` → `codeFiles.ts`).
- **SEC-02 and Wave 5 also plan the 1 MB message.** Wave 27 runs first (0.9.0 before 0.10.0), so it builds the message, and SEC-02 and the Wave 5 file say so.
- **Wave 4 made most of the old white-space cleaning linear** (0012939). Still quadratic on long runs of spaces or line breaks (about 0.5 s at 40,000 characters, four times longer at each doubling, with a 5 MB body limit):
  - element and relationship notes;
  - flow-step samples;
  - two BMO lines (`commands.ts`, `prompts.ts`);
  - BMO's cite parser (`citations.ts`);
  - the code level's function finder (`codeMap.ts`);
  - the Markdown heading rule shared by the server and the page (`src/shared/markdown.ts`), found by the re-anchor;
  - the help corpus's heading splitter (`src/assistant/help.ts`), worse than quadratic but run on shipped docs only, also found by the re-anchor.

  The owner chose to fix all of it (Q27.4).
- **"B2 task 2" no longer exists** in `docs/planned_features.md`: A27 already describes the log. **CAN-12 already exists**, so it is edited, not added.
- **`/api/state` already computes every candidate diagram once** (`drawnInMap`, `src/core/diagrams.ts`). So a server-side "appears in" index would be cheap. The browser computes it instead, through a mirror of the rules checked against `compute()` for every diagram, so it works in the static export and follows what the person may see.

## Questions, options and answers (2026-12-20)

Asked at the end of planning, with the facts found then.

### Q27.1 Technology on lines

"Wave 27, item 1 (technology on lines): dp already draws each line's technology on every line, and has since the first proof of concept. The wave file asks for a toggle that is off by default, which would hide the technology on every existing diagram. How should the setting work?"

- **Per diagram, on by default (Recommended).** A "Technology on lines" checkbox in the diagram panel, next to Line shape. It is saved in the sidecar's layouts only when turned off, so no existing diagram or file changes.
- **Per lens.** A lens setting next to "Show type and technology", so one switch per audience applies to all diagrams. Adds a field to the lens format.
- **As written: per diagram, off.** The same checkbox, off by default. Every existing diagram loses the technology on its lines, and the demo turns it back on where it helps. Needs a release note.
- **Drop the item.** Lines keep showing their technology, with no setting.

**Answer: Per diagram, on by default.**

### Q27.2 The "used by" rule

"Wave 27, item 6 (the 'used by' badge for a shared resource): the rule as written, two or more incoming lines, marks 18 of the 56 demo elements, which the wave's own stop-and-ask calls noise. The count takes lines into the element or anything inside it, coming from outside it. Which rule should earn the badge?"

- **3+ software users (Recommended).** People are not counted. In the demo it marks 3 elements: Mainframe Banking System, E-mail System and Monitoring Platform.
- **2+ software users.** People are not counted. In the demo it marks 14 elements, including most of the API Application's components.
- **As written: 2+ of any kind.** People count as users. In the demo it marks 18 elements, including the customer and most containers.
- **No canvas badge.** Only a "Used by N" list in the element's panel, for any element with users. Nothing is drawn on the canvas.

**Answer: 3+ software users.**

### Q27.3 What a request log line holds

"Wave 27, item 9 (dp serve --log-requests, one line per request on stderr): HUB-04 says each line holds the request 'path'. Paths can hold people's names (/api/people/alice), credential names and element or draft IDs. What should a log line hold?"

- **Route pattern (Recommended).** No values from the path: enough to see what is used and what fails. HUB-04 is changed to say "route".
- **Raw path, no query string.** Exactly what HUB-04 asks for. Names and IDs end up in the log, which is the server owner's own standard error.

**Answer: Route pattern.**

### Q27.4 Optional additions

"Wave 27: which of these optional additions should the wave also do? Leave all unticked to keep the wave as written."

- **Fix all slow white-space (Recommended).** Several older text clean-ups slow down quadratically on a long run of spaces: decision fields, reference notes, BMO notes, comments and answers, and two CLI lines. A reference note has no length limit, so one 5 MB request could stall the server for minutes. This is the same lesson as Wave 4's be840e3. The output stays identical.
- **Descriptions on tag values.** Also a description for each tag value (for example "gold: 99.95% SLA"), shown in the overlay legend. This also fixes an older edit path that drops a value's extra keys.
- **Inherited owner in BMO packs.** BMO's model text would say "owner X (inherited from Y)". This changes prompt hashes and one eval case's canned answers.

**Answer: Fix all slow white-space** (only that one). When the wave started, Wave 4's 0012939 had already made decision fields, reference notes, BMO answers and the two CLI lines linear. This wave fixes what was left: see "Found in planning".
