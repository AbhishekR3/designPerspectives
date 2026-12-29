# Wave 28: Quality for 1.0.0

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | **28a built** on `feat/w28a-guard-rails` (see "Part 28a as built" below); 28b planned. The 1.0.0 checklist ([../release-1.0.0-checklist.md](../release-1.0.0-checklist.md)) names work that no feature wave carries: guards for file formats and the public surface, a scale check, an accessibility audit, a statement of what 1.0.0 keeps stable, and a check of what the package contains. **Two runs: 28a (guard rails) runs early; 28b (accessibility and the stable surface) runs last, after Wave 32b** |
| **Branch**      | `feat/w28a-guard-rails`, from `main` after the 0.6.0 release change; and, later, `feat/w28b-accessibility`, from `main` after Wave 32b                                                                                                                                                                                                                                                                                           |
| **Size**        | M in all. 28a S–M (steps 2 to 5), 28b S–M (steps 6 to 8). The file stays until both parts are built; write "28a built" in the README table in between                                                                                                                                                                                                                                                                            |
| **Release**     | **28a: 0.6.1** (with Wave 23). **28b: 0.15.0** (with Waves 32b and 35, after both), the 1.0.0 candidate                                                                                                                                                                                                                                                                                                                                              |
| **Depends on**  | **28a:** the 0.6.0 release change and the pre-wave code batch (so the first snapshot is taken after linked work is gone and System Testing is on by default). **28b:** every other wave that changes the UI, the routes or the files, so it runs after Wave 32b (the UI polish) and Waves 37, 21b, 29 and 36. Wave 7 reuses 28a's generated large model                                                                                 |
| **Owner items** | The 1.0.0 checklist: format compatibility, scale, accessibility, the package contents and the stable surface. The audit covers both themes, dark and light (MOD-14)                                                                                                                                                                                                                                                                                    |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

Make the quality checks of the 1.0.0 checklist that can be repeated into checks that run, and run the ones that protect later work **early**:

- **28a, guard rails (early).** The Structurizr workspace and the sidecar written by an older version must still open and save the same bytes. A change to the public surface (commands, routes with the permission each needs, exit codes, file keys, role file formats) cannot happen without someone noticing. A model of 100+ containers is a test, not a hope. The package contains what it should and nothing else. Every wave after 28a is built with these guards on, so a break is found in the wave that caused it, not at the end.
- **28b, accessibility and the promise (last).** An automated accessibility audit over every screen that exists by then, a keyboard-only walk of the main tasks, the fixes, and the written statement of what 1.0.0 promises to keep stable.

## What exists today [Fact; anchors to be confirmed by the re-anchor step]

- The 1.0.0 checklist lists these as unticked: format compatibility (section 7), scale (section 6, "100+ container model", U24), accessibility (section 6, U18), a package-contents check (section 7), the stable-surface decision (section 1).
- Themes: the app has a dark and a light theme (MOD-14, `ui/src/styles/tokens.css`), and `tests/unit/theme.test.ts` checks contrast of its colours. The pixel thresholds (420, 1100, 760) are tuned and made relative in Wave 32a; the limits are stated after that.
- `npm run ci` typechecks, lints, checks formatting, runs Vitest and the browser tests, and checks that `static/`, `demo/` and `tests/TESTS.csv` are unchanged (CLAUDE.md, Commands). There is no check on the package contents, no snapshot of the public surface, no fixture from an older version and no large-model test.
- `ROUTE_RULES` in `src/server/auth.ts` lists every non-GET route with its action (a permission once Wave 26 is built), and a test fails for a route without an entry (`tests/unit/auth.test.ts`); the command tree is built in `src/cli.ts` with commander; the `dp.*` property list is in the header of `src/core/modelEdits.ts`; the import schema has a version (`src/import/schema.ts`, `IMPORT_SCHEMA`).
- The README promises that files from the Python 0.2 version open unchanged. No fixture from that version exists, so the claim is retracted (the README change is made with the release change; the 1.0.0 checklist carries a line for it).
- Wave 7 plans a performance test on a generated model of 5,000 elements and 20,000 lines.

