# Wave 06: Findings and acknowledgements

|                 |                                                                                                                                                                                                                                                |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Architecture drift is a planned feature, not built here. This wave builds the part that Waves 8, 11 and 13 need: one Finding shape and acknowledgements, plus two first finding kinds that dp can compute from the model. Ready to run; checked against the code of 0.10.0 on 2026-12-23. One question is open, with a recommendation that holds until it is answered: [OQ-MOD-1](../open_questions.md#oq-mod-1-what-is-a-broken-connection-when-dp-already-refuses-a-missing-end) (item 6) |
| **Branch**      | `feat/w06-findings`, from `main`                                                                                                                                                                                                               |
| **Size**        | M (was M–L)                                                                                                                                                                                                                                    |
| **Release**     | 0.11.0 (with Waves 7, 8, 31)                                                                                                                                                                                                                   |
| **Depends on**  | The shared `holderOf` helper (exported from `src/core/targets.ts`, moved out of the removed linked-work code before the waves) and the permission names of [Wave 26](wave-26-review.md). Wave 5 (0.10.0) is merged first, so its key-code checks become Findings too |
| **Owner items** | None of the list directly. It is the base of items 18, 19 and 22 ([README.md](README.md#where-each-item-went)); item 1 (drift) is a planned feature                                                                                            |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

Every check in dp says "something about object X needs a look" in the same shape, and a person can answer "seen, and here is why it's fine" in the same way, stored as model data. The first findings are the warnings dp already makes, plus two kinds computed from the model (broken connections and structural bottleneck candidates), so the wave is useful on its own. Rules (Wave 8), BMO reviews (Wave 11) and contracts (Wave 13) reuse it.

## Owner request covered

> Wave 6: Push architecture drift to the planned features for me to review later

The drift design (model and code compared in both directions, found / not found / not checkable, "update the model from code", `dp drift`, a CI example) is a planned feature with no release; it is not built here.

The Finding shape and acknowledgements come from answer A5 and stay. "Broken connections" and "structural bottleneck candidates" were asked for as findings and are built here (item 6).

## What exists today [Fact]

- **Warnings dp makes:** `dp check` reports errors, warnings and information lines (`checkProject`, `src/core/cliReports.ts:84-165`). `--strict` fails on warnings (`src/cli.ts:549-583`); `--json` prints `{errors, warnings, infos, comments}`. The model problems of `validate.ts` are errors. There are 19 kinds of warning:
  - code paths of an element or a relationship: hidden (`:109`), in the project's own folders (`:112`), missing (`:116`), and code no component maps (`src/import/unmappedCode.ts`);
  - key code: file missing, name missing, outside the element's code paths (`:133-135`);
  - decisions: about an object that is gone (`decisionWarnings`), a `code:` link to a missing file or into the project's own folders, an assumption that is not in the checklist (`decisionLinkWarnings`);
  - data access (`dataAccessChecks`): sensitive data that people can delete, that check skipped because the model is too large, data nobody creates, data that neither end of a line lists;
  - a sample over the cap, on a relationship, a stage or a flow step (`longSampleWarnings`);
  - attachments (`attachmentChecks`): stored files nothing uses, a store near its cap, an attached file that is not in the store.
- **Where findings could show:** `AttentionItem` kinds (`src/shared/types.ts:1785-1791`); the home page's "needs a look" list (`homeSummary`, `src/core/homeSummary.ts:180-259`), which has an item `warnings` already (`:209-217`); the bell's "Now" list, built in the browser (`standing`, `ui/src/App.tsx:1010-1046`); overlays (`ui/src/colourOverlays.ts:8`, `:37-69`, `:109-173`).
- **Project-level data on the workspace and views:** `holderOf` in `src/core/targets.ts` (moved from the removed linked-work code, pre-wave item C-9; Wave 2's stickies reuse it too; `modelEdits.ts` must not import `targets.ts`, because `diagrams.ts` imports `modelEdits.ts`, so edits that use it live in their own module, as `stickies.ts` and `attachmentRefs.ts` do) gives the holder of `dp.*` data for an element, relationship, view or the workspace.
- **Element ids do not change on rename** (`src/core/modelEdits.ts` header), so finding ids keyed on elements stay stable. The one exception is the first rename right after an element was made (`reslugElement`), which must carry its acknowledgements over.
- Catalog drift is model-to-model only (`src/core/catalog.ts:47`) and stays as it is.

## Design

1. **The Finding shape** in `src/shared/types.ts`:

   | Field             | Meaning                                                                                                   |
   | ----------------- | --------------------------------------------------------------------------------------------------------- |
   | `id`              | A stable hash of the rule, the target and the key facts                                                   |
   | `rule`            | Which check made it                                                                                       |
   | `target`          | `{type, id}`, or the project                                                                              |
   | `severity`        | info, warning, or error (for CI)                                                                          |
   | `class`           | computed, approximate, heuristic, or proposed                                                             |
   | `outcome`         | found, not found, or not checkable. Later waves use all three; the checks of this wave are always "found" |
   | `title`, `detail` | Text for people                                                                                           |
   | `evidence`        | `[{path?, lines?, element?, fact?}]`: a file and lines, or a model object                                 |
   | `couldNotCheck`   | What the check could not see                                                                              |
   | `acknowledged`    | Optional                                                                                                  |

2. **Acknowledgements as model data** (★A5, ★Q6.1).
   - Stored as `dp.acks` `[{finding, reason, by, date}]` on the target element, relationship or view. Project-wide findings are stored on the workspace.
   - Edits (`acknowledgeFinding`, `clearAcknowledgement`) go through `Project.edit` in a module of their own, `src/core/acknowledgements.ts`: it needs `holderOf`, so it cannot be `modelEdits.ts`. `by` and `date` are set by the server. They show in diffs and drafts. Acknowledging needs the `edit` permission on the version shown (`draft.edit` in a draft): acknowledgements are model data and go through drafts. (A separate `acknowledge` permission is not added.)
   - `dp check` reports stale acknowledgements, whose finding no longer appears.
3. **First producers: the warnings dp already makes.** Each of the 19 kinds above becomes a Finding with a rule id (`code/path-missing`, `code/path-hidden`, `code/path-own-folder`, `code/unmapped`, the three of `KEY_CODE_RULES` in `src/shared/types.ts`: `key-code/file-missing`, `key-code/name-missing`, `key-code/outside-paths`, and one id for each of the others), a target and evidence. Missing descriptions are not among them: `dp check` does not warn about them today, and MOD-16 gives them to Wave 8. The text and exit codes of `dp check` stay as they are, except that **an acknowledged warning no longer counts under `--strict`** and the summary says "N acknowledged".
4. **Interfaces.**
   - `GET /api/findings` computes the findings of the version shown (main, a draft or a git ref, by the usual headers).
   - `POST /api/findings/acknowledge` and `.../clear`: permission `edit` (`draft.edit` in a draft).
   - CLI: `dp check` prints the acknowledged count and stale acknowledgements. `dp check --json` carries Findings.
5. **UI.**
   - **`ui/src/common/Findings.tsx`**: the shared list (grouped by severity then target, an element chip that reveals the object, the evidence, Acknowledge with a reason). Wave 8 reuses it.
   - **A Findings page** (`p=findings`).
   - A **"findings" overlay**: boxes coloured by their highest unacknowledged severity.
   - A "needs a look" item kind `finding` on the home page, and a count in the bell's "Now". As Wave 34 planned, new findings can also reach "Since you looked" as a source added to `NOTICE_SOURCES` in `src/core/notices.ts` (built in Wave 34). (The rule that the home list and the top-bar badge agree on proposed decisions is already in place from the pre-wave batch.)
   - **Hidden objects.** Hiding by role is not built (Wave 19). The functions that give findings take a set of hidden element ids, empty until then, as `src/core/notices.ts` does. A finding about an element in the set is left out of the page, the overlay, the home list and BMO. `dp check` has no person and hides nothing.
6. **Two more finding kinds, computed from the model** (the first two rows of the ideas on logs and metrics as bottleneck input; the telemetry rows are not built).
   - **Broken connection.** dp refuses most of these already: a relationship with a missing end and a flow step on a missing relationship are errors of `validate.ts`, and no rule says that an element needs an address (RUN-07). Until OQ-MOD-1 is answered, its recommendation holds: those errors show as findings with the severity error that cannot be acknowledged; a connector stage that names an element which is not in the model (`elementId` in `dp.stages`, treated as no link today, `src/core/connectors.ts:78`) is the new finding; a missing address is none. Class computed, outcome found.
   - **Structural bottleneck candidate.** An element that the model's lines make a single point many others depend on (many incoming lines and chains through it, computed from the graph; the wave fixes the rule, shows its numbers in the evidence and states what it could not see). Class heuristic. It is worded "suggested risk, not a proven bug".
   - Anti-patterns found from telemetry are a planned feature with no release.

## Determinism

| Output                                            | Class                                |
| ------------------------------------------------- | ------------------------------------ |
| The findings of this wave (the existing warnings) | computed                             |
| Acknowledgements                                  | the person's own text, kept as typed |
| Stale-acknowledgement report                      | computed                             |

## Owner answers

- **A5:** yes. One Finding shape; acknowledgements are model data, stored as `dp.acks`.
- **Q6.1:** `dp.acks` on the object the finding is about. **Q6.2:** the three outcomes stay in the shape for the later waves.
- **Drift:** a planned feature (entry written from Q6.2 to Q6.5 before the old decision is removed). Q6.3 (what drift compares against), Q6.4 (fixing drift through the import review) and Q6.5 (drift in CI) are not built.
- **Broken connections and structural bottleneck candidates:** built here as finding kinds (item 6).
- **Vision:** feature L (the base for BMO's checks) and the single source of truth (B).

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

### ★A5. One Finding and one way to acknowledge it, for every check?

**Analysis.** Rules (8), contracts (13) and BMO reviews (11) all say the same kind of thing: "something about object X needs a look". Built separately, each would bring its own overlay, bell item and way to silence it.

**Proposed**

- **One Finding shape** in `src/shared/types.ts`: rule, target, severity, class, outcome, evidence, and what could not be checked. Built in Wave 6.
- **Acknowledgements are model data.** "Seen, and here is why it's fine" is stored on the target as a `dp.*` property. Project-wide findings are stored on the workspace, through `holderOf` (`src/core/targets.ts`).
- **So acknowledgements behave like any edit:**
  - they go through drafts, undo and `dp diff`;
  - only people who may edit the model can silence a finding.

  Silencing must not be "a way to hide real problems"; this keeps it reviewable.

- **The cost:** acknowledgements show up in model diffs, which is the point.

**The alternative** is a side file like `checklist.json`. Anyone with checklist rights could then silence drift on main without a review.

**Recommended.** Yes.

**Owner's thinking:** Go with whatever you think is best.

**Applied.** Yes. One Finding shape, and acknowledgements stored as model data (`dp.acks`). Wave 6 builds it and records the decision entry. Waves 8, 11 and 13 reuse it.

### ★Q6.1 Acknowledgements as model data

**Analysis.** See ★A5.

**Recommended.** Yes: `dp.acks` on the object the finding is about.

**Owner's thinking:** (Answered by A5: yes.)

**Applied.** Kept: `dp.acks` stay model data.

### ★Q6.2 Three outcomes: found, not found, not checkable

**Analysis** [Fact]

- Imports show the lines between components that run in one process.
- Most lines between containers (HTTP, queues) don't appear in imports.
- dp reads hosts only from env samples and compose (`src/import/scan.ts`, `isEnvSample` and the compose reading).

**Proposed.** Every drift check answers found, not found or not checkable, and says why. For example, an HTTP line between containers with no host in config is "not checkable", never "missing".

**Recommended.** Yes.

**Owner's thinking:** Push architecture drift to the planned features for later.

**Applied.** The three outcomes (found, not found, not checkable) stay in the Finding shape for the later waves. Wave 6's own checks are the warnings dp already makes, so they are always 'found'.

### Q6.3 What drift compares against

**Recommended.** A fresh scan of the working tree by default. `--ref <git ref>` compares against a branch instead, using the existing git reader.

**Owner's thinking:** Push architecture drift to the planned features for later.

**Applied.** Not built. Kept in the planned drift feature.

### ★Q6.4 How drift is fixed

**Proposed**

- **"Update the model from code"** writes an ordinary import file from the findings you pick.
- **It reuses the import path.** The file goes through the existing checks, importer and review, so scan facts make those items "verified" by themselves (COD-02, COD-03). There is no second way into a draft.
- **Names come from the code** (service and folder names). Placeholders are flagged.
- **BMO can be asked to name and describe** the new objects, labelled as proposed.

**Recommended.** Yes.

**Owner's thinking:** Push architecture drift to the planned features for later.

**Applied.** Not built. 'Update the model from code' is kept in the planned drift feature.

### Q6.5 Drift in CI

**Recommended.** `dp drift --fail-on new` exits 1 only for findings that aren't acknowledged. A CI example goes in `demo/ci-examples/`.

**Owner's thinking:** Push architecture drift to the planned features for later.

**Applied.** Not built. `dp drift` and its CI example are in the planned drift feature.

## Stop and ask if

- ★Q6.1 or ★A5 prefers a side file for acknowledgements.
- Anyone asks to bring drift back into this wave.
- The rule for a structural bottleneck candidate cannot be stated in plain words with its numbers shown.
- OQ-MOD-1 is answered in another way than its recommendation while the wave runs.

## Steps and agents

| #   | Step                                                                                   | Agent · model            | Files                                                                                                                                      | Done when                                                                |
| --- | -------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| 1   | Re-anchor                                                                              | Explore · Haiku          | The files above                                                                                                                            | Anchors confirmed                                                        |
| 2   | Finding shape, ids, acknowledgements, units, diff, merge; the two model-computed kinds | general-purpose · Opus   | `src/shared/types.ts`, `src/core/findings.ts` (new), `holderOf` in `src/core/targets.ts`, `modelEdits.ts` (the acknowledge edits go in their own module that imports `targets.ts`), `modelUnits.ts`, `diff.ts`, `merge.ts` | Ids stable across runs; acknowledgements survive draft, apply and undo   |
| 3   | Producers from `dp check`, routes, CLI, home and bell                                  | general-purpose · Sonnet | `cliReports.ts`, `validate.ts`, `src/cli.ts`, `src/server/routes/findings.ts` (new), `src/server/auth.ts`, `homeSummary.ts`, `App.tsx`     | Exit codes unchanged except for acknowledged warnings; ROUTE_RULES added |
| 4   | Findings page, shared list, overlay                                                    | general-purpose · Sonnet | `ui/src/pages/FindingsPage.tsx` (new), `ui/src/common/Findings.tsx` (new), `colourOverlays.ts`, `useNavigation.ts`                         | Works by keyboard; acknowledge from the page                             |
| 5   | Tests by another agent                                                                 | general-purpose · Sonnet | `tests/unit/findings*.test.ts`, `tests/browser/findings.spec.ts`                                                                           | Tests as listed below                                                    |
| 6   | Docs                                                                                   | general-purpose · Haiku  | decisions.md, the review file (notes for the release entry, not the CHANGELOG), README, CLAUDE.md                                          | All docs updated                                                         |
| 7   | Review                                                                                 | main session             | —                                                                                                                                          | `/code-review` (high) findings fixed                                     |

## Required in this wave

- **Routes.** `ROUTE_RULES` for acknowledge and clear (permission `edit`; `draft.edit` in a draft). GET routes have no `ROUTE_RULES` entry; they need `open` and apply the set of hidden elements.
- **Hub.** Home-page items per project, only for projects the person can open; the project's permissions decide acknowledgements.
- **Read-only mode.** No acknowledgements.
- **Model data.** `dp.acks` on elements, relationships, views and the workspace needs units, a diff label ("Acknowledgements"), merge, the change list and `dp diff`.
- **Static export.** Includes acknowledgements.
- **Demo.** Acknowledge one warning in the demo (the demo tour says where), run `npm run make-demo`, commit `demo/`.

## Tests

- **Stable ids.** The same ids on two runs. Renaming an element keeps its finding id.
- **Acknowledgements.** Round trip; in a draft, then applied; undo; a stale acknowledgement is reported.
- **`dp check`.** The same output as before for unacknowledged warnings; an acknowledged warning does not fail `--strict`; the summary counts it.
- **Producers.** Each existing warning appears once as a Finding with the right target. A broken connection and a bottleneck candidate appear on a fixture, with evidence and the "suggested risk" wording; neither appears on a healthy fixture.
- **Permissions.** A person with `draft.edit` acknowledges in a draft; a person without `edit` cannot acknowledge on main. With a set of hidden elements passed in, a finding about one of them is absent.
- **Browser.** The Findings page: acknowledge, then the item leaves the count and the overlay.

## Docs

- **New decision entry:** the Finding shape; acknowledgements as model data (A5); the existing warnings and the two model-computed kinds as the first findings; drift is a planned feature.
- **README:** findings and acknowledgements. **CLAUDE.md:** `findings.ts`, `FindingsPage.tsx`, `Findings.tsx`.
- **The review file** (not the CHANGELOG, which the release change writes) and **`docs/determinism.md`** rows.

## Settled details

- A pinned key-code entry (Wave 5) that no longer matches (the file gone, the name gone, or the file no longer under the element's code paths) is a finding the person can acknowledge. It is never silent and never removed by dp; when only the name is gone and the file exists, the finding says so.

## Settled by the check of 2026-12-23

What the plan left open or got wrong, found by reading the code after Wave 15. Each point is for the builder to follow or to improve on; none needs the owner.

- **Exit codes.** The two new kinds must not make `--strict` fail for a project that passes today: the bottleneck candidate and the broken stage link have the severity info, and stale acknowledgements are `i` lines.
- **Ids.** The text of `code/path-missing` holds the folder of the code on that computer, so an id is made from the rule, the target and the path, never from the text. File counts and lists of people are not key facts.
- **Stale or not checked.** An acknowledgement is stale only when its rule ran. Some rules do not always run: key code needs a code gate (the home page passes none), unmapped code needs `evidence.json`, and the sensitive-data check is skipped on a very large model.
- **Drafts and git refs.** `checkProject` reads main, its drafts and the folders of main. `GET /api/findings` answers for the version shown, so the checks move into a function that takes one version of the model and a code source; `checkProject` calls it.
- **Merge and diff.** The properties of an element are one unit, so an acknowledgement on main and a change to the same element in a draft would be a conflict on apply. Each acknowledgement is a unit of its own, as each sticky note is (`stk:`). The diff of a diagram and of the workspace names only some properties today; it needs the label "Acknowledgements" too.
- **Targets without a holder.** A decision and a stored file are no `ObjectTarget`, and a connector or code diagram holds no data. Findings about decisions and attachments go on the project and name the decision or the file in the evidence.
- **The bottleneck's number** is one named constant in `findings.ts`; it moves to the rule registry with Wave 8 (COD-12).
- **The home page** has the item `warnings`. The new kind takes its place, so that nothing is counted twice.
- **Copies.** A duplicated element starts without acknowledgements (`duplicateElement` copies every property).
- **Export.** `--without findings` is a known name that does nothing yet (`src/export/options.ts`): build it, also for the workspace's own properties, which `withoutProperties` skips. The snapshot needs `/findings`, with no absolute path in a text.
- **`dp.acks`** goes into `DP_PROPERTY_KEYS`, the header of `modelEdits.ts`, `PACK_FIELDS` and the surface snapshot. A test pins the keys of `dp check --json`.
- **Hub.** `dp check --hub` prints findings per project.
- **The demo** has no warning, and a test pins that (`tests/unit/cli-check-diff.test.ts`). Acknowledge the demo's bottleneck candidate if the rule finds one; else give the demo a finding and change that test.
- **The bell.** A notice source needs a new `NoticeKind` and, for a finding, a place to open. Build it only if it stays small; the count in "Now" is what the wave needs.
- **Docs that the close brings in line:** COD-15 (the finding for a pin that stops matching), CAN-11 and HUB-03 (bell and home list), PRO-18 (`--without findings`), and the Wave 19 file, which should name findings among what hiding covers.

## Out of scope

- Drift of any kind (planned feature).
- Rules, presets and detectors (Wave 8).
- Contract changes (Wave 13). Findings from telemetry (planned feature).
- Watching files for changes.

## Start prompt

```
Run Wave 06 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-06-findings.md, and follow them: branch from main as the header says, run
the steps with the agents and models in the table, brief each subagent with files and line
ranges and the words "never run git stash, never push", run the checks, update the docs,
and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an answer
this wave needs is missing.
```
