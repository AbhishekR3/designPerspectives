# Tests

There are two kinds of tests. Both check the same product, but they run in different ways, so each has its own folder and runner.

| Folder | Runner | What it runs | Speed | Needs |
|---|---|---|---|---|
| `unit/` | Vitest (`npm test`) | The code in Node, with no browser: model rules, diagrams, drafts and merges, the HTTP API (called in-process with `createApp(...).request()`, no network), and the `dp` command line | About 15 seconds | Node; `git` for the tests that compare versions (they skip themselves without it) |
| `browser/` | Playwright (`npm run test:browser`) | The real app: each test starts a server on a free port, opens Chromium and clicks through the UI like a person would | Several minutes | The built UI in `static/` (`cd ui && npm run build`) and Chromium (`npx playwright install chromium`; `npx playwright install chromium webkit firefox` also runs the export spec in all three, CI sets `DP_E2E_ALL_BROWSERS=1`); the tests skip themselves without the built UI |

Shared helpers: `unit/helpers.ts` (a copy of the demo project, an API client), `unit/importFixture.ts` (a small codebase for the code import tests), and `browser/fixtures.ts` (the `server` and `page` fixtures, `openDiagram`, `waitUntil`).

## The list of every test: `TESTS.csv`

[`TESTS.csv`](TESTS.csv) has one row per test, and opens in Excel, Numbers or Google Sheets. Its columns:

- **File**, **Kind** (Unit, API, CLI or Browser), **Area** and **Group** (the `describe` block).
- **Test (what it checks)**: the test's title, written as a sentence.
- **Runs when**: `always`, or the condition (for example, only when git is installed), or the list a test repeats over. A test written once inside a loop runs once per item, so the runners count more tests than the sheet has rows.
- **File purpose**: the one-line comment at the top of the test file.
- **Source files covered**: the files under `src/` and `ui/src/` that the test file imports.
- **Needs** and **Run this test alone** (a command you can paste).

The sheet is generated from the test files, so do not edit it by hand. After you add, rename or remove a test, run `npm run test:list` and commit the result. CI fails when it is out of date. Every test file must start with a `/** ... */` comment that says what it covers.

## Running tests

```bash
npm test                                             # every unit, API and CLI test
npm test -- tests/unit/drafts.test.ts                # one file
npm test -- tests/unit/drafts.test.ts -t 'renames'   # tests whose title matches
npm run test:browser                                 # every browser test
npm run test:browser -- tests/browser/drafts.spec.ts -g 'apply'
```

The runners' settings are in `config/vitest.config.ts` and `config/playwright.config.ts`.

## Guard rails

Four kinds of check guard the work that later waves must not break. The unit checks run in `npm test`, the browser scale test in `npm run test:browser`, and `npm run ci` runs all of them. Each one says below what to do when it fails.