## Design

### Part 28a. Guard rails (run early)

1. **Compatibility fixtures, by what is promised.**
   - **Promised from 0.6.0:** `workspace.json` and `designperspectives.json`, the Structurizr-shared formats. `tests/fixtures/compat/0.6.0/` holds a whole project folder as that version wrote it, taken from the demo and a small hand-made model at the commit of the 0.6.0 release change (`git show`, not rewritten). A test, for every folder, checks that: the project opens; `dp check` gives the same result as recorded; loading and saving with no edit writes the same bytes; unknown fields survive an edit; `dp diff` of the folder against itself is empty. **Rule for every later wave and release:** a change to these two files is additive (unknown fields are kept) or has a tested migration, and the release change adds a fixture folder for the version it releases.
   - **Promised from the release candidate:** dp's own files (the comment files, the checklist files, decision files, the role definition files of Wave 26). They are not promised yet because they change before 1.0.0 (one file per thread, the 6,000-character cap, quarter-step ratings). Until the release candidate the test only checks that today's demo round-trips. In 28b, once those formats have settled, their fixture folder is added and the promise starts.
   - The README's claim that Python 0.2 files open unchanged is retracted with the release change (no fixture exists).
2. **The public surface snapshot.** One committed file, `tests/fixtures/surface.json`, written by a script and read by a test. It lists: the `dp` command tree with each command's flags (from commander); the HTTP routes with method, path and the **permission** from `ROUTE_RULES`; the permission names and the starter roles (Architect, Engineer, Viewer with today's bundles); the format of the role definition files; the exit codes of `dp check`; the import schema version; the `dp.*` property keys. The snapshot is built after the pre-wave batch has already shrunk the surface (linked work gone, `dp integrations` and `/api/integrations*` gone), so the baseline does not hold things that will not ship. The test fails with "the public surface changed" when the live list differs from the file, and the fix is `npm run surface:update` plus a line in the wave's review file saying why. Before 1.0.0 the test only makes change visible; after 1.0.0 it enforces SemVer.
   - **Cost, stated plainly:** every wave that adds a route, a command or a flag updates the file. That is one command and a diff that a reviewer can read, and it is the point.
3. **A generated large model.** `tests/unit/largeModel.ts` builds a deterministic model (no random numbers; the same arguments give the same bytes): for example 5 systems, 100 containers, 1,000 components and 5,000 lines, and a bigger one for [Wave 7](wave-07-review.md)'s 5,000 elements and 20,000 lines. Tests open it, compute every diagram, run `dp check` and the checklist rules, make an edit, undo it and save. Each has a time budget; the budget is **three times the time measured on the first run on the reference machine**, written in the review file, so a slow machine does not fail and a real slowdown does. One browser test opens a container diagram of the 100-container model and checks that it draws within its budget, so the first load of a big model is a number (checklist, section 6).
   - **A generated large code folder.** A deterministic generator makes a code tree (for example 200 folders and 5,000 files in three languages) under the same time-budget rule, so the scan, and later the digests and the code search, have a number. S. Each later wave that builds a reader adds its budget here.
4. **The package contents.** `scripts/check-package.ts`, run by `npm run ci`: it runs `npm pack --dry-run --json` and fails if the file list holds a path outside an allowlist (`dist/`, `static/`, `demo/`, `docs/` as `package.json` says, the README, the LICENSE) or lacks `static/index.html`, `demo/` and the CLI entry. It names `local/`, `.dp/`, test results and **all PDFs** as forbidden paths (the decisions PDF is attached to the release, not packaged).
5. **Docs.** `docs/README.md` index, `tests/README.md` (what the fixtures and the snapshot are for and how to update them), the line "update the surface snapshot" in the list "Required in every wave" in [README.md](README.md) and in the working rules of `.claude/CLAUDE.md`, and CONTRIBUTING's "Making a release" (add the fixture folder for the released version).

### Part 28b. Accessibility and the promise (run last)

