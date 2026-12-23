# Wave 4 review: Data access and variants

|                   |                                                                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave**          | 4, Data access and variants (C/R/U/D letters on data access, the model's people as roles and the Data access page, conditions on lines, variant flows; MOD-17 new, HUB-06 edited) |
| **Release**       | 0.9.0 (with Waves 3, 16, 27, 32a, 34)                                                                                                                                        |
| **Branch**        | `feat/w04-roles-data-variants`, run in its own worktree because the main checkout held another session's uncommitted change to `docs/planned_features.md`                    |
| **Merge**         | PR #43, merge commit `2684469`, December 20, 2026 (commits `6eed833`, `a899e15`, `354f06e`, `80b18cc`, `c4a697e`, `a633beb`, `0a585fc`, `3f9e79b`, `5597234`, `758dadb`, `88109eb`, `f7a1342`, `8e9e528`, `5daf83b`, `ccb9b23`, `de6f5be`, `aa8cb4f`, `38d3027`, `8cfb148`, `5fd5723`, `49b3cb0`, `be840e3`, `3914815`, `a62a0c9`, `c6b4071`, `1f3a30d`, `bcc161c`, `0012939`, `1b54cec`) |
| **Size**          | planned M; built L (the Data access page's keyboard grid, the variant tabs and comparison, and the edit rule that keeps old rows byte for byte)                              |
| **Real runs**     | Two BMO smoke runs on scratch demo copies: a handoff answered blind by a fresh agent, and the local `gemma3:1b` through Ollama (below)                                                                                                                                                             |

## What was built

### Letters on data access (MOD-17, HUB-06)

- An entry of `dp.data.access` carries `ops`, the letters C, R, U and D in that order, stored as `{"asset", "mode", "ops"}` in that key order. `mode` is derived: `write` if any of C, U or D is there, else `read`, so an older dp keeps the meaning. One read function, `accessOf` (`src/core/modelEdits.ts`), serves the relationship summary, the catalog and BMO.
- An entry without `ops` is an old entry and stays as it is. An old `write` reads as C, U and D with the marker "legacy write, not yet narrowed"; an old `read` reads as R.
- An edit (`cleanAccess(items, stored)`) keeps every row whose meaning did not change as its stored object, byte for byte, in its place, and keeps a row the view cannot read. When nothing changed, the property is not written.
- `validate.ts` errors, so `dp check` exits 1: a letter outside C, R, U and D; letters and a mode that disagree; a row with no asset or another mode. Other edits stay possible, because `Project.edit` refuses only new errors.
- The relationship panel's Data section has a checkbox per letter, the old-write marker, and **Keep C, U and D** to confirm an old write (`ui/src/panels/DataSections.tsx`). A change saves at once and the row keeps its place. The Data page (`#/catalog`) shows the letters next to each reader and writer, and a flow step's details carry them.
- The hub: `sharedUsage` (`src/core/catalog.ts`) reads through `accessOf`, so an old write counts as writing. The home page's item for data that several projects change names each project's letters, for example `Table "audit_log" in Ledger is changed by 2 projects: alpha (D), beta (an old write)` (`src/server/routes/hub.ts`, pinned in `tests/unit/data-access-hub.test.ts`).

### The Data access page (`p=access`)

- `ui/src/pages/AccessPage.tsx`. It has People and Containers tabs and a column per data item, grouped by holder, with sensitive data marked.
  - Cells: a cell shows its own letters as normal text and the letters it "can reach" greyed, and an old write is marked.
  - Cell detail: lists the line or path behind each letter, with **Show on diagram**.
  - Filters and export: **Sensitive data only** and **Held by** filters, and a **CSV** button that downloads through a Blob URL.
  - Legend: says these are the model's people, not dp's sign-in roles, and states the reach limits. Its links to People and permissions and to the Data page are not shown in an export.
  - Keyboard: an ARIA grid with a roving tabindex (arrows, Home, End, Enter, Escape).
- A top-bar button, an entry in the search's pages, and a help card hint with a link to People and permissions (`HelpHint.link` in `src/shared/helpHints.ts`; no link in an export).
- `src/shared/dataAccess.ts` is pure and used by the page and by `dp check`:
  - **The matrix and the acting-end rule.** An access entry belongs to the end of its line that does not hold the data.
  - **"Can reach".** A breadth-first walk over stored lines from the person, or from the container and its components:
    - a path is at most 6 lines long, counting the line with the letters;
    - entering a container or a component includes what is inside it;
    - entering a software system follows only the system's own lines;
    - a path never passes through a person.
  - **Shared helpers.** `assetsOf` (moved from DataSections.tsx), the words (`accessWords`, `accessLetters`, `accessListText`), and the long-form CSV rows.

### The CSV writer

- `src/shared/csv.ts`: `toCsv` and `csvCell`.
  - RFC 4180 quoting and CRLF line ends.
  - A byte order mark only when asked; the page asks.
  - A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe. Numbers are written as they are.
- Waves 7 and 27, not built yet, are to use the same writer. Their wave files and the waves README now name `src/shared/csv.ts`, because the UI and the export can import only from `src/shared/`.

### `dp check`

Three warnings for the main model (`dataAccessWarnings`, `src/core/cliReports.ts`):

- **Sensitive data a person can delete:** one warning per data item, naming each person and the path.
- **Data nobody creates:** not raised for a legacy write, an external holder or a linked catalog copy.
- **A line that names data neither end lists:** not raised for a linked catalog copy. This one is new in `dp check`; before, it was only a panel warning and a hub home item.

### Conditions on lines (`dp.condition`)

- **The value.** `{flag, value, text}`, at most 60, 60 and 200 characters, one line each, and a value needs a flag (`cleanCondition`, `conditionOf`, `conditionProblems` in modelEdits.ts; `src/shared/conditions.ts`).
- **On every diagram edge.** Each edge carries `conditions {chips, flags, plain}`, derived lines included (`diagrams.ts`, `flows.ts`, `connectors.ts`, `codeMap.ts`).
- **In the panel.** The relationship panel's **Condition** section.
- **The chip.** It sits in its own row of the line label, cut to 28 characters, or "N conditions" for several, with the full text in its title (`chip` in `labelSize.ts`). `Canvas.tsx` now sizes the testing badges first, as they are drawn.
- **The filter.** **Show lines** in the diagram panel: All lines, Lines without a condition, Lines with a condition, and Only flag "<flag>".
  - It is not saved (`useLensState`, `lineFilterKeeps` in conditions.ts).
  - While it hides lines, the canvas says "N lines hidden by the line filter" with **Show all**.
- **In words, not JSON.** The change list and `dp diff` print a condition and data access in words.

### Variant flows (`dp.variant`, `dp.variantOf`)

- **The values.** A label (at most 40 characters) and a group name (at most 80), set together. A label is used once in a group, case ignored (`updateFlow`, `variantProblems`, `makeVariant` in `src/core/flows.ts`).
- **Making a variant.** `makeVariant` copies the steps, the step data, the description, the positions and the layout entry, in one edit (one undo step). It does not copy sticky notes, attachments, notes or comments. The route is `POST /api/flows/:key/variants` (`edit`, and `draft.edit` in a draft).
- **The flows menu** groups variants under their group's name.
- **The flow player** has a tab per label. Switching keeps the step number, clamped to the other flow's length.
- **Compare with** marks the steps only in this variant, in the player and on their lines, and says how many steps the other variant has that this one does not. The grouping and the LCS step comparison are in `src/shared/variants.ts`.
- **The flow panel** has a **Variant** section and the **Make a variant** dialog.

### BMO and `dp diff`

- **Relationship and model text.** `relationshipText` (`src/assistant/runTask.ts`) and the model text (`src/assistant/modelText.ts`):
  - put data access in words, for example `creates, reads and updates "users"`, and an old write as `writes "access_log" (letters not chosen)`;
  - add the condition;
  - give a variant flow the line `Variant "B" of the group "Make a payment"`.
- **Pack fields and `dp diff`.** `PACK_FIELDS` has the three new keys, and `fieldValue` (`src/core/cliReports.ts`) prints the same words in `dp diff`.
- **Eval cases.** Two new explain cases, `relationship-database-access` and `relationship-fraud-condition`.
- **No prompt change.** There is no template or `PROMPT_VERSION` change: only data text changed (the rule in `prompts.ts`).

### Demo

- **The Database.** It lists users and logins (both sensitive) and access_log. Security Component → Database has users CRU, logins CRU, and access_log as an old write.
- **Payment Events.** It lists `payment.outcomes`, with C on Event Publisher's line and R on Event Listener's.
- **The condition.** Payment Orchestrator → Fraud Check Client has `instant-low-value = off`, "always on for payments of £30 or more".
- **The variants.** "Make a payment" has variants A and B; B leaves out A's three fraud-check steps.
- **The demo hub** uses letters.
- **Checks and tour.** `dp check` on the demo has no warnings, and the tour has a chapter 23.

### Docs

- `docs/decisions.md`: MOD-17 is new and HUB-06 is edited, with their rows in `docs/decisions-history.md`.
- `README.md`:
  - the Data access page and the letters under "Model and diagrams";
  - conditions and variants under "Connectors, sample data and flows";
  - a new "Modelling A/B tests and feature flags";
  - readers and writers by letters under "Home page, hub and shared catalog".
- `.claude/CLAUDE.md`: the code map.
- `docs/determinism.md`: four computed rows.
- `docs/manual-test-plan.md`: MT-DRAFT-385 to MT-DRAFT-394.
- `docs/planned_features.md`: A38 (policy letters), A39 (canary and blue/green on deployment diagrams) and A40 (the observed A/B split from telemetry).
- `docs/CONTRIBUTING.md`: the CSV rule in the security model.
- `docs/product-vision.md`: feature A and the data catalog row.
- `docs/open_questions.md`: a row in "Checks that wait" for the export spec in Firefox.

### Public surface

`tests/fixtures/surface.json` gains the route `POST /api/flows/:key/variants` (permission `edit`) and the keys `dp.condition`, `dp.variant` and `dp.variantOf`.

- **The route:** making a variant also labels both flows and sets their group, which is more than a create (planning choice 7).
- **The keys:** they are the new model data.
- **The letters:** they are a field inside the existing `dp.data.access`, not a key.

## How it was checked

- **CI.** `npm run ci` passed three times:
  - before the review fixes, in 240 s: 2,625 unit, API and CLI tests in 148 files, and 457 browser tests passed with 1 skipped;
  - after the `/code-review` fixes, in 245 s: 2,634 tests, and 461 browser tests passed with 1 skipped;
  - on the final tree, after the security fixes, in 242 s: 2,674 tests in 152 files, and 461 browser tests passed with 1 skipped. The UI build and the demo changed nothing, and the package check passed.

  The skipped test is the home-line test in `tests/browser/bmo-connect.spec.ts` (Wave 25a). It skips itself when the line is not shown at the moment it looks, as in Wave 16's runs.
- **Canned eval.** `npm run dp -- bmo eval --canned`: every canned answer scored as its kind says (128 answers, 23 cases, the two new explain cases included).
- **`dp check` on fresh demo copies.** No warnings; the one info line is decision 0006's local link, as before. With D ticked on `logins`, it warns "Sensitive data "logins" in Database can be deleted by 1 person: Personal Banking Customer (can reach, through Mobile App → Reset Password Controller → Security Component)", as the tour's chapter 23 says.
- **New test files.**
  - Unit: `accessFixture.ts` (the fixture), `data-access-letters`, `data-access-hub`, `data-access-reach`, `data-access-checks`, `csv`, `conditions`, `flow-variants`, `export-access-variants`, `bmo-access-words`, `diff-words`, `variants`, `line-filter`, `long-whitespace`, `bmo-heading-title`, `bmo-note-whitespace`, `linear-text-cleaning`.
  - Browser: `tests/browser/data-access.spec.ts` and `tests/browser/conditions-variants.spec.ts`.
  - Changed: additions to `export.spec.ts` and `scale.test.ts`; `hub.spec.ts` moved to the letter checkboxes; `hub.test.ts`, `flow-step-info.test.ts` and `cli-bmo.test.ts` follow the new values.
  - `tests/TESTS.csv` went from 2,409 rows on main to 2,625.
- **Found while building.** The demo's new Payments Service → Database line made the corridor test of `tests/browser/routing.spec.ts` fail (6 shared pieces, 2 allowed). The same test passed with the demo from before that line, so the letters were moved to the Payment Events topic lines (`5597234`). The tour and the manual test rows were checked against the demo and corrected (the Containers tab's rows, the variant comparison, the customer's paths).
- **`/code-review` (high): 8 findings, all fixed.**
  - Important:
    - An asset stored in two rows (an old write and a letters row for the same asset) lost its R when another asset's letters changed. `accessOf` and `cleanAccess` now share one join, and an asset that still means the same keeps all its stored rows byte for byte (`38d3027`, 7 tests).
    - A half-typed variant label followed the panel to another flow. The Variant section is keyed by the flow (`aa8cb4f`, a browser test).
    - Quick edits of the condition fields sent stale parts, so a value was refused or a flag wiped. The fields keep drafts, and a value waits for its flag (`aa8cb4f`, 2 browser tests).
  - Nits:
    - The compared variant carried over to another group; it now stays with its group.
    - A refused tab switch left a kept step behind; it is cleared.
    - The line filter notice counted lines to hidden boxes; it counts the drawn set.
    - Escape in the cell detail closed the page. It now closes the detail first. The page's listener runs in the capture phase, because the diagram's own Escape took the key first and the page did not close at all from a button in the detail (`aa8cb4f`, a browser test).
    - BMO wrote a line's condition unquoted and unbounded. It is now quoted and cut to the limits of an edit (`8cfb148`, 2 tests).
- **`/security-review`** (an Opus agent over the branch diff, read-only, with probes): one Medium and two Low findings.
  - **Medium.** A whitespace regex in the variant and condition reads took quadratic time, so a model file or an old commit read through `ref:` could block the server. Fixed in `be840e3`. Conditions and variant labels have one linear reading (`lineBreaksAsSpaces` in `src/core/util.ts`), and `makeVariant` checks lengths before it cleans. The tests are in `long-whitespace.test.ts` (9). Probes: `GET /api/state` with the condition went from 42.4 s to 13 ms, with the variant from 11.1 s to 18 ms, and at an old commit from 3.4 s to 57 ms.
  - **Low.** A formula after a `;` or a tab inside a cell got past the CSV rule, in a spreadsheet that splits on semicolons. Fixed in `3914815`. Inside a text cell, an apostrophe also goes before `=`, `+`, `-` or `@` after a `;`, a tab, a CR or an LF and any spaces, and after leading spaces. LibreOffice, run headless, found formulas in 5 of 6 readings before and in none after. `docs/CONTRIBUTING.md` and MOD-17 state the rule.
  - **Low.** The data access checks built the whole matrix on the server and named every person, so a very large model could run out of memory; access entries had no cap. Fixed in `a62a0c9`. `accessCheck` walks only from people and reads only the entries that delete sensitive data, within a budget of 10,000,000 steps; past it, `dp check` says so in one warning (an info line at first: the re-check below). A warning names five people, then "and N more". A line holds at most 200 entries and a data name at most 200 characters; an edit refuses only what it adds. `edgeConditions` uses Sets. `dp check` on 2,000 people over 2,000 services went from 6.0 s and 4.4 GB to 0.13 s and 76 MB.
  - **Older, found by the reviewer's scan.** The Markdown heading pattern of BMO's docs block (Wave 1) took cubic time: one heading line with 5,000 spaces held the server for 15.8 s. Fixed in `c6b4071` (`headingTitle`, linear). `bmo-heading-title.test.ts` checks it against the old pattern on every line of up to 7 characters over a small alphabet, and on 20,000 random longer lines.
  - **Re-check by the reviewer.** The three findings and the heading fix hold, confirmed with the first probes. `lineBreaksAsSpaces` was also checked against the old pattern on 500,000 random strings and `headingTitle` on 600,000 random lines, with no differences, and `accessCheck` against the full matrix on 4,000 random models, with no mismatches. The re-check found three more problems, all fixed:
    - **Low, new.** A NUL (U+0000) in front of a formula character got past the CSV rule (`\u0000=1+1`): LibreOffice drops the NUL on import, so with "Evaluate formulas" on (off by default) the formula runs. The reviewer also tried the other control characters, DEL, the invisible marks and the Unicode spaces, and none of them got through. `csvCell` now removes every control character other than tab, LF and CR (U+0000 to U+001F, and DEL) before the formula rules run (`1f3a30d`).
    - **Low, new.** Past its budget, the sensitive-data check was skipped with only an info line. The home page shows no info lines and `dp check --strict` passed. The skip is now a warning, so the home page counts it and `--strict` fails: the main session chose to fail closed (`1f3a30d`).
    - **Medium, older (Wave 2b).** `/\s+$/` in BMO's note text (`packNotes.ts`, for notes and sticky notes) took quadratic time on a long run of spaces inside a note, and object notes have no length cap: a note with 200,000 spaces held an explain preview for 12.6 s. The same pattern in `packComments.ts` was harmless, because comments are cut to 6,000 characters. Both now use `trimEnd()`, which removes the same characters in linear time (`1f3a30d`; `bmo-note-whitespace.test.ts` in `bcc161c`).
  - **Older, found by the main session after the re-check.** The first scan also listed seven more whitespace patterns, besides the two in BMO's note and comment text above, at about 130 to 160 ms on 20,000-character values. They run before their length checks, though, and a request body may be up to 5 MB. Measured: 0.8 s at 50,000 spaces and 3.2 s at 100,000, four times as long for twice the length. At that rate a 5 MB value takes hours, so one edit request could hold the server (in a hub, every project). Each of the seven now runs in linear time with the same results (`0012939`, `linear-text-cleaning.test.ts`, 7 tests):
    - `joinLines` (`src/core/util.ts`) replaces `/\s*\n\s*/g` in `decisions.ts`, `tasks.ts` and `cli.ts`;
    - `trimEnd()` replaces `/\s+$/` in `reference.ts`;
    - `cleanExample` in `modelEdits.ts` is linear.
  - Notes, not findings:
    - a condition flag named like a secret field is masked (added to OQ-COD-2);
    - "Compare with" on two very long flows uses memory in the browser (a limit below);
    - Make a variant copies a whole flow per request, which needs `edit`.
- **BMO smoke runs on scratch demo copies.**
  1. **Handoff** through `scripts/bmo-handoff-gate.ts`, for explain on Security Component → Database. A fresh agent that read only `prompt.md` answered it. The check on the real path gave 10 of 10 statements cited, 0 held back, and the letters in words cited.
  2. **Local model.** `dp bmo set --backend direct --provider ollama --model gemma3:1b`, then `dp bmo run explain --relationship payment-orchestrator--fraud-check-client --yes-send`. It was sent and parsed (2849 input and 390 output tokens): 3 of 8 statements cited, and 5 held back as bad cites. This checks the path, not the answer quality; it is a 1B model. `dp context` on that line shows the condition quoted.
- **By hand.** The main session did not use the app in a browser. The building agents checked the UI by keyboard with throwaway Playwright scripts, and the browser tests drive it.

## Differences from the wave file

- **The CSV writer** is `src/shared/csv.ts`, not `src/core/csv.ts`: the UI and the static export import only from `src/shared/`. Waves 7 and 27 and the waves README were changed to match.
- **The `dp check` warning for data neither end lists is new.** The wave file called it "the existing check", but it existed only as a panel warning and a hub home item.
- **"Human" is not a determinism class.** Letters and conditions a person types are model data, so they get no row in `docs/determinism.md`.
- **"Can reach" stops at a software system** (planning choice 10). A line to a whole system follows only the system's own lines. Expanding it would give every person who has a system-level line every letter inside that system.
- **The API view keeps `mode`** next to `ops`, derived from the letters, so readers of `/api/state` keep working.
- **The condition chip has its own row** in the line label (2 + 15 px) rather than joining the badges, so its size does not depend on the badge order.
- **"Make a variant" is a new route**, not a `copyOf` field on `POST /api/flows`.
- **The shared key of Q4.4 is a group name** (`dp.variantOf`), not a flow's key, so the group outlives the flow it started from (planning choice 6).
- **The matrix CSV is in long form**, one row per row and data item, with ID columns, rather than a copy of the grid.
- **"Data nobody creates" also skips** external holders and linked catalog copies, and "neither end lists" skips catalog copies, since `dp check` cannot see the hub's catalog.
- **Demo: the payments letters moved.** They sit on the Payment Events topic lines, not on a new Payments Service → Database line. That line made six pairs of automatic lines lie on each other in the container diagram (the corridor test of `tests/browser/routing.spec.ts`: 6 found, 2 allowed). With the demo from before the line, the test passed.
- **Demo: the sensitive table is named `logins`, not `credentials`.** The export's secret check refuses a model with a data item named `credentials` (below).
- **`/security-review` ran**, although the wave file does not ask for it: the CSV formula rule is a security control, and the wave adds a route.
- **No "Stop and ask" condition fired.**

## Limits and not verified

- **An older dp reads only `mode`.** When it edits a line's data access it writes `{asset, mode}` and drops the letters (release note).
- **Bad stored rows.**
  - **An end cannot be renamed while a bad row is stored.** A line with a bad data access row or a bad condition in its file cannot have an end renamed until the row is fixed. The error names the line by its ends, and an edit refuses errors whose words are new. Attachments already work this way.
  - **The UI cannot remove a row it cannot read.** Every edit keeps such a row; `dp check` names each one and says how to fix it in the file.
- **"Can reach" limits.**
  - **It says what a path allows,** not what a role may do.
  - **A model with only person → system lines** shows no reach for those people; the legend says so.
  - **A holder can reach its readers' letters on its own data,** for example a topic that pushes to its consumer (`src/shared/dataAccess.ts` header).
- **An export has no catalog.** A linked copy's shared data shows under "Shared data, not in this view".
- **Where Show lines is.** The filter is in the panel of context, container and component diagrams. Code, connector and flow diagrams have none.
- **Hiding lines re-plans the remaining lines' routes,** and the notice says the filter is on.
- **Secret rules and data names (found in this wave, pre-existing).** The secret rules of COD-03 (`secretIn` and `redactText` in `src/assistant/redact.ts`) take a data item named like a secret field for a secret:
  - `dp export html` refuses a model with a table named `credentials`;
  - the masking turns `[{"name": "credentials", "kind": "table"}]` into `[{"name": "credentials", "•••": "table"}]`.

  Wave 4 does not change these rules (question below).
- **Firefox did not run the export spec here.** Playwright's Firefox does not start on this Mac; the export spec ran in Chromium and WebKit. A row in "Checks that wait".
- **The CSV formula rule was tried in LibreOffice only,** run headless by the security reviewer. There is no Excel on this Mac, so Excel and other spreadsheet apps were not tried.
- **Timing tests under load.** The scale and routing timing tests failed once while several agents ran tests at the same time; each passed alone, and in the full `npm run ci`.
- **The sensitive-data check has a budget.** Past 10,000,000 walk steps (about 1,400 people over 1,400 services in a gateway model), `dp check` skips the reach part and says so in one warning, so the home page counts it and `dp check --strict` fails; the Data access page still shows every letter. A model that large always carries that warning, until the check gets a cheaper walk. A stored value over the caps (200 entries on a line, a 200-character data name) is reported and still read, and an edit cannot add past them. A variant label is measured before it is trimmed.
- **The Data access page builds the whole matrix in the browser.** The walk budget above applies only to the sensitive-data check, which `dp check` and the home page run. At 2,000 people over 2,000 services, `accessMatrix` took 3.7 s and 2.96 GB of heap in Node (the re-check); the server is not involved.
- **"Compare with" in the browser.** It uses memory proportional to the steps of one flow times the steps of the other. It runs only when a person chooses it, and a reload clears it.
- **Older text patterns left as they were.** At the merge, these were still quadratic on a long run of line feeds, spaces, commas or slashes: 0.12 to 0.17 s at 20,000 characters and 0.5 to 0.7 s at 40,000, four times as long for twice the length (each pattern copied from the code at `2684469` and timed on its own):
  - the notes of an element or a relationship, cleaned on save (`/^\n+|\n+$/g`, `modelEdits.ts`). The re-check listed it beside `cleanExample` and the reference-note pattern, at 0.5 s on 40,000 line feeds, and it was not changed when they were. A flow step's sample is cleaned with the same pattern (`flows.ts`);
  - BMO's trailing line feeds (`/\n+$/`, `commands.ts` and `prompts.ts`) and its cite parser (the line range and the trailing commas, `citations.ts`);
  - the Markdown heading rule shared by the server and the page (`src/shared/markdown.ts`);
  - the code level's function finder, its Python import reader and the slash trim of a code path (`src/core/codeMap.ts`).

  The heading pattern of `src/assistant/help.ts` grows faster still (1.3 s on a heading line with 2,000 spaces), but it reads only dp's own shipped docs, never a model or a request.
- **Manual test rows** MT-DRAFT-385 to MT-DRAFT-394 are in `docs/manual-test-plan.md`.

## Notes for the release entry

Added:

- C, R, U and D letters on data access. An old write reads as C, U and D until its letters are chosen.
- The Data access page: people and containers by data, with their own letters and the letters they can reach, filters, the path behind each letter, and a CSV download.
- `dp check` warnings for sensitive data a person can delete, data nobody creates, and data neither end of a line lists.
- Conditions on lines: a flag, a value and a text, shown as a chip, with a Show lines filter.
- Variant flows: grouped in the flows menu, tabs in the flow player that keep the step, Compare with, and Make a variant.
- BMO and `dp diff` describe data access letters and conditions in words.

Fixed:

- BMO's reading of notes, sticky notes, comment threads and the Markdown headings of its docs block, and the cleaning of a sample payload on a relationship or a stage, a reference note and a decision field, now take linear time. Before, one such value with a long run of white space could hold the server for seconds to hours.

Changed:

- The hub's Data page and home page show readers and writers by their letters. "Written by several" on the home page and "Several writers" on the Data page count C, U and D, old writes included.

For the release change: an older dp sees only read or write, and drops the letters when it edits that line's data access. The 0.9.0 compat fixtures (`tests/fixtures/compat/0.9.0/`) should hold letters, an old write, a condition and a variant pair.

For Wave 27's re-anchor: the line label gained an optional `chip` row (`LabelContent.chip` in `ui/src/canvas/labelSize.ts`, 2 + 15 px), and `labelSizeOf` (`ui/src/canvas/Canvas.tsx`) lists the testing badges first, as they are drawn. The CSV writer is `src/shared/csv.ts`.

## Questions

- OQ-COD-2: should the secret rules leave data names alone? Found in this wave and older than it; nothing in Wave 4 waits for the answer. Answered by the owner after the merge (2026-12-22): yes, in a text that is JSON as a whole; the same name in words (`credentials: CU`) and a flag with its value stay masked. Recorded in COD-03 (PR #63).

## Feedback

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

### 0.1 How do A/B tests, feature flags and other conditional services fit C4?

**Short answer.** C4 diagrams show structure: what exists and what talks to what. Which path a request takes at run time is not structure: variant A or B, a flag on or off, the canary or the stable version. So C4 shows conditional behaviour in four places, each at its own level.

1. **The flag or experiment service is a box.** If a third party runs it, it is an external software system; if you run it, it is a container. Everything that reads flags has a line to it ("reads flag rules from").
2. **Variants are boxes only when they are deployed separately.** Checkout v1 and Checkout v2 as two services are two containers, and the line from the router to each carries the condition ("10% of users, experiment checkout-v2"). When the variant is an `if` inside one component, which is the usual case, no box changes. That detail is below C4's level on purpose; show it in a flow or a note.
3. **Dynamic diagrams show one path at a time.** dp's flows are Structurizr dynamic views: an ordered list of steps with no "else" branch. So each variant is its own flow, for example "Checkout, variant A" and "Checkout, variant B".
4. **Canary and blue/green releases are a deployment matter.** The same container runs twice in one environment, with traffic split between them. They belong on deployment diagrams (the C4 book, chapter 8; notes `c4-model-brown.md:123-132`).

Measuring the experiment means sending exposure and conversion events to an analytics store. That is an ordinary data flow with its own lines.

**What dp has today** [Fact]

- There is no condition, weight, variant or flag anywhere in `src/` or `ui/src/`.
- A flow step is `{id, description, order, response}` (`src/shared/types.ts:363-370`), and dp renumbers its own flows "1" to "n" on every save (`src/core/flows.ts:171-205`). Any branch notation would be flattened.
- The only conditions are:
  - System Testing breakpoints, which pause a call (`src/core/testing.ts:319-362`);
  - the "conditional" kind of decision (`src/shared/types.ts:547-569`).
- Deployment diagrams come after 1.0.0.

**Telemetry** [Fact]

- OpenTelemetry's feature-flag conventions (status: Release Candidate) record each flag evaluation as a `feature_flag.evaluation` event through the logs API.
- The event carries `feature_flag.key` and `feature_flag.result.variant` (opentelemetry.io, semantic conventions for feature flags).
- dp reads trace files only (`src/core/traces.ts`). It sees a variant only when an app also puts these attributes on its spans.

**Proposed**

- Wave 4: an optional condition on lines, and A/B variants as grouped flows, with a short guide.
- Later: the observed split from telemetry, when the telemetry carries it.
- Canary and blue/green wait for deployment diagrams.

See Q4.4 to Q4.6 and Q12.3.

### ★Q4.1 CRUD letters on data access

**Analysis** [Fact]

- Data access on a line is "read" or "write" today (`src/shared/types.ts:259-262`; `cleanAccess`, `src/core/modelEdits.ts:1320-1330`).
- A hub flags data that several projects write (`src/core/catalog.ts:139-144`).

**Proposed**

- Access becomes letters: C, R, U and D.
- Old files stay valid:
  - read becomes R;
  - write becomes W, meaning "changes it; the letters aren't chosen yet". W counts as a writer until someone picks C, U or D.
- dp writes both the letters and the old read/write value, so an older dp still reads the file correctly.
- "Several writers" counts C, U, D and W.

**Recommended.** Yes.

**Owner's thinking:** W should change to C U D right now. CRUD choosing works.

**Applied.** No `W`. An old `write` is read as C, U and D from the start, and the person narrows it by choosing letters; an old `read` is R. An untouched file is not rewritten (it stays byte-identical); once an entry is saved, dp writes the letters and the old read/write value so an older dp still reads it. **Trade-off:** until someone narrows it, an old write shows all three letters, so the matrix over-reports deletes and the check 'data nobody creates' cannot fire for that data. The matrix marks such cells 'legacy write, not yet narrowed'.

### ★Q4.2 People as roles, and "can reach"

**Analysis** [Fact]

- A C4 person is a plain element with no role field (`src/core/workspace.ts:15`).
- The Data section is hidden for people (`ui/src/panels/ElementPanel.tsx:106`).
- Access is recorded per line.

**Proposed**

- **A role is a C4 person.**
- **A matrix page:**
  - rows are people; a second tab shows containers;
  - columns are data, grouped by the element that holds it.
- **Each cell shows two things:**
  - the letters set explicitly on the person's own line;
  - greyed out, the letters the person **can reach** through the containers they use. For person → web app → database, these are the web app's letters. They are computed, and they say what the path allows, not what the role is allowed to do.
- **Checks:**
  - sensitive data a person can delete;
  - data nobody creates;
  - access to data neither end holds (this exists today).

**Open:** do you also want "allowed" (a policy you set) beside "does" (what the path allows)? That would be a second set of letters per person.

**Recommended.** Yes to the proposal; no policy letters for now.

**Owner's thinking:** Go with your best thinking.

**Applied.** As proposed: a role is a C4 person; a matrix page with the letters set on the person's own lines and, greyed, the letters they can reach through the containers they use; the three checks as `dp check` warnings. No policy letters ('allowed'): a second set of letters per person would be a second thing to keep true, and the model can say what a path permits, not what a role may do.

### Q4.3 dp's own roles

**Recommended.** A table in the help card showing what each role can see and do. Nothing more.

**Owner's thinking:** Yes.

**Applied.** Moved. Roles are defined per project, so the table of what each role can do is shown on the People and permissions page ([Wave 26](wave-26-review.md)); the help card links to it.

### ★Q4.4 A/B variants as separate flows?

**Analysis** [Fact]

- Flows are linear, and dp renumbers them on every save (`flows.ts:171-205`).
- Structurizr's dynamic views have no branch.

**Options**

1. **Each variant is its own flow.** Variant flows are grouped by a shared key and labelled "A", "B" or "control". The flow player shows them as tabs and marks the steps that differ.
2. **Branches inside one flow.** This needs a new step format, which Structurizr's own tools would show as a flat list. It also needs protecting from renumbering.

**Recommended.** Option 1.

**Owner's thinking:** Option 1.

**Applied.** Each variant is its own flow. Variants share a key, are labelled A, B or control, and show as tabs in the flow player with the differing steps marked.

### Q4.5 Conditions on lines

**Proposed.** An optional condition on a line: a flag and a value, or free text ("checkout-v2 = on", "10% of users"). It shows as a chip on the line, and a diagram filter shows or hides conditional lines.

**Recommended.** Yes.

**Owner's thinking:** Yes.

**Applied.** An optional condition on a line, shown as a chip, with a diagram filter.

### Q4.6 Canary and blue/green

**Recommended.** Wait for deployment diagrams (see ★A2).

**Owner's thinking:** Go with your best thinking.

**Applied.** Wait for deployment diagrams, which come after 1.0.0. Until then a canary or blue/green split is modelled with the condition on a line (Q4.5) and a note.