- **Compatibility fixtures: `fixtures/compat/<version>/<name>/`.** Project folders as an older dp version wrote them (`0.6.0/demo` and `0.6.0/small`). `unit/compat.test.ts` runs over every folder: the project opens (also through the API), `dp check` gives the result recorded with the fixture, saving with no edit writes the same bytes, unknown fields survive an edit, a diff of the folder with itself is empty, and the fixture is never written (the test works on a copy). The promise starts at 0.6.0 for `workspace.json` and `designperspectives.json`. To update: a new release adds `fixtures/compat/<version>/` (see [CONTRIBUTING](../docs/CONTRIBUTING.md#making-a-release)). Never edit a fixture to make a test pass: if a format change breaks one, make the change additive or add a tested migration.
- **The public surface snapshot: `fixtures/surface.json`.** The `dp` commands and flags, the `/api` routes with the permission each needs, the actions, the roles, the exit codes of the commands that have their own (`dp check`, `dp checklist` and more), the import schema version and the `dp.*` property keys, written by `scripts/surface.ts` and read by `unit/surface.test.ts`. `npm run surface:check` compares; `npm run surface:update` rewrites the file. When the test fails with "The public surface changed", run `npm run surface:update` and write the reason in the wave's review file (`docs/waves/wave-NN-review.md`); a reviewer reads the diff. Descriptions are not part of the snapshot.
- **The package check: `unit/check-package.test.ts`.** Runs `npm pack --dry-run --json` (through `scripts/check-package.ts`) and fails if the package holds a path outside its allowlist (`dist/`, `static/`, `demo/`, `package.json`, `README.md`, `LICENSE`), if it lacks `static/index.html`, `dist/cli.js` or a `demo/` file, or if it holds a forbidden file (`local/`, `.dp/`, test results, PDFs, credential and settings files, `.env` files). It is the "Package contents" step of `npm run ci` and of `.gitlab-ci.yml`.
- **The scale tests: `unit/scale.test.ts` and `browser/scale.spec.ts`.** They use `unit/largeModel.ts`, a generator with no random numbers (the same arguments give the same bytes), to build a model of 100 or more containers and a generated code folder. Each test has a time budget of three times a run measured on the reference machine, and the measured numbers are in the wave's review file. A test that exceeds its budget means a real slowdown or a slower machine: measure again before changing the budget, and write any new budget in the review file.
- **The small batch (Wave 27).** Unit tests: `unit/line-technology.test.ts`, `shown-owner.test.ts`, `tag-group-descriptions.test.ts`, `appears-in.test.ts` (with `fixtures/appears-in-edge.json`), `elements-csv.test.ts`, `export-csv-cli.test.ts`, `used-by.test.ts`, `request-log.test.ts`, `catalog-links.test.ts`, `sample-cap.test.ts`, `code-file-size.test.ts`, `whitespace-rewrites.test.ts`, `save-shortcut.test.ts`, `recent-versions.test.ts` and `sample-problem.test.ts`. Browser tests: `browser/line-technology.spec.ts`, `owner-and-tags.spec.ts`, `appears-in.spec.ts`, `elements-csv.spec.ts`, `used-by.spec.ts`, `save-shortcut.spec.ts`, `recent-versions.spec.ts`, `catalog-links.spec.ts` and `sample-cap.spec.ts`.
- **Notices and comment counts (Wave 34).** Unit tests: `unit/notices.test.ts` (who gets a comment notice, the kinds, the order and the cap), `unit/notices-api.test.ts` (`GET /api/notices` and `GET /api/home/notices`: the query rules, sign-in, access, a project that fails to load), `unit/draft-changes.test.ts` (the `changed` record in `draft.json`), `unit/notice-seen.test.ts` (what a browser has seen: the record in `ui/src/preferences.ts`) and `unit/cli-check-diff.test.ts` (extended: the comment counts of `dp check` and `dp diff`, `dp check --json`) and `unit/home-needs-a-look.test.ts` (extended: the notices' decisions give the same count as the badge and the home page). `unit/scale.test.ts` has a budget for the notices of a large model. Browser tests: `browser/notifications.spec.ts` (the bell's "Since you looked" section), `browser/hub.spec.ts` (extended: the "N new" pill) and `browser/export.spec.ts` (extended: the export's bell has no "Since you looked" section).

- **Findings and acknowledgements (Wave 6).** Unit tests: `unit/findings-core.test.ts`, `findings-checks.test.ts` (each warning of `dp check` as a finding, fixture `findingsFixture.ts`), `findings-units.test.ts`, `findings-api.test.ts`, `findings-more.test.ts` (renames, renumbered decisions, damaged `dp.acks`, no path of this computer, `dp check --hub`), `findings-demo.test.ts` and `findings-ui.test.ts`. `unit/scale.test.ts` has budgets for `GET /api/findings` on large projects. Browser tests: `browser/findings.spec.ts`.
- **Metrics (Wave 7).** Unit tests: `unit/metrics.test.ts` (the figures against what the diagrams draw), `metrics-api.test.ts`, `metrics-scan.test.ts` (the figures of the code scan), `metrics-ui.test.ts` (the page's pure rules), `metric-figures.test.ts` (the words of each figure) and `cli-metrics.test.ts`. `unit/scale.test.ts` has a budget for `GET /api/metrics` on a large model. Browser tests: `browser/metrics.spec.ts`.
- **Design reviews (Wave 31).** Unit tests: `unit/review-store.test.ts` (the rows as stored, verdicts, "Clear done", item files byte for byte, fields of a newer dp, the limits), `review-api.test.ts` (the routes and what they refuse), `review-comment.test.ts` (a comment made from a row), `review-dp.test.ts` (what dp says beside a row), `review-versions.test.ts` (main, drafts and git versions), `review-access.test.ts` (permissions, a read-only server, a hub), `review-evidence.test.ts` (nothing of a review is evidence for an import), `review-cli.test.ts` (`dp checklist`), `review-export.test.ts` (what an export leaves out) and `review-text.test.ts` (the page's pure rules), with `reviewFixture.ts`. Browser tests: `browser/review.spec.ts`.
- **Rules and presets (Wave 8).** Unit tests, in `unit/`:
  - what each rule finds: `rules-c4.test.ts` (the preset C4 basics: what each of its rules finds and leaves alone, and the one line in `dp check`), `rules-c4-edges.test.ts` (small models at random from a seed, against a second calculation of the five rules written in the test), `checklist-rules-baseline.test.ts` (the exact result of each of the 16 checklist rules, written down before their code was moved: a change here is a change of the checklist);
  - the detectors: `rules-structure.test.ts` (loops, also against a second calculation on 600 models at random from a seed; layers, limits, front end to database, names, decisions), `rules-data.test.ts`, `rules-runtime.test.ts` and `rules-security.test.ts`, with small models from `detectorFixture.ts`. Each rule has a model where it finds something, one where it must not, and one where it has to say what it could not check;
  - which rules run: `rules-run.test.ts` (off, a problem, a suggestion, a limit, the checklist's rules as findings, and one producer for every rule), `rules-lifecycle.test.ts` (over time: acknowledgements, drafts and main, undo to the byte, an older git version, a hub, an export);
  - the settings: `rules-settings.test.ts` (the reading, the one edit with its refusals, the block as written, the route), `rules-merge.test.ts` (each preset and rule merges on its own; the change list and `dp diff`), `rules-hostile.test.ts` (odd and hostile `rules` blocks);
  - the command line: `cli-rules.test.ts` (`dp check --preset` and `--fail-on` with their exit codes, and `dp checklist`);
  - the page's pure rules: `rules-text.test.ts`.

  `unit/scale.test.ts` has two budgets for the findings of a large model: with every description, technology and label empty, and with every preset on. Browser tests: `browser/rules.spec.ts`, `browser/findings.spec.ts` (extended: many findings of one rule) and `browser/reference.spec.ts` (extended: the address of each note).
- **The pattern reader (Wave 5b).** Unit tests: `unit/code-reader.test.ts`, `code-reader-packs.test.ts` (every pack passes `validatePack`), `code-reader-safety.test.ts`, `code-reader-resolve.test.ts`, `code-reader-class-languages.test.ts`, `code-reader-system-languages.test.ts`, `code-reader-baseline.test.ts` (against `fixtures/code-reader/`), `unclear-imports.test.ts`, `manifests.test.ts`, `evidence-v2.test.ts`, `dot-paths.test.ts`, `dot-paths-list.test.ts`, `git-safe.test.ts`, `changed-lines.test.ts`, `bmo-resolve-imports.test.ts` and `code-linked-files.test.ts`. Browser tests: `browser/code-highlights.spec.ts`, `code-linked-files.spec.ts`, `dot-paths.spec.ts` and `ambiguous-imports.spec.ts`.
- **The guided import and the start step (Wave 15a).** Unit tests, in `unit/`:
  - what the scan keeps for it: `interview-scan.test.ts`, `interview-scan-lines.test.ts`, `interview-scan-cards.test.ts`;
  - the questions: `interview-families.test.ts` (each kind of question and the tables behind them), `interview-plan.test.ts` (worked examples with their numbers), `interview-folders.test.ts`, `interview-names.test.ts`, `interview-options.test.ts`, `interview-typed.test.ts`, `interview-ways-in.test.ts`, `interview-project.test.ts`, `interview-words.test.ts` (what an answer is about, and what is left, in words);
  - the stored answers: `interview-state.test.ts` (cards made by hand), `interview-status.test.ts` (the disk work), `interview-note.test.ts`, `interview-dropped.test.ts` and `interview-dropped-walk.test.ts` (the answers whose question is gone; the second changes made-up repositories at random from a seed, with `interviewDroppedFixture.ts`);
  - the draft: `interview-draft.test.ts`, `interview-build-rules.test.ts`, `interview-rescan.test.ts` (over days, with edits on main between), `import-key-code.test.ts`;
  - what holds for every repository: `interview-rules.test.ts` and `interview-walk.test.ts` (answers at random from a seed; a failure names its seed, so it can be run again);
  - routes and security: `interview-api.test.ts`, `interview-attack.test.ts`, `interview-outside.test.ts`, `interview-hub.test.ts`, `hub-folders.test.ts`;
  - the page's pure rules: `interview-text.test.ts`, `interview-save.test.ts`, `import-route.test.ts`, `import-review-text.test.ts`, `draft-diagram.test.ts`, `start-choice.test.ts`.

  Fixtures: `interviewPlanFixture.ts` (evidence and models by hand), `interviewDraftFixture.ts` (plans by hand, for the build) and `interviewWalkFixture.ts` (a project on disk, interviewed as a person does it). `unit/scale.test.ts` has a budget for the plan of a large repository. Browser tests: `browser/interview.spec.ts`, `interview-saves.spec.ts` (both use `interviewHelpers.ts`) and `start-step.spec.ts`.
- **BMO in the guided import (Wave 15b).** Unit tests, in `unit/`:
  - where each part of an answer stands: `interview-suggest.test.ts`, `interview-bmo-extras.test.ts` (what only BMO found), `interview-bmo-questions.test.ts` (its questions, answered on the checklist), `interview-bmo-ids.test.ts`, `interview-bmo-taken.test.ts` (whose text it is after a person took it), `interview-bmo-throws.test.ts` (an answer dp cannot show: dp's own questions go on);
  - what happens later: `interview-review-closed.test.ts` (files closed after BMO answered), `interview-review-questions.test.ts` (BMO's questions that name closed files), `interview-review-renamed.test.ts` (a part on main under another name), `interview-review-typed-name.test.ts` (a part approved under a typed name), `interview-review-remembered.test.ts` (a line to a package that became a known system), `interview-review-rejection.test.ts` (an item rejected in the review and accepted after all);
  - what is kept and who may: `interview-bmo-file.test.ts` (the sealed file), `bmo-import-file-hook.test.ts`, `interview-bmo-api.test.ts` (all ways to the questions, `into: "cards"`), `interview-bmo-export.test.ts`, `import-links.test.ts` (links in `architecture/import/`);
  - what holds for every repository: `interview-bmo-absent.test.ts` (without BMO nothing changes, byte for byte), `interview-bmo-random.test.ts` and `interview-bmo-walk.test.ts` (answers at random from a seed);
  - what of the guided import reaches a prompt: `interview-prompt.test.ts` and `person-context.test.ts`;
  - the page's pure rules: `interview-bmo-ui.test.ts`.

  Fixture: `interviewBmoFixture.ts`. `unit/scale.test.ts` has a budget for a large repository with an answer of BMO for every section. Browser tests: `browser/interview-bmo.spec.ts`, and one case in `import-parts.spec.ts` (the parts added to the questions). BMO's answers in them are written by hand: no test calls a model.

Fixtures are excluded from Prettier (`config/prettierignore`) and from line-ending conversion (`.gitattributes`), so their bytes stay as written.