6. **An automated audit.** Playwright tests open every screen that exists by then (the home page, a diagram with a panel open, Decisions, Import, History, and the pages and pieces the other waves added: People and permissions (Wave 26), Metrics (Wave 7), Notes (Wave 2), the Connect an LLM card and the BMO sheet with its parts (Waves 25, 33), the conversation (Wave 20), the export dialog or command output (Wave 21), history, Commit and Push (Wave 17), the Test strip of System Testing, the Review page ([Wave 31](wave-31-review.md)), notifications (Wave 34), Reference, Rules, the access matrix, Findings and characteristics) and run an accessibility checker over each, in the dark and in the light theme. **The exported single file of Wave 21 and the exported demo are audited too.** Violations are fixed or listed in the README under "Known limits"; a listed limit has a test marker so it cannot grow silently (see Decided for the checker).
7. **A keyboard-only walk.** One Playwright script per main task (model an element, make and apply a draft, write a decision, run the import interview, attach a file, export, **set what a role may do, connect an LLM and ask BMO a question, push a project's history**) that uses only the keyboard, as far as the canvas allows; what cannot be reached is fixed or written down as a limit. Focus traps in dialogs and Escape to close are checked on every dialog.
   - **Known since [Wave 37](wave-37-review.md), not fixed there:** with the bell open, Escape in a text field closes the bell and takes the focus out of the field (`yields` of `ui/src/common/useDismiss.ts` is made for that; the other small menus may do the same). The small menus of the toolbar other than Download have no arrow keys, so the arrows can move the selected box (`ui/src/common/menuArrows.ts`). The dashed grey line and the dashed border of an external box have a contrast below 3 to 1, and some kinds of lines differ by colour only.
   - **Known since Wave 32b, in the dark theme,** which that wave left as it was (measured on the demo's screens; the light theme reaches the limits): the borders of fields (1.5 to 1.8 to 1) and their placeholder texts (3.2); the count on the bell (2.8); the technology on a tinted card (3.7 to 4.2) and on a line (4.4); the kind "Person" on a tinted card (4.5, just below); some dots in the overlay dock (3.0, just below). A quiet text on a pale fill set by hand can be hard to read, and a box with such a fill loses it as the step of a flow while its name stays dark.
   - **Headings:** in some panels, dialogs and pages a level is left out (h2 to h4, h1 to h3), and the sidebar's headings come before the h1 of the page.
8. **The stable surface, written down.** A decision entry (for the owner to confirm) lists, in plain words, what 1.0.0 keeps: the formats under `architecture/` (the workspace and sidecar, including the `dp.*` property keys; dp's own files: decision files, comment files, checklist files, role definition files), the import file schema v1, the `dp` commands, flags and exit codes, the `/api/*` routes, the permission names and the starter roles. Not promised: the look of the UI, `architecture/import/` review data, `.dp/` files, BMO prompts and the inside of an exported page. The compatibility rule, the snapshot and the fixture per release go in CONTRIBUTING ("Making a release"), not in the entry. The snapshot of 28a is the enforcement; the file is regenerated once, here, and committed as the 1.0.0 baseline, and the fixture folder for dp's own files is added (item 1).
   8a. **A look at real diagrams, then the line-routing decision.** During this wave the owner opens real diagrams of their own models. From what they see the owner decides whether the second stage of line routing is built (it is not planned, and no routing work is done until then). If yes it is a plan of its own, not part of this wave. This is an item of the 1.0.0 checklist ("open real diagrams, note what looks wrong in the lines, and decide whether line routing stage 2 is needed"), done before 1.0.0 is published.
   8b. **Release checklist lines.** Add to `docs/release-1.0.0-checklist.md`: re-read `docs/architecture.md` against the final code; the real-run gate includes two people editing one model; the Structurizr-tools check (manual test plan section 30) and the README wording that follows its result; the COD-03 re-check.
9. **Known limits in the README:** a width limit **only if Wave 32a leaves one** (the fixed 760 px limit is replaced by what 32a tunes and states); screen-reader support as far as the audit shows. Nothing in the README claims more than the audit found.

## Part 28a as built

Built on `feat/w28a-guard-rails` and merged into `main` through GitHub PR #11 on 2026-12-16. The plan above stays as the plan; this part says what exists and where it differs.

### What was built

1. **Compatibility fixtures.** `tests/fixtures/compat/0.6.0/demo/architecture/` (the demo as 0.6.0 wrote it, with its decision files) and `tests/fixtures/compat/0.6.0/small/architecture/` (a small model made with the 0.6.0 code, with unknown fields added by hand). `tests/unit/compat.test.ts` runs over every folder under `tests/fixtures/compat/<version>/<name>/` and checks that it opens (also through the API), that also through the API; `dp check` gives the recorded result, that a save with no edit writes the same bytes, that unknown fields survive an edit, that a diff of the folder with itself is empty; the fixture is never written, the test works on a copy). The fixtures are excluded from Prettier (`config/prettierignore`) and from line-ending conversion (`.gitattributes`).
2. **The public surface snapshot.** `scripts/surface.ts` writes and checks `tests/fixtures/surface.json`; `tests/unit/surface.test.ts` reads it. `npm run surface:update` rewrites the file and `npm run surface:check` compares. `ACTIONS` (`src/server/auth.ts`), `CHECK_EXIT` (`src/cli.ts`) and `DP_PROPERTY_KEYS` (`src/core/modelEdits.ts`) are exported for it. A second test checks that every `"dp."` string in `src/` is in `DP_PROPERTY_KEYS`.
3. **The package contents check.** `scripts/check-package.ts` runs `npm pack --dry-run --json` and is tested by `tests/unit/check-package.test.ts`. It is the "Package contents" step of `npm run ci` (`scripts/ci-local.ts`) and of `.gitlab-ci.yml` (Node 22).
4. **The scale tests.** `tests/unit/largeModel.ts` (a generator with no random numbers), `tests/unit/scale.test.ts` and `tests/browser/scale.spec.ts`: a generated model of 100 or more containers, a generated code folder, each test with a time budget.
5. **Docs.** `tests/README.md` has a "Guard rails" section; `.claude/CLAUDE.md` has the surface commands, the fixtures in the Tests paragraph, the new scripts and a working rule on the snapshot and the fixtures; `docs/CONTRIBUTING.md` has "Compatibility and the public surface", the fixture step in "Making a release" and the package allowlist in the security model; `docs/README.md` points to the guard rails; the manual test plan's U24 points to the scale tests.

### Differences from the plan

- **Lens sections dp does not know are kept.** The plan did not say this. A lens section name that dp does not know (such as `work` in 0.6.0 files) stays in `designperspectives.json` and is not dropped on the next save. This was the owner's choice; it is STK-04 in [decisions.md](../decisions.md).
- **How the 0.6.0 fixtures were made.** They were written by running the 0.6.0 code in a temporary worktree at `v0.6.0`, not by copying from a checkout; the steps are in the message of commit `d57f18f`. The unknown fields in the small fixture were added by hand, as the commit message lists.
- **No determinism file yet.** `docs/determinism.md` does not exist yet (Wave 1 writes it), so its row is here:

| Guard rails: fixtures, snapshot, package check, scale budgets | computed | same input, same result; budgets relative to a measured run |

### How it was checked

- `CI=1 npm run ci` passed after the guard tests (1,253 unit and API tests, 296 browser tests, the new "Package contents" step) and again after the review fixes.
- Each guard is shown to fail when it should (`tests/unit/guards.test.ts`, written by an agent that did not write the guards).
- `/code-review` (high) found 4 important points and 4 small ones, all fixed in 98d8de2: the scale tests failed when one was run alone; the budgets had no allowance for slower CI runners (now `DP_SCALE_FACTOR`, 4 in `.gitlab-ci.yml`); a lens key `rawSections` in the file could reach the internal field; the package check did nothing when run through a symbolic link, and ran `prepare`; a wrong comment; the STK-04 history row; a lost test for new lenses.
- `/security-review` of the branch: no findings (the package check runs `npm pack` with fixed arguments and no shell, fails closed on an empty or unreadable list, and refuses the real secret file names; `rawSections` cannot be set from a file or a request and never reaches the API).

### Time budgets

Measured on 2026-12-16 on an Apple M6 (arm64), three runs of `tests/unit/scale.test.ts` (spread under 5%; the diagrams 8.5 to 9.0 s). A budget is 3× the measured time. An operation measured under 80 ms has a 250 ms floor instead, because 3× of a few milliseconds is timer noise under `npm test`'s parallel runs; those budgets catch a slowdown of about 40× rather than 3×. Model M: 5 systems, 100 containers, 1,000 components, 5,005 relationships. Model L: 10 systems, 200 containers, 4,800 components, 20,010 relationships (`DP_SCALE_L=0` skips it). Code tree: 200 folders, 5,000 files.

| Operation | Measured (ms) | Budget (ms) |
|---|---|---|
| M: open | 6 | 250 |
| M: compute all 116 diagrams | 8,476 to 8,811 | 26,000 |
| M: `dp check` (`checkProject`) | 2 | 250 |
| M: the 16 checklist rules | 5 | 250 |
| M: an edit (`Project.edit`) | 103 to 105 | 320 |
| M: an edit through `POST /api/elements` | 95 to 101 | 310 |
| M: undo | 8 to 9 | 250 |
| M: save | 8 to 9 | 250 |
| L: open | 21 to 24 | 250 |
| L: `dp check` | 5 to 6 | 250 |
| Code tree: scan | 503 to 523 | 1,600 |
| Browser: a container diagram of M drawn (20 or more boxes) | 835 to 871 | 3,000 |

`scale.test.ts` adds about 10 s to `npm test`; `scale.spec.ts` about 1.4 s.

### Limits

- Computing a diagram grows faster than the model: a component diagram takes about 75 ms on model M and about 600 ms on model L (4× the relationships, about 8× the time; from a profile run that was not kept). Every diagram of L would take over a minute, so the scale test computes L's diagrams not at all. It fails no budget, so it is not a "Stop and ask". Solved in [Wave 7](wave-07-review.md): opening a diagram asked every diagram which lines it draws, and now asks per line (`drawnInMap` in `src/core/diagrams.ts`; for all lines of L 669 ms before, 37 ms after).

- Role files did not exist until Wave 26a; `roleFiles` in the snapshot is now filled (the two files, the role keys, the permission names and the presets).
- The hub-only route `POST /api/hub/projects` checks its role in the handler, so the snapshot lists it with the permission "handler" rather than a permission name.
- Descriptions are not part of the snapshot. A change of wording in a route or flag description does not fail the test.
- A lens `defaultOverlay` of `@work:...` still becomes none on load. This is not in the 0.6.0 fixtures.
- The `.gitlab-ci.yml` step (the package check on Node 22) was never run on GitLab.

### Questions

- **Q1 (OQ-STK-1):** `dp.element` is an OpenTelemetry span attribute that System Testing reads from trace files (`src/core/traces.ts`), not a model property. Should it be in the stable surface? Options: keep it out (trace files are read as they are; dp stays free to rename it) or put it in (people write it into their own services' tracing, so a rename silently breaks them). **Answer (the owner asked the agent to decide, 2026-12-16):** in. It is dp's own contract with a person's code, as stable as a `dp.*` key; it costs one line in the snapshot. Built: `TRACE_ELEMENT_ATTRIBUTE` in `src/core/traces.ts`, `traceAttributes` in the snapshot; RUN-03.
- **Q2 (OQ-STK-2):** `dist/` ships 104 `.js.map` sourcemaps in the local build. Keep them in the package (they help a stack trace point at the source) or drop them (smaller package)? **Answer (the owner asked the agent to decide, 2026-12-16):** drop them. The maps point at `src/*.ts`, which the package does not ship, so they could never show the source. Built: `sourceMap: false` in `src/tsconfig.json`, and the package check refuses `.map` files; the package went from 305 files (5.9 MB unpacked) to 184 (4.2 MB); STK-01.

### Notes for the release entry

- Added: dp checks that the npm package holds only what it should.
- Fixed: lens section names dp does not know, such as `work` from 0.6.0, are kept in `designperspectives.json` instead of being dropped on the next save.
- Changed: the npm package no longer ships sourcemaps (they pointed at TypeScript files the package does not hold); it is about 120 files and 1.7 MB smaller.

## Determinism

All computed: fixtures, snapshot, budgets and audits give the same result on the same input. Budgets are relative to a measured run, so they are stable across machines within a factor. Add rows to `docs/determinism.md`.

## Decided

- **Accessibility checker:** a development-only checker plus a computed contrast check of the token pairs (no runtime dependency; the server keeps its runtime dependencies). Stop and ask first if "no new dependency" is read to include development dependencies.
- **Time budgets:** three times the time measured on the first run on the reference machine, written in the review file and the test.
- **Python 0.2 claim:** retracted.
- **Both themes are audited** (MOD-14).

## Stop and ask if

- A time budget fails because of a slow algorithm rather than a slow machine and the fix touches more than a few files (a separate plan, not a quiet rewrite inside this wave).
- The accessibility audit finds that canvas editing cannot be done by keyboard at all (that is a design question, not a fix).
- The audit needs a runtime dependency, or the checker is judged to need one.
- A compatibility fixture does not round-trip byte for byte and the cause is a format change another wave made without a migration. Name the wave and the file; do not "fix" the fixture.
- A format that is promised from 0.6.0 (workspace, sidecar) has to change in a way that cannot be additive or migrated. Ask before the change, not after.

## Steps and agents

| #   | Step                                                                                                                                                                                 | Agent · model                                               | Files                                                                                                                                                                                                 | Done when                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 1   | Re-anchor (at the start of each part)                                                                                                                                                | Explore · Haiku                                             | `src/server/auth.ts` (`ROUTE_RULES`), `src/cli.ts`, `src/core/modelEdits.ts` header, `package.json` (`files`), `config/playwright.config.ts`, `tests/browser/fixtures.ts`, `ui/src/styles/tokens.css` | Anchors confirmed                                                                                              |
| 2   | **28a.** Compatibility fixtures (workspace and sidecar from 0.6.0) and their test                                                                                                    | general-purpose · Sonnet                                    | `tests/fixtures/compat/0.6.0/` (from `git show` of the 0.6.0 release commit), `tests/unit/compat.test.ts`                                                                                             | Opens, checks, saves the same bytes, keeps unknown fields                                                      |
| 3   | **28a.** The public surface snapshot, its script and test                                                                                                                            | general-purpose · Opus                                      | `scripts/surface.ts`, `tests/fixtures/surface.json`, `tests/unit/surface.test.ts`, `package.json` (script)                                                                                            | A new route, flag or permission fails the test until the file is updated on purpose                            |
| 4   | **28a.** The large model, the large code folder generator, the budgets, one browser test                                                                                             | general-purpose · Sonnet                                    | `tests/unit/largeModel.ts`, `tests/unit/scale.test.ts`, `tests/browser/scale.spec.ts`                                                                                                                 | Same model twice gives the same bytes; budgets set as above and written down                                   |
| 5   | **28a.** `scripts/check-package.ts` in `npm run ci`, and the docs of this part                                                                                                       | general-purpose · Sonnet; docs by Haiku                     | `scripts/check-package.ts`, `scripts/ci-local.ts`, `.gitlab-ci.yml` (the same step), `tests/README.md`, README (Required in every wave), CONTRIBUTING                                                 | The check fails on a planted forbidden path and passes on the real package                                     |
| 6   | **28b.** Automated audit over every screen and the exported file                                                                                                                     | general-purpose · Sonnet                                    | `tests/browser/a11y.spec.ts`, `package.json` (dev dependency)                                                                                                                                         | Every screen is audited; violations are fixed or listed with a test marker                                     |
| 7   | **28b.** Fixes and the keyboard-only walk                                                                                                                                            | general-purpose · Sonnet (Opus for canvas keyboard editing) | `ui/src/` as the findings say, `tests/browser/keyboard.spec.ts`                                                                                                                                       | The main tasks run with the keyboard; focus traps hold; what cannot be reached is listed                       |
| 8   | **28b.** The stable surface (items 8, 8a, 8b): decision entry, CONTRIBUTING, regenerated snapshot, dp-own-files fixture, README known limits, checklist lines, the real-diagram look | general-purpose · Opus (the decision entry); Haiku (docs)   | `docs/decisions.md`, `docs/CONTRIBUTING.md`, `tests/fixtures/surface.json`, `README.md`                                                                                                               | The owner reads the decision entry; the snapshot is the 1.0.0 baseline                                         |
| 9   | Tests by another agent for steps 3 and 5                                                                                                                                             | general-purpose · Sonnet                                    | `tests/unit/`                                                                                                                                                                                         | Each guard is shown to fail when it should (a planted route, a planted path, a changed byte in a fixture copy) |
| 10  | Review, per part                                                                                                                                                                     | main session                                                | —                                                                                                                                                                                                     | `/code-review` (high); `/security-review` for step 5 (what the package ships)                                  |

Only one agent builds the UI or runs `cd ui && npm run build` at a time. Step 7 is the only step that changes `ui/`.

## Required in this wave

- **Routes.** None. The snapshot lists the routes that exist; it adds none.
- **Hub and read-only mode.** Not affected (tests and scripts).
- **Model data.** None. The fixtures are read-only copies; the test never writes into `tests/fixtures/` (it copies to a temporary folder first).
- **Static export.** Not affected, except that 28b audits the exported page.
- **Security model.** Step 5 closes a gap: nothing outside the allowlist ships in the package.

## Tests

- **Fixtures.** Opens; `dp check` as recorded; no-op save is byte-identical; an unknown field survives an edit; self-diff is empty; the test works on a copy.
- **Surface.** The file matches on a clean tree; a planted route, a planted flag and a changed exit code each fail with the right message; `npm run surface:update` rewrites the file to the live state.
- **Scale.** The same arguments give the same model bytes; each operation is under its budget; the budgets are in the review file.
- **Package check.** Fails on a planted `local/` path and on a missing `static/index.html`; passes on the real package.
- **Audit and keyboard.** Every audited screen has no unlisted violation; each listed limit has its marker; each main task completes by keyboard; every dialog traps focus and closes with Escape.

## Docs

- **A decision entry** (STK topic) for the stable surface, written in step 8 (for the owner to confirm). The compatibility rule goes in CONTRIBUTING.
- **README:** known limits; **CONTRIBUTING:** the compatibility rule (what is promised from 0.6.0 and what from the release candidate), the snapshot, the fixture per release, the package check; **`tests/README.md`**; **`.claude/CLAUDE.md`:** the "update the surface snapshot" rule.
- **The 1.0.0 checklist:** add the lines in step 8b; tick only the boxes whose check ran, with the date and the result next to them; never on trust.
- **The review file** (not the CHANGELOG, which the release change writes): notes for the release entry, the measured times and budgets, and the audit's listed limits.
- **`docs/determinism.md`:** rows for this wave. **Manual test plan:** rows for U18 and U24 point at the new tests.

## Out of scope

- A narrow-screen layout (what Wave 32a leaves as a limit stays a limit).
- The second stage of line routing (decided in step 8a; a plan of its own if yes).
- A hosted pipeline run (the checklist's items for the owner: manual test plan U7, U16, U17).
- Real-world checks: a real provider run (Wave 1's gate), real repositories (checklist section 4).
- Fixing a slow algorithm found by a budget, beyond a few files (a plan of its own).
- A screen-reader walkthrough by a person (the audit finds what a tool can find; the README says so).

## Start prompt

```
Run part <28a | 28b> of Wave 28 of the designPerspectives plan (28a is the guard rails:
fixtures, the public surface snapshot, the large model, the package check; 28b is the
accessibility audit and the stable-surface decision). Read docs/waves/README.md, then
docs/waves/wave-28-quality-for-1-0.md, and follow them for that part only: branch from main
as the header says, run the steps with the agents and models in the table, brief each
subagent with files and line ranges and the words "never run git stash, never push", run
the checks, update the docs, and commit by path. Stop and ask me if a "Stop and ask if"
condition is met or an answer this wave needs is missing.
```
